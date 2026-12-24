import { CoreTypeNames, type ITypeRegistry, type TypeId } from "@wendoo/core/runtime";
import ts from "typescript";
import { qualifiedDeclarationName } from "./extension-mounts.js";
import { qualifiedClassName } from "./symbol-keys.js";
import type { ExtractedDescriptor } from "./types.js";

/**
 * Canonical registry name for each ambient TypeRef token exported by the
 * `wendoo` module, keyed by the token's exported binding name.
 */
const CORE_TYPE_REF_CANONICAL: ReadonlyMap<string, string> = new Map([
  ["NumberType", CoreTypeNames.Number],
  ["StringType", CoreTypeNames.String],
  ["BooleanType", CoreTypeNames.Boolean],
  ["BufferType", CoreTypeNames.Buffer],
]);

/** Result of {@link resolveTypeNameExpression}: the canonical type name, or a message describing why the expression names no type. */
export type ResolvedTypeName = { name: string } | { error: string };

/** The canonical registry name of the ambient TypeRef token `idNode` references, or undefined. */
export function ambientTypeTokenName(idNode: ts.Identifier, checker: ts.TypeChecker): string | undefined {
  const symbol = checker.getSymbolAtLocation(idNode);
  if (!symbol) return undefined;
  const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  const declarations = target.getDeclarations();
  const declaration = declarations && declarations.length > 0 ? declarations[0] : undefined;
  if (!declaration || !isWendooModuleDeclaration(declaration)) return undefined;
  return CORE_TYPE_REF_CANONICAL.get(target.name);
}

/**
 * The declared initializer expression a shorthand object member references
 * (`{ accessors }` reads `const accessors = ...`), or undefined when the
 * shorthand does not resolve to an initialized variable declaration.
 */
export function shorthandValueExpression(
  prop: ts.ShorthandPropertyAssignment,
  checker: ts.TypeChecker
): ts.Expression | undefined {
  let symbol = checker.getShorthandAssignmentValueSymbol(prop);
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) {
    symbol = checker.getAliasedSymbol(symbol);
  }
  const decl = symbol?.valueDeclaration;
  if (decl && ts.isVariableDeclaration(decl) && decl.initializer) {
    return decl.initializer;
  }
  return undefined;
}

/** The `StructType(...)` call expression `expr` is, or undefined when it is not one. */
export function structTypeCallExpression(expr: ts.Expression | undefined): ts.CallExpression | undefined {
  if (!expr || !ts.isCallExpression(expr)) return undefined;
  if (!ts.isIdentifier(expr.expression) || expr.expression.text !== "StructType") return undefined;
  return expr;
}

/**
 * The config object literal of a `StructType({...})` call expression, or
 * undefined when `expr` is not one.
 */
export function structTypeConfigObject(expr: ts.Expression | undefined): ts.ObjectLiteralExpression | undefined {
  const call = structTypeCallExpression(expr);
  if (!call) return undefined;
  const arg = call.arguments.length === 1 ? call.arguments[0] : undefined;
  return arg && ts.isObjectLiteralExpression(arg) ? arg : undefined;
}

/**
 * Resolve a type-naming config expression to its canonical registry name.
 * Accepts a string literal (the name verbatim), an identifier bound to an
 * ambient TypeRef token imported from the `wendoo` module, or an identifier
 * bound to a user `StructType({...})` or `enum` declaration (resolving to its
 * qualified `<namespace>:<file>::<binding>` name), or an identifier bound to an
 * enum the `wendoo` module declares for the host (resolving to the bare name the
 * host registers it under). Every form yields the
 * canonical name, so name-keyed derivations (tile ids, registry lookups) are
 * identical across spellings.
 */
export function resolveTypeNameExpression(
  expr: ts.Expression,
  checker: ts.TypeChecker,
  projectNamespace: string
): ResolvedTypeName {
  if (ts.isStringLiteral(expr)) {
    return { name: expr.text };
  }

  if (!ts.isIdentifier(expr)) {
    return { error: "must be a type name string literal or an imported type token" };
  }

  const symbol = checker.getSymbolAtLocation(expr);
  if (!symbol) {
    return { error: `\`${expr.text}\` cannot be resolved` };
  }
  const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  const declarations = target.getDeclarations();
  const declaration = declarations && declarations.length > 0 ? declarations[0] : undefined;
  if (!declaration) {
    return { error: `\`${expr.text}\` has no resolvable declaration` };
  }

  if (ts.isEnumDeclaration(declaration)) {
    if (isWendooModuleDeclaration(declaration)) {
      return { name: declaration.name.text };
    }
    return {
      name: qualifiedDeclarationName(projectNamespace, declaration.getSourceFile().fileName, declaration.name.text),
    };
  }

  if (ts.isVariableDeclaration(declaration) && ts.isIdentifier(declaration.name)) {
    if (structTypeConfigObject(declaration.initializer)) {
      return {
        name: qualifiedDeclarationName(projectNamespace, declaration.getSourceFile().fileName, declaration.name.text),
      };
    }
    if (structTypeCallExpression(declaration.initializer)) {
      return {
        error: `\`${expr.text}\` is a \`StructType\` binding whose config is not a single inline object literal`,
      };
    }
  }

  if (!isWendooModuleDeclaration(declaration)) {
    return {
      error: `\`${expr.text}\` is not a type token exported by \`wendoo\`, a \`StructType\` binding, or an enum`,
    };
  }

  const canonical = CORE_TYPE_REF_CANONICAL.get(target.name);
  if (canonical === undefined) {
    return { error: `\`${target.name}\` is not a known type token` };
  }
  return { name: canonical };
}

