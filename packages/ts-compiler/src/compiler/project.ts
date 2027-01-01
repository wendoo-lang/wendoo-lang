import { List } from "@wendoo/core";
import { type BrainServices, compiler } from "@wendoo/core/brain";
import type { BrainTileParameterDef } from "@wendoo/core/brain/tiles";
import type {
  EnumTypeDef,
  FunctionTypeDef,
  ITypeRegistry,
  ListTypeDef,
  MapTypeDef,
  NullableTypeDef,
  ShaperSignature,
  StructTypeDef,
  StructTypeShape,
  TypeDef,
  TypeId,
  UnionTypeDef,
} from "@wendoo/core/runtime";
import {
  CoreTypeIds,
  CoreTypeNames,
  isBytecodeConversion,
  mkActionTileId,
  mkModifierTileId,
  mkParameterTileId,
  NativeType,
  shaperOutputType,
} from "@wendoo/core/runtime";
import type { FileContent } from "@wendoo/service-api";
import { fileContentText } from "@wendoo/service-api";
import ts from "typescript";
import { buildAmbientDeclarations, isListedInTypeMap } from "./ambient.js";
import { collectModifiers, collectParams } from "./arg-spec-utils.js";
import { buildCallDef } from "./call-def-builder.js";
import { extractDescriptor } from "./descriptor.js";
import { CompileDiagCode } from "./diag-codes.js";
import { renamespaceDocsTileIds } from "./docs-tile-ids.js";
import { checkLoweredFunction, emitFunction } from "./emit.js";
import {
  type DependencyMount,
  EXTENSION_IMPORT_PREFIX,
  extensionFilePath,
  extensionRoot,
  extensionWorkspacePath,
  isExtensionWorkspacePath,
  type ProjectDependency,
  parseExtensionCompilerPath,
  splitExtensionSpecifier,
} from "./extension-mounts.js";
import { reachableHostCapabilities } from "./host-capabilities.js";
import type {
  FunctionEntry,
  ImportedClass,
  ImportedEnum,
  ImportedFunction,
  ImportedInterface,
  ImportedStructTypeDecl,
  ImportedTypeAlias,
  ImportedVariable,
  InlinedSystemConst,
  ProgramLoweringResult,
} from "./lowering.js";
import {
  checkShaperBodyTypes,
  collectSystemModuleBindings,
  type GatheredNamedDeclarations,
  lowerProgram,
  systemConfigObject,
} from "./lowering.js";
import { isMountedPath, type Mount } from "./mounts.js";
import { ENTRY_MODULE_COMPILER_PATH, publishEntryModule, registerEntryModuleDeclarations } from "./publication.js";
import { checkSubset } from "./subset.js";
import { parseDeclarationIdentity, userActionKey } from "./symbol-keys.js";
import {
  type NamedType,
  qualifyDescriptorType,
  resolveNamedType,
  resolveTypeNameExpression,
  structTypeCallExpression,
  tileOutputType,
} from "./type-ref.js";
import type {
  AmbientFile,
  ArtifactStructTypeInfo,
  CallSiteInfo,
  CompileDiagnostic,
  CompileOptions,
  DebugFileInfo,
  DebugFunctionInfo,
  DebugMetadata,
  DebugSpan,
  ExtractedArgSpec,
  ExtractedDescriptor,
  ExtractedOutput,
  ExtractedParam,
  ExtractedShaperParts,
  LocalInfo,
  ScopeInfo,
  SourceSpan,
  StdlibSourceFile,
  SuspendSiteInfo,
  UserAuthoredProgram,
  UserTileDefinition,
} from "./types.js";
import { validateAst } from "./validator.js";
import { createVirtualCompilerHost, type ModuleBaseResolver, moduleCandidatePaths } from "./virtual-host.js";

/** Per-function debug info attached to a {@link CompileResult}. */
export interface FunctionDebugInfo {
  funcIndex: number;
  name: string;
  spans: DebugSpan[];
  pcToSpanIndex: number[];
  scopes: ScopeInfo[];
  locals: LocalInfo[];
  callSites: CallSiteInfo[];
  suspendSites: SuspendSiteInfo[];
}

/** Result of compiling a single user-tile source file. */
export interface CompileResult {
  diagnostics: CompileDiagnostic[];
  /** The compiled program: fresh when the file compiled, or the file's last successfully compiled program when this compile failed. */
  program?: UserAuthoredProgram;
  /** True when `program` is the file's last successfully compiled program, attached because this compile failed. */
  lastGood?: true;
  /** The tile's surface definition, present when the file's program did not compile but its definition extracted and resolved. */
  definition?: UserTileDefinition;
  descriptor?: ExtractedDescriptor;
  functionDebugInfo?: FunctionDebugInfo[];
}

/** Result of compiling every user-tile source file in a {@link UserTileProject}. */
export interface ProjectCompileResult {
  /** The compiling project's namespace: a host project's store id or an extension's `<owner>/<repo>` coordinate. */
  readonly namespace: string;
  /** The project's direct dependency coordinates as configured, in configured order. */
  readonly dependencies: readonly string[];
  /** Per-source-file compile result, keyed by workspace path. */
  results: Map<string, CompileResult>;
  /** TypeScript pre-emit diagnostics, keyed by workspace path. */
  tsErrors: Map<string, CompileDiagnostic[]>;
  /**
   * Updated source text for files whose declaration was missing a stable `id`
   * and had one minted during this compile, keyed by workspace path. The host
   * should persist each entry back to the source file so the id is stable on
   * subsequent compiles. Empty when every declaration already had an id.
   */
  sourceRewrites: Map<string, string>;
  /**
   * Public key -> type id for every symbol the project's entry module
   * published this compile. Present only when the project compiles with
   * `publishEntry`.
   */
  publishedTypes?: ReadonlyMap<string, TypeId>;
}

export const COMPILER_CONTROLLED_TSCONFIG_PATH = "tsconfig.json";
const DEFAULT_AMBIENT_PATH = "ambient.d.ts";
type UserTileProjectOptions =
  | CompileOptions
  | {
      projectNamespace: string;
      publishedNamespace?: () => string | undefined;
      services: BrainServices;
      ambientFiles?: undefined;
      generateActionId?: () => string;
      dependencies?: readonly ProjectDependency[];
      dependencyMounts?: readonly DependencyMount[];
      publishEntry?: boolean;
      readOnlySource?: boolean;
    };

const ACTION_ID_ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const ACTION_ID_LENGTH = 16;

/** Placeholder a tile's docs markdown may contain; replaced with the tile's resolved tile id during compilation. */
// biome-ignore lint/suspicious/noTemplateCurlyInString: literal docs placeholder, not a template expression
const DOCS_TILE_ID_PLACEHOLDER = "${tileId}";

function defaultActionId(): string {
  let result = "";
  for (let i = 0; i < ACTION_ID_LENGTH; i++) {
    result += ACTION_ID_ALPHABET.charAt(Math.floor(Math.random() * ACTION_ID_ALPHABET.length));
  }
  return result;
}

/**
 * The TypeScript options every project is type-checked with. Declaration files are checked too. The target decides the
 * order in which a constructor runs its parts.
 */
export const checkerOptions: Readonly<ts.CompilerOptions> = {
  target: ts.ScriptTarget.ES2016,
  module: ts.ModuleKind.ES2020,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  strict: true,
  noEmit: true,
  noLib: true,
  skipLibCheck: false,
};

const TESTED_TS_VERSION = "5.9";

let versionChecked = false;

function checkTypeScriptVersion(): void {
  if (versionChecked) return;
  const actual = ts.version;
  const [eMajor, eMinor] = TESTED_TS_VERSION.split(".");
  const [aMajor, aMinor] = actual.split(".");
  if (aMajor !== eMajor || aMinor !== eMinor) {
    throw new Error(
      `TypeScript version mismatch: package was built and tested against ${eMajor}.${eMinor}.x but found ${actual}`
    );
  }
  versionChecked = true;
}

function toCompilerPath(vfsPath: string): string {
  if (vfsPath.startsWith("/")) return vfsPath;
  return `/${vfsPath}`;
}

function toVfsPath(compilerPath: string): string {
  if (compilerPath.startsWith("/")) return compilerPath.slice(1);
  return compilerPath;
}

/** Whether `files` holds `vfsPath`, under a key with or without a leading slash. */
function hasFile(files: ReadonlyMap<string, FileContent>, vfsPath: string): boolean {
  return files.has(vfsPath) || files.has(`/${vfsPath}`);
}

function resolveRelativePath(sourceFilePath: string, relativePath: string): string {
  const dir = sourceFilePath.replace(/\/[^/]+$/, "");
  const parts = `${dir}/${relativePath}`.split("/");
  const resolved: string[] = [];
  for (const part of parts) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return `/${resolved.join("/")}`;
}

function isUserTsFile(path: string): boolean {
  return path.endsWith(".ts") && !path.endsWith(".d.ts");
}

function normalizeWorkspacePath(path: string): string {
  return path.startsWith("/") ? path.slice(1) : path;
}

/**
 * True for paths the workspace never owns: the compiler-synthesized
 * `tsconfig.json`, any file inside the installed-extensions tree
 * (`.libraries/`), and any file a mount provides. Such paths are surfaced
 * read-only and are not persisted in the project store.
 */
export function isCompilerControlledPath(path: string, mounts: readonly Mount[]): boolean {
  const normalized = normalizeWorkspacePath(path);
  if (normalized === COMPILER_CONTROLLED_TSCONFIG_PATH) return true;
  if (isExtensionWorkspacePath(normalized)) return true;
  return isMountedPath(path, mounts);
}

/**
 * In-memory user-tile project. Holds a mutable file map, runs the TypeScript
 * compiler over user `.ts` sources, extracts descriptors, lowers them to IR,
 * and emits bytecode.
 */
export class UserTileProject {
  private _files = new Map<string, FileContent>();
  private readonly _ambientFiles: readonly AmbientFile[];
  private readonly _stdlibFiles: readonly StdlibSourceFile[];
  private readonly _services: BrainServices;
  private readonly _projectNamespace: string;
  private readonly _readPublishedNamespace: () => string | undefined;
  /** The published namespace read for the current compile. */
  private _publishedNamespace: string | undefined;
  private readonly _generateActionId: () => string;
  private readonly _publishEntry: boolean;
  /** True when this project's source is read-only (an installed extension); a declaration missing a stable `id` is rejected. */
  private readonly _readOnlySource: boolean;
  private _dependencies: readonly ProjectDependency[];
  private _dependencyMounts: readonly DependencyMount[];
  /** Extension namespaces this project mounted at its last compile; a namespace dropped since then has its registrations torn down. */
  private _mountedNamespaces = new Set<string>();
  /** Each declaration's last successfully compiled program, keyed by its stable action id, with the type definitions it was compiled with; a failed recompile keeps contributing it while its types resolve. */
  private readonly _lastGoodPrograms = new Map<string, { program: UserAuthoredProgram; types: TypeSnapshot }>();

  constructor(options: UserTileProjectOptions) {
    this._ambientFiles = options.ambientFiles ?? [
      { path: DEFAULT_AMBIENT_PATH, content: buildAmbientDeclarations(options.services.runtime.types) },
    ];
    this._stdlibFiles = ("stdlibFiles" in options ? options.stdlibFiles : undefined) ?? [];
    this._services = options.services;
    this._projectNamespace = options.projectNamespace;
    this._readPublishedNamespace = options.publishedNamespace ?? (() => undefined);
    this._generateActionId = options.generateActionId ?? defaultActionId;
    this._publishEntry = options.publishEntry ?? false;
    this._readOnlySource = options.readOnlySource ?? false;
    this._dependencies = options.dependencies ?? [];
    this._dependencyMounts = options.dependencyMounts ?? [];
  }

  /**
   * Replace the project's extensions list and the mounted dependency content
   * `@lib/<owner>/<repo>` imports resolve against. `dependencyMounts` covers
   * the transitive dependency closure.
   */
  setDependencies(dependencies: readonly ProjectDependency[], dependencyMounts: readonly DependencyMount[]): void {
    this._dependencies = dependencies;
    this._dependencyMounts = dependencyMounts;
  }

  /** The namespace and configured dependency coordinates every compile result of this project carries. */
  private resultIdentity(): Pick<ProjectCompileResult, "namespace" | "dependencies"> {
    return {
      namespace: this._projectNamespace,
      dependencies: this._dependencies.map((dependency) => dependency.coordinate),
    };
  }

  setFiles(files: ReadonlyMap<string, FileContent>): void {
    this._files.clear();
    for (const [path, content] of files) {
      this._files.set(path, content);
    }
  }

  updateFile(path: string, content: FileContent): void {
    this._files.set(path, content);
  }

  /**
   * Remove the file at `path` together with every file under it, so a `path`
   * naming a directory drops the whole subtree. A `path` present in neither
   * form leaves the file set unchanged.
   */
  deletePath(path: string): void {
    this._files.delete(path);
    const prefix = `${path}/`;
    for (const key of [...this._files.keys()]) {
      if (key.startsWith(prefix)) {
        this._files.delete(key);
      }
    }
  }

