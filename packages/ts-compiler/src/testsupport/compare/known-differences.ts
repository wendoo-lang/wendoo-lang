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
  | "boolean-negation"
  | "class-members"
  | "computed-keys"
  | "constructors"
  | "early-returns"
  | "enum-as-primitive"
  | "enums"
  | "handed-to-host"
  | "hooked-chains"
  | "method-values"
  | "nothing"
  | "stated-limits"
  | "self-containing"
  | "systems"
  | "truthiness";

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

/** The values of the set `handed-to-host` that are of another struct type than the one the host names. */
const OF_ANOTHER_TYPE = ["flipped", "wide", "computed"];

/**
 * The holders of the set `hooked-chains` that have the host's object under a type
 * some of whose values are not the host's, so the compiler refuses no nested store
 * through `facing`.
 */
const UNDER_HIDING_TYPE = ["userCast", "userVariable", "union", "generic"];
/** The holders of the set `hooked-chains` whose object is the host's. */
const HOSTS_OBJECT = ["hostType", ...UNDER_HIDING_TYPE];
/** The sites of the set `hooked-chains` that store with a plain `=` through a hooked link the host lets user code store to. */
const PLAIN_STORE_SITES = [
  "plain",
  "literalKey",
  "certainKey",
  "keyOfTwo",
  "twoLinks",
  "twoHookedLinks",
  "targetKeyRuns",
  "linkKeyRuns",
];

