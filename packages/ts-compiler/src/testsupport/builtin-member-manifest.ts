import { CompileDiagCode, LoweringDiagCode, ValidatorDiagCode } from "../compiler/diag-codes.js";

/**
 * Member manifest of the built-ins: for every key `ambientMembers` gives (each
 * member the global scope of the ambient declaration offers, and each
 * parameter a call of one can leave out), the uses that pin its state, checked
 * by `src/compiler/builtin-member-agreement.spec.ts`.
 *
 * A use is a short label, a small source (the body of a sensor's `onExecute`,
 * its return type, and declarations above the sensor when it needs them) and
 * exactly one state:
 *
 * - WORKS: the source compiles with no TypeScript error and no diagnostic,
 *   runs to completion, and returns `expected`, the value TypeScript gives for
 *   the same source. Where `docs/specs/user-code-builtins.md` states a
 *   departure from TypeScript, `expected` is the spec's value and a comment on
 *   the use names the rule.
 * - REFUSED, kept: the compile reports `code`, and the spec keeps the refusal:
 *   the declaration exists for TypeScript's typing and its direct use is not
 *   supported ("The rule", second paragraph).
 * - REFUSED, interim: the compile reports `code`, and the spec gives the use a
 *   result, `right`, that the compiler does not produce.
 * - DIVERGES: the source neither reaches `right` (TypeScript's value or the
 *   spec's, or the refusal the spec asks for) nor is refused precisely: it
 *   returns another value, faults, or is refused with a diagnostic that
 *   misdescribes the author's situation. `today` says what it does.
 *
 * The test enforces a one-way ratchet, as the equivalence manifest does:
 *
 * - A WORKS use that stops compiling or returns another value fails the test.
 *   Never delete a WORKS use.
 * - A REFUSED use whose code changes or disappears fails the test. When the
 *   compiler conforms, the use moves to WORKS.
 * - A DIVERGES use that reaches `right` fails the test until it moves to WORKS
 *   (or to REFUSED, kept, where `right` is a refusal). A use is added here
 *   only when a divergence is found.
 *
 * A member's key holds its read, or its call with only the parameters every
 * call gives, a use for each result the spec's table names that this use
 * does not show, and a use for each divergence found and settled under it
 * (such as a receiver evaluated once, a negative start, a count past the
 * end). A parameter's key holds the uses that give the parameter; for
 * a rest parameter, the forms other than the member's own use (one, several).
 * A callback's own parameters (the index, the list) and a further overload
 * with the same parameters get a use under the member's key. Operands are
 * present values.
 */

/** A value a use returns: the sensor's number, string or boolean. */
export type UseValue = number | string | boolean;

/**
 * A refusal that is a use's right outcome: the diagnostic `code` where one is
 * named, or, with no `code`, any diagnostic, where the spec asks for a precise
 * refusal of its own and names no code.
 */
export interface UseRefusal {
  refused: true;
  code?: number;
}

interface UseSource {
  /** Short label; the test title is the key and this label. */
  label: string;
  /** The return type of the sensor's `onExecute`. */
  returns: "number" | "string" | "boolean";
  /** The body of `onExecute`. */
  body: string;
  /** Declarations placed above the sensor, when the body needs them. */
  above?: string;
}

/** One use of a member or parameter and its pinned state (see the module comment). */
export type MemberUse = UseSource &
  (
    | { state: "works"; expected: UseValue }
    | { state: "refused-kept"; code: number }
    | { state: "refused-interim"; code: number; right: UseValue }
    | { state: "diverges"; right: UseValue | UseRefusal; today: string }
  );

type Returns = UseSource["returns"];

function works(label: string, returns: Returns, body: string, expected: UseValue, above?: string): MemberUse {
  return { label, returns, body, above, state: "works", expected };
}

function refusedKept(label: string, returns: Returns, body: string, code: number, above?: string): MemberUse {
  return { label, returns, body, above, state: "refused-kept", code };
}

function refusedInterim(
  label: string,
  returns: Returns,
  body: string,
  code: number,
  right: UseValue,
  above?: string
): MemberUse {
  return { label, returns, body, above, state: "refused-interim", code, right };
}

function diverges(
  label: string,
  returns: Returns,
  body: string,
  right: UseValue | UseRefusal,
  today: string,
  above?: string
): MemberUse {
  return { label, returns, body, above, state: "diverges", right, today };
}

/** The spec's table: the `prototype` members are not declared, so TypeScript rejects a use. */
const NOT_DECLARED: UseRefusal = { refused: true, code: CompileDiagCode.TypeScriptError };

/** What a declared global's use does where the compiler does not know the global. */
const UNDEFINED_VARIABLE = "is refused as an undefined variable";

const ASYNC_ONE = "async function one(): Promise<number> { return 1; }";