  /**
   * Move the file at `oldPath`, and every file under it, to the same position
   * beneath `newPath`, so an `oldPath` naming a directory carries its whole
   * subtree. An `oldPath` present in neither form leaves the file set
   * unchanged.
   */
  renamePath(oldPath: string, newPath: string): void {
    const content = this._files.get(oldPath);
    if (content !== undefined) {
      this._files.delete(oldPath);
      this._files.set(newPath, content);
    }
    const prefix = `${oldPath}/`;
    for (const [key, value] of [...this._files]) {
      if (key.startsWith(prefix)) {
        this._files.delete(key);
        this._files.set(`${newPath}${key.slice(oldPath.length)}`, value);
      }
    }
  }

  /**
   * Content of the project file at workspace path `vfsPath`, tolerant of a
   * leading slash in the stored key (an extension mount keys its files with a
   * leading slash; a host workspace snapshot keys them without one). Undefined
   * when neither spelling is present.
   */
  private _getProjectFile(vfsPath: string): string | undefined {
    const content = this._files.get(vfsPath) ?? this._files.get(`/${vfsPath}`);
    return content === undefined ? undefined : fileContentText(content);
  }

  /**
   * Workspace path a tile asset at project-relative `vfsPath` serves from over
   * `/vfs/`. A read-only extension root's assets materialize under the
   * installed-extensions tree keyed by the extension's coordinate namespace
   * (`.libraries/<owner>/<repo>/...`); a writable host project serves them at
   * their project-relative path.
   */
  private _assetVfsPath(vfsPath: string): string {
    return this._readOnlySource ? extensionWorkspacePath(this._projectNamespace, vfsPath) : vfsPath;
  }

  compileAll(sessionContext?: SharedTileSessionContext): ProjectCompileResult {
    return this._compile(sessionContext);
  }

  compileAffected(sessionContext?: SharedTileSessionContext): ProjectCompileResult {
    return this._compile(sessionContext);
  }

  private _compile(sessionContext?: SharedTileSessionContext): ProjectCompileResult {
    this._publishedNamespace = this._readPublishedNamespace();
    checkTypeScriptVersion();

    const compilerFiles = new Map<string, string>();
    const ambientCompilerPaths = new Set<string>();
    for (const file of this._ambientFiles) {
      const compilerPath = toCompilerPath(file.path);
      compilerFiles.set(compilerPath, file.content);
      ambientCompilerPaths.add(compilerPath);
    }

    // Stdlib source is mounted in the compiler file map; it is compiled only
    // when user code actually imports it.
    const stdlibWorkspacePaths = new Set<string>();
    for (const file of this._stdlibFiles) {
      compilerFiles.set(toCompilerPath(file.path), file.content);
      stdlibWorkspacePaths.add(normalizeWorkspacePath(file.path));
    }

    const isAmbientOrTsconfigPath = (path: string): boolean =>
      normalizeWorkspacePath(path) === COMPILER_CONTROLLED_TSCONFIG_PATH ||
      ambientCompilerPaths.has(toCompilerPath(path));

    const isCompilerSuppliedPath = (path: string): boolean =>
      isAmbientOrTsconfigPath(path) || stdlibWorkspacePaths.has(normalizeWorkspacePath(path));

    // Resolved extension content materializes under the installed-extensions
    // tree keyed by its `<owner>/<repo>` coordinate; it is compiled only when
    // reached through an `@lib/<owner>/<repo>` import. A file the mount declares
    // as `ambient` is the exception: its materialized path joins the ambient
    // compiler roots, always in scope for the type checker. A tsconfig path an
    // extension happens to carry is the consuming project's to supply, never the
    // extension's.
    for (const mount of this._dependencyMounts) {
      const ambientRelativePaths = new Set((mount.ambient ?? []).map(normalizeWorkspacePath));
      for (const [path, content] of mount.files) {
        if (normalizeWorkspacePath(path) === COMPILER_CONTROLLED_TSCONFIG_PATH) {
          continue;
        }
        const text = fileContentText(content);
        if (text === undefined) {
          continue;
        }
        const compilerPath = extensionFilePath(mount.namespace, path);
        compilerFiles.set(compilerPath, text);
        if (ambientRelativePaths.has(normalizeWorkspacePath(path))) {
          ambientCompilerPaths.add(compilerPath);
        }
      }
    }
    const resolveExtensionBase = this._extensionBaseResolver();

    const userRootFiles: string[] = [];
    for (const [vfsPath, content] of this._files) {
      // The resolved extension set is the source of truth for the
      // installed-extensions tree; any `.libraries/` bytes that reach the
      // project VFS are compiler-controlled and ignored as user source.
      if (isCompilerSuppliedPath(vfsPath) || isExtensionWorkspacePath(vfsPath)) {
        continue;
      }
      const text = fileContentText(content);
      if (text === undefined) {
        continue;
      }
      const cp = toCompilerPath(vfsPath);
      compilerFiles.set(cp, text);
      if (isUserTsFile(vfsPath)) {
        userRootFiles.push(cp);
      }
    }

    if (userRootFiles.length === 0) {
      return { ...this.resultIdentity(), results: new Map(), tsErrors: new Map(), sourceRewrites: new Map() };
    }

    const host = createVirtualCompilerHost(compilerFiles, checkerOptions, resolveExtensionBase);
    const tsProgram = ts.createProgram([...ambientCompilerPaths, ...userRootFiles], checkerOptions, host);

    let deepImportDiags = new Map<string, CompileDiagnostic[]>();
    if (this._dependencies.length > 0 || this._dependencyMounts.length > 0) {
      deepImportDiags = scanExtensionDeepImports(tsProgram, userRootFiles);
    }

    const tsDiagnostics = ts.getPreEmitDiagnostics(tsProgram);

    const tsErrors = new Map<string, CompileDiagnostic[]>();
    for (const d of tsDiagnostics) {
      const fileName = d.file?.fileName;
      if (fileName !== undefined && ambientCompilerPaths.has(fileName)) continue;
      // The TypeScript diagnostics of a file rejected for a deep import are
      // subsumed by that rejection.
      if (fileName !== undefined && deepImportDiags.has(fileName)) continue;
      const vfsKey = fileName ? toVfsPath(fileName) : "<global>";
      const severity =
        d.category === ts.DiagnosticCategory.Warning
          ? ("warning" as const)
          : d.category === ts.DiagnosticCategory.Message || d.category === ts.DiagnosticCategory.Suggestion
            ? ("info" as const)
            : ("error" as const);
      const diag: CompileDiagnostic = {
        code: CompileDiagCode.TypeScriptError,
        message: ts.flattenDiagnosticMessageText(d.messageText, "\n"),
        severity,
      };
      if (d.file && d.start !== undefined) {
        const start = d.file.getLineAndCharacterOfPosition(d.start);
        diag.line = start.line + 1;
        diag.column = start.character + 1;
        if (d.length !== undefined) {
          const end = d.file.getLineAndCharacterOfPosition(d.start + d.length);
          diag.endLine = end.line + 1;
          diag.endColumn = end.character + 1;
        }
      }
      let arr = tsErrors.get(vfsKey);
      if (!arr) {
        arr = [];
        tsErrors.set(vfsKey, arr);
      }
      arr.push(diag);
    }

    // A failed file compiles no program: one carrying a deep-import rejection,
    // an error-severity TypeScript diagnostic, or a construct outside the
    // subset of TypeScript the compiler accepts (`checkSubset`). Compilation is
    // per-file: an entry is withheld only when it is failed itself or reaches a
    // failed file (`collectFailedImports`); every other entry compiles as usual.
    // A file-less global TypeScript error cannot be attributed and withholds
    // the whole root.
    const failedCompilerPaths = new Set<string>(deepImportDiags.keys());
    for (const [vfsKey, diags] of tsErrors) {
      if (vfsKey === "<global>") continue;
      if (diags.some((diag) => diag.severity === "error")) {
        failedCompilerPaths.add(toCompilerPath(vfsKey));
      }
    }
    const hasGlobalErrors = (tsErrors.get("<global>") ?? []).some((diag) => diag.severity === "error");
    if (hasGlobalErrors) {
      return { ...this.resultIdentity(), results: new Map(), tsErrors, sourceRewrites: new Map() };
    }

    const checker = tsProgram.getTypeChecker();
    const results = new Map<string, CompileResult>();
    const sourceRewrites = new Map<string, string>();

    const subsetDiags = new Map<string, CompileDiagnostic[]>();
    for (const sourceFile of tsProgram.getSourceFiles()) {
      if (ambientCompilerPaths.has(sourceFile.fileName)) continue;
      const diagnostics = checkSubset(sourceFile, checker);
      if (diagnostics.length > 0) {
        subsetDiags.set(sourceFile.fileName, diagnostics);
        failedCompilerPaths.add(sourceFile.fileName);
      }
    }

    for (const compilerPath of new Set([...deepImportDiags.keys(), ...subsetDiags.keys()])) {
      results.set(toVfsPath(compilerPath), {
        diagnostics: [...(deepImportDiags.get(compilerPath) ?? []), ...(subsetDiags.get(compilerPath) ?? [])],
      });
    }

    const fileReferencesMemo = new Map<string, readonly FileReference[]>();
    const failedImportsOf = (sourceFile: ts.SourceFile): FailedImports =>
      collectFailedImports(
        sourceFile,
        failedCompilerPaths,
        tsProgram,
        compilerFiles,
        resolveExtensionBase,
        fileReferencesMemo
      );

    const services = this._services;
    // The last good programs' types this pass's own removal drops: the only
    // types a kept program may register again.
    const presentBefore = new Set<TypeId>();
    for (const lastGood of this._lastGoodPrograms.values()) {
      for (const typeId of lastGood.types.defs.keys()) {
        if (services.runtime.types.get(typeId)) presentBefore.add(typeId);
      }
    }
    services.runtime.types.removeUserTypes(this._projectNamespace);
    const removedThisPass = new Set<TypeId>();
    for (const typeId of presentBefore) {
      if (!services.runtime.types.get(typeId)) removedThisPass.add(typeId);
    }

    // A dependency mount dropped since the last compile (a re-resolution that
    // removed an extension) leaves no type registrations behind: clear each
    // namespace no longer in the mount set under its own namespace key.
    const currentNamespaces = new Set(this._dependencyMounts.map((mount) => mount.namespace));
    for (const namespace of this._mountedNamespaces) {
      if (!currentNamespaces.has(namespace)) {
        services.runtime.types.removeUserTypes(namespace);
      }
    }
    this._mountedNamespaces = currentNamespaces;

    // Entries whose program did not compile this pass, eligible for their
    // last successfully compiled program.
    const lastGoodCandidates: { vfsPath: string; id: string }[] = [];

    for (const compilerPath of userRootFiles) {
      const sourceFile = tsProgram.getSourceFile(compilerPath);
      if (!sourceFile) continue;

      if (!hasDefaultExport(sourceFile)) continue;

      const vfsPath = toVfsPath(compilerPath);

      // A failed entry compiles no program this session -- its deep-import
      // rejection, its `tsErrors` entry, its constructs outside the subset, or
      // the imported-file diagnostic explains why -- but its DEFINITION still
      // contributes when it can be extracted and its declared surface types
      // resolve.
      const programBlockedDiags: CompileDiagnostic[] = [
        ...(deepImportDiags.get(compilerPath) ?? []),
        ...(subsetDiags.get(compilerPath) ?? []),
      ];
      let programBlocked = deepImportDiags.has(compilerPath) || failedCompilerPaths.has(compilerPath);
      if (!programBlocked) {
        const failedImports = failedImportsOf(sourceFile);
        if (reachesFailedFile(failedImports)) {
          programBlocked = true;
          programBlockedDiags.push(importedFileHasErrorsDiagnostic(sourceFile, failedImports));
        }
      }

      const extractionResult = extractDescriptor(sourceFile, checker);
      if (!extractionResult.descriptor) {
        const diagnostics = [...programBlockedDiags, ...extractionResult.diagnostics];
        if (diagnostics.length > 0) {
          results.set(vfsPath, { diagnostics });
        }
        continue;
      }

      const paramTypeDiags = checkParamsTypedByString(extractionResult.descriptor, services.runtime.types);
      if (paramTypeDiags.length > 0) {
        results.set(vfsPath, { diagnostics: [...programBlockedDiags, ...paramTypeDiags] });
        if (extractionResult.descriptor.id !== undefined) {
          lastGoodCandidates.push({ vfsPath, id: extractionResult.descriptor.id });
        }
        continue;
      }

      if (programBlocked) {
        const fallback = this._definitionFallback(
          sourceFile,
          extractionResult.descriptor,
          checker,
          services,
          programBlockedDiags
        );
        if (fallback.program || fallback.definition || fallback.diagnostics.length > 0) {
          results.set(vfsPath, fallback);
        }
        if (extractionResult.descriptor.id !== undefined) {
          lastGoodCandidates.push({ vfsPath, id: extractionResult.descriptor.id });
        }
        continue;
      }

      const result = this._compileEntryPoint(
        sourceFile,
        extractionResult.descriptor,
        checker,
        tsProgram,
        compilerFiles,
        services,
        vfsPath,
        sourceRewrites,
        resolveExtensionBase
      );
      if (result.program) {
        this._lastGoodPrograms.set(result.program.id, {
          program: result.program,
          types: snapshotArtifactTypes(result.program, services),
        });
        results.set(vfsPath, result);
        continue;
      }
      results.set(
        vfsPath,
        this._definitionFallback(sourceFile, extractionResult.descriptor, checker, services, result.diagnostics)
      );
      if (extractionResult.descriptor.id !== undefined) {
        lastGoodCandidates.push({ vfsPath, id: extractionResult.descriptor.id });
      }
    }

    let publishedTypes: ReadonlyMap<string, TypeId> | undefined;
    // The entry module is a compiling unit like any other: when it is failed,
    // or reaches a failed file, it publishes nothing.
    const entrySource = this._publishEntry ? tsProgram.getSourceFile(ENTRY_MODULE_COMPILER_PATH) : undefined;
    const entryFailed =
      entrySource !== undefined &&
      (deepImportDiags.has(ENTRY_MODULE_COMPILER_PATH) || failedCompilerPaths.has(ENTRY_MODULE_COMPILER_PATH));
    const entryFailedImports = entrySource !== undefined && !entryFailed ? failedImportsOf(entrySource) : undefined;
    if (entrySource !== undefined && entryFailedImports !== undefined && reachesFailedFile(entryFailedImports)) {
      const vfsPath = toVfsPath(ENTRY_MODULE_COMPILER_PATH);
      const existing = results.get(vfsPath);
      if (!existing) {
        results.set(vfsPath, { diagnostics: [importedFileHasErrorsDiagnostic(entrySource, entryFailedImports)] });
      } else if (!existing.diagnostics.some((diag) => diag.code === CompileDiagCode.ImportedFileHasErrors)) {
        existing.diagnostics.push(importedFileHasErrorsDiagnostic(entrySource, entryFailedImports));
      }
    }
    const entryPublishable =
      !entryFailed && (entryFailedImports === undefined || !reachesFailedFile(entryFailedImports));
    const publishesEntry = this._publishEntry && entryPublishable;
    // Every type this pass registers is registered before a last good program
    // takes back the types it was compiled with.
    const entryRegistration = publishesEntry
      ? registerEntryModuleDeclarations({
          tsProgram,
          checker,
          services,
          projectNamespace: this._projectNamespace,
          gatherEntryDeclarations: (entry) =>
            gatherEntryNamedDeclarations(entry, checker, tsProgram, compilerFiles, resolveExtensionBase),
        })
      : undefined;

    // Before last good programs attach: the icons of theirs are resolved.
    const structTypes = [...results.values()].flatMap((result) => result.program?.structTypes ?? []);
    this._resolveStructTileIcons([...structTypes, ...(entryRegistration?.registration.structTypes ?? [])], results);

    this._attachLastGoodPrograms(results, lastGoodCandidates, services, removedThisPass);

    reconcileSharedUserTiles(results, services, sessionContext);
    reconcileConversionPairs(results, services, sessionContext);
    reconcileStableIds(results);

    if (publishesEntry) {
      const programsByFile = new Map<string, UserAuthoredProgram>();
      for (const [path, result] of results) {
        if (result.program) programsByFile.set(path, result.program);
      }
      const publication = publishEntryModule(
        {
          tsProgram,
          checker,
          services,
          projectNamespace: this._projectNamespace,
          programsByFile,
          sessionPublishedTypeIds: sessionContext?.publishedTypeIds,
        },
        entryRegistration
      );
      for (const [path, diagnostics] of publication.diagnosticsByFile) {
        addFileDiagnostics(results, path, diagnostics);
      }
      publishedTypes = publication.publishedTypes;
    }

    return { ...this.resultIdentity(), results, tsErrors, sourceRewrites, publishedTypes };
  }

