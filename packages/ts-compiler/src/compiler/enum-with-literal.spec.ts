/**
 * A member of an enum beside a literal, as `m || 5` gives it, at a place that
 * expects a number or a text. TypeScript types `m || 5` as the enum with the
 * literal and takes a member for a value of its number or its text, so the place
 * holds the member's number or text, or the literal. The value decides: only a
 * member is converted. A place that names the enum itself holds the member. An
 * operator, a `switch`, a template literal and `typeof` take such a value for the
 * member's number or text, or for the literal.
 *
 * A literal to the right of `||` or `??` after a value of an enum, and one cast to
 * an enum, stands for the member whose value is its text; one that is the value of no
 * member is a string.
 *
 * A sensor's result tells a member from its value: a member comes back as its key
 * ("Two"), and its number or text as that value (2).
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { List } from "@wendoo/core";
import { mkNativeStructValue, mkTypeId, NativeType, type Value } from "@wendoo/core/runtime";
import {
  type CompiledEntry,
  compileEntry,
  mkUserSourceHost,
  runProgram,
  type UserSourceHost,
} from "../testsupport/run-user-source.js";
import { LoweringDiagCode } from "./diag-codes.js";

/** Module-level text every sensor of this file has. */
const ABOVE = `enum N { Zero, Two = 2 }
enum M { Zero, Three = 3 }
enum T { None = "", Word = "word" }
function id<V>(v: V): V { return v; }`;

/** A sensor whose `onExecute` body is `body`. */
interface Sensor {
  body: string;
  /** The return type of `onExecute`; `number` by default. */
  returns?: string;
  /** Module-level text beside `ABOVE`. */
  above?: string;
  /** The declared arguments, what their slots hold, and the host. */
  args?: string;
  slots?: readonly Value[];
  host?: UserSourceHost;
}

function compile({ body, returns = "number", above = "", args = "", host }: Sensor): CompiledEntry {
  return compileEntry(
    {
      "entry.ts": `import { type Context, param, Sensor, System } from "wendoo";
${ABOVE}
${above}
export default Sensor({
  name: "with literal",
  args: [${args}],
  onExecute(ctx: Context, args): ${returns} { ${body} },
});`,
    },
    host
  );
}

/** Asserts that the compile of the sensor reports exactly the diagnostic `code`. */
function assertRefused(sensor: Sensor, code: LoweringDiagCode): void {
  const compiled = compile(sensor);
  assert.ok(compiled.kind === "diagnostics", JSON.stringify(compiled));
  assert.deepEqual(
    compiled.diagnostics.map((diag) => diag.code),
    [code],
    sensor.body
  );
}

/** What the sensor gives, as a JavaScript value; a member of an enum is its key. The compile reports nothing. */
function run(sensor: Sensor): unknown {
  const compiled = compile(sensor);
  assert.ok(compiled.kind === "program", JSON.stringify(compiled));
  assert.deepEqual(compiled.diagnostics, []);
  const outcome = runProgram(compiled.program, { host: sensor.host, args: sensor.slots });
  assert.ok(outcome.kind === "value", JSON.stringify(outcome));
  assert.ok(outcome.value !== undefined);
  // A result here is a number, a text, a member of an enum or nothing.
  return outcome.value.t === NativeType.Nil ? undefined : (outcome.value as { v: unknown }).v;
}

/** An enum, its primitive type, its truthy and its falsy member with the value of each, and a literal no member has the value of. */
interface Kind {
  e: string;
  prim: "number" | "string";
  truthy: string;
  truthyValue: number | string;
  falsy: string;
  falsyValue: number | string;
  literal: string;
  literalValue: number | string;
}
const KINDS: Record<string, Kind> = {
  "a number-valued enum": {
    e: "N",
    prim: "number",
    truthy: "N.Two",
    truthyValue: 2,
    falsy: "N.Zero",
    falsyValue: 0,
    literal: "5",
    literalValue: 5,
  },
  "a text-valued enum": {
    e: "T",
    prim: "string",
    truthy: "T.Word",
    truthyValue: "word",
    falsy: "T.None",
    falsyValue: "",
    literal: '"other"',
    literalValue: "other",
  },
};