/** The uses of every key, keyed as `ambientMembers` keys it. */
export const MEMBER_USES: Readonly<Record<string, readonly MemberUse[]>> = {
  NaN: [diverges("read", "number", "return NaN;", Number.NaN, UNDEFINED_VARIABLE)],
  Infinity: [works("read", "number", "return Infinity;", Number.POSITIVE_INFINITY)],
  parseInt: [diverges("plain", "number", 'return parseInt("12abc");', 12, UNDEFINED_VARIABLE)],
  "parseInt(radix)": [diverges("a radix", "number", 'return parseInt("ff", 16);', 255, UNDEFINED_VARIABLE)],
  parseFloat: [diverges("plain", "number", 'return parseFloat("1.5e3x");', 1500, UNDEFINED_VARIABLE)],
  isNaN: [diverges("plain", "boolean", "const n = 5; return isNaN(n);", false, UNDEFINED_VARIABLE)],
  isFinite: [diverges("plain", "boolean", "const n = 5; return isFinite(n);", true, UNDEFINED_VARIABLE)],
  Object: [
    refusedKept("as a type", "number", "const o: Object = {}; return 1;", ValidatorDiagCode.UnsupportedTypeReference),
  ],
  Function: [
    refusedKept(
      "as a type",
      "number",
      "const f: Function = () => 1; return 1;",
      ValidatorDiagCode.UnsupportedTypeReference
    ),
  ],
  CallableFunction: [
    refusedKept(
      "as a type",
      "number",
      "const f: CallableFunction = () => 1; return 1;",
      ValidatorDiagCode.UnsupportedTypeReference
    ),
  ],
  NewableFunction: [
    refusedKept(
      "as a type",
      "number",
      "const f: NewableFunction = {}; return 1;",
      ValidatorDiagCode.UnsupportedTypeReference
    ),
  ],
  IArguments: [
    refusedKept(
      "as a type",
      "number",
      "const a: IArguments = {}; return 1;",
      ValidatorDiagCode.UnsupportedTypeReference
    ),
  ],
  RegExp: [
    refusedKept("as a type", "number", "const r: RegExp = {}; return 1;", ValidatorDiagCode.UnsupportedTypeReference),
  ],
  "SymbolConstructor.iterator": [
    refusedKept("read", "number", "const k = Symbol.iterator; return 1;", ValidatorDiagCode.ForbiddenGlobalAccess),
  ],
  Symbol: [refusedKept("as a value", "number", "const s = Symbol; return 1;", ValidatorDiagCode.ForbiddenGlobalAccess)],
  "IteratorYieldResult.done": [
    works(
      "read",
      "boolean",
      "const r: IteratorYieldResult<number> = { done: false, value: 4 }; return r.done === false;",
      true
    ),
  ],
  "IteratorYieldResult.value": [
    works("read", "number", "const r: IteratorYieldResult<number> = { value: 4 }; return r.value;", 4),
  ],
  "IteratorReturnResult.done": [
    works("read", "boolean", "const r: IteratorReturnResult<number> = { done: true, value: 4 }; return r.done;", true),
  ],
  "IteratorReturnResult.value": [
    works("read", "number", "const r: IteratorReturnResult<number> = { done: true, value: 4 }; return r.value;", 4),
  ],
  IteratorResult: [
    works(
      "as a type",
      "number",
      "const r: IteratorResult<number> = { done: false, value: 5 }; return r.done ? 0 : r.value;",
      5
    ),
  ],
  // An iterator is reachable only through `Symbol.iterator`, which is refused, so
  // the iterator members are used on a parameter of a function nothing calls.
  "Iterator.next": [
    refusedKept(
      "call",
      "number",
      "return 1;",
      LoweringDiagCode.BuiltinMethodCallNotSupported,
      "function step(it: Iterator<number>): number { const r = it.next(); return r.done ? 0 : r.value; }"
    ),
  ],
  "Iterator.next([value])": [
    refusedKept(
      "a value",
      "number",
      "return 1;",
      LoweringDiagCode.BuiltinMethodCallNotSupported,
      "function step(it: Iterator<number>): number { const r = it.next(5); return r.done ? 0 : r.value; }"
    ),
  ],
  "Iterator.return": [
    refusedKept(
      "call",
      "number",
      "return 1;",
      LoweringDiagCode.BuiltinMethodCallNotSupported,
      "function stop(it: Iterator<number>): number { const r = it.return?.(); return 1; }"
    ),
  ],
  "Iterator.return(value)": [
    refusedKept(
      "a value",
      "number",
      "return 1;",
      LoweringDiagCode.BuiltinMethodCallNotSupported,
      "function stop(it: Iterator<number>): number { const r = it.return?.(5); return 1; }"
    ),
  ],
  "Iterator.throw": [
    refusedKept(
      "call",
      "number",
      "return 1;",
      LoweringDiagCode.BuiltinMethodCallNotSupported,
      "function fail(it: Iterator<number>): number { const r = it.throw?.(); return 1; }"
    ),
  ],
  "Iterator.throw(e)": [
    refusedKept(
      "a value",
      "number",
      "return 1;",
      LoweringDiagCode.BuiltinMethodCallNotSupported,
      "function fail(it: Iterator<number>): number { const r = it.throw?.(5); return 1; }"
    ),
  ],
  "Iterable.[Symbol.iterator]": [
    refusedKept(
      "for...of over an Iterable",
      "number",
      "const xs = [3, 4]; return first(xs);",
      LoweringDiagCode.ForOfOnNonListType,
      "function first(it: Iterable<number>): number { for (const v of it) { return v; } return 0; }"
    ),
  ],
  "IterableIterator.[Symbol.iterator]": [
    refusedKept(
      "call",
      "number",
      "return 1;",
      ValidatorDiagCode.ForbiddenGlobalAccess,
      "function again(it: IterableIterator<number>): number { const j = it[Symbol.iterator](); return 1; }"
    ),
  ],
  PromiseConstructorLike: [
    works(
      "as a type",
      "number",
      "const p: PromiseConstructorLike | undefined = undefined; return p === undefined ? 1 : 2;",
      1
    ),
  ],
  // biome-ignore lint/suspicious/noApproximativeNumericConstant: the expected value is written as a literal
  "Math.E": [works("read", "number", "return Math.E;", 2.718281828459045)],
  // biome-ignore lint/suspicious/noApproximativeNumericConstant: the expected value is written as a literal
  "Math.LN10": [works("read", "number", "return Math.LN10;", 2.302585092994046)],
  // biome-ignore lint/suspicious/noApproximativeNumericConstant: the expected value is written as a literal
  "Math.LN2": [works("read", "number", "return Math.LN2;", 0.6931471805599453)],
  // biome-ignore lint/suspicious/noApproximativeNumericConstant: the expected value is written as a literal
  "Math.LOG2E": [works("read", "number", "return Math.LOG2E;", 1.4426950408889634)],
  // biome-ignore lint/suspicious/noApproximativeNumericConstant: the expected value is written as a literal
  "Math.LOG10E": [works("read", "number", "return Math.LOG10E;", 0.4342944819032518)],
  // biome-ignore lint/suspicious/noApproximativeNumericConstant: the expected value is written as a literal
  "Math.PI": [works("read", "number", "return Math.PI;", 3.141592653589793)],
  // biome-ignore lint/suspicious/noApproximativeNumericConstant: the expected value is written as a literal
  "Math.SQRT1_2": [works("read", "number", "return Math.SQRT1_2;", 0.7071067811865476)],
  // biome-ignore lint/suspicious/noApproximativeNumericConstant: the expected value is written as a literal
  "Math.SQRT2": [works("read", "number", "return Math.SQRT2;", 1.4142135623730951)],
  "Math.abs": [works("plain", "number", "return Math.abs(-3);", 3)],
  "Math.acos": [works("plain", "number", "return Math.acos(0.5);", 1.0471975511965979)],
  "Math.asin": [works("plain", "number", "return Math.asin(0.5);", 0.5235987755982989)],
  "Math.atan": [works("plain", "number", "return Math.atan(1);", 0.7853981633974483)],
  "Math.atan2": [works("plain", "number", "return Math.atan2(1, 2);", 0.4636476090008061)],
  "Math.ceil": [works("plain", "number", "return Math.ceil(1.2);", 2)],
  "Math.cos": [works("plain", "number", "return Math.cos(1);", 0.5403023058681398)],
  "Math.exp": [works("plain", "number", "return Math.exp(2);", 7.38905609893065)],
  "Math.floor": [works("plain", "number", "return Math.floor(1.8);", 1)],
  "Math.log": [works("plain", "number", "return Math.log(5);", 1.6094379124341003)],
  "Math.max": [
    refusedInterim(
      "no argument",
      "number",
      "return Math.max();",
      LoweringDiagCode.MathMinMaxRequiresTwoArgs,
      Number.NEGATIVE_INFINITY
    ),
  ],
  "Math.max(values)": [
    refusedInterim("one value", "number", "return Math.max(4);", LoweringDiagCode.MathMinMaxRequiresTwoArgs, 4),
    works("two values", "number", "return Math.max(1, 5);", 5),
    refusedInterim(
      "three values",
      "number",
      "return Math.max(1, 7, 3);",
      LoweringDiagCode.MathMinMaxRequiresTwoArgs,
      7
    ),
  ],
  "Math.min": [
    refusedInterim(
      "no argument",
      "number",
      "return Math.min();",
      LoweringDiagCode.MathMinMaxRequiresTwoArgs,
      Number.POSITIVE_INFINITY
    ),
  ],
  "Math.min(values)": [
    refusedInterim("one value", "number", "return Math.min(4);", LoweringDiagCode.MathMinMaxRequiresTwoArgs, 4),
    works("two values", "number", "return Math.min(1, 5);", 1),
    refusedInterim(
      "three values",
      "number",
      "return Math.min(3, 0, 7);",
      LoweringDiagCode.MathMinMaxRequiresTwoArgs,
      0
    ),
  ],
  "Math.pow": [works("plain", "number", "return Math.pow(2, 10);", 1024)],
  "Math.random": [works("in [0, 1)", "boolean", "const r = Math.random(); return r >= 0 && r < 1;", true)],
  "Math.round": [works("plain", "number", "return Math.round(2.5);", 3)],
  "Math.sin": [works("plain", "number", "return Math.sin(1);", 0.8414709848078965)],
  "Math.sqrt": [works("plain", "number", "return Math.sqrt(3);", 1.7320508075688772)],
  "Math.tan": [works("plain", "number", "return Math.tan(1);", 1.5574077246549023)],
  Math: [diverges("as a value", "number", "const m = Math; return m.abs(-1);", 1, UNDEFINED_VARIABLE)],
  "String.toString": [works("plain", "string", 'const s = "ab"; return s.toString();', "ab")],
  "String.charAt": [works("plain", "string", 'const s = "abc"; return s.charAt(1);', "b")],
  "String.charCodeAt": [works("plain", "number", 'const s = "abc"; return s.charCodeAt(1);', 98)],
  "String.concat": [works("no text", "string", 'const s = "a"; return s.concat();', "a")],
  "String.concat(strings)": [
    works("one text", "string", 'const s = "a"; return s.concat("b");', "ab"),
    works("several texts", "string", 'const s = "a"; return s.concat("b", "c");', "abc"),
  ],
  "String.indexOf": [works("plain", "number", 'const s = "abcabc"; return s.indexOf("c");', 2)],
  "String.indexOf(position)": [works("a position", "number", 'const s = "abcabc"; return s.indexOf("c", 3);', 5)],
  "String.lastIndexOf": [works("plain", "number", 'const s = "abcabc"; return s.lastIndexOf("a");', 3)],
  "String.lastIndexOf(position)": [
    works("a position", "number", 'const s = "abcabc"; return s.lastIndexOf("a", 2);', 0),
  ],
  "String.slice": [works("no argument", "string", 'const s = "abcd"; return s.slice();', "abcd")],
  "String.slice(start)": [
    works("a start", "string", 'const s = "abcd"; return s.slice(1);', "bcd"),
    works("a negative start", "string", 'const s = "abcd"; return s.slice(-2);', "cd"),
  ],
  "String.slice(end)": [works("a start and an end", "string", 'const s = "abcd"; return s.slice(1, 3);', "bc")],
  "String.substring": [works("a start", "string", 'const s = "abcd"; return s.substring(1);', "bcd")],
  "String.substring(end)": [works("an end", "string", 'const s = "abcd"; return s.substring(1, 3);', "bc")],
  "String.toLowerCase": [works("plain", "string", 'const s = "AbC"; return s.toLowerCase();', "abc")],
  "String.toUpperCase": [works("plain", "string", 'const s = "AbC"; return s.toUpperCase();', "ABC")],
  "String.trim": [works("plain", "string", 'const s = "  ab  "; return s.trim();', "ab")],
  "String.split": [works("plain", "string", 'const s = "a,b,c"; const parts = s.split(","); return parts[2];', "c")],
  "String.split(limit)": [works("a limit", "number", 'const s = "a,b,c"; return s.split(",", 2).length;', 2)],
  "String.valueOf": [works("plain", "string", 'const s = "ab"; return s.valueOf();', "ab")],
  "String.length": [works("read", "number", 'const s = "abc"; return s.length;', 3)],
  "String.[Symbol.iterator]": [
    refusedInterim(
      "for...of over a string",
      "string",
      'let out = ""; for (const c of "abc") { out = c + out; } return out;',
      LoweringDiagCode.ForOfOnNonListType,
      "cba"
    ),
  ],
  "String.[index]": [works("read", "string", 'const s = "abc"; return s[1];', "b")],
  // user-code-builtins.md: `String()` is empty text.
  "StringConstructor.(call)": [diverges("no argument", "string", "return String();", "", UNDEFINED_VARIABLE)],
  "StringConstructor.(call)(value)": [diverges("a value", "string", "return String(5);", "5", UNDEFINED_VARIABLE)],
  "StringConstructor.prototype": [
    diverges("read", "number", "const p = String.prototype; return 1;", NOT_DECLARED, UNDEFINED_VARIABLE),
  ],
  "StringConstructor.fromCharCode": [
    diverges("no code", "string", "return String.fromCharCode();", "", UNDEFINED_VARIABLE),
  ],
  "StringConstructor.fromCharCode(codes)": [
    diverges("one code", "string", "return String.fromCharCode(65);", "A", UNDEFINED_VARIABLE),
    diverges("several codes", "string", "return String.fromCharCode(72, 105);", "Hi", UNDEFINED_VARIABLE),
  ],
  String: [diverges("as a value", "string", "const S = String; return S(5);", "5", UNDEFINED_VARIABLE)],
  // user-code-builtins.md: TypeScript does not define `Buffer`; its rows are the spec's own.
  "Buffer.length": [works("plain", "number", "const b = Buffer.from([1, 2, 3]); return b.length();", 3)],
  "Buffer.get": [works("plain", "number", "const b = Buffer.from([7, 8]); return b.get(1);", 8)],
  "BufferConstructor.from": [works("plain", "number", "const b = Buffer.from([65, 66]); return b.get(1);", 66)],
  "BufferConstructor.fromHex": [works("plain", "number", 'const b = Buffer.fromHex("0aff"); return b.get(1);', 255)],
  "BufferConstructor.fromString": [
    works("plain", "number", 'const b = Buffer.fromString("hi"); return b.get(0);', 104),
  ],
  "BufferConstructor.isBuffer": [
    works("plain", "boolean", "const b = Buffer.from([1]); return Buffer.isBuffer(b);", true),
  ],
  Buffer: [
    diverges("as a value", "number", "const B = Buffer; return B.from([1, 2]).length();", 2, UNDEFINED_VARIABLE),
  ],
  "Boolean.toString": [works("plain", "string", "const b: boolean = 2 > 1; return b.toString();", "true")],
  "Boolean.valueOf": [works("plain", "boolean", "const b: boolean = 1 > 2; return b.valueOf();", false)],
  "BooleanConstructor.(call)": [diverges("no argument", "boolean", "return Boolean();", false, UNDEFINED_VARIABLE)],
  "BooleanConstructor.(call)(value)": [
    diverges("a value", "boolean", 'return Boolean("0");', true, UNDEFINED_VARIABLE),
  ],
  "BooleanConstructor.prototype": [
    diverges("read", "number", "const p = Boolean.prototype; return 1;", NOT_DECLARED, UNDEFINED_VARIABLE),
  ],
  Boolean: [diverges("as a value", "boolean", "const B = Boolean; return B(1);", true, UNDEFINED_VARIABLE)],
  "Number.toString": [works("plain", "string", "const n = 1.5; return n.toString();", "1.5")],
  "Number.valueOf": [works("plain", "number", "const n = 5; return n.valueOf();", 5)],
  "NumberConstructor.(call)": [diverges("no argument", "number", "return Number();", 0, UNDEFINED_VARIABLE)],
  "NumberConstructor.(call)(value)": [diverges("a value", "number", 'return Number("12");', 12, UNDEFINED_VARIABLE)],
  "NumberConstructor.prototype": [
    diverges("read", "number", "const p = Number.prototype; return 1;", NOT_DECLARED, UNDEFINED_VARIABLE),
  ],
  "NumberConstructor.MAX_VALUE": [
    diverges("read", "number", "return Number.MAX_VALUE;", 1.7976931348623157e308, UNDEFINED_VARIABLE),
  ],
  "NumberConstructor.MIN_VALUE": [diverges("read", "number", "return Number.MIN_VALUE;", 5e-324, UNDEFINED_VARIABLE)],
  "NumberConstructor.NaN": [diverges("read", "number", "return Number.NaN;", Number.NaN, UNDEFINED_VARIABLE)],
  "NumberConstructor.NEGATIVE_INFINITY": [
    diverges("read", "number", "return Number.NEGATIVE_INFINITY;", Number.NEGATIVE_INFINITY, UNDEFINED_VARIABLE),
  ],
  "NumberConstructor.POSITIVE_INFINITY": [
    diverges("read", "number", "return Number.POSITIVE_INFINITY;", Number.POSITIVE_INFINITY, UNDEFINED_VARIABLE),
  ],
  Number: [diverges("as a value", "number", 'const N = Number; return N("3");', 3, UNDEFINED_VARIABLE)],
  "TemplateStringsArray.raw": [
    refusedKept(
      "read in a tag function",
      "number",
      "return tag`ab`;",
      LoweringDiagCode.UnsupportedExpression,
      "function tag(s: TemplateStringsArray): number { return s.raw.length; }"
    ),
  ],
  "ArrayLike.length": [
    refusedInterim(
      "read",
      "number",
      "const xs = [1, 2, 3]; const a: ArrayLike<number> = xs; return a.length;",
      LoweringDiagCode.NoConversionToTargetType,
      3
    ),
  ],
  "ArrayLike.[index]": [
    refusedInterim(
      "read",
      "number",
      "const xs = [1, 2, 3]; const a: ArrayLike<number> = xs; return a[1];",
      LoweringDiagCode.NoConversionToTargetType,
      2
    ),
  ],
  "ConcatArray.length": [
    refusedInterim(
      "read",
      "number",
      "const xs = [1, 2, 3]; const c: ConcatArray<number> = xs; return c.length;",
      LoweringDiagCode.BuiltinMemberReadNotSupported,
      3
    ),
  ],
  "ConcatArray.[index]": [
    refusedInterim(
      "read",
      "number",
      "const xs = [1, 2, 3]; const c: ConcatArray<number> = xs; return c[1];",
      LoweringDiagCode.ElementAccessOnNonListType,
      2
    ),
  ],
  "ConcatArray.join": [
    refusedInterim(
      "no separator",
      "string",
      "const xs = [1, 2, 3]; const c: ConcatArray<number> = xs; return c.join();",
      LoweringDiagCode.BuiltinMethodCallNotSupported,
      "1,2,3"
    ),
  ],
  "ConcatArray.join(separator)": [
    refusedInterim(
      "a separator",
      "string",
      'const xs = [1, 2, 3]; const c: ConcatArray<number> = xs; return c.join("-");',
      LoweringDiagCode.BuiltinMethodCallNotSupported,
      "1-2-3"
    ),
  ],
  "ConcatArray.slice": [
    refusedInterim(
      "no argument",
      "string",
      "const xs = [1, 2, 3]; const c: ConcatArray<number> = xs; return c.slice().join();",
      LoweringDiagCode.BuiltinMethodCallNotSupported,
      "1,2,3"
    ),
  ],
  "ConcatArray.slice(start)": [
    refusedInterim(
      "a start",
      "string",
      "const xs = [1, 2, 3]; const c: ConcatArray<number> = xs; return c.slice(1).join();",
      LoweringDiagCode.BuiltinMethodCallNotSupported,
      "2,3"
    ),
  ],
  "ConcatArray.slice(end)": [
    refusedInterim(
      "a start and an end",
      "string",
      "const xs = [1, 2, 3]; const c: ConcatArray<number> = xs; return c.slice(1, 2).join();",
      LoweringDiagCode.BuiltinMethodCallNotSupported,
      "2"
    ),
  ],
  "ReadonlyArray.length": [
    works("read", "number", "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.length;", 3),
  ],
  "ReadonlyArray.toString": [
    works("plain", "string", "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.toString();", "1,2,3"),
  ],
  "ReadonlyArray.concat": [
    works("no item", "string", "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.concat().join();", "1,2,3"),
  ],
  "ReadonlyArray.concat(items)": [
    works(
      "a list variable",
      "string",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; const ys = [4]; return xs.concat(ys).join();",
      "1,2,3,4"
    ),
    works(
      "a list literal",
      "string",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.concat([4]).join();",
      "1,2,3,4"
    ),
    works("a value", "string", "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.concat(4).join();", "1,2,3,4"),
    works(
      "a list and a value",
      "string",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; const ys = [4]; return xs.concat(ys, 5).join();",
      "1,2,3,4,5"
    ),
  ],
  "ReadonlyArray.join": [
    works("no separator", "string", "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.join();", "1,2,3"),
  ],
  "ReadonlyArray.join(separator)": [
    works("a separator", "string", 'const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.join("-");', "1-2-3"),
  ],
  "ReadonlyArray.slice": [
    works("no argument", "string", "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.slice().join();", "1,2,3"),
  ],
  "ReadonlyArray.slice(start)": [
    works("a start", "string", "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.slice(1).join();", "2,3"),
    works(
      "a negative start",
      "string",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.slice(-2).join();",
      "2,3"
    ),
  ],
  "ReadonlyArray.slice(end)": [
    works(
      "a start and an end",
      "string",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.slice(1, 2).join();",
      "2"
    ),
    works(
      "a negative end",
      "string",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.slice(0, -1).join();",
      "1,2"
    ),
    works(
      "an end past the length",
      "string",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.slice(1, 100).join();",
      "2,3"
    ),
  ],
  "ReadonlyArray.indexOf": [
    works("plain", "number", "const xs: ReadonlyArray<number> = [1, 2, 1]; return xs.indexOf(2);", 1),
  ],
  "ReadonlyArray.indexOf(fromIndex)": [
    refusedInterim(
      "a start index",
      "number",
      "const xs: ReadonlyArray<number> = [1, 2, 1]; return xs.indexOf(1, 1);",
      LoweringDiagCode.IndexOfRequiresOneArg,
      2
    ),
  ],
  "ReadonlyArray.lastIndexOf": [
    works("plain", "number", "const xs: ReadonlyArray<number> = [1, 2, 1]; return xs.lastIndexOf(1);", 2),
  ],
  "ReadonlyArray.lastIndexOf(fromIndex)": [
    refusedInterim(
      "a start index",
      "number",
      "const xs: ReadonlyArray<number> = [1, 2, 1]; return xs.lastIndexOf(1, 1);",
      LoweringDiagCode.LastIndexOfRequiresOneArg,
      0
    ),
  ],
  "ReadonlyArray.every": [
    works("plain", "boolean", "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.every((v) => v > 0);", true),
    works(
      "a type predicate",
      "boolean",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.every((v): v is 1 => v === 1);",
      false
    ),
    works(
      "a callback reading the index",
      "boolean",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.every((v, i) => v === i + 1);",
      true
    ),
    refusedInterim(
      "a callback reading the list",
      "boolean",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.every((v, i, arr) => arr[i] === v);",
      LoweringDiagCode.CallbackParameterNotPassed,
      true
    ),
  ],
  "ReadonlyArray.every(thisArg)": [
    refusedInterim(
      "a thisArg",
      "boolean",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.every((v) => v > 1, xs);",
      LoweringDiagCode.EveryRequiresOneArg,
      false
    ),
  ],
  "ReadonlyArray.some": [
    works("plain", "boolean", "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.some((v) => v > 2);", true),
    works(
      "a callback reading the index",
      "boolean",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.some((v, i) => i === 2 && v === 3);",
      true
    ),
    refusedInterim(
      "a callback reading the list",
      "boolean",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.some((v, i, arr) => arr.length === v);",
      LoweringDiagCode.CallbackParameterNotPassed,
      true
    ),
  ],
  "ReadonlyArray.some(thisArg)": [
    refusedInterim(
      "a thisArg",
      "boolean",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.some((v) => v > 3, xs);",
      LoweringDiagCode.SomeRequiresOneArg,
      false
    ),
  ],
  "ReadonlyArray.forEach": [
    works(
      "plain",
      "string",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; const out: number[] = []; xs.forEach((v) => { out.push(v * 2); }); return out.join();",
      "2,4,6"
    ),
    works(
      "a callback reading the index",
      "string",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; const out: number[] = []; xs.forEach((v, i) => { out.push(v * i); }); return out.join();",
      "0,2,6"
    ),
    refusedInterim(
      "a callback reading the list",
      "string",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; const out: number[] = []; xs.forEach((v, i, arr) => { out.push(v + arr.length); }); return out.join();",
      LoweringDiagCode.CallbackParameterNotPassed,
      "4,5,6"
    ),
  ],
  "ReadonlyArray.forEach(thisArg)": [
    refusedInterim(
      "a thisArg",
      "string",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; const out: number[] = []; xs.forEach((v) => { out.push(v * 2); }, xs); return out.join();",
      LoweringDiagCode.ForEachRequiresOneArg,
      "2,4,6"
    ),
  ],
  "ReadonlyArray.map": [
    works(
      "plain",
      "string",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.map((v) => v * 2).join();",
      "2,4,6"
    ),
    works(
      "a callback reading the index",
      "string",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.map((v, i) => v * i).join();",
      "0,2,6"
    ),
    refusedInterim(
      "a callback reading the list",
      "string",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.map((v, i, arr) => v + arr.length).join();",
      LoweringDiagCode.CallbackParameterNotPassed,
      "4,5,6"
    ),
  ],
  "ReadonlyArray.map(thisArg)": [
    refusedInterim(
      "a thisArg",
      "string",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.map((v) => v * 2, xs).join();",
      LoweringDiagCode.MapRequiresOneArg,
      "2,4,6"
    ),
  ],
  "ReadonlyArray.filter": [
    works(
      "plain",
      "string",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.filter((v) => v > 1).join();",
      "2,3"
    ),
    works(
      "a type predicate",
      "string",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.filter((v): v is 2 => v === 2).join();",
      "2"
    ),
    works(
      "a callback reading the index",
      "string",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.filter((v, i) => i !== 1).join();",
      "1,3"
    ),
    refusedInterim(
      "a callback reading the list",
      "string",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.filter((v, i, arr) => v < arr.length).join();",
      LoweringDiagCode.CallbackParameterNotPassed,
      "1,2"
    ),
  ],
  "ReadonlyArray.filter(thisArg)": [
    refusedInterim(
      "a thisArg",
      "string",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.filter((v) => v > 1, xs).join();",
      LoweringDiagCode.FilterRequiresOneArg,
      "2,3"
    ),
  ],
  "ReadonlyArray.reduce": [
    works("plain", "number", "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.reduce((a, b) => a + b);", 6),
    works(
      "a callback reading the index",
      "number",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.reduce((a, b, i) => a + b * i);",
      9
    ),
    refusedInterim(
      "a callback reading the list",
      "number",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.reduce((a, b, i, arr) => a + arr.length);",
      LoweringDiagCode.CallbackParameterNotPassed,
      7
    ),
  ],
  "ReadonlyArray.reduce(initialValue)": [
    works(
      "an initial value of the element type",
      "number",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.reduce((a, b) => a + b, 10);",
      16
    ),
    works(
      "an initial value of another type",
      "string",
      'const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.reduce((acc, v) => acc + v.toString(), "");',
      "123"
    ),
  ],
  "ReadonlyArray.find": [
    works("plain", "number", "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.find((v) => v > 1) ?? 0;", 2),
    works(
      "a callback reading the index",
      "number",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.find((v, i) => i === 2) ?? 0;",
      3
    ),
    refusedInterim(
      "a callback reading the list",
      "number",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.find((v, i, arr) => v === arr.length) ?? 0;",
      LoweringDiagCode.CallbackParameterNotPassed,
      3
    ),
  ],
  "ReadonlyArray.find(thisArg)": [
    refusedInterim(
      "a thisArg",
      "number",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.find((v) => v > 1, xs) ?? 0;",
      LoweringDiagCode.FindRequiresOneArg,
      2
    ),
  ],
  "ReadonlyArray.findIndex": [
    works("plain", "number", "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.findIndex((v) => v > 1);", 1),
    works(
      "a callback reading the index",
      "number",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.findIndex((v, i) => v + i > 3);",
      2
    ),
    refusedInterim(
      "a callback reading the list",
      "number",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.findIndex((v, i, arr) => v === arr.length);",
      LoweringDiagCode.CallbackParameterNotPassed,
      2
    ),
  ],
  "ReadonlyArray.findIndex(thisArg)": [
    refusedInterim(
      "a thisArg",
      "number",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.findIndex((v) => v > 1, xs);",
      LoweringDiagCode.FindIndexRequiresOneArg,
      1
    ),
  ],
  "ReadonlyArray.includes": [
    works("plain", "boolean", "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.includes(2);", true),
  ],
  "ReadonlyArray.includes(fromIndex)": [
    refusedInterim(
      "a start index",
      "boolean",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs.includes(1, 1);",
      LoweringDiagCode.IncludesRequiresOneArg,
      false
    ),
  ],
  "ReadonlyArray.[Symbol.iterator]": [
    works(
      "for...of",
      "number",
      "const xs: ReadonlyArray<number> = [1, 2, 3]; let s = 0; for (const v of xs) { s += v; } return s;",
      6
    ),
  ],
  "ReadonlyArray.[index]": [works("read", "number", "const xs: ReadonlyArray<number> = [1, 2, 3]; return xs[1];", 2)],
  "Array.length": [
    works("read", "number", "const xs = [1, 2, 3]; return xs.length;", 3),
    refusedInterim(
      "assigned",
      "number",
      "const xs = [1, 2, 3]; xs.length = 1; return xs.length;",
      LoweringDiagCode.ListLengthAssignment,
      1
    ),
  ],
  "Array.toString": [works("plain", "string", "const xs = [1, 2, 3]; return xs.toString();", "1,2,3")],
  "Array.push": [
    refusedInterim(
      "no item",
      "number",
      "const xs = [1, 2, 3]; return xs.push();",
      LoweringDiagCode.PushRequiresOneArg,
      3
    ),
  ],
  "Array.push(items)": [
    works("one item", "number", "const xs = [1, 2, 3]; return xs.push(4);", 4),
    refusedInterim(
      "several items",
      "number",
      "const xs = [1, 2, 3]; return xs.push(4, 5);",
      LoweringDiagCode.PushRequiresOneArg,
      5
    ),
  ],
  "Array.pop": [
    works("plain", "number", "const xs = [1, 2, 3]; const v = xs.pop(); return (v ?? 0) * 10 + xs.length;", 32),
  ],
  "Array.shift": [
    works("plain", "number", "const xs = [1, 2, 3]; const v = xs.shift(); return (v ?? 0) * 10 + xs.length;", 12),
  ],
  "Array.unshift": [
    refusedInterim(
      "no item",
      "number",
      "const xs = [1, 2, 3]; return xs.unshift();",
      LoweringDiagCode.UnshiftRequiresOneArg,
      3
    ),
  ],
  "Array.unshift(items)": [
    works("one item", "number", "const xs = [1, 2, 3]; return xs.unshift(0);", 4),
    works(
      "a receiver evaluated once",
      "number",
      "return f().unshift(0) * 10 + calls;",
      41,
      "let calls = 0;\nconst xs = [1, 2, 3];\nfunction f(): number[] { calls += 1; return xs; }"
    ),
    refusedInterim(
      "several items",
      "number",
      "const xs = [1, 2, 3]; return xs.unshift(0, 0);",
      LoweringDiagCode.UnshiftRequiresOneArg,
      5
    ),
  ],
  "Array.concat": [works("no item", "string", "const xs = [1, 2, 3]; return xs.concat().join();", "1,2,3")],
  "Array.concat(items)": [
    works("a list variable", "string", "const xs = [1, 2, 3]; const ys = [4]; return xs.concat(ys).join();", "1,2,3,4"),
    works("a list literal", "string", "const xs = [1, 2, 3]; return xs.concat([4]).join();", "1,2,3,4"),
    works("a value", "string", "const xs = [1, 2, 3]; return xs.concat(4).join();", "1,2,3,4"),
    works(
      "a list and a value",
      "string",
      "const xs = [1, 2, 3]; const ys = [4]; return xs.concat(ys, 5).join();",
      "1,2,3,4,5"
    ),
  ],
  "Array.join": [works("no separator", "string", "const xs = [1, 2, 3]; return xs.join();", "1,2,3")],
  "Array.join(separator)": [works("a separator", "string", 'const xs = [1, 2, 3]; return xs.join("-");', "1-2-3")],
  "Array.reverse": [
    works(
      "reverses the receiver and returns it",
      "string",
      'const xs = [1, 2, 3]; const r = xs.reverse(); return r.join() + "|" + xs.join();',
      "3,2,1|3,2,1"
    ),
  ],
  "Array.slice": [works("no argument", "string", "const xs = [1, 2, 3]; return xs.slice().join();", "1,2,3")],
  "Array.slice(start)": [
    works("a start", "string", "const xs = [1, 2, 3]; return xs.slice(1).join();", "2,3"),
    works("a negative start", "string", "const xs = [1, 2, 3]; return xs.slice(-2).join();", "2,3"),
    works("a start between -1 and 0", "string", "const xs = [1, 2, 3]; return xs.slice(-0.5).join();", "1,2,3"),
  ],
  "Array.slice(end)": [
    works("a start and an end", "string", "const xs = [1, 2, 3]; return xs.slice(1, 2).join();", "2"),
    works("a negative end", "string", "const xs = [1, 2, 3]; return xs.slice(0, -1).join();", "1,2"),
    works("an end past the length", "string", "const xs = [1, 2, 3]; return xs.slice(1, 100).join();", "2,3"),
  ],
  "Array.sort": [
    // user-code-builtins.md: with no comparator, elements order by their conversion to a string.
    refusedInterim(
      "no comparator",
      "string",
      "const xs = [10, 9, 1]; return xs.sort().join();",
      LoweringDiagCode.SortRequiresComparatorFn,
      "1,10,9"
    ),
  ],
  "Array.sort(compareFn)": [
    works(
      "a comparator",
      "string",
      'const xs = [1, 3, 2]; const r = xs.sort((a, b) => b - a); return r.join() + "|" + xs.join();',
      "3,2,1|3,2,1"
    ),
  ],
  "Array.splice": [
    works(
      "a start",
      "string",
      'const xs = [1, 2, 3]; const r = xs.splice(1); return r.join() + "|" + xs.join();',
      "2,3|1"
    ),
    works(
      "a negative start",
      "string",
      'const xs = [1, 2, 3]; const r = xs.splice(-2); return r.join() + "|" + xs.join();',
      "2,3|1"
    ),
  ],
  "Array.splice(deleteCount)": [
    works(
      "a count",
      "string",
      'const xs = [1, 2, 3, 4]; const r = xs.splice(1, 2); return r.join() + "|" + xs.join();',
      "2,3|1,4"
    ),
    works(
      "a count past the end",
      "string",
      'const xs = [1, 2, 3]; const r = xs.splice(1, 10); return r.join() + "|" + xs.join();',
      "2,3|1"
    ),
    // user-code-builtins.md, "Optional argument": a count that is nothing removes to the end.
    works(
      "a count that is nothing",
      "string",
      'const xs = [1, 2, 3]; const r = xs.splice(1, none()); return r.join() + "|" + xs.join();',
      "2,3|1",
      "function none(): number | undefined { return undefined; }"
    ),
  ],
  "Array.splice(items)": [
    works(
      "one item",
      "string",
      'const xs = [1, 2, 3]; const r = xs.splice(1, 1, 9); return r.join() + "|" + xs.join();',
      "2|1,9,3"
    ),
    works(
      "several items",
      "string",
      'const xs = [1, 2, 3]; const r = xs.splice(1, 1, 8, 9); return r.join() + "|" + xs.join();',
      "2|1,8,9,3"
    ),
  ],
  "Array.indexOf": [works("plain", "number", "const xs = [1, 2, 1]; return xs.indexOf(2);", 1)],
  "Array.indexOf(fromIndex)": [
    refusedInterim(
      "a start index",
      "number",
      "const xs = [1, 2, 1]; return xs.indexOf(1, 1);",
      LoweringDiagCode.IndexOfRequiresOneArg,
      2
    ),
  ],
  "Array.lastIndexOf": [works("plain", "number", "const xs = [1, 2, 1]; return xs.lastIndexOf(1);", 2)],
  "Array.lastIndexOf(fromIndex)": [
    refusedInterim(
      "a start index",
      "number",
      "const xs = [1, 2, 1]; return xs.lastIndexOf(1, 1);",
      LoweringDiagCode.LastIndexOfRequiresOneArg,
      0
    ),
  ],
  "Array.every": [
    works("plain", "boolean", "const xs = [1, 2, 3]; return xs.every((v) => v > 0);", true),
    works("a type predicate", "boolean", "const xs = [1, 2, 3]; return xs.every((v): v is 1 => v === 1);", false),
    works(
      "a callback reading the index",
      "boolean",
      "const xs = [1, 2, 3]; return xs.every((v, i) => v === i + 1);",
      true
    ),
    refusedInterim(
      "a callback reading the list",
      "boolean",
      "const xs = [1, 2, 3]; return xs.every((v, i, arr) => arr[i] === v);",
      LoweringDiagCode.CallbackParameterNotPassed,
      true
    ),
  ],
  "Array.every(thisArg)": [
    refusedInterim(
      "a thisArg",
      "boolean",
      "const xs = [1, 2, 3]; return xs.every((v) => v > 1, xs);",
      LoweringDiagCode.EveryRequiresOneArg,
      false
    ),
  ],
  "Array.some": [
    works("plain", "boolean", "const xs = [1, 2, 3]; return xs.some((v) => v > 2);", true),
    works(
      "a callback reading the index",
      "boolean",
      "const xs = [1, 2, 3]; return xs.some((v, i) => i === 2 && v === 3);",
      true
    ),
    refusedInterim(
      "a callback reading the list",
      "boolean",
      "const xs = [1, 2, 3]; return xs.some((v, i, arr) => arr.length === v);",
      LoweringDiagCode.CallbackParameterNotPassed,
      true
    ),
  ],
  "Array.some(thisArg)": [
    refusedInterim(
      "a thisArg",
      "boolean",
      "const xs = [1, 2, 3]; return xs.some((v) => v > 3, xs);",
      LoweringDiagCode.SomeRequiresOneArg,
      false
    ),
  ],
  "Array.forEach": [
    works(
      "plain",
      "string",
      "const xs = [1, 2, 3]; const out: number[] = []; xs.forEach((v) => { out.push(v * 2); }); return out.join();",
      "2,4,6"
    ),
    works(
      "a callback reading the index",
      "string",
      "const xs = [1, 2, 3]; const out: number[] = []; xs.forEach((v, i) => { out.push(v * i); }); return out.join();",
      "0,2,6"
    ),
    refusedInterim(
      "a callback reading the list",
      "string",
      "const xs = [1, 2, 3]; const out: number[] = []; xs.forEach((v, i, arr) => { out.push(v + arr.length); }); return out.join();",
      LoweringDiagCode.CallbackParameterNotPassed,
      "4,5,6"
    ),
  ],
  "Array.forEach(thisArg)": [
    refusedInterim(
      "a thisArg",
      "string",
      "const xs = [1, 2, 3]; const out: number[] = []; xs.forEach((v) => { out.push(v * 2); }, xs); return out.join();",
      LoweringDiagCode.ForEachRequiresOneArg,
      "2,4,6"
    ),
  ],
  "Array.map": [
    works("plain", "string", "const xs = [1, 2, 3]; return xs.map((v) => v * 2).join();", "2,4,6"),
    works(
      "a callback reading the index",
      "string",
      "const xs = [1, 2, 3]; return xs.map((v, i) => v * i).join();",
      "0,2,6"
    ),
    refusedInterim(
      "a callback reading the list",
      "string",
      "const xs = [1, 2, 3]; return xs.map((v, i, arr) => v + arr.length).join();",
      LoweringDiagCode.CallbackParameterNotPassed,
      "4,5,6"
    ),
  ],
  "Array.map(thisArg)": [
    refusedInterim(
      "a thisArg",
      "string",
      "const xs = [1, 2, 3]; return xs.map((v) => v * 2, xs).join();",
      LoweringDiagCode.MapRequiresOneArg,
      "2,4,6"
    ),
  ],
  "Array.filter": [
    works("plain", "string", "const xs = [1, 2, 3]; return xs.filter((v) => v > 1).join();", "2,3"),
    works("a type predicate", "string", "const xs = [1, 2, 3]; return xs.filter((v): v is 2 => v === 2).join();", "2"),
    works(
      "a callback reading the index",
      "string",
      "const xs = [1, 2, 3]; return xs.filter((v, i) => i !== 1).join();",
      "1,3"
    ),
    refusedInterim(
      "a callback reading the list",
      "string",
      "const xs = [1, 2, 3]; return xs.filter((v, i, arr) => v < arr.length).join();",
      LoweringDiagCode.CallbackParameterNotPassed,
      "1,2"
    ),
  ],
  "Array.filter(thisArg)": [
    refusedInterim(
      "a thisArg",
      "string",
      "const xs = [1, 2, 3]; return xs.filter((v) => v > 1, xs).join();",
      LoweringDiagCode.FilterRequiresOneArg,
      "2,3"
    ),
  ],
  "Array.reduce": [
    works("plain", "number", "const xs = [1, 2, 3]; return xs.reduce((a, b) => a + b);", 6),
    works(
      "a callback reading the index",
      "number",
      "const xs = [1, 2, 3]; return xs.reduce((a, b, i) => a + b * i);",
      9
    ),
    refusedInterim(
      "a callback reading the list",
      "number",
      "const xs = [1, 2, 3]; return xs.reduce((a, b, i, arr) => a + arr.length);",
      LoweringDiagCode.CallbackParameterNotPassed,
      7
    ),
    // user-code-builtins.md: `xs.reduce(f)` on an empty list is nothing, where TypeScript throws.
    works(
      "an empty list",
      "boolean",
      "const xs: number[] = []; const r = xs.reduce((a, b) => a + b); return r === undefined;",
      true
    ),
  ],
  "Array.reduce(initialValue)": [
    works(
      "an initial value of the element type",
      "number",
      "const xs = [1, 2, 3]; return xs.reduce((a, b) => a + b, 10);",
      16
    ),
    works(
      "an initial value of another type",
      "string",
      'const xs = [1, 2, 3]; return xs.reduce((acc, v) => acc + v.toString(), "");',
      "123"
    ),
  ],
  "Array.find": [
    works("plain", "number", "const xs = [1, 2, 3]; return xs.find((v) => v > 1) ?? 0;", 2),
    works("a callback reading the index", "number", "const xs = [1, 2, 3]; return xs.find((v, i) => i === 2) ?? 0;", 3),
    refusedInterim(
      "a callback reading the list",
      "number",
      "const xs = [1, 2, 3]; return xs.find((v, i, arr) => v === arr.length) ?? 0;",
      LoweringDiagCode.CallbackParameterNotPassed,
      3
    ),
  ],
  "Array.find(thisArg)": [
    refusedInterim(
      "a thisArg",
      "number",
      "const xs = [1, 2, 3]; return xs.find((v) => v > 1, xs) ?? 0;",
      LoweringDiagCode.FindRequiresOneArg,
      2
    ),
  ],
  "Array.findIndex": [
    works("plain", "number", "const xs = [1, 2, 3]; return xs.findIndex((v) => v > 1);", 1),
    works(
      "a callback reading the index",
      "number",
      "const xs = [1, 2, 3]; return xs.findIndex((v, i) => v + i > 3);",
      2
    ),
    refusedInterim(
      "a callback reading the list",
      "number",
      "const xs = [1, 2, 3]; return xs.findIndex((v, i, arr) => v === arr.length);",
      LoweringDiagCode.CallbackParameterNotPassed,
      2
    ),
  ],
  "Array.findIndex(thisArg)": [
    refusedInterim(
      "a thisArg",
      "number",
      "const xs = [1, 2, 3]; return xs.findIndex((v) => v > 1, xs);",
      LoweringDiagCode.FindIndexRequiresOneArg,
      1
    ),
  ],
  "Array.includes": [works("plain", "boolean", "const xs = [1, 2, 3]; return xs.includes(2);", true)],
  "Array.includes(fromIndex)": [
    refusedInterim(
      "a start index",
      "boolean",
      "const xs = [1, 2, 3]; return xs.includes(1, 1);",
      LoweringDiagCode.IncludesRequiresOneArg,
      false
    ),
  ],
  "Array.[Symbol.iterator]": [
    works("for...of", "number", "const xs = [1, 2, 3]; let s = 0; for (const v of xs) { s += v; } return s;", 6),
  ],
  "Array.[index]": [
    works("read", "number", "const xs = [1, 2, 3]; return xs[1];", 2),
    works("write", "number", "const xs = [1, 2, 3]; xs[1] = 5; return xs[1];", 5),
  ],
  "ArrayConstructor.from": [
    works("a list", "string", "const xs = [1, 2, 3]; return Array.from(xs).join();", "1,2,3"),
    // user-code-builtins.md: `Array.from(s)` gives each code unit as a one-character string.
    refusedInterim(
      "a string",
      "string",
      'return Array.from("ab").join("-");',
      LoweringDiagCode.ArrayFromNonListSource,
      "a-b"
    ),
  ],
  "ArrayConstructor.from(mapfn)": [
    works("a map function", "string", "const xs = [1, 2, 3]; return Array.from(xs, (v, k) => v * k).join();", "0,2,6"),
  ],
  "ArrayConstructor.isArray": [works("plain", "boolean", "const xs = [1, 2, 3]; return Array.isArray(xs);", true)],
  "ArrayConstructor.prototype": [
    diverges("read", "number", "const p = Array.prototype; return 1;", NOT_DECLARED, UNDEFINED_VARIABLE),
  ],
  Array: [diverges("as a value", "boolean", "const A = Array; return A.isArray([1]);", true, UNDEFINED_VARIABLE)],
  "Map.get": [works("plain", "number", 'const m = new Map<string, number>([["a", 1]]); return m.get("a") ?? 0;', 1)],
  "Map.set": [
    works(
      "chained",
      "number",
      'const m = new Map<string, number>(); m.set("a", 1).set("b", 2); return (m.get("b") ?? 0) * 10 + m.size;',
      22
    ),
  ],
  "Map.has": [works("plain", "boolean", 'const m = new Map<string, number>([["a", 1]]); return m.has("a");', true)],
  "Map.delete": [
    works(
      "a key the map holds",
      "boolean",
      'const m = new Map<string, number>([["a", 1]]); return m.delete("a");',
      true
    ),
    works(
      "a key the map does not hold",
      "boolean",
      'const m = new Map<string, number>([["a", 1]]); return m.delete("z");',
      false
    ),
  ],
  "Map.clear": [
    works("plain", "number", 'const m = new Map<string, number>([["a", 1]]); m.clear(); return m.size;', 0),
  ],
  // user-code-builtins.md: `m.keys()` and `m.values()` are lists.
  "Map.keys": [
    works("plain", "string", 'const m = new Map<string, number>([["a", 1], ["b", 2]]); return m.keys().join();', "a,b"),
  ],
  "Map.values": [
    works(
      "plain",
      "string",
      'const m = new Map<string, number>([["a", 1], ["b", 2]]); return m.values().join();',
      "1,2"
    ),
  ],
  "Map.forEach": [
    works(
      "a callback reading the value",
      "string",
      'const m = new Map<string, number>([["a", 1], ["b", 2]]); const out: number[] = []; m.forEach((v) => { out.push(v); }); return out.join();',
      "1,2"
    ),
    works(
      "a callback reading the key",
      "string",
      'const m = new Map<string, number>([["a", 1], ["b", 2]]); const out: string[] = []; m.forEach((v, k) => { out.push(k + v.toString()); }); return out.join();',
      "a1,b2"
    ),
  ],
  "Map.size": [works("read", "number", 'const m = new Map<string, number>([["a", 1], ["b", 2]]); return m.size;', 2)],
  "MapConstructor.(new)": [works("no entries", "number", "const m = new Map<string, number>(); return m.size;", 0)],
  "MapConstructor.(new)(entries)": [
    works("entries", "number", 'const m = new Map<string, number>([["a", 1], ["b", 2]]); return m.get("b") ?? 0;', 2),
  ],
  Map: [
    diverges(
      "as a value",
      "number",
      "const M = Map; const m = new M<string, number>(); return m.size;",
      0,
      UNDEFINED_VARIABLE
    ),
  ],
  "PromiseLike.then": [
    refusedKept(
      "call",
      "number",
      "const p: PromiseLike<number> = one(); p.then(); return 1;",
      LoweringDiagCode.UnsupportedAsyncResultMethod,
      ASYNC_ONE
    ),
  ],
  "PromiseLike.then(onfulfilled)": [
    refusedKept(
      "a fulfilled callback",
      "number",
      "const p: PromiseLike<number> = one(); p.then((v) => v); return 1;",
      LoweringDiagCode.UnsupportedAsyncResultMethod,
      ASYNC_ONE
    ),
  ],
  "PromiseLike.then(onrejected)": [
    refusedKept(
      "a rejected callback",
      "number",
      "const p: PromiseLike<number> = one(); p.then((v) => v, () => 0); return 1;",
      LoweringDiagCode.UnsupportedAsyncResultMethod,
      ASYNC_ONE
    ),
  ],
  "Promise.then": [
    refusedKept("call", "number", "one().then(); return 1;", LoweringDiagCode.UnsupportedAsyncResultMethod, ASYNC_ONE),
  ],
  "Promise.then(onfulfilled)": [
    refusedKept(
      "a fulfilled callback",
      "number",
      "one().then((v) => v); return 1;",
      LoweringDiagCode.UnsupportedAsyncResultMethod,
      ASYNC_ONE
    ),
  ],
  "Promise.then(onrejected)": [
    refusedKept(
      "a rejected callback",
      "number",
      "one().then((v) => v, () => 0); return 1;",
      LoweringDiagCode.UnsupportedAsyncResultMethod,
      ASYNC_ONE
    ),
  ],
  "Promise.catch": [
    refusedKept("call", "number", "one().catch(); return 1;", LoweringDiagCode.UnsupportedAsyncResultMethod, ASYNC_ONE),
  ],
  "Promise.catch(onrejected)": [
    refusedKept(
      "a rejected callback",
      "number",
      "one().catch(() => 0); return 1;",
      LoweringDiagCode.UnsupportedAsyncResultMethod,
      ASYNC_ONE
    ),
  ],
  Promise: [
    refusedKept("as a value", "number", "const p = Promise; return 1;", ValidatorDiagCode.ForbiddenGlobalAccess),
  ],
  "Promise.(new)": [
    refusedKept(
      "constructed",
      "number",
      "const p = new Promise<number>((resolve) => { resolve(1); }); return 1;",
      ValidatorDiagCode.ForbiddenGlobalAccess
    ),
  ],
  Partial: [
    works(
      "as a type",
      "number",
      "const p: Partial<P> = { a: 1 }; return p.a ?? 0;",
      1,
      "interface P { a: number; b: number; }"
    ),
  ],
  Required: [
    works("as a type", "number", "const q: Required<Q> = { a: 2 }; return q.a;", 2, "interface Q { a?: number; }"),
  ],
  Readonly: [
    works(
      "as a type",
      "number",
      "const r: Readonly<P> = { a: 1, b: 2 }; return r.b;",
      2,
      "interface P { a: number; b: number; }"
    ),
  ],
  Pick: [
    works(
      "as a type",
      "number",
      'const p: Pick<P, "b"> = { b: 3 }; return p.b;',
      3,
      "interface P { a: number; b: number; }"
    ),
  ],
  Record: [works("as a type", "number", 'const r: Record<"a" | "b", number> = { a: 1, b: 2 }; return r.b;', 2)],
  Exclude: [works("as a type", "number", "const t: Exclude<1 | 2 | 3, 3> = 2; return t;", 2)],
  Extract: [works("as a type", "number", "const t: Extract<1 | 2 | 3, 2 | 4> = 2; return t;", 2)],
  Omit: [
    works(
      "as a type",
      "number",
      'const o: Omit<P, "a"> = { b: 4 }; return o.b;',
      4,
      "interface P { a: number; b: number; }"
    ),
  ],
  ThisType: [
    refusedInterim(
      "types this in an object literal's method",
      "number",
      "const c: Counter = { n: 2, twice() { return this.n * 2; } }; return c.twice();",
      LoweringDiagCode.ObjectLiteralTypeUnresolvable,
      4,
      "type Counter = { n: number; twice(): number } & ThisType<{ n: number }>;"
    ),
  ],
  NonNullable: [works("as a type", "number", "const n: NonNullable<number | undefined> = 4; return n;", 4)],
  Parameters: [
    works(
      "as a type",
      "number",
      "const p: Parameters<typeof f> = [3]; return f(p[0]);",
      6,
      "function f(a: number): number { return a * 2; }"
    ),
  ],
  ConstructorParameters: [
    works(
      "as a type",
      "number",
      "const a: ConstructorParameters<typeof C> = [3]; return new C(a[0]).n;",
      3,
      "class C { n: number; constructor(n: number) { this.n = n; } }"
    ),
  ],
  ReturnType: [
    works(
      "as a type",
      "number",
      "const r: ReturnType<typeof f> = f(); return r;",
      7,
      "function f(): number { return 7; }"
    ),
  ],
  InstanceType: [
    works("as a type", "number", "const c: InstanceType<typeof C> = new C(); return c.n;", 3, "class C { n = 3; }"),
  ],
  Awaited: [works("as a type", "number", "const a: Awaited<number> = 4; return a;", 4)],
  Uppercase: [works("as a type", "string", 'const u: Uppercase<"ab"> = "AB"; return u;', "AB")],
  Lowercase: [works("as a type", "string", 'const l: Lowercase<"AB"> = "ab"; return l;', "ab")],
  Capitalize: [works("as a type", "string", 'const c: Capitalize<"ab"> = "Ab"; return c;', "Ab")],
  Uncapitalize: [works("as a type", "string", 'const u: Uncapitalize<"AB"> = "aB"; return u;', "aB")],
  NoInfer: [
    works(
      "as a type",
      "number",
      "const a: number = 1; return pick(a, 2);",
      2,
      "function pick<T>(a: T, b: NoInfer<T>): T { return b; }"
    ),
  ],
};

/** The source of `use`: a sensor whose `onExecute` returns `use.returns` and runs `use.body`. */
export function memberUseSource(use: MemberUse): string {
  return `import { Sensor, type Context } from "wendoo";
${use.above ?? ""}
export default Sensor({
  name: "member use",
  onExecute(ctx: Context): ${use.returns} {
    ${use.body}
  },
});
`;
}