  /**
   * Resolver mapping an `@lib/<owner>/<repo>` specifier to the installed
   * extension's compiler-path base under the `.libraries/` tree. A specifier
   * in the project's own files resolves through the project's extensions list;
   * a specifier inside an installed extension's files resolves through that
   * extension's own extensions list. A specifier with fewer than two coordinate
   * segments, or
   * one naming no listed dependency, resolves to nothing (the import surfaces
   * later as an ordinary module-not-found diagnostic); a deeper path is
   * rejected separately as a deep import.
   */
  private _extensionBaseResolver(): ModuleBaseResolver {
    const ownCoordinates = new Set(this._dependencies.map((dep) => dep.coordinate));
    const mountCoordinates = new Map<string, Set<string>>();
    for (const mount of this._dependencyMounts) {
      mountCoordinates.set(mount.namespace, new Set((mount.dependencies ?? []).map((dep) => dep.coordinate)));
    }
    return (specifier, containingFile) => {
      if (!specifier.startsWith(EXTENSION_IMPORT_PREFIX)) return undefined;
      const rest = specifier.slice(EXTENSION_IMPORT_PREFIX.length);
      const { coordinate, deepPath } = splitExtensionSpecifier(rest);
      if (coordinate === undefined) return undefined;
      const owner = parseExtensionCompilerPath(containingFile);
      const coordinates = owner ? mountCoordinates.get(owner.namespace) : ownCoordinates;
      if (!coordinates?.has(coordinate)) return undefined;
      // The coordinate is the extension's namespace: its source installs under
      // the same `<owner>/<repo>` value it registers under.
      const root = extensionRoot(coordinate);
      return deepPath === undefined ? root : `${root}${deepPath}`;
    };
  }

  private _compileEntryPoint(
    sourceFile: ts.SourceFile,
    descriptor: ExtractedDescriptor,
    checker: ts.TypeChecker,
    tsProgram: ts.Program,
    compilerFiles: Map<string, string>,
    services: BrainServices,
    vfsPath: string,
    sourceRewrites: Map<string, string>,
    resolveModuleBase: ModuleBaseResolver
  ): CompileResult {
    const validationDiags = validateAst(sourceFile);
    if (validationDiags.length > 0) {
      return { diagnostics: validationDiags };
    }

    if (this._readOnlySource && descriptor.id === undefined) {
      return {
        diagnostics: [
          {
            code: CompileDiagCode.ExtensionDeclarationMissingId,
            message: `The installed extension is missing a stable id for ${descriptor.kind} "${descriptor.name}" and cannot be loaded. Update or remove the extension.`,
            severity: "error",
          },
        ],
      };
    }

    const imported = collectImports(sourceFile, checker, tsProgram, compilerFiles, resolveModuleBase);
    if (imported.diagnostics.length > 0) {
      return { diagnostics: imported.diagnostics };
    }

    const typeRefDiags = resolveDescriptorTypeRefs(descriptor, checker, sourceFile, this._projectNamespace);
    if (typeRefDiags.length > 0) {
      return { diagnostics: typeRefDiags };
    }

    const programResult = lowerProgram(
      sourceFile,
      descriptor,
      checker,
      services,
      this._projectNamespace,
      imported.functions,
      imported.variables,
      imported.importedModules,
      imported.classes,
      imported.enums,
      imported.interfaces,
      imported.typeAliases,
      imported.inlinedSystemConsts,
      imported.carriedPrivateFunctions,
      imported.structTypeDecls
    );
    if (programResult.diagnostics.some((d) => d.severity === "error")) {
      return { diagnostics: programResult.diagnostics };
    }
    const lowerWarnings = programResult.diagnostics.filter((d) => d.severity !== "error");

    const pool = new compiler.ConstantPool(services.runtime.types);
    const emittedFunctions: ReturnType<typeof emitFunction>["bytecode"][] = [];
    const functionDebugInfo: FunctionDebugInfo[] = [];
    let nextCallSiteId = 0;

    for (let funcIdx = 0; funcIdx < programResult.functions.length; funcIdx++) {
      const func = programResult.functions[funcIdx];
      checkLoweredFunction(func.ir, func.name);
      const emitResult = emitFunction(
        func.ir,
        func.numParams,
        func.numLocals,
        func.name,
        pool,
        programResult.functionTable,
        func.injectCtxTypeId,
        func.scopeMetadata,
        func.localMetadata,
        services.runtime.functions,
        nextCallSiteId,
        func.takesReceiver
      );
      if (emitResult.diagnostics.length > 0) {
        return { diagnostics: emitResult.diagnostics };
      }
      nextCallSiteId += emitResult.callSites.length;
      emittedFunctions.push(emitResult.bytecode);
      functionDebugInfo.push({
        funcIndex: funcIdx,
        name: func.name,
        spans: emitResult.spans,
        pcToSpanIndex: emitResult.pcToSpanIndex,
        scopes: emitResult.scopes,
        locals: emitResult.locals,
        callSites: emitResult.callSites,
        suspendSites: emitResult.suspendSites,
      });
    }

    if (descriptor.kind === "conversion") {
      return this._assembleConversionProgram(
        sourceFile,
        descriptor,
        checker,
        services,
        vfsPath,
        sourceRewrites,
        programResult,
        pool,
        emittedFunctions,
        functionDebugInfo,
        compilerFiles,
        lowerWarnings
      );
    }

    const surface = this._resolveSurfaceTypes(sourceFile, descriptor, checker, services);
    if ("diagnostics" in surface) {
      return { diagnostics: surface.diagnostics };
    }
    const { outputType, consumesWhenResultType, shaperSignature } = surface;
    if (shaperSignature) {
      const bodyDiags = checkShaperBodyTypes(
        descriptor.onExecuteNode,
        descriptor.execIsAsync,
        shaperSignature,
        checker,
        services,
        this._projectNamespace
      );
      if (bodyDiags.length > 0) {
        return { diagnostics: bodyDiags };
      }
    }

    const actionId = descriptor.id ?? this._generateActionId();
    const callDef = buildCallDef(this._projectNamespace, actionId, descriptor.args, descriptor.kind);

    const funcs = programResult.functions;
    for (const func of funcs) {
      if (!func.sourceFileName) {
        func.sourceFileName = sourceFile.fileName;
      }
    }

    const debugMetadata = assembleDebugMetadata(funcs, functionDebugInfo, compilerFiles);

    const actionKey = userActionKey(this._projectNamespace, descriptor.kind, actionId);
    const actionTileId = mkActionTileId(descriptor.kind, actionKey);
    if (descriptor.id === undefined) {
      const text = sourceFile.text;
      const offset = descriptor.idInsertOffset;
      sourceRewrites.set(vfsPath, `${text.slice(0, offset)}\n  id: ${JSON.stringify(actionId)},${text.slice(offset)}`);
    }

    const { iconUrl, docsMarkdown, outputs, metaDiags } = this._resolveTileMedia(sourceFile, descriptor, actionTileId);
    const label = descriptor.label ?? descriptor.name;
    const tags = descriptor.tags;

    const program: UserAuthoredProgram = {
      version: 1,
      functions: List.from(emittedFunctions),
      constantPools: pool.toPools(),
      types: pool.typeEntries(),
      variableNames: List.empty(),
      entryPoint: programResult.entryFuncId,
      key: actionKey,
      id: actionId,
      projectNamespace: this._projectNamespace,
      kind: descriptor.kind,
      name: descriptor.name,
      callDef,
      outputType,
      isAsync: descriptor.execIsAsync,
      numStateSlots: programResult.numStateSlots,
      entryFuncId: programResult.entryFuncId,
      initializerFuncId: programResult.initializerFuncId,
      activationFuncId: programResult.activationFuncId,
      deactivationFuncId: programResult.deactivationFuncId,
      revisionId: generateRevisionId(),
      artifactSystems: programResult.systems.length > 0 ? List.from(programResult.systems) : undefined,
      structTypes: programResult.structTypes.length > 0 ? programResult.structTypes : undefined,
      args: descriptor.args,
      debugMetadata,
      label,
      iconUrl,
      docsMarkdown,
      tags,
      headOnly: descriptor.headOnly,
      presenceGated: descriptor.presenceGated,
      consumesWhenResult: consumesWhenResultType,
      outputs,
      shaper: shaperSignature,
      canRepeat: descriptor.shaper?.canRepeat,
    };
    program.capabilities = reachableHostCapabilities(program, services.runtime.functions);

    return {
      diagnostics: [...lowerWarnings, ...metaDiags],
      program,
      descriptor,
      functionDebugInfo,
    };
  }