/** Asserts that `held`, which `declared` declares, is `expected`, a value of the primitive type of `kind`. */
function assertHeld(kind: Kind, above: string, declared: string, expected: number | string): void {
  assert.equal(run({ above, body: `${declared} return held;`, returns: kind.prim }), expected, declared);
  assert.equal(run({ above, body: `${declared} return typeof held === "${kind.prim}" ? 1 : 0;` }), 1, declared);
}

describe("a member `||` a literal at a place of type `number` or `string`", () => {
  /** Module-level text the sites name; `member` initializes `atModule` and the static field of `Initialized`. */
  const aboveOf = ({ e, prim, literal, truthy }: Kind, member = truthy): string => `
const atModule: ${prim} = id<${e}>(${member}) || ${literal};
const Sys = System({ name: "sys", state: { ran: 0 }, give(m: ${e}): ${prim} { return m || ${literal}; } });
function first(v: ${prim}, ...rest: ${prim}[]): ${prim} { return v; }
function pass(v: ${prim}): ${prim} { return v; }
function give(m: ${e}): ${prim} { return m || ${literal}; }
function withDefault(m: ${e}, v: ${prim} = m || ${literal}): ${prim} { return v; }
class Methods {
  pass(v: ${prim}): ${prim} { return v; }
  give(m: ${e}): ${prim} { return m || ${literal}; }
}
class Constructed { constructor(public v: ${prim}) {} }
class WithGetter { constructor(private m: ${e}) {} get v(): ${prim} { return this.m || ${literal}; } }
class Initialized { static v: ${prim} = id<${e}>(${member}) || ${literal}; }
class Stored { static v: ${prim} = ${literal}; }`;
  /** Statements that give the member `m` with `||` and the literal to a place, and declare `held`, the value the place holds. */
  const sites: Record<string, (kind: Kind) => string> = {
    "an annotated declaration": ({ prim, literal }) => `const held: ${prim} = m || ${literal};`,
    "an assignment to a variable": ({ prim, literal }) => `let held: ${prim} = ${literal}; held = m || ${literal};`,
    "an argument of a function": ({ literal }) => `const held = pass(m || ${literal});`,
    "an argument of a method": ({ literal }) => `const held = new Methods().pass(m || ${literal});`,
    "an argument of a constructor": ({ literal }) => `const held = new Constructed(m || ${literal}).v;`,
    "an argument of a function held in a variable": ({ prim, literal }) =>
      `const f = (v: ${prim}): ${prim} => v; const held = f(m || ${literal});`,
    "the `return` of a function": () => "const held = give(m);",
    "the expression body of an arrow": ({ e, prim, literal }) =>
      `const f = (x: ${e}): ${prim} => x || ${literal}; const held = f(m);`,
    "the `return` of a method": () => "const held = new Methods().give(m);",
    "the `return` of a getter": () => "const held = new WithGetter(m).v;",
    "the default of a parameter": () => "const held = withDefault(m);",
    "the initializer of a static field": () => "const held = Initialized.v;",
    "a module-level variable": () => "const held = atModule;",
    "an argument before a rest parameter": ({ literal }) => `const held = first(m || ${literal}, ${literal});`,
    "an argument before a spread argument": ({ prim, literal }) =>
      `const more: ${prim}[] = [${literal}]; const held = first(m || ${literal}, ...more);`,
    "the `return` of a method of a System": () => "const held = Sys.give(m);",
    "a store to a static field": ({ literal }) => `Stored.v = m || ${literal}; const held = Stored.v;`,
  };
  for (const [site, declare] of Object.entries(sites)) {
    for (const [name, kind] of Object.entries(KINDS)) {
      test(`${site}, ${name}: a truthy member is its value, and a falsy one gives the literal`, () => {
        for (const [member, expected] of [
          [kind.truthy, kind.truthyValue],
          [kind.falsy, kind.literalValue],
        ] as const) {
          assertHeld(kind, aboveOf(kind, member), `const m = id<${kind.e}>(${member}); ${declare(kind)}`, expected);
        }
      });
    }
  }
});

for (const [name, { e, prim, truthy, truthyValue, falsy, literal, literalValue }] of Object.entries(KINDS)) {
  test(`the \`return\` of the tile's own function, ${name}: a member \`||\` a literal is its value or the literal`, () => {
    for (const [member, expected] of [
      [truthy, truthyValue],
      [falsy, literalValue],
    ] as const) {
      const body = `const m = id<${e}>(${member}); return m || ${literal};`;
      assert.equal(run({ body, returns: prim }), expected, member);
    }
  });
}