/** True when `node` is declared inside an ambient `declare module "wendoo"` block. */
export function isWendooModuleDeclaration(node: ts.Node): boolean {
  let current: ts.Node | undefined = node;
  while (current) {
    if (ts.isModuleDeclaration(current) && ts.isStringLiteral(current.name) && current.name.text === "wendoo") {
      return true;
    }
    current = current.parent;
  }
  return false;
}

/** The type an expression or a member of a descriptor names, with its id when one is registered, or why it names none. */
export type NamedType = { name: string; typeId: TypeId | undefined } | { error: string };

/** {@link resolveTypeNameExpression}, with the id the name is registered under in `types`. */
export function resolveNamedType(
  expr: ts.Expression,
  checker: ts.TypeChecker,
  types: ITypeRegistry,
  projectNamespace: string
): NamedType {
  const resolved = resolveTypeNameExpression(expr, checker, projectNamespace);
  return "error" in resolved ? resolved : { name: resolved.name, typeId: types.resolveByName(resolved.name) };
}

/**
 * The registry name of the type a descriptor of `sourceFile` names as `typeName`:
 * the named type `annotation` references, else the type of the name the file
 * declares, else `typeName` itself, whether or not a type is registered under it.
 */
export function qualifyDescriptorType(
  typeName: string,
  sourceFile: ts.SourceFile,
  types: ITypeRegistry,
  projectNamespace: string,
  annotation?: ts.TypeNode,
  checker?: ts.TypeChecker
): string {
  if (annotation && checker) {
    const declared = annotationDeclaredTypeName(annotation, checker, projectNamespace);
    if (declared && types.resolveByName(declared)) return declared;
  }
  const qualified = qualifiedClassName(projectNamespace, sourceFile.fileName, typeName);
  if (types.resolveByName(qualified)) return qualified;
  if (types.resolveByName(typeName)) return typeName;
  return typeName;
}

/**
 * The module-qualified registry name of the named type a return type
 * annotation references, derived from the referenced symbol's declaring
 * module. Returns undefined for annotations that are not a plain type
 * reference (keywords, unions) or whose symbol has no declaration.
 */
function annotationDeclaredTypeName(
  annotation: ts.TypeNode,
  checker: ts.TypeChecker,
  projectNamespace: string
): string | undefined {
  if (!ts.isTypeReferenceNode(annotation) || !ts.isIdentifier(annotation.typeName)) return undefined;
  const symbol = checker.getSymbolAtLocation(annotation.typeName);
  if (!symbol) return undefined;
  const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  const declaration = target.getDeclarations()?.[0];
  if (!declaration) return undefined;
  return qualifiedDeclarationName(projectNamespace, declaration.getSourceFile().fileName, target.getName());
}

/**
 * The type of what the tile of `descriptor` gives: a conversion's `to`, a shaper's
 * `output`, or a sensor's `returnType`, without which its annotation says it.
 * Undefined for an actuator and for a member that is not declared. `sourceFile` is
 * the file whose default export the tile is, where its names are looked up.
 */
export function tileOutputType(
  descriptor: ExtractedDescriptor,
  sourceFile: ts.SourceFile,
  checker: ts.TypeChecker,
  types: ITypeRegistry,
  projectNamespace: string
): NamedType | undefined {
  const { conversion, shaper } = descriptor;
  if (conversion) return resolveNamedType(conversion.toNode, checker, types, projectNamespace);
  const declared = shaper ? shaper.outputType : descriptor.returnType || undefined;
  if (declared === undefined) return undefined;
  const annotation = descriptor.returnTypeAnnotation;
  const name = qualifyDescriptorType(declared, sourceFile, types, projectNamespace, annotation, checker);
  return { name, typeId: types.resolveByName(name) };
}