/** The ways of the set `enum-as-primitive` that put the member into a list or a field. */
const UNCONVERTED_WAYS = ["list", "listMixed", "push", "field", "fieldStore"];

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
      // The method computes with a field its receiver, the list or another object, does not have.
      {
        set: "method-values",
        items: { family: ["spelling"], use: ["listElement", "listElementOfIndex"] },
        ends: { class: "wrong", gives: "nothing" },
      },
      {
        set: "method-values",
        items: { family: ["throughThis"], use: ["accessorOnObjectWithout"] },
        ends: { class: "wrong", gives: "nothing" },
      },
      // A method of a System computes with a state field that the literal it is called on does not have.
      {
        set: "systems",
        items: { family: ["use"], operation: ["inLiteralWithout"] },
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
      {
        set: "nothing",
        items: { value: ["fiveByZero"], operation: ["not"] },
        ends: { class: "wrong", gives: "true" },
      },
      {
        set: "truthiness",
        items: {
          value: ["nDiv0"],
          use: [
            "if",
            "notNot",
            "ternary",
            "while",
            "for",
            "and",
            "or",
            "andAssign",
            "filter",
            "some",
            "every",
            "generic",
          ],
        },
        ends: { class: "wrong", gives: "0" },
      },
      {
        set: "truthiness",
        items: {
          value: ["nDiv0"],
          use: ["ifNot", "not", "doWhile", "notAnd", "orAssign", "genericNot", "argument"],
        },
        ends: { class: "wrong", gives: "1" },
      },
      {
        set: "truthiness",
        items: { value: ["nDiv0"], use: ["findIndex"] },
        ends: { class: "wrong", gives: "-1" },
      },
    ],
  },
  {
    name: "a read and a method call on nothing give nothing",
    reason:
      "Nothing propagates through a read as `?.` propagates it, in a TypeScript tile as in a tile rule: a field, a list " +
      "element and a property of a pattern read from nothing are nothing, and a method of a class called on nothing does " +
      "not run and gives nothing. A method of a class or a System read as a value and called as a plain function " +
      "(`const f = o.m; f(3)`) has nothing as `this`, so a field it reads through `this` is nothing, and so is what a " +
      "method of a class it calls through `this` gives. TypeScript throws.",
    definedBy: [
      `${ABSENT_VALUES}, "Where nothing comes from"`,
      'docs/specs/user-code-builtins.md, "Receivers and arguments that are nothing"',
      `${INSTRUCTIONS}, "Struct Fields Resolve on the Value"`,
      `${INSTRUCTIONS}, "Call Argument Counts"`,
    ],
    authorsMustKnow:
      "Reading a field or an element of a value that is `undefined`, or calling a method of a class on it, gives " +
      "`undefined` and does not throw, and so it is for `this` in a method you put in a variable or pass as a callback.",
    covers: [
      {
        set: "nothing",
        items: { value: UNDEFINED_VALUES, operation: ["fieldRead", "fieldPattern", "methodCall", "elementRead"] },
        ends: { class: "value-where-throws", gives: "nothing" },
      },
      {
        set: "class-members",
        items: { value: ["K", "K2"], operation: ["methodValue"] },
        ends: { class: "value-where-throws", gives: "nothing" },
      },
      {
        set: "method-values",
        items: {
          family: ["bare"],
          use: ["variable", "pattern", "listCallback", "listElementInVariable", "mapResult", "key"],
        },
        ends: { class: "value-where-throws", gives: "nothing" },
      },
      {
        set: "method-values",
        items: { family: ["throughThis"], use: ["methodBare", "accessorBare"] },
        ends: { class: "value-where-throws", gives: "nothing" },
      },
      {
        set: "method-values",
        items: { family: ["chain"], use: ["methodGivesNothing"] },
        ends: { class: "value-where-throws", gives: "nothing" },
      },
      {
        set: "systems",
        items: { family: ["use"], operation: ["bareReadsThis"] },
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
    name: "a method of the host called on a value cast to its type",
    reason:
      "A method of a host struct type is a function of the host, found by the static type of the receiver. The value holds " +
      "no function for it, so a value cast to the type has the method too, where TypeScript's code finds none on the object " +
      "and throws. The receiver is handed over as a value of the type.",
    definedBy: [`${INSTRUCTIONS}, "Struct Fields Resolve on the Value"`],
    authorsMustKnow:
      "Calling a method of a host type on a value you cast to that type calls the host's method with the fields the value has.",
    covers: [
      {
        set: "handed-to-host",
        items: { value: ["literal", ...OF_ANOTHER_TYPE], way: ["receiver", "receiverTested"] },
        ends: { class: "value-where-throws", gives: '"{x: 5, y: 2}"' },
      },
      {
        set: "handed-to-host",
        items: { value: ["hostsOwn"], way: ["receiver", "receiverTested"] },
        ends: { class: "value-where-throws", gives: '"{x: 1, y: 2}"' },
      },
      {
        set: "handed-to-host",
        items: { value: ["hooked"], way: ["receiver"] },
        ends: { class: "value-where-throws", gives: "42" },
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
  {
    name: "a copy of a hooked field reached another way than a chain from the host's object",
    reason:
      "The host hands out a copy of a struct it holds, and only a store written as a chain of members from the host's object " +
      "(`m.pos.x = 5`) says where the copy came from, so that it can be stored back. A copy in a variable, one that `?:` or " +
      "a function gives, and one in a list are values of their own. TypeScript's code holds the host's own object there.",
    definedBy: [`${INSTRUCTIONS}, "Member-Chain Stores"`],
    authorsMustKnow:
      "A struct you read from a host object into a variable can be a copy: change it and store it back (`m.pos = p`), or " +
      "store through the object itself (`m.pos.x = 5`).",
    covers: [
      {
        set: "hooked-chains",
        items: {
          holder: ["hostType", "userVariable"],
          way: ["variable", "conditional", "functionResult", "listElement"],
        },
        ends: { class: "wrong", gives: '"1,2"' },
      },
    ],
  },
  {
    name: "a right side or a key that replaces the hooked link",
    reason:
      "The host hands out a copy of a struct it holds, and a copy does not lead back to the struct it was made from. So the " +
      "field is read again once the right side and the key of the target have run, and the store goes into the struct the " +
      "host holds then: the one the right side or the key put there. The result is the same under every type the host's " +
      "object is held under. TypeScript's code changes the object the right side took out of the field.",
    definedBy: [`${INSTRUCTIONS}, "Member-Chain Stores"`],
    authorsMustKnow:
      "In `m.pos.x = f()` and `m.pos[f()] = 5`, where `f` replaces `m.pos`, the store lands in the struct `f` put there.",
    covers: [
      {
        set: "hooked-chains",
        items: { holder: HOSTS_OBJECT, site: PLAIN_STORE_SITES, value: ["replacesLink"] },
        ends: { class: "wrong", gives: '"8,8"' },
      },
      {
        set: "hooked-chains",
        items: { holder: HOSTS_OBJECT, site: ["compound"], value: ["replacesLink"] },
        ends: { class: "wrong", gives: '"9,8"' },
      },
    ],
  },
  {
    name: "a store through a read-only hooked field under a type that hides it",
    reason:
      "The host declares the field read-only, and its setter rejects a store to it. A type that also admits an object " +
      "of user code, such as an interface or a union with one, lets the store compile, and the host's rejection is a fault. " +
      "TypeScript's `readonly` is no part of the running code, so its store lands.",
    definedBy: [
      `${INSTRUCTIONS}, "Member-Chain Stores"`,
      'docs/specs/contracts/vm-contract.md, "Generic field access"',
    ],
    authorsMustKnow:
      "Holding a host object under an interface of your own does not make its read-only fields writable: a store to one, or " +
      "into a copy one hands out, stops the tile with a fault.",
    covers: [
      {
        set: "hooked-chains",
        items: { holder: UNDER_HIDING_TYPE, site: ["readOnlyLink"] },
        ends: { class: "fault" },
      },
    ],
  },
  {
    name: "a store through a read-only copy under the host's own type",
    reason:
      "The host declares the field read-only and hands out a copy of what it holds, so it cannot take a store through the " +
      "field. The type says so, and the compiler refuses the store before the program runs. TypeScript accepts it, because " +
      "`readonly` covers the field and not what it holds.",
    definedBy: [`${INSTRUCTIONS}, "Member-Chain Stores"`],
    authorsMustKnow:
      "You cannot change a struct inside a read-only field of a host object, such as `m.facing.x`: it is a copy.",
    covers: [
      {
        set: "hooked-chains",
        items: { holder: ["hostType"], site: ["readOnlyLink"] },
        ends: { class: "refused", codes: [LoweringDiagCode.ReadOnlyFieldAssignment] },
      },
    ],
  },
  {
    name: "a value under a type an assertion gives it falsely",
    reason:
      "The compiler chooses code by the static type, and an assertion emits no test of the value. A cast, a type predicate " +
      "or `!` that is not true of the value therefore makes the program compute with a value of another kind than the " +
      "code was chosen for.",
    definedBy: [`${INSTRUCTIONS}, "Assertions Are Trusted"`],
    authorsMustKnow:
      "A cast, a type predicate or `!` that is not true of the value gives nothing, a fault or another value than " +
      "TypeScript's, so narrow the value instead.",
    covers: [
      {
        set: "systems",
        items: { family: ["otherState"], use: ["mapMethod", "functionMethod"] },
        ends: { class: "fault" },
      },
      {
        set: "stated-limits",
        items: { family: ["forInKeyAsNumber"], use: ["listStore", "listCompound"] },
        ends: { class: "fault" },
      },
      {
        set: "stated-limits",
        items: { family: ["forInKeyAsNumber"], use: ["times", "minus", "plus"] },
        ends: { class: "wrong", gives: '"undefined|undefined|undefined|"' },
      },
      {
        set: "stated-limits",
        items: { family: ["forInKeyAsNumber"], use: ["less", "equal", "notEqual", "notStrictEqual"] },
        ends: { class: "wrong", gives: '"fff"' },
      },
      {
        set: "method-values",
        items: { family: ["parameters"], type: ["own"], use: ["restBehindCast", "restBehindCastInField"] },
        ends: { class: "fault" },
      },
    ],
  },
];

/** The differences that are to be closed. */
export const LIMITS: readonly Limit[] = [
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
      "type with a field of its name is nothing. An object literal held in a variable of a record type, which needs no " +
      "cast, faults the same way under a key.",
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
      "After `o.m = undefined`, where `m` is a method of the object's class, a call of `m` calls the method, by " +
      "`o.m(3)`, `o.m!(3)` and `o.m?.(3)`, and a read of `o.m` gives the method. No diagnostic reports it.",
    right:
      "The object holds `undefined` under the name: a read and `o.m?.(3)` give `undefined`, and the other calls throw.",
    closes:
      "A field that is set to nothing is told apart from a field that is not there, where a method is looked for.",
    covers: [
      {
        set: "stated-limits",
        items: { family: ["unsetMethod"], use: ["plain", "asserted"] },
        ends: { class: "value-where-throws" },
      },
      {
        set: "stated-limits",
        items: { family: ["unsetMethod"], use: ["optional", "read"] },
        ends: { class: "wrong" },
      },
    ],
  },
  {
    name: "a function whose rest parameter is not where the method's is",
    sees:
      "A function held in a field, or given by a getter, and called through a class type whose method takes a rest " +
      "parameter where the function takes a single value, gets the list of the arguments for that value. A method of a " +
      "System is such a function: called through an interface whose member has its rest parameter at another position, it " +
      "gets a list for a single value, or a single value for its list, whose length then faults and whose elements are " +
      "nothing. It needs no cast, and no diagnostic reports it.",
    right: "The function gets the arguments the call writes, each in its own place.",
    closes:
      "The arguments of a call are laid out for the function that is called, not for the signature the call sees.",
    covers: [
      { set: "stated-limits", items: { family: ["restPosition"] }, ends: { class: "wrong" } },
      { set: "systems", items: { family: ["restPosition"], use: ["restUnderSingles"] }, ends: { class: "fault" } },
      { set: "systems", items: { family: ["restPosition"], use: ["singlesUnderRest"] }, ends: { class: "wrong" } },
    ],
  },
  {
    name: "a class whose method or accessor has another type than the interface's member",
    sees:
      "An instance of a class is refused where an interface is expected, with a message that there is no conversion between " +
      "the two types, when a method or an accessor of the class has another type than the member of the interface: a method " +
      "with a rest parameter or an optional one the member does not have, one with a default where the member's parameter " +
      "is optional, one with fewer parameters, or a getter that gives an enum under a member of type `string`.",
    right:
      "TypeScript accepts the instance where the type of its member is assignable to the member's, and every use gives " +
      "its value.",
    closes:
      "The types of members are compared by assignability, and the arguments of a call are laid out for the function that " +
      "is called.",
    covers: [
      {
        set: "method-values",
        items: { family: ["surplusRest"] },
        ends: {
          class: "refused",
          codes: [LoweringDiagCode.NoConversionToTargetType, LoweringDiagCode.StructurallyIncompatibleTypes],
        },
      },
      {
        set: "method-values",
        items: { family: ["parameters"], type: ["interface"] },
        ends: {
          class: "refused",
          codes: [LoweringDiagCode.NoConversionToTargetType, LoweringDiagCode.StructurallyIncompatibleTypes],
        },
      },
    ],
  },
  {
    name: "a method of a System that has nothing as this and calls a sibling",
    sees:
      "A method of a System read as a value and called bare (`const f = Sys.sibling; f(3)`) has nothing as `this`. A method " +
      "of the same System it calls through `this` runs all the same, with nothing as `this` too. No diagnostic reports it.",
    right: "TypeScript throws at the call through `this`.",
    closes:
      "A call of a System's method through `this` tells a System that has not started from a call without an object.",
    covers: [
      {
        set: "systems",
        items: { family: ["use"], operation: ["bareCallsThis"] },
        ends: { class: "value-where-throws", gives: "40" },
      },
    ],
  },
  {
    name: "a host value under the type of a System",
    sees:
      "A value of a host struct type that has the fields and the methods of a System is assignable to the System's type " +
      "(`const s: typeof Sys = args.w`). The value holds none of the host's methods, so a call of one on it faults. No " +
      "diagnostic reports it.",
    right: "The call runs the host's method.",
    closes: "A method of a host struct type is found on the value, whatever type the value is held under.",
    covers: [{ set: "systems", items: { family: ["hostValue"], use: ["method"] }, ends: { class: "fault" } }],
  },
  {
    name: "a method of a System whose state's class has an accessor of its name",
    sees:
      "Where the state of a System is an instance of a class with a getter or a setter of a method's name, the method is " +
      "found only on an object written as the System, by its name or under a literal or certain key. Through a variable or " +
      "a parameter, and under a key that is not certain, the accessor is the member, and a call faults. No diagnostic " +
      "reports it.",
    right: "TypeScript finds the method on the object, however the object is reached.",
    closes: "A System with a method of the name of an accessor of its state's class is refused where it is declared.",
    covers: [
      {
        set: "systems",
        items: { family: ["accessorOfState"], use: ["variable", "parameter", "keyOfTwo"] },
        ends: { class: "fault" },
      },
    ],
  },
  {
    name: "a System used before it has started",
    sees:
      "A System has no value until its own `init` runs. Code that the `init` of an earlier System reaches, through a class for " +
      "example, can call its methods, with nothing as `this`. A read of a field of it, a call behind `?.` on the System " +
      "(`B?.plus(1)`) and a read under a key that is not certain give nothing. A call under such a key faults, and so does " +
      "a store to a field or a method of it. No diagnostic reports it.",
    right: "The state object exists before any `init` runs: the read gives the declared state, and the store lands.",
    closes: "The states of all Systems are built before the first `init` runs.",
    covers: [
      {
        set: "systems",
        items: { family: ["beforeStart"], use: ["readsThis", "fieldRead"] },
        ends: { class: "wrong", gives: "nothing" },
      },
      {
        set: "systems",
        items: { family: ["beforeStart"], use: ["storeMethod", "storeField"] },
        ends: { class: "fault" },
      },
    ],
  },
  {
    name: "a copy of a System under an interface that leaves out a state field",
    sees:
      "A copy by spread or rest has the members the static type of its source names. A System held under an interface that " +
      "names a method and not a field the method uses gives a copy with the method alone, and the method then computes with " +
      "nothing. No diagnostic reports it.",
    right: "The copy has every field and method the value has.",
    closes: "An operation on a whole value, such as a copy, goes by the value and not by its static type.",
    covers: [
      {
        set: "systems",
        items: { family: ["copy"], use: ["spreadUnnamed", "restUnnamed"] },
        ends: { class: "wrong", gives: "nothing" },
      },
    ],
  },
  {
    name: "a for...in over an instance held under an interface",
    sees:
      "A `for...in` over an instance of a class held under an interface gives the names of the interface's members, those " +
      "of an accessor and of a method of the class included. No diagnostic reports it.",
    right: "The loop gives the names of the fields the instance holds.",
    closes: "An operation on a whole value, such as `for...in`, goes by the value and not by its static type.",
    covers: [{ set: "stated-limits", items: { family: ["forInInstance"] }, ends: { class: "wrong", gives: "2" } }],
  },
  {
    name: "a method that stores through this, called as an element of a list",
    sees:
      "A method that stores a field through `this`, called as an element of a list (`[o.w][0](3)`), has the list as `this`, " +
      "as in TypeScript, and faults at the store. No diagnostic reports it.",
    right: "TypeScript stores the property on the list, and the call gives the method's value.",
    closes: "Nothing short of a list with properties of its own: a list holds elements and has no properties.",
    covers: [{ set: "stated-limits", items: { family: ["storeOnList"] }, ends: { class: "fault" } }],
  },
  {
    name: "a function held in a static field, called on its class",
    sees:
      'A method kept in a static field and called on the class, as `K["f"](3)`, `(K.f)(3)` or `K.f?.(3)`, has nothing as ' +
      "`this`. No diagnostic reports it.",
    right: "`this` is the class.",
    closes: "A class is a value, which a call on it passes as `this`.",
    covers: [
      {
        set: "method-values",
        items: { family: ["staticField"], use: ["key", "parentheses", "optionalCall"] },
        ends: { class: "wrong", gives: "-1" },
      },
    ],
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
    name: "a member of an enum in a list, a map or a field of type number or string",
    sees:
      "A member of an enum put into a list, a map, a record or a field of type `number` or `string`, as by a list literal, " +
      "`push`, `unshift`, `splice`, a store to an element, `set`, an object literal or a store to the field, stays a " +
      "member there. Arithmetic and text `+` on it give nothing, and reading the length of that text faults. A comparison " +
      "with a number or a text is false, a test of it is truthy also where its value is 0 or the empty text, and " +
      "`Math.floor` of it gives not-a-number. The length of the text, and of a template literal of it alone, is that of " +
      "the member's key. No diagnostic reports it.",
    right: "The list, the map or the field holds the member's number or text, and every use computes with it.",
    closes:
      "The member is converted to its number or its text where it enters a list, a map or a record (a literal, `push`, " +
      "`unshift`, `splice`, `set`, a store to an element), a property of an object literal and a store to a field.",
    covers: [
      {
        set: "enum-as-primitive",
        items: {
          member: ["numberZ"],
          way: UNCONVERTED_WAYS,
          use: ["truthy", "not", "equalsZero", "plus", "passed", "floor"],
        },
        ends: { class: "wrong" },
      },
      {
        set: "enum-as-primitive",
        items: { member: ["numberO"], way: UNCONVERTED_WAYS, use: ["plus", "passed", "floor"] },
        ends: { class: "wrong" },
      },
      {
        set: "enum-as-primitive",
        items: { member: ["textE", "textA"], way: UNCONVERTED_WAYS, use: ["plus"] },
        ends: { class: "fault" },
      },
      {
        set: "enum-as-primitive",
        items: {
          member: ["textE"],
          way: UNCONVERTED_WAYS,
          use: ["truthy", "not", "equalsEmpty", "length", "text", "passed"],
        },
        ends: { class: "wrong" },
      },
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
      "takes its case, and a template literal and a `.join()` give its value. Used as a key of a struct or of a record, or as " +
      "the separator of a `.join()`, the first faults and the second names that member's value. No diagnostic " +
      "reports it.",
    right:
      "TypeScript keeps the string: it equals no member, and its text, and the name it gives as a key, is the string. After `??` the conversions spec refuses " +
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
        items: { family: ["noMemberKey"], literal: ["otherText"] },
        ends: { class: "fault" },
      },
      {
        set: "enums",
        items: { family: ["noMemberKey"], literal: ["keyOfText"] },
        ends: { class: "wrong" },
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
    closes: "A type id for a member of type `unknown`, so that an instance over it has a struct.",
    covers: [
      {
        set: "self-containing",
        items: { overUnknown: ["alone", "afterUnionAndBoxOfT"] },
        ends: { class: "refused", codes: [LoweringDiagCode.ObjectLiteralTypeUnresolvable] },
      },
    ],
  },
  {
    name: "a host function that changes a struct of another type, or compares two for identity",
    sees:
      "A value that is not of the struct type a host function names, such as an instance of a class with the same fields, " +
      "reaches the function as a new value of that type. The caller does not see what the function changes in it, and one " +
      "value given as two arguments arrives as two objects. No diagnostic reports it.",
    right: "The function acts on the caller's own object, and one value given twice is one object.",
    closes:
      "A host function that reads and changes the fields of a struct it is given by their names, whatever the struct's own " +
      "type is. The value is then given as it is.",
    covers: [
      {
        set: "handed-to-host",
        items: { value: OF_ANOTHER_TYPE, way: ["changed", "same"] },
        ends: { class: "wrong" },
      },
    ],
  },
  {
    name: "an accessor that runs where a value is handed to a host",
    sees:
      "An object of a class with an accessor the host's struct type names as a field becomes a new value where it is given to " +
      "the host, and the accessor runs to fill the field, once for each hand-over. It runs also where the host reads no " +
      "field, so what the accessor changes is changed all the same. No diagnostic reports it.",
    right: "The accessor runs when the host reads the member, and not where the host does not read it.",
    closes:
      "A host that reads the members of a struct through the value itself, so that nothing is read before the host reads it.",
    covers: [
      {
        set: "handed-to-host",
        items: { value: ["counted"], way: ["comparedWithAnother", "storedInto"] },
        ends: { class: "wrong" },
      },
    ],
  },
  {
    name: "a struct of another type held in a value given to a host",
    sees:
      "A struct in a field, in a property of an object literal or in a list reaches a host as it is. Where it is of another " +
      "type than the one the field or the list names, a host that reads slots gets the wrong fields, one that tests the type " +
      "takes it for invalid, and a getter of its class is no field for either. No diagnostic reports it.",
    right: "The host reads each field of the struct that is held, as TypeScript's code does.",
    closes:
      "A host function that reads the fields of a struct by their names, or a hand-over that also converts what the value holds.",
    covers: [
      {
        set: "handed-to-host",
        items: {
          value: OF_ANOTHER_TYPE,
          way: ["plainField", "plainFieldTested", "literalProperty", "literalPropertyTested", "listTested"],
        },
        ends: { class: "wrong" },
      },
      // The value read back is TypeScript's; the frame of the host is left holding an instance whose `x` is a getter.
      {
        set: "handed-to-host",
        items: { value: ["computed"], way: ["plainStoreThenChange", "plainStoreThenChangeOfField"] },
        ends: { class: "wrong" },
      },
    ],
  },
  {
    name: "a struct given to a host parameter typed as a union",
    sees:
      "A parameter of a host method that is a union of struct types names no one type, so a struct of another type reaches the " +
      "host as it is, and a host that tests the type takes it for invalid. No diagnostic reports it.",
    right: "The host gets a value of the member of the union the struct is assignable to.",
    closes: "A hand-over that chooses the member of the union by the static type of the value.",
    covers: [
      {
        set: "handed-to-host",
        items: { value: OF_ANOTHER_TYPE, way: ["unionTested"] },
        ends: { class: "wrong" },
      },
    ],
  },
  {
    name: "a value of a hooked host type handed over under another host type",
    sees:
      "A value whose fields the host reads from an object of its own, returned under another host type, becomes a new value " +
      "that has only the fields the declared type names, as they are at that moment. It is not the host's object. No " +
      "diagnostic reports it.",
    right: "The value is the host's object, with all of its fields.",
    closes:
      "A copy instruction of the VM that reads the fields of its source through the source's field getter closes the loss of " +
      "the other fields. The value stays the host's object only where a host reads any struct's fields by their names.",
    covers: [
      {
        set: "handed-to-host",
        items: { value: ["hooked"], way: ["returned", "returnedNoSharedField"] },
        ends: { class: "wrong" },
      },
    ],
  },
  {
    name: "a store through a read-only field of a plain object cast to a host type",
    sees:
      "`h.facing.x = 5`, where `h` is a plain object cast to a host type that declares `facing` read-only and has field hooks, " +
      "is refused, with a message that the value of the field is a copy that cannot be written back.",
    right: "The plain object holds the struct by reference, and the store lands.",
    closes:
      "A refusal decided by the value and not by its static type, with the work on a value read through a type of another " +
      "kind.",
    covers: [
      {
        set: "hooked-chains",
        items: { holder: ["plainUnderHost"], site: ["readOnlyLink"] },
        ends: { class: "refused", codes: [LoweringDiagCode.ReadOnlyFieldAssignment] },
      },
    ],
  },
  {
    name: "a store through a read-only field that holds a host object, under the host's own type",
    sees:
      "`c.body.pos.x = 5`, where the host type of `c` declares `body` read-only and `body` holds a host object of its own, is " +
      "refused, with a message that the value of the field is a copy that cannot be written back.",
    right:
      "The field holds the object by reference, and the store lands, as it does under an interface that hides the flag.",
    closes: "A refusal that reads the type of the field: a read-only field of a hooked struct type is stored through.",
    covers: [
      {
        set: "hooked-chains",
        items: { carrier: ["hostType"] },
        ends: { class: "refused", codes: [LoweringDiagCode.ReadOnlyFieldAssignment] },
      },
    ],
  },
];