describe("a member with a literal by another operator or another way", () => {
  for (const [name, kind] of Object.entries(KINDS)) {
    const { e, prim, truthy, truthyValue, falsy, falsyValue, literal, literalValue } = kind;
    const above = `const inferred = (m: ${e}) => m || ${literal};`;

    test(`\`??\`, ${name}: a member is its value, a falsy one too, and nothing gives the literal`, () => {
      for (const [left, expected] of [
        [truthy, truthyValue],
        [falsy, falsyValue],
        ["undefined", literalValue],
      ] as const) {
        const declared = `const u = id<${e} | undefined>(${left}); const held: ${prim} = u ?? ${literal};`;
        assertHeld(kind, above, declared, expected);
      }
    });

    test(`\`?:\`, ${name}: the member taken is its value, and the literal taken is itself`, () => {
      for (const [condition, expected] of [
        ["true", truthyValue],
        ["false", literalValue],
      ] as const) {
        const declared = `const m = id<${e}>(${truthy}); const c = id<boolean>(${condition}); const held: ${prim} = c ? m : ${literal};`;
        assertHeld(kind, above, declared, expected);
      }
    });

    test(`\`&&\`, ${name}: a falsy member is its value, and a truthy one gives the literal`, () => {
      for (const [member, expected] of [
        [falsy, falsyValue],
        [truthy, literalValue],
      ] as const) {
        assertHeld(kind, above, `const m = id<${e}>(${member}); const held: ${prim} = m && ${literal};`, expected);
      }
    });

    for (const [way, declare] of [
      ["a variable that holds the result of `||`", `const q = m || ${literal}; const held: ${prim} = q;`],
      ["a call of a function whose return type is inferred", `const held: ${prim} = inferred(m);`],
    ] as const) {
      test(`${way}, ${name}`, () => {
        assertHeld(kind, above, `const m = id<${e}>(${truthy}); ${declare}`, truthyValue);
        assertHeld(kind, above, `const m = id<${e}>(${falsy}); ${declare}`, literalValue);
      });
    }

    test(`a place that also admits \`undefined\`, ${name}: a member is its value, and nothing stays nothing`, () => {
      const body = (condition: string): string =>
        `const m = id<${e}>(${truthy}); const c = id<boolean>(${condition});
        const held: ${prim} | undefined = c ? (m || ${literal}) : undefined; return held;`;
      assert.equal(run({ body: body("true"), returns: `${prim} | undefined` }), truthyValue);
      assert.equal(run({ body: body("false"), returns: `${prim} | undefined` }), undefined);
    });
  }
});

describe("an enum beside other types, with no literal of its primitive type", () => {
  test("beside `undefined`: a member is its number, and nothing stays nothing", () => {
    const body = (value: string): string =>
      `const u = id<N | undefined>(${value}); const held: number | undefined = u; return held;`;
    assert.equal(run({ body: body("N.Two"), returns: "number | undefined" }), 2);
    assert.equal(run({ body: body("undefined"), returns: "number | undefined" }), undefined);
  });

  test("beside a boolean: a member is its number, and the boolean stays itself", () => {
    const declared = (member: string): string =>
      `const m = id<N>(${member}); const held: number | boolean = m || false;`;
    assert.equal(run({ body: `${declared("N.Two")} return typeof held === "number" ? held : -1;` }), 2);
    assert.equal(run({ body: `${declared("N.Zero")} return typeof held === "boolean" ? (held ? 1 : 0) : -1;` }), 0);
  });
});

