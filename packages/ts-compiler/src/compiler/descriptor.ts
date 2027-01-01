import type { UserActionKind } from "@wendoo/core/runtime";
import ts from "typescript";
import { argPropertyName } from "./arg-spec-utils.js";
import { DescriptorDiagCode } from "./diag-codes.js";
import { shorthandValueExpression } from "./type-ref.js";
import type {
  CompileDiagnostic,
  ExtractedArgSpec,
  ExtractedConversionParts,
  ExtractedDescriptor,
  ExtractedModifier,
  ExtractedOutput,
  ExtractedParam,
  ExtractedShaperParts,
  SourceSpan,
} from "./types.js";

/** Source constructor name of each user action kind's default-export call. */
const kActionConstructorNames: Record<UserActionKind, string> = {
  sensor: "Sensor",
  actuator: "Actuator",
  shaper: "Shaper",
  conversion: "Conversion",
};

/** Result of {@link extractDescriptor}: the descriptor (when extraction succeeded) plus any diagnostics. */
export interface ExtractionResult {
  descriptor?: ExtractedDescriptor;
  diagnostics: CompileDiagnostic[];
}

/** Walk the source file's default export and extract a {@link ExtractedDescriptor} from a `Sensor({...})`, `Actuator({...})`, `Shaper({...})`, or `Conversion({...})` call. */
export function extractDescriptor(sourceFile: ts.SourceFile, checker: ts.TypeChecker): ExtractionResult {
  const diagnostics: CompileDiagnostic[] = [];

  function addDiag(code: DescriptorDiagCode, node: ts.Node, message: string): void {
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

  let defaultExport: ts.ExportAssignment | undefined;

  for (const statement of sourceFile.statements) {
    if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
      defaultExport = statement;
    }
  }

  if (!defaultExport) {
    diagnostics.push({
      code: DescriptorDiagCode.MissingDefaultExport,
      message:
        "Missing default export. Expected `export default Sensor({...})`, `Actuator({...})`, `Shaper({...})`, or `Conversion({...})`.",
      severity: "error",
      line: 1,
      column: 1,
    });
    return { diagnostics };
  }

  const expr = defaultExport.expression;
  if (!ts.isCallExpression(expr)) {
    addDiag(
      DescriptorDiagCode.InvalidDefaultExport,
      expr,
      "Default export must be a call to `Sensor({...})`, `Actuator({...})`, `Shaper({...})`, or `Conversion({...})`."
    );
    return { diagnostics };
  }

  if (!ts.isIdentifier(expr.expression)) {
    addDiag(
      DescriptorDiagCode.InvalidDefaultExport,
      expr.expression,
      "Default export must be a call to `Sensor({...})`, `Actuator({...})`, `Shaper({...})`, or `Conversion({...})`."
    );
    return { diagnostics };
  }

  const callee = expr.expression.text;
  const matchedKind = (Object.keys(kActionConstructorNames) as UserActionKind[]).find(
    (k) => kActionConstructorNames[k] === callee
  );
  if (matchedKind === undefined) {
    addDiag(
      DescriptorDiagCode.InvalidDefaultExport,
      expr.expression,
      "Default export must be a call to `Sensor({...})`, `Actuator({...})`, `Shaper({...})`, or `Conversion({...})`."
    );
    return { diagnostics };
  }

  if (expr.arguments.length !== 1) {
    addDiag(
      DescriptorDiagCode.InvalidCalleeArgumentCount,
      expr,
      `\`${callee}()\` must be called with exactly one argument.`
    );
    return { diagnostics };
  }

  const arg = expr.arguments[0];
  if (!ts.isObjectLiteralExpression(arg)) {
    addDiag(
      DescriptorDiagCode.CalleeArgumentNotObjectLiteral,
      arg,
      `\`${callee}()\` argument must be an object literal.`
    );
    return { diagnostics };
  }

  if (matchedKind === "conversion") {
    return extractConversionDescriptor(sourceFile, checker, arg, addDiag, diagnostics);
  }

  const kind: "sensor" | "actuator" | "shaper" = matchedKind;
  // The member holding the body: a shaper's is `onSignal`.
  const bodyName = kind === "shaper" ? "onSignal" : "onExecute";

  let id: string | undefined;
  let name: string | undefined;
  let configReturnType: string | undefined;
  let returnTypeNode: ts.Expression | undefined;
  let configConsumesWhenResult: string | undefined;
  let consumesWhenResultNode: ts.Expression | undefined;
  let args: ExtractedArgSpec[] = [];
  const paramsTypedByString = new Map<string, SourceSpan>();
  let onExecuteNode: ts.FunctionExpression | ts.MethodDeclaration | ts.ArrowFunction | undefined;
  let execIsAsync = false;
  let onPageEnteredNode: ts.MethodDeclaration | ts.FunctionExpression | ts.ArrowFunction | null = null;
  let onPageExitedNode: ts.MethodDeclaration | ts.FunctionExpression | ts.ArrowFunction | null = null;
  let label: string | undefined;
  let icon: string | undefined;
  let iconSpan: SourceSpan | undefined;
  let docs: string | undefined;
  let docsSpan: SourceSpan | undefined;
  let tags: string[] | undefined;
  let headOnly = false;
  let presenceGated = false;
  let outputs: ExtractedOutput[] | undefined;
  const shaperParts: ExtractedShaperParts = { canRepeat: false };

  for (const prop of arg.properties) {
    const methodName = ts.isMethodDeclaration(prop) ? memberNameText(prop.name) : undefined;
    if (ts.isMethodDeclaration(prop) && methodName !== undefined) {
      if (methodName === bodyName) {
        onExecuteNode = prop;
        execIsAsync = prop.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) ?? false;
      } else if (methodName === "onPageEntered") {
        onPageEnteredNode = prop;
      } else if (methodName === "onPageExited") {
        onPageExitedNode = prop;
      }
      continue;
    }
    const member = configMember(prop, checker, addDiag);
    if (!member) continue;
    const value = member.value;
    switch (member.name) {
      case "id":
        if (ts.isStringLiteral(value)) {
          id = value.text;
        } else {
          addDiag(DescriptorDiagCode.IdMustBeStringLiteral, value, "`id` must be a string literal.");
        }
        break;

      case "name":
        if (ts.isStringLiteral(value)) {
          name = value.text;
        } else {
          addDiag(DescriptorDiagCode.NameMustBeStringLiteral, value, "`name` must be a string literal.");
        }
        break;

      case "returnType":
        if (ts.isStringLiteral(value)) {
          configReturnType = value.text;
        } else if (ts.isIdentifier(value)) {
          configReturnType = value.text;
          returnTypeNode = value;
        } else {
          addDiag(
            DescriptorDiagCode.ReturnTypeMustBeNameOrRef,
            value,
            "`returnType` must be a type name string literal or a type reference."
          );
        }
        break;

      case "consumesWhenResult":
        if (ts.isStringLiteral(value)) {
          configConsumesWhenResult = value.text;
        } else if (ts.isIdentifier(value)) {
          configConsumesWhenResult = value.text;
          consumesWhenResultNode = value;
        } else {
          addDiag(
            DescriptorDiagCode.ConsumesWhenResultMustBeNameOrRef,
            value,
            "`consumesWhenResult` must be a type name string literal or a type reference."
          );
        }
        break;

      case "args":
        args = extractArgs(value, checker, addDiag, paramsTypedByString);
        break;

      case "onExecute":
      case "onSignal":
        if (member.name !== bodyName) break;
        if (ts.isFunctionExpression(value) || ts.isArrowFunction(value)) {
          onExecuteNode = value;
          execIsAsync = value.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) ?? false;
        } else {
          addDiag(DescriptorDiagCode.OnExecuteMustBeFunction, value, `\`${bodyName}\` must be an inline function.`);
        }
        break;

      case "input":
      case "output": {
        if (kind !== "shaper") break;
        const typeName = ts.isStringLiteral(value) || ts.isIdentifier(value) ? value.text : undefined;
        if (typeName === undefined) {
          addDiag(
            DescriptorDiagCode.ShaperTypeMustBeNameOrRef,
            value,
            `\`${member.name}\` must be a type name string literal or a type reference.`
          );
          break;
        }
        const node = ts.isIdentifier(value) ? value : undefined;
        if (member.name === "input") {
          shaperParts.inputType = typeName;
          shaperParts.inputTypeNode = node;
        } else {
          shaperParts.outputType = typeName;
          shaperParts.outputTypeNode = node;
        }
        break;
      }

      case "canRepeat":
        if (kind !== "shaper") break;
        if (value.kind === ts.SyntaxKind.TrueKeyword) {
          shaperParts.canRepeat = true;
        } else if (value.kind === ts.SyntaxKind.FalseKeyword) {
          shaperParts.canRepeat = false;
        } else {
          addDiag(DescriptorDiagCode.CanRepeatMustBeBoolean, value, "`canRepeat` must be a boolean literal.");
        }
        break;

      case "onPageEntered":
        if (ts.isFunctionExpression(value) || ts.isArrowFunction(value)) {
          onPageEnteredNode = value;
        } else {
          addDiag(DescriptorDiagCode.OnPageEnteredMustBeFunction, value, "`onPageEntered` must be a function.");
        }
        break;

      case "onPageExited":
        if (ts.isFunctionExpression(value) || ts.isArrowFunction(value)) {
          onPageExitedNode = value;
        } else {
          addDiag(DescriptorDiagCode.OnPageExitedMustBeFunction, value, "`onPageExited` must be a function.");
        }
        break;

      case "label":
        if (ts.isStringLiteral(value)) {
          label = value.text;
        } else {
          addDiag(DescriptorDiagCode.LabelMustBeStringLiteral, value, "`label` must be a string literal.");
        }
        break;

      case "icon":
        if (ts.isStringLiteral(value)) {
          icon = value.text;
          iconSpan = spanOf(value);
        } else {
          addDiag(DescriptorDiagCode.IconMustBeStringLiteral, value, "`icon` must be a string literal.");
        }
        break;

      case "docs":
        if (ts.isStringLiteral(value)) {
          docs = value.text;
          docsSpan = spanOf(value);
        } else {
          addDiag(DescriptorDiagCode.DocsMustBeStringLiteral, value, "`docs` must be a string literal.");
        }
        break;

      case "tags":
        if (ts.isArrayLiteralExpression(value)) {
          tags = [];
          for (const elem of value.elements) {
            if (ts.isStringLiteral(elem)) {
              tags.push(elem.text);
            } else {
              addDiag(
                DescriptorDiagCode.TagElementMustBeStringLiteral,
                elem,
                "Each element of `tags` must be a string literal."
              );
            }
          }
        } else {
          addDiag(DescriptorDiagCode.TagsMustBeArrayLiteral, value, "`tags` must be an array literal.");
        }
        break;

      case "headOnly":
        if (value.kind === ts.SyntaxKind.TrueKeyword) {
          headOnly = true;
        } else if (value.kind === ts.SyntaxKind.FalseKeyword) {
          headOnly = false;
        } else {
          addDiag(DescriptorDiagCode.HeadOnlyMustBeBoolean, value, "`headOnly` must be a boolean literal.");
        }
        break;

      case "presenceGated":
        if (value.kind === ts.SyntaxKind.TrueKeyword) {
          presenceGated = true;
        } else if (value.kind === ts.SyntaxKind.FalseKeyword) {
          presenceGated = false;
        } else {
          addDiag(DescriptorDiagCode.PresenceGatedMustBeBoolean, value, "`presenceGated` must be a boolean literal.");
        }
        break;

      case "outputs":
        outputs = extractOutputs(value, checker, addDiag);
        break;
    }
  }

  if (name === undefined) {
    addDiag(DescriptorDiagCode.NamePropertyRequired, arg, "`name` property is required.");
  }
  if (onExecuteNode === undefined) {
    addDiag(DescriptorDiagCode.OnExecuteRequired, arg, `\`${bodyName}\` method is required.`);
  }
  if (kind === "shaper" && shaperParts.inputType !== undefined && shaperParts.outputType === undefined) {
    addDiag(
      DescriptorDiagCode.ShaperInputWithoutOutput,
      arg,
      "A shaper that declares `input` reads a value, and a shaper that reads a value produces one: declare its `output` too, or remove `input` to read the signal."
    );
  }

  let returnType: string | undefined;
  let returnTypeAnnotation: ts.TypeNode | undefined;
  if (kind === "sensor" && onExecuteNode) {
    if (configReturnType !== undefined) {
      returnType = configReturnType;
    } else {
      const annotated = extractReturnType(onExecuteNode, execIsAsync, addDiag);
      returnType = annotated?.name;
      returnTypeAnnotation = annotated?.node;
    }
  }

  if (diagnostics.length > 0) {
    return { diagnostics };
  }

  return {
    descriptor: {
      kind,
      id,
      idInsertOffset: arg.getStart(sourceFile) + 1,
      name: name!,
      returnType: kind === "sensor" ? returnType : undefined,
      returnTypeNode: kind === "sensor" ? returnTypeNode : undefined,
      returnTypeAnnotation,
      consumesWhenResult: configConsumesWhenResult,
      consumesWhenResultNode,
      args,
      paramsTypedByString,
      execIsAsync,
      onExecuteNode: onExecuteNode!,
      onPageEnteredNode,
      onPageExitedNode,
      label,
      icon,
      iconSpan,
      docs,
      docsSpan,
      tags,
      headOnly: kind === "sensor" ? headOnly : undefined,
      presenceGated: kind === "sensor" ? presenceGated : undefined,
      outputs: kind === "sensor" ? outputs : undefined,
      shaper: kind === "shaper" ? shaperParts : undefined,
    },
    diagnostics: [],
  };
}