  /**
   * Resolve a tile descriptor's declared surface types against the live
   * registry: the type the action returns (a sensor's return type, or what a
   * shaper produces), the WHEN-result type, and a shaper's signature. Returns
   * the resolved pieces, or the diagnostics of the first unresolvable member, a
   * param whose type is not registered included.
   */
  private _resolveSurfaceTypes(
    sourceFile: ts.SourceFile,
    descriptor: ExtractedDescriptor,
    checker: ts.TypeChecker,
    services: BrainServices
  ):
    | { diagnostics: CompileDiagnostic[] }
    | {
        outputType?: TypeId;
        consumesWhenResultType?: TypeId;
        shaperSignature?: ShaperSignature;
      } {
    const paramDiags = checkParamTypes(descriptor.args, services.runtime.types);
    if (paramDiags.length > 0) {
      return { diagnostics: paramDiags };
    }
    // Of a sensor, or of a shaper, whose own unresolved names `_resolveShaperSignature` reports.
    const output = tileOutputType(descriptor, sourceFile, checker, services.runtime.types, this._projectNamespace);
    const outputType = output && "name" in output ? output.typeId : undefined;
    if (output && !outputType && !descriptor.shaper) {
      return {
        diagnostics: [
          {
            code: CompileDiagCode.UnknownOutputType,
            message: `Sensor return type "${descriptor.returnType}" does not resolve to a registered type.`,
            severity: "error",
          },
        ],
      };
    }

    const qualifiedConsumesWhenResult = descriptor.consumesWhenResult
      ? qualifyDescriptorType(descriptor.consumesWhenResult, sourceFile, services.runtime.types, this._projectNamespace)
      : undefined;
    const consumesWhenResultType = qualifiedConsumesWhenResult
      ? services.runtime.types.resolveByName(qualifiedConsumesWhenResult)
      : undefined;
    if (qualifiedConsumesWhenResult && !consumesWhenResultType) {
      return {
        diagnostics: [
          {
            code: CompileDiagCode.UnresolvedTypeReference,
            message: `\`consumesWhenResult\` reference "${descriptor.consumesWhenResult}" does not name a known type.`,
            severity: "error",
          },
        ],
      };
    }
    if (consumesWhenResultType === CoreTypeIds.Any) {
      return {
        diagnostics: [
          {
            code: CompileDiagCode.ConsumesWhenResultIsAny,
            message:
              "`consumesWhenResult` must name the concrete WHEN-result type this tile requires; `any` matches no WHEN result, so the tile would never be offered -- name the specific type, or remove `consumesWhenResult` to keep the tile always available.",
            severity: "error",
          },
        ],
      };
    }

    if (descriptor.shaper) {
      const resolved = this._resolveShaperSignature(sourceFile, descriptor.shaper, outputType, services);
      if ("diagnostics" in resolved) {
        return resolved;
      }
      return {
        outputType: shaperOutputType(resolved.signature),
        consumesWhenResultType,
        shaperSignature: resolved.signature,
      };
    }

    return { outputType, consumesWhenResultType };
  }

  /**
   * The signature a shaper's `input` and `output` declare: neither is bit to
   * bit, `output` alone bit to value, both value to value. Returns a
   * diagnostic for each member whose type does not resolve, or names a type
   * no `onSignal` can read or return. `outputTypeId` is the {@link tileOutputType}
   * of the shaper.
   */
  private _resolveShaperSignature(
    sourceFile: ts.SourceFile,
    parts: ExtractedShaperParts,
    outputTypeId: TypeId | undefined,
    services: BrainServices
  ): { diagnostics: CompileDiagnostic[] } | { signature: ShaperSignature } {
    const types = services.runtime.types;
    const diagnostics: CompileDiagnostic[] = [];
    const checkMember = (typeName: string, typeId: TypeId | undefined, member: string): void => {
      if (typeId === undefined) {
        diagnostics.push({
          code: CompileDiagCode.UnresolvedTypeReference,
          message: `\`${member}\` reference "${typeName}" does not name a known type.`,
          severity: "error",
        });
      } else if (isUnshapeableType(typeId, types)) {
        diagnostics.push({
          code: CompileDiagCode.ShaperTypeUnusable,
          message: `\`${member}\` names "${typeName}", a type no \`onSignal\` can ${member === "input" ? "read" : "return"}. Name a concrete type, such as \`NumberType\`.`,
          severity: "error",
        });
      }
    };
    let inputType: TypeId | undefined;
    if (parts.inputType !== undefined) {
      inputType = types.resolveByName(
        qualifyDescriptorType(parts.inputType, sourceFile, types, this._projectNamespace)
      );
      checkMember(parts.inputType, inputType, "input");
    }
    if (parts.outputType !== undefined) checkMember(parts.outputType, outputTypeId, "output");
    if (diagnostics.length > 0) {
      return { diagnostics };
    }
    if (outputTypeId === undefined) {
      return { signature: { reads: "bit", produces: "bit" } };
    }
    if (inputType === undefined) {
      return { signature: { reads: "bit", produces: "value", outputType: outputTypeId } };
    }
    return { signature: { reads: "value", inputType, produces: "value", outputType: outputTypeId } };
  }

  /**
   * The URL the icon file `icon` names serves from, its path relative to the
   * file at `fileName`, a path within the project or mounted dependency
   * `namespace`. Undefined when the file does not exist, which adds a warning
   * at `span` to `diagnostics`.
   */
  private _resolveIconUrl(
    namespace: string,
    fileName: string,
    icon: string,
    span: SourceSpan | undefined,
    diagnostics: CompileDiagnostic[]
  ): string | undefined {
    const vfsIcon = toVfsPath(resolveRelativePath(fileName, icon));
    if (namespace === this._projectNamespace) {
      if (hasFile(this._files, vfsIcon)) return `/vfs/${this._assetVfsPath(vfsIcon)}`;
    } else {
      const mount = this._dependencyMounts.find((candidate) => candidate.namespace === namespace);
      if (mount && hasFile(mount.files, vfsIcon)) return `/vfs/${extensionWorkspacePath(namespace, vfsIcon)}`;
    }
    diagnostics.push({
      code: CompileDiagCode.MetadataFileNotFound,
      message: `Icon file not found: "${icon}"`,
      severity: "warning",
      ...span,
    });
    return undefined;
  }

  /**
   * Fill `iconUrl` on each accessor and variable tile of `structTypes` that
   * declares an icon. A missing file of this project adds a warning to the
   * result of the file that declares the struct, once for each struct however
   * often `structTypes` holds it; the compile of a dependency reports the
   * dependency's own.
   */
  private _resolveStructTileIcons(
    structTypes: readonly ArtifactStructTypeInfo[],
    results: Map<string, CompileResult>
  ): void {
    const reported = new Set<string>();
    for (const { identity, fields, variableDisplay } of structTypes) {
      const { namespace, fileName } = parseDeclarationIdentity(identity);
      const missing: CompileDiagnostic[] = [];
      for (const tile of [...fields, variableDisplay]) {
        if (tile?.icon) {
          tile.iconUrl = this._resolveIconUrl(namespace, fileName, tile.icon, tile.iconSpan, missing);
        }
      }
      if (missing.length > 0 && namespace === this._projectNamespace && !reported.has(identity)) {
        reported.add(identity);
        addFileDiagnostics(results, toVfsPath(fileName), missing);
      }
    }
  }

  /**
   * Resolve the icon and docs references of a descriptor to served metadata,
   * with a warning for each missing file. Returns the tile's own, and the
   * outputs with their docs resolved; fills `iconUrl` on each modifier,
   * parameter and output of `descriptor` that declares an icon.
   */
  private _resolveTileMedia(
    sourceFile: ts.SourceFile,
    descriptor: ExtractedDescriptor,
    actionTileId: string
  ): { iconUrl?: string; docsMarkdown?: string; outputs?: ExtractedOutput[]; metaDiags: CompileDiagnostic[] } {
    const metaDiags: CompileDiagnostic[] = [];
    let iconUrl: string | undefined;
    let docsMarkdown: string | undefined;
    const resolveIcon = (icon: string, span: SourceSpan | undefined): string | undefined =>
      this._resolveIconUrl(this._projectNamespace, sourceFile.fileName, icon, span, metaDiags);

    if (descriptor.icon) {
      iconUrl = resolveIcon(descriptor.icon, descriptor.iconSpan);
    }

    const { args } = descriptor;
    for (const part of [...collectModifiers(args), ...collectParams(args), ...(descriptor.outputs ?? [])]) {
      if (part.icon) {
        part.iconUrl = resolveIcon(part.icon, part.iconSpan);
      }
    }

    const outputs = descriptor.outputs?.map((output) =>
      output.docs === undefined ? output : { ...output, docs: this._ownDocsTileIds(output.docs) }
    );

    if (descriptor.docs) {
      const resolvedDocs = resolveRelativePath(sourceFile.fileName, descriptor.docs);
      const vfsDocs = toVfsPath(resolvedDocs);
      const docsContent = this._getProjectFile(vfsDocs);
      if (docsContent !== undefined) {
        docsMarkdown = this._ownDocsTileIds(docsContent).split(DOCS_TILE_ID_PLACEHOLDER).join(actionTileId);
      } else {
        metaDiags.push({
          code: CompileDiagCode.MetadataFileNotFound,
          message: `Docs file not found: "${descriptor.docs}"`,
          severity: "warning",
          ...descriptor.docsSpan,
        });
      }
    }

    return { iconUrl, docsMarkdown, outputs, metaDiags };
  }

  /** `markdown` with the tile ids under the project's published namespace turned into the ids this compile gives the tiles. */
  private _ownDocsTileIds(markdown: string): string {
    const published = this._publishedNamespace;
    return published === undefined || published === this._projectNamespace
      ? markdown
      : renamespaceDocsTileIds(markdown, published, this._projectNamespace);
  }

  /**
   * Contribution for an entry file whose program did not compile this pass:
   * the tile's surface definition when the descriptor's declared types
   * resolve, otherwise nothing -- the file's diagnostics stand and saved
   * instances placeholder.
   */
  private _definitionFallback(
    sourceFile: ts.SourceFile,
    descriptor: ExtractedDescriptor,
    checker: ts.TypeChecker,
    services: BrainServices,
    diagnostics: CompileDiagnostic[]
  ): CompileResult {
    if (descriptor.kind === "conversion" || descriptor.id === undefined) {
      return { diagnostics };
    }

    const typeRefDiags = resolveDescriptorTypeRefs(descriptor, checker, sourceFile, this._projectNamespace);
    if (typeRefDiags.length > 0) {
      return { diagnostics: [...diagnostics, ...typeRefDiags] };
    }

    const surface = this._resolveSurfaceTypes(sourceFile, descriptor, checker, services);
    if ("diagnostics" in surface) {
      return { diagnostics: [...diagnostics, ...surface.diagnostics] };
    }

    const actionId = descriptor.id;
    const actionKey = userActionKey(this._projectNamespace, descriptor.kind, actionId);
    const actionTileId = mkActionTileId(descriptor.kind, actionKey);
    const media = this._resolveTileMedia(sourceFile, descriptor, actionTileId);

    const definition: UserTileDefinition = {
      id: actionId,
      projectNamespace: this._projectNamespace,
      key: actionKey,
      kind: descriptor.kind,
      name: descriptor.name,
      callDef: buildCallDef(this._projectNamespace, actionId, descriptor.args, descriptor.kind),
      isAsync: descriptor.execIsAsync,
      outputType: surface.outputType,
      consumesWhenResult: surface.consumesWhenResultType,
      args: descriptor.args,
      outputs: media.outputs,
      label: descriptor.label ?? descriptor.name,
      iconUrl: media.iconUrl,
      docsMarkdown: media.docsMarkdown,
      tags: descriptor.tags,
      headOnly: descriptor.headOnly,
      presenceGated: descriptor.presenceGated,
      shaper: surface.shaperSignature,
      canRepeat: descriptor.shaper?.canRepeat,
      revisionId: generateRevisionId(),
    };

    return { diagnostics: [...diagnostics, ...media.metaDiags], definition, descriptor };
  }

  /**
   * Attach each failed entry's last successfully compiled program: the entry
   * keeps executing its last-good program while the file is broken. An entry
   * is eligible only when no OTHER entry of this compile claims the same
   * stable id (a duplicate id must never adopt another declaration's program),
   * its referenced types resolve once the types `removedThisPass` holds are
   * registered again from its snapshot (see {@link restoreArtifactTypes}), and
   * every enum it was compiled with still has its members (see
   * {@link enumsKeepTheirMembers}). The attached program supersedes the
   * entry's surface definition.
   */
  private _attachLastGoodPrograms(
    results: Map<string, CompileResult>,
    candidates: readonly { vfsPath: string; id: string }[],
    services: BrainServices,
    removedThisPass: ReadonlySet<TypeId>
  ): void {
    for (const candidate of candidates) {
      const kept = this._lastGoodPrograms.get(candidate.id);
      if (!kept) continue;
      const lastGood = kept.program;

      let claimedElsewhere = false;
      for (const [path, result] of results) {
        if (path === candidate.vfsPath) continue;
        const surface = result.program ?? result.definition;
        if (surface?.id === candidate.id) {
          claimedElsewhere = true;
          break;
        }
      }
      if (claimedElsewhere) continue;

      restoreArtifactTypes(lastGood, kept.types, services, removedThisPass);
      if (!artifactTypesResolvable(lastGood, services)) continue;
      if (!enumsKeepTheirMembers(kept.types, services)) continue;

      const entry = results.get(candidate.vfsPath);
      if (entry) {
        entry.program = lastGood;
        entry.lastGood = true;
        entry.definition = undefined;
      } else {
        results.set(candidate.vfsPath, { diagnostics: [], program: lastGood, lastGood: true });
      }
    }
  }