describe("a value that admits two enums", () => {
  test("a member of either of two enums and nothing else is its number", () => {
    const body = (condition: string): string =>
      `const n = id<N>(N.Two); const m = id<M>(M.Three); const c = id<boolean>(${condition});
      const held: number = c ? n : m; return held;`;
    assert.equal(run({ body: body("true") }), 2);
    assert.equal(run({ body: body("false") }), 3);
  });

  test("a member of either of two number-valued enums is its number", () => {
    const body = (condition: string): string =>
      `const n = id<N>(N.Two); const m = id<M>(M.Three); const c = id<boolean>(${condition});
      const held: number = c ? n : (m || 5); return held;`;
    assert.equal(run({ body: body("true") }), 2);
    assert.equal(run({ body: body("false") }), 3);
  });

  test("a member of a number-valued and one of a text-valued enum are the number and the text", () => {
    const body = (condition: string): string =>
      `const n = id<N>(N.Two); const t = id<T>(T.Word); const c = id<boolean>(${condition});
      const held: number | string = c ? n : (t || 5);
      return typeof held === "number" ? \`number \${held}\` : typeof held === "string" ? \`text \${held}\` : "member";`;
    assert.equal(run({ body: body("true"), returns: "string" }), "number 2");
    assert.equal(run({ body: body("false"), returns: "string" }), "text word");
  });

  /** TypeScript accepts the source: the member of `N` stays one there, and the member of `T` is its text. */
  test("a place that names one of the two and a text is refused", () => {
    const body = `const n = id<N>(N.Two); const t = id<T>(T.Word); const c = id<boolean>(true);
      const held: N | string = c ? n : (t || "x"); return typeof held === "string" ? 1 : 0;`;
    assertRefused({ body }, LoweringDiagCode.NoConversionToTargetType);
  });
});

/** Under the enum's type a number or a text stands for the member it is the value of. */
describe("the converted value taken back as the enum", () => {
  for (const [name, kind] of Object.entries(KINDS)) {
    const { e, prim, truthy, falsy, literal } = kind;
    const declared = `const m = id<${e}>(${truthy}); const held: ${prim} = m || ${literal};`;
    const uses: Record<string, readonly [body: string, given: number]> = {
      "`===` with the member": [`return (held as ${e}) === ${truthy} ? 1 : 0;`, 1],
      "`===` with another member": [`return (held as ${e}) === ${falsy} ? 1 : 0;`, 0],
      "a `switch`": [
        `switch (held as ${e}) { case ${falsy}: return 1; case ${truthy}: return 2; default: return 3; }`,
        2,
      ],
      "a search of a list of the enum": [
        `const es: ${e}[] = [${falsy}, ${truthy}]; return es.indexOf(held as ${e});`,
        1,
      ],
      "a key of an object keyed by the enum": [
        `const r: Partial<Record<${e}, number>> = {}; r[m] = 7; return r[held as ${e}] ?? -1;`,
        7,
      ],
    };
    for (const [use, [body, given]] of Object.entries(uses)) {
      test(`${use}, ${name}`, () => {
        assert.equal(run({ body: `${declared} ${body}` }), given);
      });
    }
  }
});

test("at a place of the value's own type the member stays a member", () => {
  const number = 'const m = id<N>(N.Two); const held: N | string = m || "x";';
  assert.equal(run({ body: `${number} return held as N;`, returns: "N" }), "Two");
  const text = "const m = id<T>(T.Word); const held: T | number = m || 5;";
  assert.equal(run({ body: `${text} return held as T;`, returns: "T" }), "Word");
});

/** An operator takes a member in such a value for its number or its text, and the literal as it is. */
describe("a member with a literal as an operand", () => {
  for (const [name, kind] of Object.entries(KINDS)) {
    const { e, prim, truthy, truthyValue, falsy, literal, literalValue } = kind;
    const cases = [
      [truthy, truthyValue],
      [falsy, literalValue],
    ] as const;
    const operandOf = (member: string): string => `(id<${e}>(${member}) || ${literal})`;

    test(`an operator on a member with a literal, ${name}`, () => {
      for (const [member, value] of cases) {
        const operand = operandOf(member);
        const sum = typeof value === "number" ? value + Number(literalValue) : `${value}${literalValue}`;
        assert.equal(run({ body: `return ${operand} + ${literal};`, returns: prim }), sum, member);
        const isLiteral = value === literalValue ? 1 : 0;
        assert.equal(run({ body: `return ${operand} === ${literal} ? 1 : 0;` }), isLiteral, member);
        const body = `switch ${operand} { case ${truthy}: return 1; default: return 2; }`;
        assert.equal(run({ body }), value === truthyValue ? 1 : 2, member);
      }
    });

    test(`a template literal of a member with a literal, ${name}`, () => {
      for (const [member, value] of cases) {
        assert.equal(run({ body: `return \`\${${operandOf(member)}}\`;`, returns: "string" }), String(value), member);
      }
    });
  }

  test("`typeof` of a variable that holds a member is that of its value", () => {
    const number = (member: string): string =>
      `const q = id<N>(${member}) || 1; if (typeof q === "number") return q; return -1;`;
    assert.equal(run({ body: number("N.Two") }), 2);
    assert.equal(run({ body: number("N.Zero") }), 1);
    const text = (member: string): string =>
      `const q = id<T>(${member}) || "other"; if (typeof q === "string") return q; return "no text";`;
    assert.equal(run({ body: text("T.Word"), returns: "string" }), "word");
    assert.equal(run({ body: text("T.None"), returns: "string" }), "other");
  });
});

