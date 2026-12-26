import ts from "typescript";
import { ValidatorDiagCode } from "./diag-codes.js";
import type { CompileDiagnostic } from "./types.js";

/**
 * A diagnostic, at its place in the source, for each construct of `sourceFile`
 * outside the subset of TypeScript the compiler accepts: the type `any`, a cast
 * TypeScript cannot check, a cast written `<T>x`, and a declaration without a
 * body (`declare`, or any in a declaration file) of anything but a type alias,
 * an interface or a class field. The inside of such a declaration is not
 * checked. `checker` is the type checker of the program that holds the file.
 */
export function checkSubset(sourceFile: ts.SourceFile, checker: ts.TypeChecker): CompileDiagnostic[] {
  const diagnostics: CompileDiagnostic[] = [];

  function addDiag(code: ValidatorDiagCode, node: ts.Node, message: string): void {
    const start = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    const end = sourceFile.getLineAndCharacterOfPosition(node.getEnd());
    diagnostics.push({
      code,
      message,
      severity: "error",
      line: start.line + 1,
      column: start.character + 1,
      endLine: end.line + 1,
      endColumn: end.character + 1,
    });
  }

  function visit(node: ts.Node): void {
    if (node.kind === ts.SyntaxKind.AnyKeyword) {
      addDiag(
        ValidatorDiagCode.AnyNotSupported,
        node,
        "The type 'any' is not supported. Give the value its type, a union, or a type parameter."
      );
    } else if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) {
      const unchecked = uncheckedCastMessage(node, checker);
      if (unchecked !== undefined) {
        addDiag(ValidatorDiagCode.UncheckedCastNotSupported, node, unchecked);
      } else if (ts.isTypeAssertionExpression(node)) {
        addDiag(
          ValidatorDiagCode.AngleBracketCastNotSupported,
          node,
          "A cast written '<T>x' is not supported. Write it as 'x as T'."
        );
      }
    } else if (canDeclareAValue(node)) {
      const keyword = ts.getModifiers(node)?.find((modifier) => modifier.kind === ts.SyntaxKind.DeclareKeyword);
      if (keyword !== undefined || sourceFile.isDeclarationFile) {
        addDiag(
          ValidatorDiagCode.DeclareNotSupported,
          keyword ?? node,
          isModuleOrGlobalBlock(node)
            ? "A 'declare module' or 'declare global' block is not supported. Write the type in a file of the project and import it."
            : "'declare' names something this program does not contain. Import it, or take it as a parameter."
        );
        return;
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return diagnostics;
}

/**
 * The message for a cast TypeScript cannot check: one whose operand is of type
 * `unknown` or `any`, or one to `never`. `undefined` for any other cast, for a
 * cast to `unknown` or to `any`, and for an operand whose type TypeScript could
 * not resolve.
 */
function uncheckedCastMessage(node: ts.AsExpression | ts.TypeAssertion, checker: ts.TypeChecker): string | undefined {
  const target = checker.getTypeFromTypeNode(node.type);
  if ((target.flags & (ts.TypeFlags.Unknown | ts.TypeFlags.Any)) !== 0) return undefined;
  const operand = checker.getTypeAtLocation(node.expression);
  if ((operand.flags & ts.TypeFlags.Unknown) !== 0) {
    return "A cast from 'unknown' cannot be checked. Narrow the value with typeof or instanceof, or give it its type where it is declared.";
  }
  if ((operand.flags & ts.TypeFlags.Any) !== 0) {
    if ((operand as { intrinsicName?: string }).intrinsicName === "error") return undefined;
    return "A cast from 'any' cannot be checked. Narrow the value with typeof or instanceof, or give it its type where it is declared.";
  }
  if ((target.flags & ts.TypeFlags.Never) !== 0 && (operand.flags & ts.TypeFlags.Never) === 0) {
    return "A cast to 'never' cannot be checked: 'never' stands for every type. Give the value its type.";
  }
  return undefined;
}

/** Whether `node` declares a variable, a function, a class, an enum, a namespace or a module block. */
function canDeclareAValue(
  node: ts.Node
): node is
  | ts.VariableStatement
  | ts.FunctionDeclaration
  | ts.ClassDeclaration
  | ts.EnumDeclaration
  | ts.ModuleDeclaration {
  return (
    ts.isVariableStatement(node) ||
    ts.isFunctionDeclaration(node) ||
    ts.isClassDeclaration(node) ||
    ts.isEnumDeclaration(node) ||
    ts.isModuleDeclaration(node)
  );
}

/** Whether `node` is a `declare module "..."` or a `declare global` block. */
function isModuleOrGlobalBlock(node: ts.Node): boolean {
  return (
    ts.isModuleDeclaration(node) &&
    (ts.isStringLiteral(node.name) || (node.flags & ts.NodeFlags.GlobalAugmentation) !== 0)
  );
}