  /**
   * Assemble the {@link UserAuthoredProgram} for a compiled `Conversion({...})`
   * declaration: resolve `from`/`to` to registered types, mint the stable id
   * when absent, and attach the conversion registry metadata. Conversions
   * surface no tiles, so no tile surface metadata is produced.
   */
  private _assembleConversionProgram(
    sourceFile: ts.SourceFile,
    descriptor: ExtractedDescriptor,
    checker: ts.TypeChecker,
    services: BrainServices,
    vfsPath: string,
    sourceRewrites: Map<string, string>,
    programResult: ProgramLoweringResult,
    pool: InstanceType<typeof compiler.ConstantPool>,
    emittedFunctions: ReturnType<typeof emitFunction>["bytecode"][],
    functionDebugInfo: FunctionDebugInfo[],
    compilerFiles: Map<string, string>,
    lowerWarnings: CompileDiagnostic[]
  ): CompileResult {
    const conversionParts = descriptor.conversion!;
    const diags: CompileDiagnostic[] = [];

    const { types } = services.runtime;
    const checkConversionType = (
      resolved: NamedType,
      node: ts.Expression,
      member: string
    ): { name: string; typeId: TypeId } | undefined => {
      if ("error" in resolved) {
        diags.push({
          code: CompileDiagCode.ConversionTypeUnresolved,
          message: `Conversion \`${member}\` ${resolved.error}.`,
          severity: "error",
          ...spanOfNode(sourceFile, node),
        });
        return undefined;
      }
      const { name, typeId } = resolved;
      if (typeId === undefined) {
        diags.push({
          code: CompileDiagCode.ConversionTypeUnresolved,
          message: `Conversion \`${member}\` type "${name}" does not resolve to a registered type.`,
          severity: "error",
          ...spanOfNode(sourceFile, node),
        });
        return undefined;
      }
      return { name, typeId };
    };

    const { fromNode, toNode } = conversionParts;
    const from = resolveNamedType(fromNode, checker, types, this._projectNamespace);
    const to = tileOutputType(descriptor, sourceFile, checker, types, this._projectNamespace)!;
    const fromType = checkConversionType(from, fromNode, "from");
    const toType = checkConversionType(to, toNode, "to");
    if (!fromType || !toType) {
      return { diagnostics: [...lowerWarnings, ...diags] };
    }
    if (fromType.typeId === toType.typeId) {
      diags.push({
        code: CompileDiagCode.ConversionSameType,
        message: `Conversion \`from\` and \`to\` both name "${fromType.name}"; a conversion must change the value's type.`,
        severity: "error",
        ...spanOfNode(sourceFile, conversionParts.toNode),
      });
      return { diagnostics: [...lowerWarnings, ...diags] };
    }

    const actionId = descriptor.id ?? this._generateActionId();
    if (descriptor.id === undefined) {
      const text = sourceFile.text;
      const offset = descriptor.idInsertOffset;
      sourceRewrites.set(vfsPath, `${text.slice(0, offset)}\n  id: ${JSON.stringify(actionId)},${text.slice(offset)}`);
    }

    const args: ExtractedArgSpec[] = [{ kind: "param", name: "value", type: fromType.name, anonymous: true }];
    const callDef = buildCallDef(this._projectNamespace, actionId, args, "conversion");

    const funcs = programResult.functions;
    for (const func of funcs) {
      if (!func.sourceFileName) {
        func.sourceFileName = sourceFile.fileName;
      }
    }
    const debugMetadata = assembleDebugMetadata(funcs, functionDebugInfo, compilerFiles);

    const program: UserAuthoredProgram = {
      version: 1,
      functions: List.from(emittedFunctions),
      constantPools: pool.toPools(),
      types: pool.typeEntries(),
      variableNames: List.empty(),
      entryPoint: programResult.entryFuncId,
      key: userActionKey(this._projectNamespace, "conversion", actionId),
      id: actionId,
      projectNamespace: this._projectNamespace,
      kind: "conversion",
      name: `${fromType.name} to ${toType.name}`,
      callDef,
      outputType: toType.typeId,
      isAsync: false,
      numStateSlots: programResult.numStateSlots,
      entryFuncId: programResult.entryFuncId,
      initializerFuncId: programResult.initializerFuncId,
      activationFuncId: programResult.activationFuncId,
      deactivationFuncId: programResult.deactivationFuncId,
      revisionId: generateRevisionId(),
      artifactSystems: programResult.systems.length > 0 ? List.from(programResult.systems) : undefined,
      structTypes: programResult.structTypes.length > 0 ? programResult.structTypes : undefined,
      args,
      debugMetadata,
      conversion: { fromType: fromType.typeId, toType: toType.typeId, cost: conversionParts.cost },
    };

    return { diagnostics: [...lowerWarnings], program, descriptor, functionDebugInfo };
  }
}

/** Add `diagnostics` to the result of the file at `path`, which gets a result of them alone when it has none. */
function addFileDiagnostics(
  results: Map<string, CompileResult>,
  path: string,
  diagnostics: readonly CompileDiagnostic[]
): void {
  const existing = results.get(path);
  if (existing) {
    existing.diagnostics.push(...diagnostics);
  } else {
    results.set(path, { diagnostics: [...diagnostics] });
  }
}

/** The span fields of a {@link CompileDiagnostic}. */
type DiagnosticSpan = Pick<CompileDiagnostic, "line" | "column" | "endLine" | "endColumn">;

/** 1-based source span of `node` in `sourceFile`, in {@link CompileDiagnostic} fields. */
function spanOfNode(sourceFile: ts.SourceFile, node: ts.Node): DiagnosticSpan {
  return spanOfRange(sourceFile, { pos: node.getStart(sourceFile), end: node.getEnd() });
}

/** 1-based source span of the text of `sourceFile` from `range.pos` to `range.end`. */
function spanOfRange(sourceFile: ts.SourceFile, range: ts.TextRange): DiagnosticSpan {
  const start = sourceFile.getLineAndCharacterOfPosition(range.pos);
  const end = sourceFile.getLineAndCharacterOfPosition(range.end);
  return {
    line: start.line + 1,
    column: start.character + 1,
    endLine: end.line + 1,
    endColumn: end.character + 1,
  };
}

/**
 * Reject `@lib/<owner>/<repo>/...` specifiers in the project's own files: only
 * an extension's entry surface (`@lib/<owner>/<repo>`) is importable. Returns
 * the diagnostics keyed by the importing file's compiler path.
 */
function scanExtensionDeepImports(
  tsProgram: ts.Program,
  userRootFiles: readonly string[]
): Map<string, CompileDiagnostic[]> {
  const byFile = new Map<string, CompileDiagnostic[]>();
  for (const compilerPath of userRootFiles) {
    const sourceFile = tsProgram.getSourceFile(compilerPath);
    if (!sourceFile) continue;
    for (const stmt of sourceFile.statements) {
      if (!ts.isImportDeclaration(stmt) && !ts.isExportDeclaration(stmt)) continue;
      const specifierNode = stmt.moduleSpecifier;
      if (!specifierNode || !ts.isStringLiteral(specifierNode)) continue;
      const specifier = specifierNode.text;
      if (!specifier.startsWith(EXTENSION_IMPORT_PREFIX)) continue;
      const rest = specifier.slice(EXTENSION_IMPORT_PREFIX.length);
      const { coordinate, deepPath } = splitExtensionSpecifier(rest);
      if (coordinate === undefined || deepPath === undefined) continue;
      let diags = byFile.get(compilerPath);
      if (!diags) {
        diags = [];
        byFile.set(compilerPath, diags);
      }
      diags.push({
        code: CompileDiagCode.ExtensionDeepImport,
        message: `"${specifier}" imports a module inside an extension. Import the extension's published surface from "@lib/${coordinate}".`,
        severity: "error",
        ...spanOfNode(sourceFile, specifierNode),
      });
    }
  }
  return byFile;
}

/** A file another file names, and the place that names it. */
interface FileReference {
  file: ts.SourceFile;
  /** The module specifier, the type written `import("...")`, or the path of a `/// <reference path>` line. */
  range: ts.TextRange;
}

/**
 * The files `file` names, in source order: by a `/// <reference path>` line, an
 * `import` statement (`import x = require("...")` included), an
 * `export ... from` statement, a type written `import("...")`, or a call
 * `import("...")`.
 */
function fileReferencesOf(
  file: ts.SourceFile,
  tsProgram: ts.Program,
  compilerFiles: Map<string, string>,
  resolveModuleBase: ModuleBaseResolver
): FileReference[] {
  const references: FileReference[] = [];
  const directory = file.fileName.substring(0, file.fileName.lastIndexOf("/"));
  for (const { fileName, pos, end } of file.referencedFiles) {
    const named = tsProgram.getSourceFile(resolvePath(directory, fileName));
    if (named) references.push({ file: named, range: { pos, end } });
  }
  const visit = (node: ts.Node): void => {
    const specifier = moduleSpecifierOf(node);
    if (specifier) {
      const named = resolveModuleSpecifier(specifier.text, file, tsProgram, compilerFiles, resolveModuleBase);
      const place = ts.isImportTypeNode(node) ? node : specifier;
      if (named) references.push({ file: named, range: { pos: place.getStart(file), end: place.getEnd() } });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return references;
}

/** The specifier of the module that `node`, a statement, a type or a call, names; undefined where it names none. */
function moduleSpecifierOf(node: ts.Node): ts.StringLiteral | undefined {
  let specifier: ts.Node | undefined;
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
    specifier = node.moduleSpecifier;
  } else if (ts.isExternalModuleReference(node)) {
    specifier = node.expression;
  } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
    specifier = node.argument.literal;
  } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
    specifier = node.arguments[0];
  }
  return specifier && ts.isStringLiteral(specifier) ? specifier : undefined;
}

/**
 * Whether every file of the program sees declarations of `file` without naming
 * it: `file` is no module, or holds a `declare global` block, a
 * `declare module "..."` block or `export as namespace`.
 */
function declaresForEveryFile(file: ts.SourceFile): boolean {
  return (
    !ts.isExternalModule(file) ||
    file.statements.some(
      (stmt) =>
        ts.isNamespaceExportDeclaration(stmt) ||
        (ts.isModuleDeclaration(stmt) &&
          (ts.isStringLiteral(stmt.name) || (stmt.flags & ts.NodeFlags.GlobalAugmentation) !== 0))
    )
  );
}

/** The failed files a compiling unit reaches, as workspace paths, sorted. */
interface FailedImports {
  /** Those it reaches through a file it names itself. */
  imported: readonly string[];
  /** Those it reaches only through the files that declare for every file. */
  global: readonly string[];
  /** The first place of the unit, in source order, that names a file through which it reaches a failed file. */
  anchor?: ts.TextRange;
}

/**
 * Collect every file of `failedCompilerPaths` that `sourceFile` reaches, at any
 * depth: through the files it names (`fileReferencesOf`), and through each file
 * of the program whose declarations every file sees (`declaresForEveryFile`).
 * `referencesMemo` caches the files each visited file names across the units of
 * one compile.
 */
function collectFailedImports(
  sourceFile: ts.SourceFile,
  failedCompilerPaths: ReadonlySet<string>,
  tsProgram: ts.Program,
  compilerFiles: Map<string, string>,
  resolveModuleBase: ModuleBaseResolver,
  referencesMemo: Map<string, readonly FileReference[]>
): FailedImports {
  if (failedCompilerPaths.size === 0) return { imported: [], global: [] };

  const referencesOf = (file: ts.SourceFile): readonly FileReference[] => {
    let references = referencesMemo.get(file.fileName);
    if (!references) {
      references = fileReferencesOf(file, tsProgram, compilerFiles, resolveModuleBase);
      referencesMemo.set(file.fileName, references);
    }
    return references;
  };

  const visited = new Set<string>([sourceFile.fileName]);
  const visit = (file: ts.SourceFile, failed: string[]): void => {
    if (visited.has(file.fileName)) return;
    visited.add(file.fileName);
    if (failedCompilerPaths.has(file.fileName)) failed.push(toVfsPath(file.fileName));
    for (const reference of referencesOf(file)) visit(reference.file, failed);
  };

  const imported: string[] = [];
  let anchor: ts.TextRange | undefined;
  for (const { file, range } of referencesOf(sourceFile)) {
    visit(file, imported);
    if (imported.length > 0) anchor ??= range;
  }

  const global: string[] = [];
  for (const file of tsProgram.getSourceFiles()) {
    if (declaresForEveryFile(file)) visit(file, global);
  }

  return { imported: imported.sort(), global: global.sort(), anchor };
}

/** True when a compiling unit reaches a failed file, which withholds its program. */
function reachesFailedFile(failedImports: FailedImports): boolean {
  return failedImports.imported.length > 0 || failedImports.global.length > 0;
}

/**
 * The types a compiled artifact references: by type id, its type-table
 * entries, declared struct types and their fields, surface types, a shaper's
 * input type and its conversion pair; by registry name, its parameter and
 * output types.
 */
function artifactTypeReferences(program: UserAuthoredProgram): { typeIds: TypeId[]; typeNames: string[] } {
  const typeIds: TypeId[] = [];
  program.types?.forEach((entry) => {
    typeIds.push(entry.typeId);
  });
  for (const structType of program.structTypes ?? []) {
    typeIds.push(structType.typeId);
    for (const field of structType.fields) typeIds.push(field.typeId);
  }
  if (program.outputType !== undefined) typeIds.push(program.outputType);
  if (program.shaper?.reads === "value" && program.shaper.inputType !== undefined) {
    typeIds.push(program.shaper.inputType);
  }
  if (program.consumesWhenResult !== undefined) typeIds.push(program.consumesWhenResult);
  if (program.conversion) typeIds.push(program.conversion.fromType, program.conversion.toType);
  const typeNames = collectParams(program.args).map((param) => param.type);
  for (const output of program.outputs ?? []) {
    if (output.type !== undefined) typeNames.push(output.type);
  }
  return { typeIds, typeNames };
}

/** True when every type a compiled artifact references (see {@link artifactTypeReferences}) resolves in the live registry. */
function artifactTypesResolvable(program: UserAuthoredProgram, services: BrainServices): boolean {
  const types = services.runtime.types;
  const { typeIds, typeNames } = artifactTypeReferences(program);
  return (
    typeIds.every((typeId) => types.get(typeId) !== undefined) &&
    typeNames.every((name) => types.resolveByName(name) !== undefined)
  );
}