/** TypeScript accepts each source. */
describe("the refusals of a value of an enum", () => {
  for (const [name, { e, prim, truthy, literal }] of Object.entries(KINDS)) {
    test(`a compound assignment of a member with a literal, ${name}`, () => {
      const body = `let r: ${prim} = ${literal}; r += id<${e}>(${truthy}) || ${literal}; return 1;`;
      assertRefused({ body }, LoweringDiagCode.NoOperatorOverload);
    });
  }

  /** The type has no one kind to compute as: a member is a number or a text there. */
  test("a value that admits an enum of numbers and one of texts, under `+` and in a template literal", () => {
    const declared = "const c = id<boolean>(true); const x = c ? id<N>(N.Two) : id<T>(T.Word);";
    assertRefused({ body: `${declared} const r = x + "!"; return 1;` }, LoweringDiagCode.NoOperatorOverload);
    assertRefused({ body: `${declared} return \`\${x}\`;`, returns: "string" }, LoweringDiagCode.NoConversionToString);
  });

  /** Core's `+` takes two numbers or two texts, and either operand could be converted. */
  test("text `+` of a text and a number, one of them a member with a literal", () => {
    for (const body of [
      'const r = (id<T>(T.Word) || "other") + 1; return 1;',
      'const r = "v" + (id<N>(N.Two) || 5); return 1;',
    ]) {
      assertRefused({ body }, LoweringDiagCode.AmbiguousImplicitBinaryConversion);
    }
  });

  test("a place that names the enum and is wider than the value's own type", () => {
    for (const [place, value] of [
      ["N | string | undefined", 'id<N>(N.Two) || "x"'],
      ["N | string | boolean", 'id<N>(N.Two) || "x"'],
      ["N | string | undefined", "id<N | undefined>(N.Two)"],
    ]) {
      const body = `const held: ${place} = ${value}; return 1;`;
      assertRefused({ body }, LoweringDiagCode.NoConversionToTargetType);
    }
  });

  /** An enum of numbers converts to a number and to a text, and an enum of texts to a text alone. */
  test("an enum of numbers alone at a place of type `number | string`, where an enum of texts is its text", () => {
    const numbers = "const held: number | string = id<N>(N.Two); return 1;";
    assertRefused({ body: numbers }, LoweringDiagCode.NoConversionToTargetType);
    const texts = 'const held: number | string = id<T>(T.Word); return typeof held === "string" ? held : "no text";';
    assert.equal(run({ body: texts, returns: "string" }), "word");
  });
});

test("a member of a host's enum of numbers or of texts with a literal is its value", () => {
  const kLevel = mkTypeId(NativeType.Enum, "Level");
  const kLabel = mkTypeId(NativeType.Enum, "Label");
  const host = mkUserSourceHost(({ runtime: { types } }) => {
    types.addEnumType("Level", {
      atomId: 1620,
      symbols: List.from([
        { key: "off", label: "off", value: 0 },
        { key: "high", label: "high", value: 4 },
      ]),
      defaultKey: "off",
    });
    types.addEnumType("Label", {
      atomId: 1621,
      symbols: List.from([
        { key: "blank", label: "blank", value: "" },
        { key: "red", label: "red", value: "crimson" },
      ]),
      defaultKey: "blank",
    });
    types.addStructType("Dial", {
      atomId: 1622,
      fields: List.from([
        { name: "level", typeId: kLevel, fieldIndex: 0 },
        { name: "label", typeId: kLabel, fieldIndex: 1 },
      ]),
      fieldGetter: (source, fieldIndex) => {
        const { level, label } = source.native as { level: string; label: string };
        return fieldIndex === 0
          ? { t: NativeType.Enum, typeId: kLevel, v: level }
          : { t: NativeType.Enum, typeId: kLabel, v: label };
      },
    });
  });
  for (const [level, label, number, text] of [
    ["high", "red", 4, "crimson"],
    ["off", "blank", 5, "other"],
  ] as const) {
    const dial = {
      args: 'param("dial", { type: "Dial" })',
      slots: [mkNativeStructValue(mkTypeId(NativeType.Struct, "Dial"), { level, label })],
      host,
    };
    assert.equal(run({ ...dial, body: "const held: number = args.dial!.level || 5; return held;" }), number);
    const body = 'const held: string = args.dial!.label || "other"; return held;';
    assert.equal(run({ ...dial, body, returns: "string" }), text);
  }
});