/** Diagnostic sink shared by the extraction helpers. */
type AddDiag = (code: DescriptorDiagCode, node: ts.Node, message: string) => void;

/**
 * Resolve one config object member to its name and value expression. A plain
 * `name: value` member yields its initializer; a shorthand member yields the
 * referenced declaration's initializer. A spread, an accessor, a member with a
 * computed name, or an unresolvable shorthand yields undefined after pushing
 * its diagnostic. A method yields undefined: a caller whose config takes a
 * method reads it before calling here.
 */
function configMember(
  prop: ts.ObjectLiteralElementLike,
  checker: ts.TypeChecker,
  addDiag: AddDiag
): { name: string; value: ts.Expression } | undefined {
  if (ts.isSpreadAssignment(prop)) {
    addDiag(
      DescriptorDiagCode.ConfigMemberNotInline,
      prop,
      "Config members must be written as `name: value`; spread is not supported."
    );
    return undefined;
  }
  if (prop.name !== undefined && ts.isComputedPropertyName(prop.name)) {
    addDiag(
      DescriptorDiagCode.ConfigMemberNotInline,
      prop.name,
      "Config members must be written as `name: value`; a computed member name is not supported."
    );
    return undefined;
  }
  if (ts.isGetAccessorDeclaration(prop) || ts.isSetAccessorDeclaration(prop)) {
    addDiag(
      DescriptorDiagCode.ConfigMemberNotInline,
      prop,
      "Config members must be written as `name: value`; an accessor is not supported."
    );
    return undefined;
  }
  if (ts.isPropertyAssignment(prop)) {
    const name = memberNameText(prop.name);
    if (name === undefined) return undefined;
    return { name, value: prop.initializer };
  }
  if (ts.isShorthandPropertyAssignment(prop)) {
    const value = shorthandValueExpression(prop, checker);
    if (!value) {
      addDiag(
        DescriptorDiagCode.ShorthandMemberUnresolvable,
        prop,
        `Shorthand \`${prop.name.text}\` does not resolve to a declared value.`
      );
      return undefined;
    }
    return { name: prop.name.text, value };
  }
  return undefined;
}

