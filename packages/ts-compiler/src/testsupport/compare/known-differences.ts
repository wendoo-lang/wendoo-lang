import { LoweringDiagCode } from "../../compiler/diag-codes.js";

/**
 * The register of known differences: every row of the agreement corpus that
 * does not agree with TypeScript is covered by an entry here, in one of two
 * lists. `agreement.spec.ts` checks it, and "The Agreement Test" of
 * `docs/devs/lowering-comparison.md` says how to change it.
 *
 * - A DEPARTURE is the correct behavior for Wendoo. It stays.
 * - A LIMIT is a place where Wendoo does not do what it should. It is removed
 *   by the change that closes it.
 *
 * An entry holds its own justification. A row is judged by the first selection
 * that covers it, `DEPARTURES` before `LIMITS`, each in the order written, so a
 * broad selection stands before a narrower one it overlaps.
 */

/** The sets of the corpus, by the file name of each in `sets/`. */
export type CorpusSet =
  | "class-members"
  | "computed-keys"
  | "constructors"
  | "early-returns"
  | "enums"
  | "nothing"
  | "stated-limits"
  | "self-containing";

/** A refusal: the compile gives no program, and `codes` are the distinct codes of its diagnostics, in ascending order. */
export interface RefusedEnd {
  class: "refused";
  codes: readonly LoweringDiagCode[];
}

/** A fault where TypeScript's code does not throw. */
export interface FaultEnd {
  class: "fault";
}

/** A value: another one than TypeScript's, or one where TypeScript's code throws. `gives` is its `valueText`. */
export interface ValueEnd {
  class: "wrong" | "value-where-throws";
  gives: string;
}

/** Rows of one set, named by the list items they are generated from, and how every one of them ends. */
export interface Selection<End> {
  set: CorpusSet;
  /** For each list named, the items of it that are covered. A list not named is covered whole. */
  items: Readonly<Record<string, readonly string[]>>;
  ends: End;
}

/** A difference that is correct for Wendoo. */
export interface Departure {
  name: string;
  /** Why Wendoo's architecture requires the difference. */
  reason: string;
  /** The accepted specs or instructions that define the behavior, each as a file and a section of it. */
  definedBy: readonly string[];
  /** What an author of TypeScript tiles must know, in one sentence. */
  authorsMustKnow: string;
  covers: readonly Selection<RefusedEnd | FaultEnd | ValueEnd>[];
}

/** A difference that is to be closed. */
export interface Limit {
  name: string;
  /** What an author sees. */
  sees: string;
  /** What is right: TypeScript's value, or the value a spec named here defines; where the two disagree and neither is settled, both. */
  right: string;
  /** The work that closes the limit. */
  closes: string;
  /**
   * A value end states what it gives where TypeScript's value is not the right
   * one: a row that comes to give the right value is still not TypeScript's.
   */
  covers: readonly Selection<RefusedEnd | FaultEnd | (Omit<ValueEnd, "gives"> & { gives?: string })>[];
}

/** The origins of the set `nothing` that TypeScript's code has as `undefined`. */
const UNDEFINED_VALUES = ["cast", "optionalField", "optionalParam", "listElement"];
/** The origins of the set `nothing` that are arithmetic: not-a-number and an infinity in TypeScript's code. */
const ARITHMETIC_VALUES = ["zeroByZero", "fiveByZero"];
const NOTHING_VALUES = [...UNDEFINED_VALUES, ...ARITHMETIC_VALUES];

const ABSENT_VALUES = "docs/specs/absent-values.md";
const INSTRUCTIONS = ".github/instructions/ts-compiler.instructions.md";

