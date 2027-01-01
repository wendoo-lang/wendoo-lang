import type { WendooEnvironment } from "@wendoo/core/app";
import { createWorkspaceCompiler, declarationMount, type WorkspaceCompileResult } from "@wendoo/ts-compiler";

/** Options for {@link compileTiles}. */
export interface CompileTilesOptions {
  /** The environment that receives the compiled tiles. */
  environment: WendooEnvironment;
  /** Namespace of the project the sources belong to. Tile ids are derived from it. */
  projectId: string;
  /** Content of `@wendoo/core/lib/wendoo.core.d.ts`, which declares the `"wendoo"` module. */
  coreDeclarations: string;
  /** TypeScript source by file path. */
  sources: ReadonlyMap<string, string>;
}

/**
 * Compiles TypeScript tiles without project storage or a VS Code bridge, and
 * applies them to the environment. Running brains that used a changed tile are
 * invalidated; call `environment.rebuildInvalidatedBrains()` between ticks.
 *
 * Persist `projectResult.sourceRewrites` from the returned result: it holds the
 * sources of tiles that were given an `id` by this compile.
 */
export function compileTiles(options: CompileTilesOptions): WorkspaceCompileResult {
  const { environment, projectId, coreDeclarations, sources } = options;
  const compiler = createWorkspaceCompiler({
    environment,
    projectNamespace: projectId,
    mounts: [declarationMount([{ path: "wendoo.core.d.ts", content: coreDeclarations }])],
  });
  compiler.replaceWorkspace(
    new Map([...sources].map(([path, content]) => [path, { kind: "file", content, etag: path, isReadonly: false }]))
  );

  const result = compiler.compile();
  if (result.bundle) {
    environment.replaceActionBundle(result.bundle);
  }
  return result;
}