/**
 * Extract a conversion descriptor from a `Conversion({...})` config object.
 * Validates member shapes (`from`/`to` present, `cost` a positive numeric
 * literal, `convert` a synchronous single-parameter function); the `from`/`to`
 * expressions are carried unresolved and resolve to type names during
 * compilation. The `convert` function is carried as the descriptor's
 * `onExecuteNode`.
 */
function extractConversionDescriptor(
  sourceFile: ts.SourceFile,
  checker: ts.TypeChecker,
  arg: ts.ObjectLiteralExpression,
  addDiag: (code: DescriptorDiagCode, node: ts.Node, message: string) => void,
  diagnostics: CompileDiagnostic[]
): ExtractionResult {
  let id: string | undefined;
  let fromNode: ts.Expression | undefined;
  let toNode: ts.Expression | undefined;
  let cost: number | undefined;
  let costSeen = false;
  let convertSeen = false;
  let convertNode: ts.FunctionExpression | ts.MethodDeclaration | ts.ArrowFunction | undefined;

  const checkConvertNode = (node: ts.FunctionExpression | ts.MethodDeclaration | ts.ArrowFunction): void => {
    const isAsync = node.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) ?? false;
    if (isAsync) {
      addDiag(DescriptorDiagCode.ConversionConvertMustBeSync, node, "`convert` must be a synchronous function.");
      return;
    }
    if (node.parameters.length !== 1) {
      addDiag(
        DescriptorDiagCode.ConversionConvertParamCount,
        node,
        "`convert` must take exactly one parameter (the value to convert)."
      );
      return;
    }
    convertNode = node;
  };

  for (const prop of arg.properties) {
    if (ts.isMethodDeclaration(prop) && memberNameText(prop.name) === "convert") {
      convertSeen = true;
      checkConvertNode(prop);
      continue;
    }
    const member = configMember(prop, checker, addDiag);
    if (!member) continue;
    const value = member.value;
    switch (member.name) {
      case "id":
        if (ts.isStringLiteral(value)) {
          id = value.text;
        } else {
          addDiag(DescriptorDiagCode.IdMustBeStringLiteral, value, "`id` must be a string literal.");
        }
        break;
      case "from":
        fromNode = value;
        break;
      case "to":
        toNode = value;
        break;
      case "cost":
        costSeen = true;
        if (ts.isNumericLiteral(value) && Number.parseFloat(value.text) > 0) {
          cost = Number.parseFloat(value.text);
        } else {
          addDiag(
            DescriptorDiagCode.ConversionCostMustBePositiveNumber,
            value,
            "`cost` must be a positive numeric literal."
          );
        }
        break;
      case "convert":
        convertSeen = true;
        if (ts.isFunctionExpression(value) || ts.isArrowFunction(value)) {
          checkConvertNode(value);
        } else {
          addDiag(DescriptorDiagCode.ConversionConvertMustBeFunction, value, "`convert` must be an inline function.");
        }
        break;
    }
  }

  if (fromNode === undefined) {
    addDiag(DescriptorDiagCode.ConversionTypeRequired, arg, "`from` property is required.");
  }
  if (toNode === undefined) {
    addDiag(DescriptorDiagCode.ConversionTypeRequired, arg, "`to` property is required.");
  }
  if (!costSeen) {
    addDiag(DescriptorDiagCode.ConversionCostMustBePositiveNumber, arg, "`cost` property is required.");
  }
  if (!convertSeen) {
    addDiag(DescriptorDiagCode.ConversionConvertRequired, arg, "`convert` function is required.");
  }

  if (diagnostics.length > 0) {
    return { diagnostics };
  }

  return {
    descriptor: {
      kind: "conversion",
      id,
      idInsertOffset: arg.getStart(sourceFile) + 1,
      name: "conversion",
      returnType: undefined,
      args: [],
      paramsTypedByString: new Map(),
      execIsAsync: false,
      onExecuteNode: convertNode!,
      onPageEnteredNode: null,
      onPageExitedNode: null,
      conversion: { fromNode: fromNode!, toNode: toNode!, cost: cost! },
    },
    diagnostics: [],
  };
}