/** The differences that are correct for Wendoo. */
export const DEPARTURES: readonly Departure[] = [
  {
    name: "arithmetic without a number to give gives nothing",
    reason:
      "A tile rule and a TypeScript tile share one arithmetic, the host functions of the VM, and a brain has one value for " +
      "'there is no number': nothing. An operand that is nothing makes the result nothing, and so does a division or a " +
      "remainder by zero. TypeScript has not-a-number or an infinity there, and a bitwise operator reads the operand as 0.",
    definedBy: [`${ABSENT_VALUES}, "Operators on an absent operand"`, `${INSTRUCTIONS}, "Stated Exception"`],
    authorsMustKnow:
      "Dividing by zero gives `undefined`, not `Infinity` or `NaN`, and any arithmetic or bitwise operator on a value that " +
      "is `undefined` gives `undefined`.",
    covers: [
      {
        set: "nothing",
        items: {
          value: ["five", "minusFive", "zero"],
          operation: ["divideByZero", "remainderByZero", "compoundDivideByZero"],
        },
        ends: { class: "wrong", gives: "nothing" },
      },
      {
        set: "nothing",
        items: {
          value: NOTHING_VALUES,
          operation: [
            "add",
            "subtract",
            "multiply",
            "divide",
            "remainder",
            "power",
            "negate",
            "increment",
            "compoundAdd",
            "bitAnd",
            "bitOr",
            "bitXor",
            "bitNot",
            "shiftLeft",
            "shiftRight",
          ],
        },
        ends: { class: "wrong", gives: "nothing" },
      },
    ],
  },
  {
    name: "a comparison with a value that is nothing is false",
    reason:
      "The comparisons are the ones tile rules use: a number or text comparison with an operand that is nothing has " +
      "nothing to compare and is false, `!==` included. TypeScript's `!==` is true there, `undefined === undefined` is " +
      "true, and an infinity is greater than a number.",
    definedBy: [`${ABSENT_VALUES}, "Operators on an absent operand"`],
    authorsMustKnow:
      "When a number or a text is `undefined`, comparing it with another number or text is false whichever operator is " +
      "used, `!==` included, so test it against `undefined` first.",
    covers: [
      {
        set: "nothing",
        items: { value: NOTHING_VALUES, operation: ["notEqual", "looseNotEqual"] },
        ends: { class: "wrong", gives: "false" },
      },
      {
        set: "nothing",
        items: { value: UNDEFINED_VALUES, operation: ["textNotEqual"] },
        ends: { class: "wrong", gives: "false" },
      },
      {
        set: "nothing",
        items: { value: ["fiveByZero"], operation: ["greater", "greaterEqual"] },
        ends: { class: "wrong", gives: "false" },
      },
      {
        set: "nothing",
        items: { value: [...UNDEFINED_VALUES, "fiveByZero"], operation: ["equalItself"] },
        ends: { class: "wrong", gives: "false" },
      },
      {
        set: "nothing",
        items: { value: ["zeroByZero"], operation: ["notEqualItself"] },
        ends: { class: "wrong", gives: "false" },
      },
    ],
  },
  {
    name: "undefined and null are one value",
    reason:
      "The VM has one value for no value, nil, and both `undefined` and `null` are written for it, so a value that is " +
      "`undefined` equals `null` under `===`.",
    definedBy: [`${ABSENT_VALUES}, "What nothing is"`, `${INSTRUCTIONS}, "Stated Exception"`],
    authorsMustKnow:
      "`undefined` and `null` are the same value, so `x === null` is true exactly when `x === undefined` is.",
    covers: [
      {
        set: "nothing",
        items: { value: UNDEFINED_VALUES, operation: ["equalNull", "objectEqualNull"] },
        ends: { class: "wrong", gives: "true" },
      },
      {
        set: "nothing",
        items: { value: UNDEFINED_VALUES, operation: ["notEqualNull"] },
        ends: { class: "wrong", gives: "false" },
      },
    ],
  },
  {
    name: "a division by zero is nothing to every test",
    reason:
      "The result of arithmetic without a number to give is nothing itself, not a number that stands for it. It equals " +
      "`undefined` and `null`, it is falsy, and `??` replaces it, where TypeScript has not-a-number or an infinity, each " +
      "of them a number.",
    definedBy: [
      `${ABSENT_VALUES}, "Where nothing comes from"`,
      `${ABSENT_VALUES}, "Operators on an absent operand"`,
      'docs/specs/user-code-conversions.md, "The type of `??`"',
    ],
    authorsMustKnow:
      "The result of a division by zero is `undefined` even though its type is `number`: test it with `=== undefined` or " +
      "give a fallback with `??`.",
    covers: [
      {
        set: "nothing",
        items: { value: ARITHMETIC_VALUES, operation: ["equalUndefined", "equalNull", "looseEqualNull"] },
        ends: { class: "wrong", gives: "true" },
      },
      {
        set: "nothing",
        items: { value: ARITHMETIC_VALUES, operation: ["notEqualUndefined", "notEqualNull", "looseNotEqualNull"] },
        ends: { class: "wrong", gives: "false" },
      },
      {
        set: "nothing",
        items: { value: ARITHMETIC_VALUES, operation: ["coalesce"] },
        ends: { class: "wrong", gives: "5" },
      },
      {
        set: "nothing",
        items: { value: ["fiveByZero"], operation: ["or"] },
        ends: { class: "wrong", gives: "5" },
      },
      {
        set: "nothing",
        items: { value: ARITHMETIC_VALUES, operation: ["and"] },
        ends: { class: "wrong", gives: "nothing" },
      },
      {
        set: "nothing",
        items: { value: ["fiveByZero"], operation: ["conditional"] },
        ends: { class: "wrong", gives: "2" },
      },
    ],
  },
  {
    name: "a read and a method call on nothing give nothing",
    reason:
      "Nothing propagates through a read as `?.` propagates it, in a TypeScript tile as in a tile rule: a field, a list " +
      "element and a property of a pattern read from nothing are nothing, and a method of a class called on nothing does " +
      "not run and gives nothing. TypeScript throws.",
    definedBy: [
      `${ABSENT_VALUES}, "Where nothing comes from"`,
      'docs/specs/user-code-builtins.md, "Receivers and arguments that are nothing"',
      `${INSTRUCTIONS}, "Struct Fields Resolve on the Value"`,
    ],
    authorsMustKnow:
      "Reading a field or an element of a value that is `undefined`, or calling a method of a class on it, gives " +
      "`undefined` and does not throw.",
    covers: [
      {
        set: "nothing",
        items: { value: UNDEFINED_VALUES, operation: ["fieldRead", "fieldPattern", "methodCall", "elementRead"] },
        ends: { class: "value-where-throws", gives: "nothing" },
      },
    ],
  },
  {
    name: "text joined with nothing is nothing",
    reason:
      "String `+` is the host function tile rules use, and an operand that is nothing makes its result nothing, as it makes " +
      "the result of arithmetic. TypeScript's text contains the word `undefined`.",
    definedBy: [
      `${ABSENT_VALUES}, "Operators on an absent operand"`,
      'docs/specs/user-code-conversions.md, "Strings with a part that is nothing"',
    ],
    authorsMustKnow:
      'Text added to a text that is `undefined` gives `undefined`, not text that contains "undefined", so give the part a ' +
      "fallback with `??`.",
    covers: [
      {
        set: "nothing",
        items: { value: UNDEFINED_VALUES, operation: ["textConcatenation"] },
        ends: { class: "wrong", gives: "nothing" },
      },
    ],
  },
  {
    name: "a generic whose instances name ever new instances",
    reason:
      "The type registry holds a struct type for each instance of a generic interface or type alias that a type names, " +
      "all of them registered before the program runs, so a type that names instances without end has no registration. " +
      "TypeScript resolves an instance only when it is used, and keeps no type when the program runs.",
    definedBy: [`${INSTRUCTIONS}, "Type Registration Pipeline"`],
    authorsMustKnow:
      "A generic interface or type alias whose instances name ever new instances, such as " +
      "`interface X<T> { n?: X<T[]> }`, is refused where a value, or a field of a declared type that is not generic, has " +
      "an instance of it as its type. One that names itself with its own type arguments (`X<T>`) is not refused, and " +
      "neither is a class declared at module level.",
    covers: [
      {
        set: "self-containing",
        items: { expanding: ["interface", "objectAlias", "ring", "utilityType"] },
        ends: { class: "refused", codes: [LoweringDiagCode.DerivedTypeExpandsWithoutEnd] },
      },
      {
        set: "self-containing",
        items: { expanding: ["value"] },
        ends: {
          class: "refused",
          codes: [LoweringDiagCode.DerivedTypeExpandsWithoutEnd, LoweringDiagCode.ObjectLiteralTypeUnresolvable],
        },
      },
    ],
  },
];