describe("a string literal that is the value of no member is a string", () => {
  /** `Own.A` has the value "x", so "A" is the key of a member and the value of none. */
  const above = 'enum Own { A = "x", B = "y" }';
  /**
   * Statements that declare `q`, the literal `text` where its contextual type is the enum. An index past the end of a
   * list is nothing and has the type of the enum, which has no falsy member, so TypeScript types `q` as the enum alone.
   */
  const forms: Record<string, (text: string) => string> = {
    "after `||`": (text) => `const es: Own[] = []; const q = es[0] || "${text}";`,
    "after `??`": (text) => `const es: Own[] = []; const q = es[0] ?? "${text}";`,
    "in a cast": (text) => `const q = "${text}" as Own;`,
  };
  const literals = { "a literal that is no member's key": "none", "a literal that is a member's key": "A" };
  for (const [form, declare] of Object.entries(forms)) {
    for (const [literal, text] of Object.entries(literals)) {
      test(`${literal}, ${form}`, () => {
        const declared = declare(text);
        const key = `const k = (q as Own | "${text}") as "${text}";`;
        const numbers: Record<string, readonly [body: string, given: number]> = {
          "`typeof`": ['return typeof q === "string" ? 1 : 0;', 1],
          "`===` with itself": ["return q === q ? 1 : 0;", 1],
          "`===` with a member": ["return q === Own.A ? 1 : 0;", 0],
          "a key of an object": [`${key} const o = { none: 1, A: 2, x: 3 }; return o[k];`, text === "A" ? 2 : 1],
          "a key of a record": [
            `${key} const r: Record<string, number> = { none: 1, A: 2, x: 3 }; return r[k];`,
            text === "A" ? 2 : 1,
          ],
        };
        for (const [use, [body, given]] of Object.entries(numbers)) {
          assert.equal(run({ above, body: `${declared} ${body}` }), given, use);
        }
        assert.equal(run({ above, body: `${declared} return \`<\${q}>\`;`, returns: "string" }), `<${text}>`);
        assert.equal(
          run({ above, body: `${declared} return [q, q].join("+");`, returns: "string" }),
          `${text}+${text}`
        );
      });
    }
  }

  /** The type of `q` names the enum with the literal, because `T` has a falsy member. */
  test("after `||` on a falsy member", () => {
    const declared = 'const e = id<T>(T.None); const q = e || "other";';
    assert.equal(run({ body: `${declared} return typeof q === "string" ? 1 : 0;` }), 1);
    assert.equal(run({ body: `${declared} const r: Record<string, number> = { word: 1, other: 2 }; return r[q];` }), 2);
  });
});

describe("limits of a value of an enum with a literal", () => {
  /** A limit: TypeScript types `q` as the enum, because it takes an index read for present, and `held` is the text "b" there. */
  test("a text literal after an index read of a list of an enum of numbers is a string, and its conversion to a number faults", () => {
    const declared = 'const es: N[] = []; const q = es[0] ?? "b";';
    assert.equal(run({ body: `${declared} return typeof q === "string" ? 1 : 0;` }), 1);
    const compiled = compile({ body: `${declared} const held: number = q; return held;` });
    assert.ok(compiled.kind === "program", JSON.stringify(compiled));
    assert.deepEqual(compiled.diagnostics, []);
    assert.equal(runProgram(compiled.program).kind, "fault");
  });
});