/** Extract and validate the `outputs` array of a sensor config. Each malformed entry yields a precise diagnostic; valid entries are returned. */
function extractOutputs(node: ts.Expression, checker: ts.TypeChecker, addDiag: AddDiag): ExtractedOutput[] {
  if (!ts.isArrayLiteralExpression(node)) {
    addDiag(DescriptorDiagCode.OutputsMustBeArrayLiteral, node, "`outputs` must be an array literal.");
    return [];
  }

  const result: ExtractedOutput[] = [];
  const seenNames = new Set<string>();
  for (const elem of node.elements) {
    const output = extractOutput(elem, checker, addDiag);
    if (!output) continue;
    if (seenNames.has(output.name)) {
      addDiag(
        DescriptorDiagCode.DuplicateOutputName,
        elem,
        `Duplicate output name \`${output.name}\`. Output names must be unique within a sensor.`
      );
      continue;
    }
    seenNames.add(output.name);
    result.push(output);
  }
  return result;
}

/** Extract a single `outputs` entry: a `{ name, type, label?, icon?, docs?, tags?, writableResult? }` object literal. */
function extractOutput(node: ts.Expression, checker: ts.TypeChecker, addDiag: AddDiag): ExtractedOutput | undefined {
  if (!ts.isObjectLiteralExpression(node)) {
    addDiag(DescriptorDiagCode.OutputEntryMustBeObjectLiteral, node, "Each `outputs` entry must be an object literal.");
    return undefined;
  }

  let name: string | undefined;
  let type: string | undefined;
  let typeNode: ts.Expression | undefined;
  let label: string | undefined;
  let icon: string | undefined;
  let iconSpan: SourceSpan | undefined;
  let docs: string | undefined;
  let tags: string[] | undefined;
  let writableResult: boolean | undefined;

  for (const prop of node.properties) {
    const member = configMember(prop, checker, addDiag);
    if (!member) continue;
    const value = member.value;
    switch (member.name) {
      case "name":
        if (ts.isStringLiteral(value)) {
          name = value.text;
        } else {
          addDiag(DescriptorDiagCode.OutputNameMustBeStringLiteral, value, "Output `name` must be a string literal.");
        }
        break;
      case "writableResult":
        if (value.kind === ts.SyntaxKind.TrueKeyword) {
          writableResult = true;
        } else if (value.kind === ts.SyntaxKind.FalseKeyword) {
          writableResult = false;
        } else {
          addDiag(
            DescriptorDiagCode.OutputWritableResultMustBeBoolean,
            value,
            "Output `writableResult` must be a boolean literal."
          );
        }
        break;
      case "type":
        if (ts.isStringLiteral(value)) {
          type = value.text;
        } else if (ts.isIdentifier(value)) {
          type = value.text;
          typeNode = value;
        } else {
          addDiag(
            DescriptorDiagCode.OutputTypeMustBeStringLiteral,
            value,
            "Output `type` must be a type name string literal or a type reference."
          );
        }
        break;
      case "label":
        if (ts.isStringLiteral(value)) {
          label = value.text;
        } else {
          addDiag(DescriptorDiagCode.OutputLabelMustBeStringLiteral, value, "Output `label` must be a string literal.");
        }
        break;
      case "icon":
        if (ts.isStringLiteral(value)) {
          icon = value.text;
          iconSpan = spanOf(value);
        } else {
          addDiag(DescriptorDiagCode.OutputIconMustBeStringLiteral, value, "Output `icon` must be a string literal.");
        }
        break;
      case "docs":
        if (ts.isStringLiteral(value)) {
          docs = value.text;
        } else {
          addDiag(DescriptorDiagCode.OutputDocsMustBeStringLiteral, value, "Output `docs` must be a string literal.");
        }
        break;
      case "tags":
        if (ts.isArrayLiteralExpression(value)) {
          tags = [];
          for (const tagElem of value.elements) {
            if (ts.isStringLiteral(tagElem)) {
              tags.push(tagElem.text);
            } else {
              addDiag(
                DescriptorDiagCode.OutputTagElementMustBeStringLiteral,
                tagElem,
                "Each element of an output's `tags` must be a string literal."
              );
            }
          }
        } else {
          addDiag(DescriptorDiagCode.OutputTagsMustBeArrayLiteral, value, "Output `tags` must be an array literal.");
        }
        break;
    }
  }

  if (name === undefined) {
    addDiag(DescriptorDiagCode.OutputNameRequired, node, "Each `outputs` entry must have a `name` property.");
  }
  if (type === undefined) {
    addDiag(DescriptorDiagCode.OutputTypeRequired, node, "Each `outputs` entry must have a `type` property.");
  }
  if (name === undefined || type === undefined) return undefined;

  const result: ExtractedOutput = { name, type, label, icon, docs, tags };
  if (typeNode) {
    result.typeNode = typeNode;
  }
  if (iconSpan) {
    result.iconSpan = iconSpan;
  }
  if (writableResult !== undefined) {
    result.writableResult = writableResult;
  }
  return result;
}