/** The differences that are to be closed. */
export const LIMITS: readonly Limit[] = [
  {
    name: "an instance of a class where an interface with its accessors and methods is expected",
    sees:
      "An instance of a class is refused where an interface that names an accessor or a method of the class is expected, in " +
      "a declaration and as an argument, with a message that there is no conversion between the two types.",
    right:
      "TypeScript accepts the instance, whose accessors and methods count as members, and every use gives its value.",
    closes:
      "A class is accepted where a structurally compatible interface is expected, with its accessors and methods counted " +
      "as the members they are.",
    covers: [
      {
        set: "class-members",
        items: { value: ["K", "K2", "RO"], receiver: ["both"] },
        ends: {
          class: "refused",
          codes: [LoweringDiagCode.NoConversionToTargetType, LoweringDiagCode.StructurallyIncompatibleTypes],
        },
      },
      {
        set: "class-members",
        items: { value: ["K", "K2", "RO"], receiver: ["param"] },
        ends: { class: "refused", codes: [LoweringDiagCode.NoConversionToTargetType] },
      },
    ],
  },
  {
    name: "a method of a class read as a value",
    sees:
      "`const f = o.m` is refused on an object typed by the class, with a message that the property does not exist. On an " +
      "instance held by another type the read gives nothing, and the call of `f` faults.",
    right:
      "The read gives the method as a function. A method that does not read `this` then gives its value when it is called; " +
      "one that reads it throws.",
    closes: "A method read as a value gives a function value that calls the method.",
    covers: [
      {
        set: "class-members",
        items: { receiver: ["klass"], operation: ["methodValue"] },
        ends: { class: "refused", codes: [LoweringDiagCode.PropertyNotOnStruct] },
      },
      {
        set: "class-members",
        items: { value: ["K", "K2", "RO"], receiver: ["own"], operation: ["methodValue"] },
        ends: { class: "refused", codes: [LoweringDiagCode.PropertyNotOnStruct] },
      },
      {
        set: "class-members",
        items: {
          value: ["RO"],
          receiver: [
            "hasG",
            "unionKK2",
            "unionKLit",
            "inter",
            "partial",
            "readonlyOf",
            "generic",
            "listEl",
            "mapVal",
            "field",
            "castFromP",
          ],
          operation: ["methodValue"],
        },
        ends: { class: "fault" },
      },
    ],
  },
  {
    name: "a variable a nested function assigns",
    sees:
      "A nested function that assigns a variable of its enclosing function is refused, with a message that the variable is " +
      "undefined, although it is declared.",
    right:
      "The two functions share the variable, and the enclosing function reads what the nested one assigned " +
      '(`docs/specs/user-code-closures.md`, "The rule").',
    closes: "A nested function can assign a variable of its enclosing function, as the closures spec defines.",
    covers: [
      {
        set: "computed-keys",
        items: { key: ["localNarrowed"] },
        ends: { class: "refused", codes: [LoweringDiagCode.UndefinedVariable] },
      },
    ],
  },
  {
    name: "a value read through a type of another kind",
    sees:
      "A struct read under a key through a cast to a record faults. An entry of a record read through a cast to an object " +
      "type with a field of its name is nothing.",
    right: "An object has one kind in TypeScript: each read gives the field or the entry the value holds.",
    closes: "A value used through a type of another kind is read as the kind it is.",
    covers: [
      { set: "class-members", items: { operation: ["runKeyRead"] }, ends: { class: "fault" } },
      {
        set: "computed-keys",
        items: { member: ["record"], operation: ["rest"] },
        ends: { class: "wrong" },
      },
    ],
  },
  {
    name: "a list literal of an intersection or a mapped type that has a method",
    sees:
      "A list literal whose elements are of an intersection or a mapped type that has a method is not typed as a list, so " +
      "reading an element of it is refused, with a message that names the kinds element access supports.",
    right: "The literal is a list of the type, and the read gives the element.",
    closes: "A list literal of such an element type, alone or beside `undefined`, is typed as a list.",
    covers: [
      {
        set: "class-members",
        items: { receiver: ["hasG", "inter", "partial", "readonlyOf"], operation: ["optCall", "optRead"] },
        ends: { class: "refused", codes: [LoweringDiagCode.ElementAccessOnNonListType] },
      },
    ],
  },
  {
    name: "a key that holds another name than its type, on an accessor without a setter or a static member",
    sees:
      "Where the type of a key names one member and the key holds the name of another, after a cast or a call that changed " +
      "the variable, a read of an accessor that has no setter, or of a static member, gives the member the type names. No " +
      "diagnostic reports it.",
    right: "The read gives the member whose name the key holds.",
    closes: "A read of an accessor or a static member under a key that is not certain takes the value of the key.",
    covers: [
      {
        set: "computed-keys",
        items: { member: ["accessor", "static"], key: ["letNarrowed", "castConst"], operation: ["read"] },
        ends: { class: "wrong" },
      },
    ],
  },

  {
    name: "the operator >>>",
    sees: "`>>>` is refused as an operator that is not supported.",
    right:
      "On present numbers, TypeScript's value. On an operand that is nothing, nothing, as for the other shift operators " +
      `(\`${ABSENT_VALUES}\`, "Operators on an absent operand").`,
    closes: "The compiler supports `>>>` and `>>>=`.",
    covers: [
      {
        set: "nothing",
        items: { value: NOTHING_VALUES, operation: ["shiftRightUnsigned"] },
        ends: { class: "refused", codes: [LoweringDiagCode.UnsupportedOperator] },
      },
    ],
  },
  {
    name: "the operator ! on a number",
    sees: "`!n` on a number is refused, with a message that no operator overload exists.",
    right:
      '`!` compiles on a value of every type (`docs/specs/user-code-argument-types.md`, "Negation"), and it is true on a ' +
      "value that is nothing, a division by zero included.",
    closes: "`!` is lowered by the truthiness of its operand, for every type.",
    covers: [
      {
        set: "nothing",
        items: { value: NOTHING_VALUES, operation: ["not"] },
        ends: { class: "refused", codes: [LoweringDiagCode.NoOperatorOverload] },
      },
    ],
  },
  {
    name: "text + a number",
    sees: '`"n: " + v` with a number `v` is refused as an ambiguous conversion.',
    right:
      "The number converts to text and is joined, and with a number that is nothing the result is nothing " +
      '(`docs/specs/user-code-conversions.md`, "String `+`").',
    closes: "`+` concatenates whenever TypeScript types it as a string, as the conversions spec defines.",
    covers: [
      {
        set: "nothing",
        items: { value: NOTHING_VALUES, operation: ["textPlus"] },
        ends: { class: "refused", codes: [LoweringDiagCode.AmbiguousImplicitBinaryConversion] },
      },
    ],
  },
  {
    name: "String(x)",
    sees: "`String(v)` is refused, with a message that `String` is an undefined variable.",
    right:
      "`String(v)` gives the text of the value, and nothing for a value that is nothing " +
      '(`docs/specs/user-code-conversions.md`, "Explicit conversions to a string").',
    closes: "The compiler lowers `String(x)` as the conversions spec defines.",
    covers: [
      {
        set: "nothing",
        items: { value: NOTHING_VALUES, operation: ["stringOf"] },
        ends: { class: "refused", codes: [LoweringDiagCode.UndefinedVariable] },
      },
    ],
  },
  {
    name: "the text of a number that is nothing",
    sees:
      "A number that is nothing converts to the text `undefined` in a template literal, under `toString()` and in " +
      "`join`. TypeScript's code gives the text of the number it has, no text for an element that is `undefined`, or throws.",
    right:
      "The text is nothing: a conversion of nothing is skipped, and text with a part that is nothing is nothing " +
      '(`docs/specs/user-code-conversions.md`, "The conversion guard" and "Strings with a part that is nothing").',
    closes:
      "Every implicit and explicit conversion to a string tests its value for nothing first, as the conversions spec " +
      "defines. The rows then belong to a departure.",
    covers: [
      {
        set: "nothing",
        items: { value: ARITHMETIC_VALUES, operation: ["template"] },
        ends: { class: "wrong", gives: '"n: undefined"' },
      },
      {
        set: "nothing",
        items: { value: ARITHMETIC_VALUES, operation: ["toString"] },
        ends: { class: "wrong", gives: '"undefined"' },
      },
      {
        set: "nothing",
        items: { value: UNDEFINED_VALUES, operation: ["toString"] },
        ends: { class: "value-where-throws", gives: '"undefined"' },
      },
      {
        set: "nothing",
        items: { value: NOTHING_VALUES, operation: ["join"] },
        ends: { class: "wrong", gives: '"1-undefined"' },
      },
    ],
  },
  {
    name: "a position that is nothing in a member of a text",
    sees: "`charAt` with a position that is a division by zero gives the first character.",
    right:
      "The result is nothing: a position is a value the member computes with " +
      '(`docs/specs/user-code-builtins.md`, "Receivers and arguments that are nothing", "Required operand"). ' +
      "TypeScript's own value is empty text, the character at an infinite position.",
    closes:
      "A built-in given nothing for a required argument gives nothing, as the built-ins spec defines. The row then belongs " +
      "to a departure.",
    covers: [
      {
        set: "nothing",
        items: { value: ["fiveByZero"], operation: ["charAt"] },
        ends: { class: "wrong", gives: '"a"' },
      },
    ],
  },
  {
    name: "a Math function given nothing",
    sees: "`Math.abs` of a division by zero gives not-a-number.",
    right:
      "The result is nothing: the argument is a value the function computes with " +
      '(`docs/specs/user-code-builtins.md`, "Receivers and arguments that are nothing", "Required operand"). ' +
      "TypeScript's own value is the infinity the division gives there.",
    closes:
      "A built-in given nothing for a required argument gives nothing, as the built-ins spec defines. The row then belongs " +
      "to a departure.",
    covers: [
      {
        set: "nothing",
        items: { value: ["fiveByZero"], operation: ["mathAbs"] },
        ends: { class: "wrong", gives: "NaN" },
      },
    ],
  },

  {
    name: "a method set to nothing on one object",
    sees:
      "After `o.m = undefined`, where `m` is a method of the object's class, a call of `m` still calls the method, by " +
      "`o.m(3)`, `o.m!(3)` and `o.m?.(3)`. No diagnostic reports it.",
    right: "The object holds `undefined` under the name: `o.m?.(3)` gives `undefined`, and the other calls throw.",
    closes:
      "A field that is set to nothing is told apart from a field that is not there, where a method is looked for.",
    covers: [
      {
        set: "stated-limits",
        items: { family: ["unsetMethod"], call: ["plain", "asserted"] },
        ends: { class: "value-where-throws" },
      },
      {
        set: "stated-limits",
        items: { family: ["unsetMethod"], call: ["optional"] },
        ends: { class: "wrong" },
      },
    ],
  },
  {
    name: "a function whose rest parameter is not where the method's is",
    sees:
      "A function held in a field, or given by a getter, and called through a class type whose method takes a rest " +
      "parameter where the function takes a single value, gets the list of the arguments for that value. It needs no cast, " +
      "and no diagnostic reports it.",
    right: "The function gets the arguments the call writes, each in its own place.",
    closes:
      "The arguments of a call are laid out for the function that is called, not for the signature the call sees.",
    covers: [{ set: "stated-limits", items: { family: ["restPosition"] }, ends: { class: "wrong" } }],
  },
  {
    name: "a class an imported module does not export",
    sees:
      "`new H()` in an imported module that declares `H` and does not export it is refused as an unknown class, also when " +
      "another module has a class of that name.",
    right: "The module's own class is created, whether the module exports it or not.",
    closes: "The classes of an imported module are collected whether or not the module exports them.",
    covers: [
      {
        set: "stated-limits",
        items: { family: ["privateClass"] },
        ends: { class: "refused", codes: [LoweringDiagCode.NewExpressionUnknownClass] },
      },
    ],
  },
  {
    name: "+ on a field whose kind is not the one the key's type names",
    sees:
      "Where the type of a key names a number field and the key holds the name of a text field, or the reverse, " +
      "`o[key] += v` and `o[key] = o[key] + v` give nothing, and the field then holds nothing. No diagnostic reports it.",
    right: "`+` joins text whenever one of the two values is a text, whichever type the key has.",
    closes: "`+` is chosen by the values when the static type of an operand is not certain to be its kind.",
    covers: [{ set: "stated-limits", items: { family: ["compoundOfOtherType"] }, ends: { class: "wrong" } }],
  },
  {
    name: "a method under a key of several names",
    sees:
      "A method is not found under a key that may name one of several: `o[key]` gives nothing, `o[key]()` faults, and " +
      "`o[key]?.()` gives nothing and does not call the method. No diagnostic reports any of them.",
    right: "The key names the method, which the read gives and the calls call.",
    closes:
      "The lookup of a member under a key that has no name when the program is compiled finds the methods of a class.",
    covers: [
      {
        set: "stated-limits",
        items: { family: ["methodUnderKey"], use: ["read", "optionalCall"] },
        ends: { class: "wrong" },
      },
      { set: "stated-limits", items: { family: ["methodUnderKey"], use: ["call"] }, ends: { class: "fault" } },
    ],
  },
  {
    name: "an enum member as a key, where the key's type does not show the enum",
    sees:
      "A member of an enum used as the key of an object faults when its enum is not found in the static type of the key: " +
      "held as `any` or `unknown`; held by a variable of type string or of the literal type that was set from an `any` or an " +
      '`unknown`, or from a cast of the member itself (`E.B as string`, `E.B as "b"`); behind a type parameter over one ' +
      "member or over the enum and a string (`X extends E | string`), or an intersection with a string literal type " +
      '(`E & "b"`); behind a chain of casts that starts at an `any` or an `unknown` (`x as E as unknown as "b"`); and cast in ' +
      'one branch of a conditional or of `??` (`c ? (x as "b") : "a"`). No diagnostic reports it. A store and a pattern ' +
      "under a key of one name give the right field.",
    right: "The key names the member whose name is the enum member's value.",
    closes: "A key is converted to a name by the value it holds, whatever its static type shows.",
    covers: [
      {
        set: "stated-limits",
        items: {
          family: ["enumMemberKey"],
          held: [
            "any",
            "unknown",
            "text",
            "literalVariable",
            "memberTypeParameter",
            "unionTypeParameter",
            "intersection",
            "castChain",
            "conditionalBranch",
            "coalesceBranch",
          ],
          use: ["read", "accessorRead", "link", "call", "readOfSeveral", "storeOfSeveral", "patternOfSeveral"],
        },
        ends: { class: "fault" },
      },
    ],
  },
  {
    name: "a member of an enum as the key of a record",
    sees:
      "A record read under a member of an enum faults, for every enum, one the source declares and one of the host. No " +
      "diagnostic reports it.",
    right: "The member is its value as a key, and the read gives the entry of that name.",
    closes: "The conversion of a key to a name is decided by the value the key holds, for a record as for a struct.",
    covers: [
      { set: "stated-limits", items: { family: ["hostEnum"], use: ["recordKey"] }, ends: { class: "fault" } },
      { set: "enums", items: { family: ["member"], use: ["recordRead"] }, ends: { class: "fault" } },
    ],
  },
  {
    name: "a string held by a variable and cast to an enum",
    sees:
      "`s as E`, with a variable `s` of type string that holds the value of a member, is no member of the enum: it equals " +
      "none, no case of a `switch` takes it, a list of members does not hold it, and a template literal of it faults. No " +
      "diagnostic reports it.",
    right:
      "The value of a string enum's member is a string in TypeScript, so the cast string is the member of that value.",
    closes: "A value used through a type of another kind is read as the kind it is.",
    covers: [
      {
        set: "enums",
        items: {
          family: ["cast"],
          cast: ["stringVariable"],
          use: ["equal", "equalReversed", "switch", "argument", "listIncludes", "listIndexOf"],
        },
        ends: { class: "wrong" },
      },
      {
        set: "enums",
        items: { family: ["cast"], cast: ["stringVariable"], use: ["template"] },
        ends: { class: "fault" },
      },
    ],
  },
  {
    name: "a string literal that is no member of the enum it is taken for",
    sees:
      'A literal cast to an enum (`"q" as E`), and one to the right of `??` or `||` after a value of the enum ' +
      '(`ks[5] ?? "q"`, with a list `ks` of it), where no member of `E` has the value "q", equals itself and no member, as ' +
      "in TypeScript, but a template literal of it and a `.join()` of a list that holds it fault. One that is the key of a " +
      'member and the value of none, "A" with `A = "x"`, is that member: `===` and `!==` answer for the member, a `switch` ' +
      "takes its case, and a template literal and a `.join()` give its value. No diagnostic reports it.",
    right:
      "TypeScript keeps the string: it equals no member, and its text is the string. After `??` the conversions spec refuses " +
      "the source instead, because the type on the left admits no `undefined` and the literal is not of that type " +
      '(`docs/specs/user-code-conversions.md`, "The type of `??`").',
    closes:
      "For `??`, the check the conversions spec defines. For a cast, the design of a cast to an enum, decided together with " +
      "the cast of a string held by a variable. For `||`, a literal that is no member is the string it is, and the operators " +
      "and conversions of the expression tell a string from a member.",
    covers: [
      {
        set: "enums",
        items: { family: ["noMember"], literal: ["otherText", "sameText", "hostText"], use: ["template", "join"] },
        ends: { class: "fault" },
      },
      {
        set: "enums",
        items: { family: ["fallback"], literal: ["noMember", "hostNoMember"], use: ["template", "join"] },
        ends: { class: "fault" },
      },
      {
        set: "enums",
        items: {
          family: ["noMember"],
          literal: ["keyOfText"],
          use: ["equal", "notEqual", "switch", "template", "join"],
        },
        ends: { class: "wrong" },
      },
      {
        set: "enums",
        items: { family: ["fallback"], literal: ["keyNoValue"], use: ["template", "join", "equal"] },
        ends: { class: "wrong" },
      },
    ],
  },
  {
    name: "a type that contains itself with no struct type between",
    sees:
      "A type alias that contains itself through a union, a function, a list, a map, a record or a type argument, such as " +
      "`type J = number | J[]`, is refused wherever the compiler resolves the type: on a variable, a result, a field, a " +
      "parameter property, a parameter of a method, and any other parameter the function reads. So is a type that holds " +
      "it. The message names a type that contains itself. A field, a list and a result carry further messages that " +
      "follow from it. Elsewhere the program compiles and gives TypeScript's value, such as with the alias on a " +
      "parameter of a constructor, a setter, a static method or a helper that nothing reads, on a member of a sensor's " +
      "`args` that nothing reads, in a cast whose value is cast on to `number`, or written nowhere.",
    right:
      "TypeScript accepts the type. A value of it is an ordinary one, such as a number, a text or a list of the same, and " +
      "every use gives its value.",
    closes:
      "The type registry can name a type that contains itself through a union, a function, a list or a map, or as its own " +
      "type argument.",
    covers: [
      {
        set: "self-containing",
        items: { place: ["variable"] },
        ends: { class: "refused", codes: [LoweringDiagCode.TypeContainsItself] },
      },
      {
        set: "self-containing",
        items: { place: ["list", "helperParameter", "helperResult"] },
        ends: {
          class: "refused",
          codes: [
            LoweringDiagCode.CannotDetermineListType,
            LoweringDiagCode.BuiltinMemberReadNotSupported,
            LoweringDiagCode.TypeContainsItself,
          ],
        },
      },
      {
        set: "self-containing",
        items: { place: ["declaredField", "parameterProperty"] },
        ends: {
          class: "refused",
          codes: [
            LoweringDiagCode.PropertyNotOnStruct,
            LoweringDiagCode.UnresolvableClassFieldType,
            LoweringDiagCode.TypeContainsItself,
          ],
        },
      },
      {
        set: "self-containing",
        items: { place: ["interfaceField"] },
        ends: {
          class: "refused",
          codes: [
            LoweringDiagCode.PropertyNotOnStruct,
            LoweringDiagCode.UnresolvableInterfaceFieldType,
            LoweringDiagCode.TypeContainsItself,
          ],
        },
      },
      {
        set: "self-containing",
        items: { place: ["unionBesideAStruct"] },
        ends: {
          class: "refused",
          codes: [
            LoweringDiagCode.PropertyNotOnStruct,
            LoweringDiagCode.UnresolvableClassFieldType,
            LoweringDiagCode.UnresolvableInterfaceFieldType,
            LoweringDiagCode.TypeContainsItself,
          ],
        },
      },
    ],
  },
  {
    name: "a type that ends, nested deeper than the compiler follows",
    sees:
      "A type is refused although it ends, because one of these is nested too deep. An instance of a generic is inside " +
      "ten other instances of the same generic, and one of its type arguments is a list, a union or another type built " +
      "from types, or a string literal of more than 64 characters. An instance is inside fifty other instances of the " +
      "same generic, and the type arguments of all of them are plain, as a number, an interface without type arguments " +
      "or a short string literal is. A struct type the compiler derives (an instance of a generic, an intersection or a " +
      "mapped type) is inside 250 others. A type is inside fifty others with no struct type between, as in a list of " +
      "lists 51 deep. A type is inside 700 others. The message says what is nested too deep. Where a field holds the " +
      "type, the field and the reads of it are reported too.",
    right: "TypeScript accepts the type, and every use of a value of it gives its value.",
    closes:
      "A resolver that derives struct types from a work list, and not inside one another. One bound on the number of " +
      "instances of a generic then replaces these.",
    covers: [
      {
        set: "self-containing",
        items: { deep: ["elevenPicksOfTwoKeys"] },
        ends: {
          class: "refused",
          codes: [
            LoweringDiagCode.DerivedTypeExpandsWithoutEnd,
            LoweringDiagCode.PropertyNotOnStruct,
            LoweringDiagCode.UnresolvableInterfaceFieldType,
          ],
        },
      },
      {
        set: "self-containing",
        items: {
          deep: [
            "elevenInstancesOverLists",
            "union51",
            "states51",
            "intersectionAliases251",
            "generics251",
            "unionOf200Intersections",
            "listsBetween98Intersections",
            "listOfLists51",
          ],
        },
        ends: { class: "refused", codes: [LoweringDiagCode.DerivedTypeExpandsWithoutEnd] },
      },
    ],
  },
  {
    name: "a type that needs an instance over unknown",
    sees:
      "An object literal is refused although its type is a valid one, because a field of that type needs an instance " +
      "of a generic that has a member of type `unknown`, as `Box<unknown>` has with `interface Box<T> { v?: T }`. The " +
      "object literal is refused also where it leaves the field out.",
    right: "TypeScript accepts the type, and every use of a value of it gives its value.",
    closes: "A type id for a member of type `unknown` or `any`, so that an instance over them has a struct.",
    covers: [
      {
        set: "self-containing",
        items: { overUnknown: ["alone", "afterUnionAndBoxOfT"] },
        ends: { class: "refused", codes: [LoweringDiagCode.ObjectLiteralTypeUnresolvable] },
      },
    ],
  },
];