/** The definitions of the types a program references, taken from the registry it compiled against. */
interface TypeSnapshot {
  /** Each referenced type's definition, and each definition's referenced types', by type id. */
  defs: Map<TypeId, TypeDef>;
  /** The type id each registry name the program references resolved to. */
  idsByName: Map<string, TypeId>;
}

/** Ids of the types `def` refers to: field, method, nullable base, element, key, value, member, parameter and return types. */
function typeDefReferences(def: TypeDef): TypeId[] {
  const refs: TypeId[] = [];
  if (def.nullable) {
    refs.push((def as NullableTypeDef).baseTypeId);
    return refs;
  }
  switch (def.coreType) {
    case NativeType.Struct: {
      const struct = def as StructTypeDef;
      struct.fields.forEach((field) => {
        refs.push(field.typeId);
      });
      struct.methods?.forEach((method) => {
        method.params.forEach((param) => {
          refs.push(param.typeId);
        });
        refs.push(method.returnTypeId);
      });
      break;
    }
    case NativeType.List:
      refs.push((def as ListTypeDef).elementTypeId);
      break;
    case NativeType.Map:
      refs.push((def as MapTypeDef).keyTypeId, (def as MapTypeDef).valueTypeId);
      break;
    case NativeType.Union:
      (def as UnionTypeDef).memberTypeIds.forEach((member) => {
        refs.push(member);
      });
      break;
    case NativeType.Function:
      if ("paramTypeIds" in def) {
        (def as FunctionTypeDef).paramTypeIds.forEach((param) => {
          refs.push(param);
        });
        refs.push((def as FunctionTypeDef).returnTypeId);
      }
      break;
  }
  return refs;
}

/**
 * Snapshot the definitions of every type `program` references, and of every
 * type those definitions refer to, from the registry it just compiled
 * against.
 */
function snapshotArtifactTypes(program: UserAuthoredProgram, services: BrainServices): TypeSnapshot {
  const types = services.runtime.types;
  const snapshot: TypeSnapshot = { defs: new Map(), idsByName: new Map() };
  const visit = (typeId: TypeId): void => {
    if (snapshot.defs.has(typeId)) return;
    const def = types.get(typeId);
    if (!def) return;
    snapshot.defs.set(typeId, def);
    for (const ref of typeDefReferences(def)) visit(ref);
  };
  const { typeIds, typeNames } = artifactTypeReferences(program);
  for (const typeId of typeIds) visit(typeId);
  for (const name of typeNames) {
    const typeId = types.resolveByName(name);
    if (typeId === undefined) continue;
    snapshot.idsByName.set(name, typeId);
    visit(typeId);
  }
  return snapshot;
}

/**
 * Register again each type `program` references that is absent from the
 * registry, with its definition in `snapshot`: an enum with its symbols, a
 * declared struct with its fields and methods, a derived struct as derived,
 * a nullable form over its base. A type present is left as it is. Registers
 * nothing unless every absent type the program reaches is a struct or enum
 * of the snapshot that `removedThisPass` holds.
 */
function restoreArtifactTypes(
  program: UserAuthoredProgram,
  snapshot: TypeSnapshot,
  services: BrainServices,
  removedThisPass: ReadonlySet<TypeId>
): void {
  const types = services.runtime.types;
  const { typeIds, typeNames } = artifactTypeReferences(program);
  const roots = [...typeIds];
  for (const name of typeNames) {
    const typeId = types.resolveByName(name) ?? snapshot.idsByName.get(name);
    if (typeId === undefined) return;
    roots.push(typeId);
  }

  const absent = new Map<TypeId, TypeDef>();
  const seen = new Set<TypeId>();
  const reachable = (typeId: TypeId): boolean => {
    if (seen.has(typeId)) return true;
    seen.add(typeId);
    const live = types.get(typeId);
    const def = live ?? snapshot.defs.get(typeId);
    if (!def) return false;
    if (!live) {
      if (def.coreType !== NativeType.Struct && def.coreType !== NativeType.Enum) return false;
      if (!removedThisPass.has(typeId)) return false;
      absent.set(typeId, def);
    }
    return typeDefReferences(def).every(reachable);
  };
  if (!roots.every(reachable) || absent.size === 0) return;

  const restore = (typeId: TypeId): void => {
    if (types.get(typeId)) return;
    const def = absent.get(typeId);
    if (!def) return;
    if (def.nullable) {
      const baseTypeId = (def as NullableTypeDef).baseTypeId;
      restore(baseTypeId);
      types.addNullableType(baseTypeId);
      return;
    }
    if (def.coreType === NativeType.Enum) {
      const enumDef = def as EnumTypeDef;
      types.withOwner("dynamic", () =>
        types.addEnumType(enumDef.name, { symbols: enumDef.symbols, defaultKey: enumDef.defaultKey })
      );
      return;
    }
    const struct = def as StructTypeDef;
    const shape = (): StructTypeShape => {
      for (const ref of typeDefReferences(struct)) restore(ref);
      return { fields: struct.fields, methods: struct.methods };
    };
    if (struct.autoInstantiated) {
      types.getOrCreateStructType(struct.name, shape);
    } else {
      types.finalizeStructType(types.reserveStructType(struct.name), shape());
    }
  };
  for (const typeId of absent.keys()) restore(typeId);
}

/**
 * Whether every enum of `snapshot` is registered with each member it was
 * compiled with, under the same value. A member added since keeps it true.
 */
function enumsKeepTheirMembers(snapshot: TypeSnapshot, services: BrainServices): boolean {
  for (const [typeId, def] of snapshot.defs) {
    if (def.coreType !== NativeType.Enum || def.nullable) continue;
    const live = services.runtime.types.get(typeId);
    if (!live || live.coreType !== NativeType.Enum) return false;
    const liveSymbols = (live as EnumTypeDef).symbols;
    const kept = (def as EnumTypeDef).symbols.toArray().every((symbol) => {
      const match = liveSymbols.find((candidate) => candidate.key === symbol.key);
      return match !== undefined && match.value === symbol.value;
    });
    if (!kept) return false;
  }
  return true;
}

/**
 * Diagnostic for a compiling unit withheld because it reaches a failed file, at
 * the first place of the unit that names a file it reaches one through. It has
 * no position when the unit reaches failed files through global declarations only.
 */
function importedFileHasErrorsDiagnostic(sourceFile: ts.SourceFile, failedImports: FailedImports): CompileDiagnostic {
  const { imported, global, anchor } = failedImports;
  const listed = (paths: readonly string[]): string =>
    `${paths.map((path) => `"${path}"`).join(", ")}, which ${paths.length > 1 ? "have" : "has"} compile errors.`;
  const sentences: string[] = [];
  if (imported.length > 0) {
    sentences.push(`This file imports, directly or through another file, ${listed(imported)}`);
  }
  if (global.length > 0) {
    sentences.push(
      "Every file of the project sees the declarations of a file with no top-level import or export, and those a file makes with `declare global`, `declare module` or `export as namespace`.",
      `Such declarations come from or use ${listed(global)}`
    );
  }
  const plural = imported.length + global.length > 1;
  sentences.push(`Fix ${plural ? "those files" : "that file"} to compile this one.`);
  return {
    code: CompileDiagCode.ImportedFileHasErrors,
    message: sentences.join(" "),
    severity: "error",
    ...(anchor ? spanOfRange(sourceFile, anchor) : {}),
  };
}

/**
 * Gather the name-keyed declarations publication registers for an entry
 * module: the entry's own top-level declarations plus the exported
 * declarations of every module reachable from it, matching what a tile
 * compile rooted at the same file would register.
 */
function gatherEntryNamedDeclarations(
  entryFile: ts.SourceFile,
  checker: ts.TypeChecker,
  tsProgram: ts.Program,
  compilerFiles: Map<string, string>,
  resolveModuleBase: ModuleBaseResolver
): GatheredNamedDeclarations {
  const imported = collectImports(entryFile, checker, tsProgram, compilerFiles, resolveModuleBase);
  const gathered: GatheredNamedDeclarations = {
    structTypes: [...imported.structTypeDecls],
    enums: [...imported.enums],
    classes: [...imported.classes],
    interfaces: [...imported.interfaces],
    typeAliases: [...imported.typeAliases],
    systemConfigs: [],
  };
  for (const iv of imported.variables) {
    const config = systemConfigObject(iv.declaration.initializer);
    if (config) gathered.systemConfigs.push(config);
  }
  for (const stmt of entryFile.statements) {
    if (ts.isEnumDeclaration(stmt)) {
      gathered.enums.push({ node: stmt, name: stmt.name.text, sourceFile: entryFile });
    } else if (ts.isClassDeclaration(stmt) && stmt.name) {
      gathered.classes.push({ node: stmt, name: stmt.name.text, sourceFile: entryFile });
    } else if (ts.isInterfaceDeclaration(stmt)) {
      gathered.interfaces.push({ node: stmt, name: stmt.name.text, sourceFile: entryFile });
    } else if (ts.isTypeAliasDeclaration(stmt)) {
      gathered.typeAliases.push({ node: stmt, name: stmt.name.text, sourceFile: entryFile });
    } else if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
        if (structTypeCallExpression(decl.initializer)) {
          gathered.structTypes.push({ nameNode: decl.name, initializer: decl.initializer });
          continue;
        }
        const config = systemConfigObject(decl.initializer);
        if (config) gathered.systemConfigs.push(config);
      }
    }
  }
  return gathered;
}

/**
 * A shared `parameter.` declaration visible to the shared-tile reconcile: its
 * resolved type and the action key of the program that declared it.
 */
export interface SharedParameterDeclaration {
  readonly typeId: TypeId;
  readonly typeName: string;
  readonly declaredBy: string;
}

/**
 * Shared-tile declarations already made by other roots of a multi-root
 * compilation session. The cross-program reconcile consults these so shared
 * `modifier.` / `parameter.` ids and conversion `(from, to)` pairs unify
 * across roots and disagreements diagnose in the later root.
 */
export interface SharedTileSessionContext {
  /** The shared `modifier.` ids declared with a label, which a bare reference may name. */
  readonly declaredModifiers: ReadonlySet<string>;
  /** Shared `parameter.` id -> the declaration that claimed it. */
  readonly sharedParameters: ReadonlyMap<string, SharedParameterDeclaration>;
  /** Conversion pair key (see {@link conversionPairKey}) -> the claiming program's action key. */
  readonly conversionPairs: ReadonlyMap<string, string>;
  /** Type ids the roots compiled before this one published from their entry modules. */
  readonly publishedTypeIds?: ReadonlySet<TypeId>;
}

/** Mutable accumulator for a session's {@link SharedTileSessionContext}. */
export interface SharedTileSessionContextDraft {
  declaredModifiers: Set<string>;
  sharedParameters: Map<string, SharedParameterDeclaration>;
  conversionPairs: Map<string, string>;
  publishedTypeIds: Set<TypeId>;
}

/** An empty {@link SharedTileSessionContextDraft}. */
export function emptySharedTileSessionContext(): SharedTileSessionContextDraft {
  return {
    declaredModifiers: new Set(),
    sharedParameters: new Map(),
    conversionPairs: new Map(),
    publishedTypeIds: new Set(),
  };
}

/** The claim key of a conversion `(fromType, toType)` pair. */
export function conversionPairKey(fromType: TypeId, toType: TypeId): string {
  return `${fromType}|${toType}`;
}

/** The ids of the shared `modifier.` modifiers `args` declares with a label. */
function sharedModifiersDeclaredIn(args: readonly ExtractedArgSpec[]): string[] {
  return collectModifiers(args)
    .filter(({ id, label }) => id.startsWith("modifier.") && label !== "")
    .map(({ id }) => id);
}

/** Fold one root's entry-published type ids into `draft` so later roots' closure checks see them. */
export function addPublishedTypeIds(draft: SharedTileSessionContextDraft, result: ProjectCompileResult): void {
  for (const typeId of result.publishedTypes?.values() ?? []) {
    draft.publishedTypeIds.add(typeId);
  }
}

/** One file's compiled program or tile definition. */
interface FileSurface {
  path: string;
  program: UserAuthoredProgram | UserTileDefinition;
}

/** The program or else the definition of each file of `results` that has one, in `key` order. */
function surfacesByKey(results: ReadonlyMap<string, CompileResult>): FileSurface[] {
  const surfaces: FileSurface[] = [];
  for (const [path, { program, definition }] of results) {
    const surface = program ?? definition;
    if (surface) surfaces.push({ path, program: surface });
  }
  return surfaces.sort((left, right) => left.program.key.localeCompare(right.program.key));
}

/**
 * Fold the shared-tile declarations of one root's compiled programs into
 * `draft`, first declaration (in program `key` order) winning. Call after the
 * root compiles so later roots' reconciles see its declarations.
 */