/**
 * The arg specs of an action's `args` array. Adds each param whose `type` is
 * written as a string literal to `paramsTypedByString`: its name with the place
 * of that literal.
 */
function extractArgs(
  node: ts.Expression,
  checker: ts.TypeChecker,
  addDiag: AddDiag,
  paramsTypedByString: Map<string, SourceSpan>
): ExtractedArgSpec[] {
  if (!ts.isArrayLiteralExpression(node)) {
    addDiag(DescriptorDiagCode.ArgsMustBeArrayLiteral, node, "`args` must be an array literal.");
    return [];
  }

  const names: DeclaredArgNames = { choices: new Set(), args: new Map(), paramsTypedByString };
  const result: ExtractedArgSpec[] = [];
  for (const elem of node.elements) {
    const spec = extractArgSpec(elem, checker, addDiag, names);
    if (spec) result.push(spec);
  }
  return result;
}

/**
 * The names one action's `args` has declared so far, in source order: the
 * name of each `choice()`, and for each `args` property the name or id the
 * first `param()` or `modifier()` read through it was declared with; and for
 * each `param()` whose `type` is written as a string literal, the place of that
 * literal by the param's name.
 */
interface DeclaredArgNames {
  readonly choices: Set<string>;
  readonly args: Map<string, string>;
  readonly paramsTypedByString: Map<string, SourceSpan>;
}

/** Record a choice's name, declared at `nameNode`; a name an earlier choice of the action has is diagnosed there. */
function claimChoiceName(name: string, nameNode: ts.Node, names: DeclaredArgNames, addDiag: AddDiag): void {
  if (names.choices.has(name)) {
    addDiag(
      DescriptorDiagCode.DuplicateChoiceName,
      nameNode,
      `Duplicate choice name \`${name}\`. Rename one of the choices: two choices of one action may not share a name.`
    );
    return;
  }
  names.choices.add(name);
}

/**
 * Record the param or modifier `spec`, declared at `nameNode`; one the body
 * would read by the same `args` property as an earlier one of the action is
 * diagnosed there.
 */
function claimArgName(
  spec: ExtractedParam | ExtractedModifier,
  nameNode: ts.Node,
  names: DeclaredArgNames,
  addDiag: AddDiag
): void {
  const property = argPropertyName(spec);
  const declared = spec.kind === "param" ? spec.name : spec.id;
  const earlier = names.args.get(property);
  if (earlier === undefined) {
    names.args.set(property, declared);
    return;
  }
  const both =
    earlier === declared
      ? "this and an earlier param or modifier would both"
      : `\`${earlier}\` and \`${declared}\` would both`;
  addDiag(
    DescriptorDiagCode.DuplicateArgName,
    nameNode,
    `Duplicate argument name \`${property}\`: ${both} be read as \`args.${property}\`. ` +
      "Give each param and modifier of an action its own `args` property: rename a param, or use another modifier."
  );
}

/** The functions an element of `args` is a call of. */
const ARG_SPEC_BUILDERS: ReadonlySet<string> = new Set([
  "modifier",
  "param",
  "choice",
  "optional",
  "repeated",
  "conditional",
  "seq",
]);

