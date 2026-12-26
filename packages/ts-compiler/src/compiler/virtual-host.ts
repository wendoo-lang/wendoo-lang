import ts from "typescript";

const LIB_DIR = "/lib/";

function resolvePath(base: string, relative: string): string {
  const segments = base.split("/").filter((s) => s.length > 0);
  for (const part of relative.split("/")) {
    if (part === "." || part === "") continue;
    if (part === "..") {
      segments.pop();
    } else {
      segments.push(part);
    }
  }
  return `/${segments.join("/")}`;
}

/**
 * Resolves a non-relative import specifier to the compiler-path base its file
 * candidates derive from, or undefined to fall back to the default mapping.
 */
export type ModuleBaseResolver = (specifier: string, containingFile: string) => string | undefined;

/**
 * The files a module specifier that resolves to the compiler path `base` can
 * name, in the order they are tried: the module is the first that exists.
 */
export function moduleCandidatePaths(base: string): readonly string[] {
  return [`${base}.ts`, `${base}.d.ts`, `${base}/index.ts`, `${base}/index.d.ts`];
}

/** Build a minimal in-memory `ts.CompilerHost` backed by `files`. Used by {@link UserTileProject} to compile without touching disk. */
export function createVirtualCompilerHost(
  files: Map<string, string>,
  options: ts.CompilerOptions,
  moduleBaseResolver?: ModuleBaseResolver
): ts.CompilerHost {
  return {
    getSourceFile(fileName, languageVersion) {
      const content = files.get(fileName);
      if (content === undefined) return undefined;
      return ts.createSourceFile(fileName, content, languageVersion);
    },
    getDefaultLibFileName: () => `${LIB_DIR}lib.wendoo.d.ts`,
    writeFile: () => {},
    getCurrentDirectory: () => "/",
    getCanonicalFileName: (fileName) => fileName,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    fileExists: (fileName) => files.has(fileName),
    readFile: (fileName) => files.get(fileName),
    getDirectories: () => [],
    resolveModuleNameLiterals(moduleLiterals, containingFile, _redirected, _options, _source, _reused) {
      return moduleLiterals.map((literal) => {
        const name = literal.text;
        let base: string;
        if (name.startsWith("./") || name.startsWith("../")) {
          const containingDir = containingFile.substring(0, containingFile.lastIndexOf("/"));
          base = resolvePath(containingDir, name);
        } else {
          base = moduleBaseResolver?.(name, containingFile) ?? `/${name}`;
        }
        for (const candidate of moduleCandidatePaths(base)) {
          if (files.has(candidate)) {
            return {
              resolvedModule: {
                resolvedFileName: candidate,
                isExternalLibraryImport: false,
                extension: candidate.endsWith(".d.ts") ? ts.Extension.Dts : ts.Extension.Ts,
              },
            };
          }
        }
        return { resolvedModule: undefined };
      });
    },
  };
}