export function addSharedTileDeclarations(
  draft: SharedTileSessionContextDraft,
  results: ReadonlyMap<string, CompileResult>,
  services: BrainServices
): void {
  for (const { program: surface } of surfacesByKey(results)) {
    for (const id of sharedModifiersDeclaredIn(surface.args)) {
      draft.declaredModifiers.add(id);
    }
    for (const param of collectParams(surface.args)) {
      if (!isSharedParam(param)) continue;
      const typeId = services.runtime.types.resolveByName(param.type);
      if (typeId === undefined) continue;
      if (!draft.sharedParameters.has(param.name)) {
        draft.sharedParameters.set(param.name, { typeId, typeName: param.type, declaredBy: surface.key });
      }
    }
  }

  for (const result of results.values()) {
    const conversion = result.program?.conversion;
    if (!conversion) continue;
    const pairKey = conversionPairKey(conversion.fromType, conversion.toType);
    if (!draft.conversionPairs.has(pairKey)) {
      draft.conversionPairs.set(pairKey, result.program!.key);
    }
  }
}

/**
 * Cross-program reconciliation of the shared (unscoped-prefix) user tile ids,
 * each of which names one tile shared across every declaring sensor. Walks every
 * compiled program to surface disagreements that one tile for each id would
 * otherwise hide, as per-file diagnostics: a `parameter.` id declared with
 * conflicting types, a `parameter.` id whose type does not resolve, and a bare
 * `modifier.` reference that names no declared or registered modifier. Programs
 * are visited in `key` order, matching the bundle's `key`-sorted registration.
 * `sessionContext`, when present, contributes the declarations other roots of
 * a multi-root session already made.
 */
function reconcileSharedUserTiles(
  results: Map<string, CompileResult>,
  services: BrainServices,
  sessionContext?: SharedTileSessionContext
): void {
  const entries = surfacesByKey(results);

  const declaredModifiers = new Set(sessionContext?.declaredModifiers);
  for (const { program } of entries) {
    for (const id of sharedModifiersDeclaredIn(program.args)) {
      declaredModifiers.add(id);
    }
  }

  const sharedParamTypes = new Map<string, { typeId: TypeId; typeName: string }>();
  for (const [name, declaration] of sessionContext?.sharedParameters ?? []) {
    sharedParamTypes.set(name, { typeId: declaration.typeId, typeName: declaration.typeName });
  }

  for (const { path, program } of entries) {
    const diagnostics = results.get(path)!.diagnostics;

    for (const modifier of collectModifiers(program.args)) {
      if (!modifier.id.startsWith("modifier.") || modifier.label !== "") continue;
      if (declaredModifiers.has(modifier.id)) continue;
      if (services.edit.tiles.has(mkModifierTileId(modifier.id))) continue;
      diagnostics.push({
        code: CompileDiagCode.UnregisteredModifierReference,
        message: `Modifier "${modifier.id}" is not registered and this reference declares no \`label\` to define it.`,
        severity: "error",
      });
    }

    for (const param of collectParams(program.args)) {
      if (!isSharedParam(param)) continue;
      const typeId = services.runtime.types.resolveByName(param.type);
      if (typeId === undefined) {
        diagnostics.push({
          code: CompileDiagCode.SharedParameterUnresolvedType,
          message: `Shared parameter "${param.name}" has unresolved type "${param.type}", so its shared tile cannot be built.`,
          severity: "error",
        });
        continue;
      }

      const known = sharedParamTypes.get(param.name);
      if (known === undefined) {
        const registered = services.edit.tiles.get(mkParameterTileId(param.name));
        const registeredType =
          registered?.kind === "parameter" ? (registered as BrainTileParameterDef).dataType : undefined;
        if (registeredType !== undefined) {
          const registeredName = services.runtime.types.get(registeredType)?.name ?? "a registered tile";
          sharedParamTypes.set(param.name, { typeId: registeredType, typeName: registeredName });
          if (registeredType !== typeId) {
            diagnostics.push(sharedParamConflictDiagnostic(param.name, param.type, registeredName));
          }
        } else {
          sharedParamTypes.set(param.name, { typeId, typeName: param.type });
        }
        continue;
      }
      if (known.typeId !== typeId) {
        diagnostics.push(sharedParamConflictDiagnostic(param.name, param.type, known.typeName));
      }
    }
  }
}

/**
 * Cross-program reconciliation of conversion `(fromType, toType)` pairs. Each
 * pair may have one registration: a second declaration of an already-claimed
 * pair -- by another conversion program in this project or by an existing
 * registry entry (a host conversion or a conversion registered under a
 * different key) -- gets a per-file conflict diagnostic. Programs are visited
 * in `key` order, matching the bundle's `key`-sorted registration, so the
 * key-first declaration wins and later ones report.
 */
function reconcileConversionPairs(
  results: Map<string, CompileResult>,
  services: BrainServices,
  sessionContext?: SharedTileSessionContext
): void {
  const entries: { path: string; program: UserAuthoredProgram }[] = [];
  for (const [path, result] of results) {
    if (result.program?.conversion) entries.push({ path, program: result.program });
  }
  entries.sort((left, right) => left.program.key.localeCompare(right.program.key));

  const claimedByPair = new Map<string, string>(sessionContext?.conversionPairs ?? []);
  for (const { path, program } of entries) {
    const info = program.conversion!;
    const pairKey = conversionPairKey(info.fromType, info.toType);
    const diagnostics = results.get(path)!.diagnostics;

    const projectHolder = claimedByPair.get(pairKey);
    if (projectHolder !== undefined && projectHolder !== program.key) {
      diagnostics.push(duplicateConversionPairDiagnostic(program, services));
      continue;
    }

    const registered = services.shared.conversions.get(info.fromType, info.toType);
    if (registered && !(isBytecodeConversion(registered) && registered.descriptor.key === program.key)) {
      diagnostics.push(duplicateConversionPairDiagnostic(program, services));
      continue;
    }

    claimedByPair.set(pairKey, program.key);
  }
}

/**
 * Cross-program reconciliation of stable ids. Each declaration's `id` must be
 * unique across the project: a duplicate collides the derived action key and
 * the `user.<id>.*` private tile scope, so every declaration after the first
 * claimant (in path order) gets a per-file conflict diagnostic naming the
 * claimant.
 */
function reconcileStableIds(results: Map<string, CompileResult>): void {
  const claimedByPath = new Map<string, string>();
  const paths = [...results.keys()].sort();
  for (const path of paths) {
    const result = results.get(path)!;
    const surface = result.program ?? result.definition;
    if (!surface) continue;
    const claimant = claimedByPath.get(surface.id);
    if (claimant === undefined) {
      claimedByPath.set(surface.id, path);
      continue;
    }
    result.diagnostics.push({
      code: CompileDiagCode.DuplicateActionId,
      message: `Stable id "${surface.id}" is already used by ${claimant}. Each declaration must have its own id; delete this one to have a fresh id minted.`,
      severity: "error",
    });
  }
}

function duplicateConversionPairDiagnostic(program: UserAuthoredProgram, services: BrainServices): CompileDiagnostic {
  const info = program.conversion!;
  const types = services.runtime.types;
  const fromName = types.get(info.fromType)?.name ?? info.fromType;
  const toName = types.get(info.toType)?.name ?? info.toType;
  return {
    code: CompileDiagCode.DuplicateConversionPair,
    message: `A conversion from "${fromName}" to "${toName}" is already registered. Each (from, to) pair may have one conversion.`,
    severity: "error",
  };
}

function sharedParamConflictDiagnostic(paramId: string, thisType: string, priorType: string): CompileDiagnostic {
  return {
    code: CompileDiagCode.SharedParameterTypeConflict,
    message: `Shared parameter "${paramId}" is declared here as "${thisType}" but was already declared as "${priorType}". A shared parameter id must have one type.`,
    severity: "error",
  };
}

/**
 * Resolve the descriptor's type-reference members written as identifiers
 * (`returnType`, `consumesWhenResult`, a shaper's `input` and `output`, output
 * `type`, param `type`) to their canonical registry names, rewriting each in
 * place. A reference that names no type yields an
 * {@link CompileDiagCode.UnresolvedTypeReference} diagnostic. Each output's and
 * param's `typeNode`, a live AST node, is dropped once resolved, so the specs
 * the compiler emits into a program artifact stay JSON-serializable for the
 * tile metadata cache.
 */
function resolveDescriptorTypeRefs(
  descriptor: ExtractedDescriptor,
  checker: ts.TypeChecker,
  sourceFile: ts.SourceFile,
  projectNamespace: string
): CompileDiagnostic[] {
  const diagnostics: CompileDiagnostic[] = [];

  const resolveNode = (node: ts.Expression, member: string): string | undefined => {
    const resolved = resolveTypeNameExpression(node, checker, projectNamespace);
    if ("error" in resolved) {
      diagnostics.push({
        code: CompileDiagCode.UnresolvedTypeReference,
        message: `\`${member}\` ${resolved.error}.`,
        severity: "error",
        ...spanOfNode(sourceFile, node),
      });
      return undefined;
    }
    return resolved.name;
  };

  if (descriptor.returnTypeNode) {
    const name = resolveNode(descriptor.returnTypeNode, "returnType");
    if (name !== undefined) {
      descriptor.returnType = name;
    }
  }

  if (descriptor.consumesWhenResultNode) {
    const name = resolveNode(descriptor.consumesWhenResultNode, "consumesWhenResult");
    if (name !== undefined) {
      descriptor.consumesWhenResult = name;
    }
  }

  const shaper = descriptor.shaper;
  if (shaper?.inputTypeNode) {
    const name = resolveNode(shaper.inputTypeNode, "input");
    if (name !== undefined) {
      shaper.inputType = name;
    }
  }
  if (shaper?.outputTypeNode) {
    const name = resolveNode(shaper.outputTypeNode, "output");
    if (name !== undefined) {
      shaper.outputType = name;
    }
  }

  for (const output of descriptor.outputs ?? []) {
    if (!output.typeNode) continue;
    const name = resolveNode(output.typeNode, `output '${output.name}' type`);
    if (name !== undefined) {
      output.type = name;
    }
    output.typeNode = undefined;
  }

  const visitSpec = (spec: ExtractedArgSpec): void => {
    switch (spec.kind) {
      case "param": {
        if (spec.typeNode) {
          const name = resolveNode(spec.typeNode, `param '${spec.name}' type`);
          if (name !== undefined) {
            spec.type = name;
          }
          spec.typeNode = undefined;
        }
        break;
      }
      case "modifier":
        break;
      case "choice":
      case "seq":
        for (const item of spec.items) visitSpec(item);
        break;
      case "optional":
      case "repeated":
        visitSpec(spec.item);
        break;
      case "conditional":
        visitSpec(spec.thenItem);
        if (spec.elseItem) visitSpec(spec.elseItem);
        break;
    }
  };
  for (const spec of descriptor.args) {
    visitSpec(spec);
  }

  return diagnostics;
}

/** Whether `typeId` is a type no `onSignal` can read or return: `any`, `void`, the nil type, or a list of `any`. */
function isUnshapeableType(typeId: TypeId, types: ITypeRegistry): boolean {
  if (typeId === CoreTypeIds.Any || typeId === CoreTypeIds.Void || typeId === CoreTypeIds.Nil) return true;
  const def = types.get(typeId);
  return def?.coreType === NativeType.List && (def as ListTypeDef).elementTypeId === CoreTypeIds.Any;
}

/**
 * A diagnostic for each param of `descriptor` whose `type` is a string literal
 * that names neither `any` nor a type the ambient declaration's type map lists,
 * at the place of that literal. `types` is the registry as the declaration was
 * built from it: call this before the entry is lowered.
 */
function checkParamsTypedByString(descriptor: ExtractedDescriptor, types: ITypeRegistry): CompileDiagnostic[] {
  const diagnostics: CompileDiagnostic[] = [];
  for (const param of collectParams(descriptor.args)) {
    const span = descriptor.paramsTypedByString.get(param.name);
    if (span === undefined || param.type === CoreTypeNames.Any) continue;
    const typeId = types.resolveByName(param.type);
    const def = typeId === undefined ? undefined : types.get(typeId);
    if (def && isListedInTypeMap(def)) continue;
    diagnostics.push({
      code: isSharedParam(param)
        ? CompileDiagCode.SharedParameterUnresolvedType
        : CompileDiagCode.ParameterUnresolvedType,
      message: `Parameter "${param.name}" declares the type "${param.type}", which is not a type the host registers. Name a \`StructType\` or an enum of a project by its binding, not in a string.`,
      severity: "error",
      ...span,
    });
  }
  return diagnostics;
}

/**
 * A diagnostic for each param of `args` whose type is not registered, once the
 * entry is lowered. A shared param is left to `reconcileSharedUserTiles`.
 */
function checkParamTypes(args: readonly ExtractedArgSpec[], types: ITypeRegistry): CompileDiagnostic[] {
  return collectParams(args)
    .filter((param) => !isSharedParam(param) && types.resolveByName(param.type) === undefined)
    .map((param) => ({
      code: CompileDiagCode.ParameterUnresolvedType,
      message: `Parameter "${param.name}" declares type "${param.type}", which does not resolve to a registered type.`,
      severity: "error",
    }));
}

/** Whether `param` names a parameter tile shared by every action that declares its `parameter.` id. */
function isSharedParam(param: ExtractedParam): boolean {
  return !param.anonymous && param.name.startsWith("parameter.");
}