/** The 1-based source span of `node`. */
export function spanOf(node: ts.Node): SourceSpan {
  const sourceFile = node.getSourceFile();
  const start = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
  const end = sourceFile.getLineAndCharacterOfPosition(node.getEnd());
  return { line: start.line + 1, column: start.character + 1, endLine: end.line + 1, endColumn: end.character + 1 };
}

function extractArgSpec(
  node: ts.Expression,
  checker: ts.TypeChecker,
  addDiag: AddDiag,
  names: DeclaredArgNames
): ExtractedArgSpec | undefined {
  if (!ts.isCallExpression(node)) {
    addDiag(
      DescriptorDiagCode.ArgSpecMustBeCallExpression,
      node,
      "Each arg spec must be a call expression (e.g., `param(...)`, `modifier(...)`, `choice(...)`)."
    );
    return undefined;
  }

  if (!ts.isIdentifier(node.expression)) {
    addDiag(DescriptorDiagCode.UnrecognizedArgSpecCall, node.expression, "Unrecognized arg spec call.");
    return undefined;
  }

  const callee = node.expression.text;
  if (node.typeArguments !== undefined && ARG_SPEC_BUILDERS.has(callee)) {
    addDiag(
      DescriptorDiagCode.ArgSpecTypeArguments,
      node.typeArguments[0] ?? node.expression,
      `Type arguments on \`${callee}()\` are not supported. Remove them: the call's own arguments give \`args\` its properties.`
    );
    return undefined;
  }
  switch (callee) {
    case "modifier":
      return extractModifierSpec(node, checker, addDiag, names);
    case "param":
      return extractParamSpec(node, checker, addDiag, names);
    case "choice":
      return extractChoiceSpec(node, checker, addDiag, names);
    case "optional":
      return extractOptionalSpec(node, checker, addDiag, names);
    case "repeated":
      return extractRepeatedSpec(node, checker, addDiag, names);
    case "conditional":
      return extractConditionalSpec(node, checker, addDiag, names);
    case "seq":
      return extractSeqSpec(node, checker, addDiag, names);
    default:
      addDiag(
        DescriptorDiagCode.UnrecognizedArgSpecCall,
        node.expression,
        `Unrecognized arg spec function: \`${callee}\`.`
      );
      return undefined;
  }
}

function extractModifierSpec(
  node: ts.CallExpression,
  checker: ts.TypeChecker,
  addDiag: AddDiag,
  names: DeclaredArgNames
): ExtractedArgSpec | undefined {
  const args = node.arguments;
  if (args.length < 1 || !ts.isStringLiteral(args[0])) {
    addDiag(
      DescriptorDiagCode.ModifierIdMustBeStringLiteral,
      args[0] ?? node,
      "`modifier()` first argument must be a string literal id."
    );
    return undefined;
  }

  const id = args[0].text;
  const isExistingRef = id.startsWith("modifier.");

  if (args.length < 2 && !isExistingRef) {
    addDiag(
      DescriptorDiagCode.ModifierOptsMustBeObjectLiteral,
      node,
      "`modifier()` requires a second argument with `{ label }` for custom modifiers."
    );
    return undefined;
  }

  if (isExistingRef && args.length < 2) {
    const shared: ExtractedModifier = { kind: "modifier", id, label: "" };
    claimArgName(shared, args[0], names, addDiag);
    return shared;
  }

  if (!ts.isObjectLiteralExpression(args[1])) {
    addDiag(
      DescriptorDiagCode.ModifierOptsMustBeObjectLiteral,
      args[1],
      "`modifier()` second argument must be an object literal."
    );
    return undefined;
  }

  let label: string | undefined;
  let icon: string | undefined;
  let iconSpan: SourceSpan | undefined;

  for (const prop of args[1].properties) {
    const member = configMember(prop, checker, addDiag);
    if (!member) continue;
    const value = member.value;
    if (member.name === "label") {
      if (ts.isStringLiteral(value)) {
        label = value.text;
      } else {
        addDiag(
          DescriptorDiagCode.ModifierLabelMustBeStringLiteral,
          value,
          "`modifier()` label must be a string literal."
        );
      }
    } else if (member.name === "icon") {
      if (ts.isStringLiteral(value)) {
        icon = value.text;
        iconSpan = spanOf(value);
      } else {
        addDiag(
          DescriptorDiagCode.ModifierIconMustBeStringLiteral,
          value,
          "`modifier()` icon must be a string literal."
        );
      }
    }
  }

  if (label === undefined) {
    addDiag(DescriptorDiagCode.ModifierLabelRequired, args[1], "`modifier()` requires a `label` property.");
    return undefined;
  }

  const result: ExtractedModifier = { kind: "modifier", id, label, icon };
  if (iconSpan) {
    result.iconSpan = iconSpan;
  }
  claimArgName(result, args[0], names, addDiag);
  return result;
}

function extractParamSpec(
  node: ts.CallExpression,
  checker: ts.TypeChecker,
  addDiag: AddDiag,
  names: DeclaredArgNames
): ExtractedParam | undefined {
  const args = node.arguments;
  if (args.length < 2 || !ts.isStringLiteral(args[0])) {
    addDiag(
      DescriptorDiagCode.ParamNameMustBeStringLiteral,
      args[0] ?? node,
      "`param()` first argument must be a string literal name."
    );
    return undefined;
  }

  const paramName = args[0].text;

  if (!ts.isObjectLiteralExpression(args[1])) {
    addDiag(
      DescriptorDiagCode.ParamOptsMustBeObjectLiteral,
      args[1],
      "`param()` second argument must be an object literal."
    );
    return undefined;
  }

  let type: string | undefined;
  let typeNode: ts.Expression | undefined;
  let defaultValue: number | string | boolean | null | undefined;
  let hasDefault = false;
  let anonymous = false;
  let label: string | undefined;
  let icon: string | undefined;
  let iconSpan: SourceSpan | undefined;

  for (const prop of args[1].properties) {
    const member = configMember(prop, checker, addDiag);
    if (!member) continue;
    const value = member.value;

    if (member.name === "type") {
      if (ts.isStringLiteral(value)) {
        type = value.text;
        names.paramsTypedByString.set(paramName, spanOf(value));
      } else if (ts.isIdentifier(value)) {
        type = value.text;
        typeNode = value;
      } else {
        addDiag(
          DescriptorDiagCode.ParamTypeMustBeStringLiteral,
          value,
          "Param `type` must be a type name string literal or a type reference."
        );
      }
    } else if (member.name === "default") {
      hasDefault = true;
      defaultValue = extractLiteralValue(value);
      if (defaultValue === undefined && !isNullishLiteral(value)) {
        addDiag(DescriptorDiagCode.ParamDefaultMustBeLiteral, value, "Param `default` must be a literal value.");
      }
    } else if (member.name === "anonymous") {
      if (value.kind === ts.SyntaxKind.TrueKeyword) {
        anonymous = true;
      } else if (value.kind === ts.SyntaxKind.FalseKeyword) {
        anonymous = false;
      } else {
        addDiag(DescriptorDiagCode.ParamAnonymousMustBeBoolean, value, "Param `anonymous` must be a boolean literal.");
      }
    } else if (member.name === "label") {
      if (ts.isStringLiteral(value)) {
        label = value.text;
      } else {
        addDiag(DescriptorDiagCode.ParamLabelMustBeStringLiteral, value, "`param()` label must be a string literal.");
      }
    } else if (member.name === "icon") {
      if (ts.isStringLiteral(value)) {
        icon = value.text;
        iconSpan = spanOf(value);
      } else {
        addDiag(DescriptorDiagCode.ParamIconMustBeStringLiteral, value, "`param()` icon must be a string literal.");
      }
    }
  }

  if (type === undefined) {
    addDiag(DescriptorDiagCode.ParamDefinitionMissingType, args[1], "Param definition must have a `type` property.");
    return undefined;
  }

  const result: ExtractedParam = { kind: "param", name: paramName, type, anonymous };
  if (typeNode) {
    result.typeNode = typeNode;
  }
  if (hasDefault) {
    result.defaultValue = defaultValue;
  }
  if (label !== undefined) {
    result.label = label;
  }
  if (icon !== undefined) {
    result.icon = icon;
    result.iconSpan = iconSpan;
  }
  claimArgName(result, args[0], names, addDiag);
  return result;
}

function extractChoiceSpec(
  node: ts.CallExpression,
  checker: ts.TypeChecker,
  addDiag: AddDiag,
  names: DeclaredArgNames
): ExtractedArgSpec | undefined {
  const args = node.arguments;
  if (args.length === 0) {
    addDiag(DescriptorDiagCode.ChoiceRequiresArguments, node, "`choice()` requires at least one argument.");
    return undefined;
  }

  let name: string | undefined;
  let startIdx = 0;

  if (ts.isStringLiteral(args[0])) {
    name = args[0].text;
    startIdx = 1;
    claimChoiceName(name, args[0], names, addDiag);
  }

  const items: ExtractedArgSpec[] = [];
  for (let i = startIdx; i < args.length; i++) {
    const spec = extractArgSpec(args[i], checker, addDiag, names);
    if (spec) items.push(spec);
  }

  if (items.length === 0) {
    addDiag(DescriptorDiagCode.ChoiceRequiresArguments, node, "`choice()` requires at least one spec argument.");
    return undefined;
  }

  return { kind: "choice", name, items };
}

function extractOptionalSpec(
  node: ts.CallExpression,
  checker: ts.TypeChecker,
  addDiag: AddDiag,
  names: DeclaredArgNames
): ExtractedArgSpec | undefined {
  if (node.arguments.length !== 1) {
    addDiag(DescriptorDiagCode.OptionalRequiresOneArgument, node, "`optional()` requires exactly one argument.");
    return undefined;
  }

  const item = extractArgSpec(node.arguments[0], checker, addDiag, names);
  if (!item) return undefined;
  return { kind: "optional", item };
}

function extractRepeatedSpec(
  node: ts.CallExpression,
  checker: ts.TypeChecker,
  addDiag: AddDiag,
  names: DeclaredArgNames
): ExtractedArgSpec | undefined {
  if (node.arguments.length < 1) {
    addDiag(DescriptorDiagCode.RepeatedRequiresModifier, node, "`repeated()` requires at least one argument.");
    return undefined;
  }

  const item = extractArgSpec(node.arguments[0], checker, addDiag, names);
  if (!item) return undefined;

  let min: number | undefined;
  let max: number | undefined;

  if (node.arguments.length >= 2) {
    if (!ts.isObjectLiteralExpression(node.arguments[1])) {
      addDiag(
        DescriptorDiagCode.RepeatedOptsMustBeObjectLiteral,
        node.arguments[1],
        "`repeated()` second argument must be an object literal."
      );
      return undefined;
    }
    for (const prop of node.arguments[1].properties) {
      const member = configMember(prop, checker, addDiag);
      if (!member) continue;
      const value = member.value;
      if (member.name === "min") {
        if (ts.isNumericLiteral(value)) {
          min = Number.parseFloat(value.text);
        } else {
          addDiag(
            DescriptorDiagCode.RepeatedBoundMustBeNumericLiteral,
            value,
            "`repeated()` `min` must be a numeric literal."
          );
        }
      } else if (member.name === "max") {
        if (ts.isNumericLiteral(value)) {
          max = Number.parseFloat(value.text);
        } else {
          addDiag(
            DescriptorDiagCode.RepeatedBoundMustBeNumericLiteral,
            value,
            "`repeated()` `max` must be a numeric literal."
          );
        }
      }
    }
  }

  return { kind: "repeated", item, min, max };
}