function assembleDebugMetadata(
  functions: FunctionEntry[],
  debugInfos: FunctionDebugInfo[],
  compilerFiles: Map<string, string>
): DebugMetadata {
  const fileMap = new Map<string, number>();
  const debugFiles: DebugFileInfo[] = [];

  for (const func of functions) {
    const fn = func.sourceFileName;
    if (fn && !fileMap.has(fn)) {
      const fileIndex = fileMap.size;
      fileMap.set(fn, fileIndex);
      const content = compilerFiles.get(fn) ?? "";
      debugFiles.push({
        fileIndex,
        path: toVfsPath(fn),
        sourceHash: simpleHash(content),
      });
    }
  }

  const debugFunctions: DebugFunctionInfo[] = [];
  for (let i = 0; i < functions.length; i++) {
    const func = functions[i];
    const fdi = debugInfos[i];
    const fileIndex = func.sourceFileName ? (fileMap.get(func.sourceFileName) ?? 0) : 0;
    const filePath = func.sourceFileName ? toVfsPath(func.sourceFileName) : "";
    const debugFunctionId = buildDebugFunctionId(filePath, func);
    const sourceSpan = functionSourceSpan(func, fdi);

    debugFunctions.push({
      debugFunctionId,
      compiledFuncId: i,
      fileIndex,
      prettyName: func.name,
      isGenerated: func.isGenerated ?? false,
      sourceSpan,
      spans: fdi.spans,
      pcToSpanIndex: fdi.pcToSpanIndex,
      scopes: fdi.scopes,
      locals: fdi.locals,
      callSites: fdi.callSites,
      suspendSites: fdi.suspendSites,
    });
  }

  return { files: debugFiles, functions: debugFunctions };
}

function buildDebugFunctionId(filePath: string, func: FunctionEntry): string {
  const name = func.name;
  if (name === "<module-init>") return `${filePath}/<init>`;
  if (name.endsWith(".<activation>")) return `${filePath}/<activation>`;
  if (name.startsWith("<closure#")) {
    if (func.parentName) {
      return `${filePath}/${func.parentName}/${name}`;
    }
    return `${filePath}/${name}`;
  }
  if (name.endsWith("$new")) {
    const className = name.slice(0, -4);
    return `${filePath}/${className}.constructor`;
  }
  return `${filePath}/${name}`;
}

function functionSourceSpan(func: FunctionEntry, fdi: FunctionDebugInfo): DebugSpan {
  if (func.functionSpan) {
    return {
      spanId: 0,
      startLine: func.functionSpan.startLine,
      startColumn: func.functionSpan.startColumn,
      endLine: func.functionSpan.endLine,
      endColumn: func.functionSpan.endColumn,
      isStatementBoundary: false,
    };
  }
  if (fdi.spans.length > 0) {
    return fdi.spans[0];
  }
  return { spanId: 0, startLine: 0, startColumn: 0, endLine: 0, endColumn: 0, isStatementBoundary: false };
}

function simpleHash(str: string): string {
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash + str.charCodeAt(i)) | 0;
  }
  return (hash >>> 0).toString(16);
}

interface CollectResult {
  functions: ImportedFunction[];
  variables: ImportedVariable[];
  classes: ImportedClass[];
  enums: ImportedEnum[];
  interfaces: ImportedInterface[];
  typeAliases: ImportedTypeAlias[];
  /** The visited module files, in the order they are initialized. */
  importedModules: ts.SourceFile[];
  inlinedSystemConsts: InlinedSystemConst[];
  carriedPrivateFunctions: ts.FunctionDeclaration[];
  /** Every `const X = StructType(...)` in a visited module, exported or not. */
  structTypeDecls: ImportedStructTypeDecl[];
  diagnostics: CompileDiagnostic[];
}

function collectImports(
  entryFile: ts.SourceFile,
  checker: ts.TypeChecker,
  tsProgram: ts.Program,
  compilerFiles: Map<string, string>,
  resolveModuleBase?: ModuleBaseResolver
): CollectResult {
  const functions: ImportedFunction[] = [];
  const variables: ImportedVariable[] = [];
  const classes: ImportedClass[] = [];
  const enums: ImportedEnum[] = [];
  const interfaces: ImportedInterface[] = [];
  const typeAliases: ImportedTypeAlias[] = [];
  const structTypeDecls: ImportedStructTypeDecl[] = [];
  const diagnostics: CompileDiagnostic[] = [];
  const visitedFiles = new Set<string>();
  const visitedModuleFiles: ts.SourceFile[] = [];
  const importedModules: ts.SourceFile[] = [];
  visitedFiles.add(entryFile.fileName);

  // A declaration exported by a separate `export { X }` statement -- in its
  // own module or through a re-export (`export { X } from "./impl"`) --
  // carries no export modifier; it is collected by resolving the export
  // specifier to its declaration.
  function collectNamedExport(specifier: ts.ExportSpecifier): void {
    const symbol = checker.getSymbolAtLocation(specifier.name);
    if (!symbol) return;
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    const decl = target.getDeclarations()?.[0];
    if (!decl || decl.getSourceFile().isDeclarationFile) return;
    if (ts.isFunctionDeclaration(decl) && decl.name) {
      if (!functions.some((f) => f.node === decl)) {
        functions.push({ node: decl });
      }
    } else if (ts.isClassDeclaration(decl) && decl.name) {
      if (!classes.some((c) => c.node === decl)) {
        classes.push({ node: decl, name: decl.name.text, sourceFile: decl.getSourceFile() });
      }
    } else if (ts.isEnumDeclaration(decl)) {
      if (!enums.some((e) => e.node === decl)) {
        enums.push({ node: decl, name: decl.name.text, sourceFile: decl.getSourceFile() });
      }
    } else if (ts.isInterfaceDeclaration(decl)) {
      if (!interfaces.some((i) => i.node === decl)) {
        interfaces.push({ node: decl, name: decl.name.text, sourceFile: decl.getSourceFile() });
      }
    } else if (ts.isTypeAliasDeclaration(decl)) {
      if (!typeAliases.some((ta) => ta.node === decl)) {
        typeAliases.push({ node: decl, name: decl.name.text, sourceFile: decl.getSourceFile() });
      }
    } else if (ts.isVariableDeclaration(decl) && ts.isIdentifier(decl.name)) {
      if (!variables.some((v) => v.declaration === decl)) {
        variables.push({ declaration: decl });
      }
    }
  }

  function visitFile(sourceFile: ts.SourceFile): void {
    if (visitedFiles.has(sourceFile.fileName)) return;
    visitedFiles.add(sourceFile.fileName);
    visitedModuleFiles.push(sourceFile);

    for (const stmt of sourceFile.statements) {
      if (ts.isImportDeclaration(stmt) || (ts.isExportDeclaration(stmt) && stmt.moduleSpecifier)) {
        const importedFile = resolveImportedSourceFile(stmt, sourceFile, tsProgram, compilerFiles, resolveModuleBase);
        if (importedFile) {
          visitFile(importedFile);
        }
      }
    }

    for (const stmt of sourceFile.statements) {
      if (ts.isExportDeclaration(stmt) && stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
        for (const specifier of stmt.exportClause.elements) {
          collectNamedExport(specifier);
        }
      }
    }

    for (const stmt of sourceFile.statements) {
      if (ts.isFunctionDeclaration(stmt) && stmt.name && hasExportModifier(stmt)) {
        functions.push({ node: stmt });
      }
      if (ts.isVariableStatement(stmt)) {
        // StructType declarations are collectible regardless of export: a
        // module-private binding is still reachable from the module's own
        // exported helpers.
        for (const decl of stmt.declarationList.declarations) {
          if (ts.isIdentifier(decl.name) && decl.initializer && structTypeCallExpression(decl.initializer)) {
            structTypeDecls.push({ nameNode: decl.name, initializer: decl.initializer });
          }
        }
      }
      if (ts.isVariableStatement(stmt) && hasExportModifier(stmt)) {
        for (const decl of stmt.declarationList.declarations) {
          if (ts.isIdentifier(decl.name)) {
            variables.push({ declaration: decl });
          }
        }
      }
      if (ts.isClassDeclaration(stmt) && stmt.name && hasExportModifier(stmt)) {
        classes.push({ node: stmt, name: stmt.name.text, sourceFile });
      }
      if (ts.isEnumDeclaration(stmt) && hasExportModifier(stmt)) {
        enums.push({ node: stmt, name: stmt.name.text, sourceFile });
      }
      if (ts.isInterfaceDeclaration(stmt) && stmt.name && hasExportModifier(stmt)) {
        interfaces.push({ node: stmt, name: stmt.name.text, sourceFile });
      }
      if (ts.isTypeAliasDeclaration(stmt) && stmt.name && hasExportModifier(stmt)) {
        typeAliases.push({ node: stmt, name: stmt.name.text, sourceFile });
      }
    }

    importedModules.push(sourceFile);
  }

  for (const stmt of entryFile.statements) {
    if (ts.isExportDeclaration(stmt) && stmt.moduleSpecifier) {
      const reExportedFile = resolveImportedSourceFile(stmt, entryFile, tsProgram, compilerFiles, resolveModuleBase);
      if (reExportedFile) {
        visitFile(reExportedFile);
      }
      continue;
    }
    if (!ts.isImportDeclaration(stmt)) continue;
    const importClause = stmt.importClause;
    if (!importClause) continue;

    const importedFile = resolveImportedSourceFile(stmt, entryFile, tsProgram, compilerFiles, resolveModuleBase);
    if (importedFile) {
      visitFile(importedFile);
    }
  }

  // The private functions the imported Systems reach, and the consts lowered again
  // at each reference in the code of the imported modules.
  const systemModuleBindings = collectSystemModuleBindings(visitedModuleFiles, checker);
  const carriedPrivateFunctions = systemModuleBindings.privateFunctions;
  const inlinedSystemConsts = systemModuleBindings.inlinedConsts;
  diagnostics.push(...systemModuleBindings.diagnostics);

  const classSources = new Map<string, string>();
  for (const c of classes) {
    const source = c.sourceFile.fileName;
    const existing = classSources.get(c.name);
    if (existing && existing !== source) {
      diagnostics.push({
        code: CompileDiagCode.DuplicateImportedSymbol,
        message: `Duplicate imported symbol '${c.name}' from '${existing}' and '${source}'`,
        severity: "error",
      });
    } else {
      classSources.set(c.name, source);
    }
  }

  const interfaceSources = new Map<string, string>();
  for (const i of interfaces) {
    const source = i.sourceFile.fileName;
    const existing = interfaceSources.get(i.name);
    if (existing && existing !== source) {
      diagnostics.push({
        code: CompileDiagCode.DuplicateImportedSymbol,
        message: `Duplicate imported symbol '${i.name}' from '${existing}' and '${source}'`,
        severity: "error",
      });
    } else {
      interfaceSources.set(i.name, source);
    }
  }

  const typeAliasSources = new Map<string, string>();
  for (const ta of typeAliases) {
    const source = ta.sourceFile.fileName;
    const existing = typeAliasSources.get(ta.name);
    if (existing && existing !== source) {
      diagnostics.push({
        code: CompileDiagCode.DuplicateImportedSymbol,
        message: `Duplicate imported symbol '${ta.name}' from '${existing}' and '${source}'`,
        severity: "error",
      });
    } else {
      typeAliasSources.set(ta.name, source);
    }
  }

  return {
    functions,
    variables,
    classes,
    enums,
    interfaces,
    typeAliases,
    importedModules,
    inlinedSystemConsts,
    carriedPrivateFunctions,
    structTypeDecls,
    diagnostics,
  };
}

function hasExportModifier(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  const mods = ts.getModifiers(node);
  return mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false;
}

function resolveImportedSourceFile(
  importDecl: ts.ImportDeclaration | ts.ExportDeclaration,
  containingFile: ts.SourceFile,
  tsProgram: ts.Program,
  compilerFiles: Map<string, string>,
  resolveModuleBase?: ModuleBaseResolver
): ts.SourceFile | undefined {
  if (!importDecl.moduleSpecifier || !ts.isStringLiteral(importDecl.moduleSpecifier)) return undefined;
  return resolveModuleSpecifier(
    importDecl.moduleSpecifier.text,
    containingFile,
    tsProgram,
    compilerFiles,
    resolveModuleBase
  );
}

function resolveModuleSpecifier(
  specifier: string,
  containingFile: ts.SourceFile,
  tsProgram: ts.Program,
  compilerFiles: Map<string, string>,
  resolveModuleBase?: ModuleBaseResolver
): ts.SourceFile | undefined {
  const isRelative = specifier.startsWith("./") || specifier.startsWith("../");
  let base: string;
  if (isRelative) {
    const containingDir = containingFile.fileName.substring(0, containingFile.fileName.lastIndexOf("/"));
    base = resolvePath(containingDir, specifier);
  } else {
    // A non-relative specifier addresses a dependency mount (`@lib/<owner>/<repo>`),
    // a mounted stdlib source module, or an ambient `declare module`, which
    // is not a file and falls through to undefined.
    base = resolveModuleBase?.(specifier, containingFile.fileName) ?? `/${specifier}`;
  }

  let resolvedPath: string | undefined;
  for (const c of moduleCandidatePaths(base)) {
    if (compilerFiles.has(c)) {
      resolvedPath = c;
      break;
    }
  }

  if (!resolvedPath) return undefined;
  return tsProgram.getSourceFile(resolvedPath);
}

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

function hasDefaultExport(sourceFile: ts.SourceFile): boolean {
  for (const stmt of sourceFile.statements) {
    if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) {
      return true;
    }
  }
  return false;
}

function generateRevisionId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