function extractConditionalSpec(
  node: ts.CallExpression,
  checker: ts.TypeChecker,
  addDiag: AddDiag,
  names: DeclaredArgNames
): ExtractedArgSpec | undefined {
  if (node.arguments.length < 2) {
    addDiag(
      DescriptorDiagCode.ConditionalRequiresAtLeastTwoArguments,
      node,
      "`conditional()` requires at least two arguments: condition and thenItem."
    );
    return undefined;
  }

  if (!ts.isStringLiteral(node.arguments[0])) {
    addDiag(
      DescriptorDiagCode.ConditionalConditionMustBeStringLiteral,
      node.arguments[0],
      "`conditional()` first argument must be a string literal condition name."
    );
    return undefined;
  }
  const condition = node.arguments[0].text;

  const thenItem = extractArgSpec(node.arguments[1], checker, addDiag, names);
  if (!thenItem) return undefined;

  let elseItem: ExtractedArgSpec | undefined;
  if (node.arguments.length >= 3) {
    elseItem = extractArgSpec(node.arguments[2], checker, addDiag, names) ?? undefined;
  }

  return { kind: "conditional", condition, thenItem, elseItem };
}

function extractSeqSpec(
  node: ts.CallExpression,
  checker: ts.TypeChecker,
  addDiag: AddDiag,
  names: DeclaredArgNames
): ExtractedArgSpec | undefined {
  if (node.arguments.length === 0) {
    addDiag(DescriptorDiagCode.SeqRequiresArguments, node, "`seq()` requires at least one argument.");
    return undefined;
  }

  const items: ExtractedArgSpec[] = [];
  for (const a of node.arguments) {
    const spec = extractArgSpec(a, checker, addDiag, names);
    if (spec) items.push(spec);
  }
  return { kind: "seq", items };
}

function extractReturnType(
  funcNode: ts.FunctionExpression | ts.MethodDeclaration | ts.ArrowFunction,
  isAsync: boolean,
  addDiag: (code: DescriptorDiagCode, node: ts.Node, message: string) => void
): { name: string; node: ts.TypeNode } | undefined {
  const typeNode = funcNode.type;
  if (!typeNode) {
    addDiag(
      DescriptorDiagCode.SensorReturnTypeRequired,
      funcNode,
      "Sensor `onExecute` must have an explicit return type annotation."
    );
    return undefined;
  }

  let effectiveType = typeNode;

  if (isAsync && ts.isTypeReferenceNode(typeNode)) {
    const typeName = typeNode.typeName;
    if (ts.isIdentifier(typeName) && typeName.text === "Promise" && typeNode.typeArguments?.length === 1) {
      effectiveType = typeNode.typeArguments[0];
    }
  }

  const returnTypeName = extractTypeNodeText(effectiveType);
  if (!returnTypeName) {
    addDiag(
      DescriptorDiagCode.SensorReturnTypeRequired,
      typeNode,
      "Sensor `onExecute` return type must be a type name."
    );
    return undefined;
  }

  if (returnTypeName === "void") {
    addDiag(DescriptorDiagCode.SensorReturnTypeMustNotBeVoid, typeNode, "Sensor `onExecute` must not return void.");
    return undefined;
  }

  return { name: returnTypeName, node: effectiveType };
}

function extractTypeNodeText(typeNode: ts.TypeNode): string | undefined {
  if (ts.isTypeReferenceNode(typeNode) && ts.isIdentifier(typeNode.typeName)) {
    return typeNode.typeName.text;
  }
  if (typeNode.kind === ts.SyntaxKind.NumberKeyword) return "number";
  if (typeNode.kind === ts.SyntaxKind.StringKeyword) return "string";
  if (typeNode.kind === ts.SyntaxKind.BooleanKeyword) return "boolean";
  if (typeNode.kind === ts.SyntaxKind.VoidKeyword) return "void";

  if (ts.isUnionTypeNode(typeNode)) {
    const nonNullTypes = typeNode.types.filter(
      (t) => t.kind !== ts.SyntaxKind.NullKeyword && t.kind !== ts.SyntaxKind.UndefinedKeyword
    );
    const hasNull = typeNode.types.some(
      (t) => t.kind === ts.SyntaxKind.NullKeyword || t.kind === ts.SyntaxKind.UndefinedKeyword
    );
    if (nonNullTypes.length === 1 && hasNull) {
      const baseName = extractTypeNodeText(nonNullTypes[0]);
      if (baseName) return `${baseName}?`;
    }
  }

  return undefined;
}

/** The text of a member name written as an identifier or a string literal; undefined for any other name. */
function memberNameText(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name)) return name.text;
  if (ts.isStringLiteral(name)) return name.text;
  return undefined;
}

function extractLiteralValue(node: ts.Expression): number | string | boolean | null | undefined {
  if (ts.isNumericLiteral(node)) return Number.parseFloat(node.text);
  if (ts.isStringLiteral(node)) return node.text;
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (node.kind === ts.SyntaxKind.NullKeyword) return null;
  if (
    ts.isPrefixUnaryExpression(node) &&
    node.operator === ts.SyntaxKind.MinusToken &&
    ts.isNumericLiteral(node.operand)
  ) {
    return -Number.parseFloat(node.operand.text);
  }
  return undefined;
}

function isNullishLiteral(node: ts.Expression): boolean {
  return node.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(node) && node.text === "undefined");
}
