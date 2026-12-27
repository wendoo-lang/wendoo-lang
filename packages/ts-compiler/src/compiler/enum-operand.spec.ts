/**
 * A member of an enum as an operand: of `typeof`, of a binary operator, of a `switch`,
 * of unary `-` and `~`, and as a part of a template literal. TypeScript takes the member
 * for its number or its text wherever it computes with it.
 *
 * A type COMPUTES AS a number where it admits enums whose members all have numbers, and
 * beside them at most `number`; in the same way as a text. A binary operator, a `switch`
 * and a template literal convert a member of any enum under such a type: to the text of
 * its value where the type computes as a text, and to its own value where it computes as a
 * number. Unary `-`, `~` and `typeof` convert one to its own value under every type that
 * admits an enum. Any other value stays as it is.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { NativeType } from "@wendoo/core/runtime";
import { RowHost } from "../testsupport/compare/host-services.js";
import { compileEntry, mkUserSourceHost, runProgram, type UserSourceHost } from "../testsupport/run-user-source.js";
import { LoweringDiagCode } from "./diag-codes.js";

/** Module-level text of every sensor. `M` is a second enum of numbers and `U` one of texts. */
const ABOVE = `enum N { Zero, Two = 2, Three }
enum M { Zero, Nine = 9 }
enum T { None = "", Word = "word" }
enum U { None = "", Other = "other" }
enum Five { V = "5", W = "w" }
interface HoldsN { v: N }
interface NumberOrT { v: number | T }
interface TextOrN { v: string | N }
interface Point { x: number }
let calls = "";
function call<V>(name: string, v: V): V { calls = calls + name; return v; }
function id<V>(v: V): V { return v; }
function wide<V extends number>(v: V): number { return v; }
function wideText<V extends string>(v: V): string { return v; }`;

/** The variables of every body: a truthy and a falsy member of each kind, and a flag of each value. */
const BOUND = `const two = id<N>(N.Two); const zero = id<N>(N.Zero); const nine = id<M>(M.Nine);
const word = id<T>(T.Word); const none = id<T>(T.None); const other = id<U>(U.Other);
const yes = id<boolean>(true); const no = id<boolean>(false);`;

/** `host`, where given, is one that has the enum of numbers `HN`. */
function compile(body: string, returns: string, host?: UserSourceHost): ReturnType<typeof compileEntry> {
  const files = {
    "entry.ts": `import { type Context, Sensor${host ? ", HN" : ""} } from "wendoo";
${ABOVE}
export default Sensor({
  name: "sensor",
  onExecute(ctx: Context): ${returns} { ${BOUND} ${body} },
});`,
  };
  return compileEntry(files, host);
}

/** Asserts that the compile of the body reports exactly the diagnostic `code`. */
function assertRefused(body: string, code: LoweringDiagCode): void {
  const compiled = compile(body, "number");
  assert.ok(compiled.kind === "diagnostics", `${body}: ${JSON.stringify(compiled)}`);
  assert.deepEqual(
    compiled.diagnostics.map((diag) => diag.code),
    [code],
    body
  );
}

/** What the sensor gives, a number, a text, a boolean or nothing. The compile reports nothing. */
function run(body: string, returns = "number", host?: UserSourceHost): unknown {
  const compiled = compile(body, returns, host);
  assert.ok(compiled.kind === "program", `${body}: ${JSON.stringify(compiled)}`);
  assert.deepEqual(compiled.diagnostics, []);
  const outcome = runProgram(compiled.program, { host });
  assert.ok(outcome.kind === "value", `${body}: ${JSON.stringify(outcome)}`);
  assert.ok(outcome.value !== undefined);
  return outcome.value.t === NativeType.Nil ? undefined : (outcome.value as { v: unknown }).v;
}

/** Asserts that each expression gives the value beside it. */
function assertGives(cases: Readonly<Record<string, number | string | boolean>>, bind = ""): void {
  for (const [expression, expected] of Object.entries(cases)) {
    assert.equal(run(`${bind} return ${expression};`, typeof expected), expected, expression);
  }
}

describe("`typeof` of a member is that of its value", () => {
  /** Statements that declare `x`, and the kind of the value it holds. */
  const values: Record<string, readonly [declare: string, kind: "number" | "string"]> = {
    "a member of an enum of numbers": ["const x = two;", "number"],
    "a member of an enum of texts": ["const x = word;", "string"],
    "a member with a number literal": ["const x = two || 1;", "number"],
    "the number literal taken": ["const x = zero || 1;", "number"],
    "a member with a text literal": ['const x = word || "else";', "string"],
    "the text literal taken": ['const x = none || "else";', "string"],
    "a member of `N` typed `N | string`": ["const x = id<N | string>(two);", "number"],
    "a text typed `N | string`": ['const x = id<N | string>("a");', "string"],
    "a member of `T` typed `T | number`": ["const x = id<T | number>(word);", "string"],
    "a number typed `T | number`": ["const x = id<T | number>(4);", "number"],
    "the number of two enums of both kinds": ["const x = yes ? two : word;", "number"],
    "the text of two enums of both kinds": ["const x = no ? two : word;", "string"],
    "a member typed `N | undefined`": ["const x = id<N | undefined>(two);", "number"],
  };
  for (const [name, [declare, kind]] of Object.entries(values)) {
    test(name, () => {
      const unrelated = kind === "number" ? "string" : "number";
      const cases = {
        [`typeof x === "${kind}"`]: true,
        [`typeof x === "${unrelated}"`]: false,
        [`typeof x !== "${kind}"`]: false,
        [`typeof x !== "${unrelated}"`]: true,
        [`"${kind}" === typeof x`]: true,
        [`"${unrelated}" === typeof x`]: false,
        [`"${unrelated}" !== typeof x`]: true,
        [`typeof x == "${kind}"`]: true,
        [`typeof x != "${kind}"`]: false,
      };
      assertGives(cases, declare);
    });
  }

  test("nothing under `N | undefined` is no number", () => {
    assertGives({ 'typeof x === "number"': false }, "const x = id<N | undefined>(undefined);");
  });

  test("the branch taken computes with the value", () => {
    assert.equal(run('const q = two || 1; if (typeof q === "number") return q + 1; return -1;'), 3);
    assert.equal(run('const q = id<N | string>(two); if (typeof q === "number") return q + 1; return -1;'), 3);
    assert.equal(
      run('const q = id<T | number>(word); if (typeof q === "number") return -1; return (q + "!").length;'),
      5
    );
    assert.equal(run('const q = yes ? two : word; return typeof q === "string" ? -1 : q * 10;'), 20);
  });
});

/** A member kept under a type that names a number or a text and an enum other than the member's own. */
describe("`typeof` of a member of another enum than the ones the type admits is that of its own value", () => {
  /** Statements that declare `x`, by the way the member gets there. */
  const numberOrText: Record<string, string> = {
    "a spread of a list": "const ns: N[] = [two]; const xs: (number | T)[] = [...ns]; const x = xs[0];",
    "a list held as a wider one": "const ns: N[] = [two]; const xs: (number | T)[] = ns; const x = xs[0];",
    "a list given to `concat`":
      "const ns: N[] = [two]; const ks: (number | T)[] = []; const xs = ks.concat(ns); const x = xs[0];",
    "a field under an interface": "const o = { v: two }; const held: NumberOrT = o; const x = held.v;",
    "a value of two enums in a list that names one": "const xs: (number | T)[] = [id<N | T>(two)]; const x = xs[0];",
  };
  const textOrNumber: Record<string, string> = {
    "a spread of a list": "const ts: T[] = [word]; const xs: (string | N)[] = [...ts]; const x = xs[0];",
    "a list held as a wider one": "const ts: T[] = [word]; const xs: (string | N)[] = ts; const x = xs[0];",
    "a list given to `concat`":
      "const ts: T[] = [word]; const ks: (string | N)[] = []; const xs = ks.concat(ts); const x = xs[0];",
    "a field under an interface": "const o = { v: word }; const held: TextOrN = o; const x = held.v;",
    "a value of two enums in a list that names one": "const xs: (string | N)[] = [id<N | T>(word)]; const x = xs[0];",
  };
  for (const [way, declare] of Object.entries(numberOrText)) {
    test(`a member of an enum of numbers under \`number | T\`: ${way}`, () => {
      assertGives({ 'typeof x === "number"': true, 'typeof x === "string"': false }, declare);
      assertGives({ 'typeof x !== "number"': false, 'typeof x !== "string"': true }, declare);
    });
  }
  for (const [way, declare] of Object.entries(textOrNumber)) {
    test(`a member of an enum of texts under \`string | N\`: ${way}`, () => {
      assertGives({ 'typeof x === "string"': true, 'typeof x === "number"': false }, declare);
      assertGives({ 'typeof x !== "string"': false, 'typeof x !== "number"': true }, declare);
    });
  }
});

describe("a binary operator on a member with a literal", () => {
  test("arithmetic, with the member on the left and on the right", () => {
    assertGives({
      "(two || 5) + 1": 3,
      "1 + (two || 5)": 3,
      "(two || 5) - 7": -5,
      "7 - (two || 5)": 5,
      "(two || 5) * 4": 8,
      "10 / (two || 5)": 5,
      "7 % (two || 5)": 1,
      "(two || 5) ** 3": 8,
      "3 ** (two || 5)": 9,
      "(two || 5) & 3": 2,
      "(two || 5) | 1": 3,
      "1 << (two || 5)": 4,
    });
  });

  test("a comparison, with the member on the left and on the right", () => {
    assertGives({
      "(two || 5) > 1": true,
      "(two || 5) < 2": false,
      "(two || 5) <= 2": true,
      "3 >= (two || 5)": true,
      "2 < (two || 5)": false,
    });
  });

  test("an equality with a literal and with a member", () => {
    assertGives({
      "(two || 2) === 2": true,
      "2 === (two || 2)": true,
      "(two || 5) !== 5": true,
      "(two || 5) === N.Two": true,
      "N.Three === (two || 5)": false,
      '(word || "else") === "else"': false,
      '(word || "else") === T.Word': true,
      'T.Word !== (word || "else")': false,
    });
  });

  test("text `+`, with the member on the left and on the right", () => {
    assertGives({ '(word || "else") + "!"': "word!", '"<" + (word || "else")': "<word" });
  });

  test("the literal taken computes as it is", () => {
    assertGives({
      "(zero || 5) + 1": 6,
      "1 - (zero || 5)": -4,
      "(zero || 5) > 4": true,
      "(zero || 5) === 5": true,
      '(none || "else") + "!"': "else!",
      '(none || "else") === "else"': true,
    });
  });

  test("both operands hold a member or a literal", () => {
    assertGives({
      "(two || 5) - (nine || 4)": -7,
      "(zero || 5) - (nine || 4)": -4,
      "(two || 5) - (zero || 4)": -2,
      "(two || 5) < (nine || 4)": true,
      '(word || "a") + (other || "b")': "wordother",
      '(none || "a") + (other || "b")': "aother",
    });
  });

  test("a value of two enums of one kind", () => {
    assertGives({
      "(yes ? two : nine) + 1": 3,
      "(no ? two : nine) + 1": 10,
      "1 - (no ? two : nine)": -8,
      "(no ? two : nine) > 8": true,
      "(yes ? two : nine) === 2": true,
      '(yes ? word : other) + "!"': "word!",
      '(no ? word : other) + "!"': "other!",
    });
  });
});

test("two members of one enum of numbers are ordered by their numbers", () => {
  const three = "const three = id<N>(N.Three);";
  assertGives(
    {
      "two < three": true,
      "three < two": false,
      "two <= two": true,
      "three <= two": false,
      "three > two": true,
      "two > three": false,
      "two >= two": true,
      "two >= three": false,
    },
    three
  );
});

describe("a `switch` on a member with a literal", () => {
  test("cases that are literals", () => {
    const number = (member: string): string =>
      `switch (${member} || 5) { case 5: return 50; case 2: return 20; default: return 0; }`;
    assert.equal(run(number("two")), 20);
    assert.equal(run(number("zero")), 50);
    assert.equal(run(number("id<N>(N.Three)")), 0);
    const text = (member: string): string =>
      `switch (${member} || "else") { case "else": return 1; default: return 2; }`;
    assert.equal(run(text("word")), 2);
    assert.equal(run(text("none")), 1);
  });

  test("cases that are members", () => {
    const number = (member: string): string =>
      `switch (${member} || 5) { case N.Three: return 30; case N.Two: return 20; default: return 0; }`;
    assert.equal(run(number("two")), 20);
    assert.equal(run(number("zero")), 0);
    const text = (member: string): string =>
      `switch (${member} || "else") { case T.Word: return 1; default: return 2; }`;
    assert.equal(run(text("word")), 1);
    assert.equal(run(text("none")), 2);
  });

  test("a value of two enums", () => {
    const body = (flag: string): string =>
      `switch (${flag} ? two : nine) { case 9: return 90; case 2: return 20; default: return 0; }`;
    assert.equal(run(body("yes")), 20);
    assert.equal(run(body("no")), 90);
  });
});

test("unary `-` and `~` of a member are those of its number", () => {
  const bind = "const q = two || 5; const o: HoldsN = { v: two };";
  assertGives(
    {
      "-two": -2,
      "~two": -3,
      "-q": -2,
      "~q": -3,
      "-(two || 5)": -2,
      "~(two || 5)": -3,
      "-(zero || 5)": -5,
      "~(zero || 5)": -6,
      "-o.v": -2,
      "~o.v": -3,
      "-id<N>(N.Three)": -3,
      "~id<N>(N.Three)": -4,
      "-(no ? two : nine)": -9,
      "-id<N | undefined>(two)!": -2,
      "!-two": false,
      "!~two": false,
      "!-(two || 5)": false,
    },
    bind
  );
});

test("a template literal with a member in a value of an enum with a literal or of two enums", () => {
  assertGives({
    "`<${two || 5}>`": "<2>",
    "`<${zero || 5}>`": "<5>",
    '`<${word || "else"}>`': "<word>",
    '`<${none || "else"}>`': "<else>",
    "`${two || 5}`": "2",
    "`<${no ? two : nine}>`": "<9>",
    '`${two || 5}-${word || "else"}-${two}-${word}`': "2-word-2-word",
    '`<${`${two || 5}+${none || "else"}`}>`': "<2+else>",
  });
});

/** The conversion tests the value, so one that is no member stays as it is. */
test("a number or a text held under the enum's type computes as it is", () => {
  const bind = `const ns: N[] = [id<number>(4)]; const ts: T[] = []; const texts: string[] = ts; texts.push("held");`;
  assertGives(
    {
      'typeof ns[0] === "number"': true,
      "(ns[0] || 5) + 1": 5,
      "ns[0] < two": false,
      "-ns[0]": -4,
      "~ns[0]": -5,
      "`<${ns[0] || 5}>`": "<4>",
      'typeof ts[0] === "string"': true,
      '(ts[0] || "else") + "!"': "held!",
      '`<${ts[0] || "else"}>`': "<held>",
    },
    bind
  );
});

/** A member of another enum of the same kind stands under the type by way of `number` or `string`. */
test("a member of another enum of the same kind computes as its own value", () => {
  const bind = `const ns: N[] = [wide(nine)]; const ts: T[] = []; const texts: string[] = ts; texts.push(wideText(other));`;
  assertGives(
    {
      'typeof ns[0] === "number"': true,
      "(ns[0] || 5) + 1": 10,
      "-ns[0]": -9,
      "`<${ns[0] || 5}>`": "<9>",
      'typeof ts[0] === "string"': true,
      '(ts[0] || "else") + "!"': "other!",
    },
    bind
  );
});

/** TypeScript takes an index read for present, so it types `q` as `N`. */
test("a member of an enum of texts under the type of an enum of numbers", () => {
  const bind = "const ns: N[] = []; const q = ns[0] ?? word;";
  assertGives(
    {
      'typeof q === "string"': true,
      "-q > 0": false,
      "!-q": true,
      "-q || 9": 9,
      "q < N.Three": false,
      "(q || 5) === 5": false,
      "`<${q || 5}>`": "<word>",
    },
    bind
  );
});

/** TypeScript types `q` as `T`. The member computes as the text of its number. */
test("a member of an enum of numbers under the type of an enum of texts", () => {
  const bind = "const ts: T[] = []; const q = ts[0] ?? two;";
  assertGives(
    {
      'typeof q === "number"': true,
      "q + word": "2word",
      "word + q": "word2",
      '(q || "else") + "!"': "2!",
      '"!" + (q || "else")': "!2",
      '`<${q || "else"}>`': "<2>",
      '(q || "else") !== "else"': true,
      '(q || "else") === "else"': false,
      '(q || "else") !== T.Word': true,
    },
    bind
  );
  assert.equal(run(`${bind} switch (q || "else") { case "else": return 1; default: return 2; }`), 2);
});

test("unary `-` and `~` under a type that has more than one kind compute with the member's own value", () => {
  const values: Record<string, string> = {
    "an enum of numbers and one of texts": "const x = yes ? two : word;",
    "an enum of numbers with a text": 'const x = yes ? two : "else";',
    "an enum of numbers with a boolean": "const x = yes ? two : false;",
  };
  for (const [name, bind] of Object.entries(values)) {
    assert.equal(run(`${bind} return -x;`), -2, name);
    assert.equal(run(`${bind} return ~x;`), -3, name);
  }
});

test("unary `-` and `~` on a type parameter constrained to the enum", () => {
  const declared = "const neg = <V extends N>(v: V): number => -v; const not = <V extends N>(v: V): number => ~v;";
  assertGives({ "neg(two)": -2, "not(two)": -3 }, declared);
});

test("unary `-` and `~` on a member of a host's enum", () => {
  const host = mkUserSourceHost((services) => new RowHost([]).register(services));
  assert.equal(run("return -id<HN>(HN.b);", "number", host), -1);
  assert.equal(run("return ~id<HN>(HN.b);", "number", host), -2);
});

test("each operand is evaluated once, in source order", () => {
  const left = 'call("l", two)';
  const right = 'call("r", nine)';
  for (const [expression, value, order] of [
    [`(${left} || 5) - (${right} || 4)`, -7, "lr"],
    [`((${left} || 5) < (${right} || 4) ? 1 : 0)`, 1, "lr"],
    [`(yes ? ${left} : nine) - 1`, 1, "l"],
    [`1 - (yes ? ${right} : two)`, -8, "r"],
    [`-${left}`, -2, "l"],
    [`~(${left} || 5)`, -3, "l"],
  ] as const) {
    assert.equal(
      run(`const r = ${expression}; return calls + ":" + \`\${r}\`;`, "string"),
      `${order}:${value}`,
      expression
    );
  }
});

/** `===` and `!==` with `undefined` or `null` test whether the value is there. */
test("a member with a literal compared with `undefined` and `null`", () => {
  assertGives({
    "(two || 5) === undefined": false,
    "(two || 5) !== undefined": true,
    "undefined !== (two || 5)": true,
    "(two || 5) === null": false,
    "(two || 5) !== null": true,
  });
  assertGives({ "x === undefined": true, "x !== undefined": false }, "const ns: N[] = []; const x = yes ? ns[0] : 5;");
});

/** A comparison with an operand that is nothing is false, `!==` included: `docs/specs/absent-values.md`. */
test("a member with a literal compared with a value that is nothing", () => {
  const bind = "const ns: N[] = []; const numbers: number[] = []; const x = ns[0]; const n = numbers[0];";
  assertGives({ "(two || 5) === x": false, "(two || 5) !== x": false }, bind);
  assertGives({ "(two || 5) === n": false, "n !== (two || 5)": false, "(two || 5) < n": false }, bind);
});

/** The type of `x` admits an enum and has no one kind to compute as. TypeScript accepts each source. */
test("a binary operator on an enum beside nothing, a boolean or a struct is refused", () => {
  for (const bind of [
    "const x = id<N | undefined>(two);",
    "const x = yes ? two : false;",
    "const x = yes ? two : id<Point>({ x: 1 });",
  ]) {
    assertRefused(`${bind} return x === 2 ? 1 : 0;`, LoweringDiagCode.NoOperatorOverload);
    assertRefused(`${bind} return (two || 5) === x ? 1 : 0;`, LoweringDiagCode.NoOperatorOverload);
  }
});

/** Each is a limit: TypeScript gives the value named beside the assertion. */
describe("limits of a member as an operand", () => {
  test("`typeof` of a member under a type that admits no enum is not that of its value", () => {
    // TypeScript: true for each.
    assertGives({ 'typeof x === "number"': false }, "const x = id<unknown>(two);");
    assertGives({ 'typeof x === "number"': false }, "const x = wide(two);");
    assertGives({ 'typeof x === "string"': false }, "const x = wideText(word);");
  });

  test("a member of another enum, narrowed to a number or a text, stays a member in the branch", () => {
    const number = "const ns: N[] = [two]; const xs: (number | T)[] = [...ns]; const x = xs[0];";
    // TypeScript: 3.
    assert.equal(run(`${number} return typeof x === "number" ? x + 1 : -1;`, "number | undefined"), undefined);
    const text = "const ts: T[] = [word]; const xs: (string | N)[] = [...ts]; const x = xs[0];";
    // TypeScript: "word!".
    assert.equal(run(`${text} return typeof x === "string" ? x + "!" : "no text";`, "string | undefined"), undefined);
  });

  test("a falsy member of another enum is truthy in `||`, and the operator computes with its value", () => {
    // TypeScript: 6, because the `||` gives the 5.
    assertGives({ "(ns[0] || 5) + 1": 1 }, "const ns: N[] = [wide(id<M>(M.Zero))];");
  });

  test("a text under the type of an enum of numbers is not ordered by the number it reads as", () => {
    // TypeScript: true, because it compares the numbers 5 and 2.
    assertGives({ "q > two": false }, 'const ns: N[] = []; const q = ns[0] ?? "5";');
  });

  test("unary `+` of a member is refused", () => {
    // TypeScript: 2.
    for (const operand of ["two", "(two || 5)"]) {
      assertRefused(`return +${operand};`, LoweringDiagCode.UnsupportedPrefixOperator);
    }
  });

  test("a second `typeof` converts nothing where the first narrows the type to `string` or `number`", () => {
    const ofText = "const ts: T[] = [word]; const xs: (string | N)[] = [...ts]; const x = xs[0];";
    // TypeScript: 2 for each.
    assert.equal(run(`${ofText} return typeof x === "number" ? 1 : typeof x === "string" ? 2 : 3;`), 3);
    const ofNumber = "const ns: N[] = [two]; const xs: (number | T)[] = [...ns]; const x = xs[0];";
    assert.equal(run(`${ofNumber} return typeof x === "string" ? 1 : typeof x === "number" ? 2 : 3;`), 3);
  });

  test("a member of an enum of texts under the type of an enum of numbers gives nothing or false for its value", () => {
    const five = "const ns: N[] = []; const q = ns[0] ?? id<Five>(Five.V);";
    // TypeScript reads the text "5" as the number 5: -5, 4, true, false.
    assert.equal(run(`${five} return -q;`, "number | undefined"), undefined);
    assert.equal(run(`${five} return (q || 5) - 1;`, "number | undefined"), undefined);
    assertGives({ "q > two": false, "!-q": true }, five);
    // TypeScript: -1, and true because "word" is not 5.
    const text = "const ns: N[] = []; const q = ns[0] ?? word;";
    assert.equal(run(`${text} return ~q;`, "number | undefined"), undefined);
    assertGives({ "(q || 5) !== 5": false }, text);
  });

  test("a member of an enum of numbers under the type of an enum of texts equals the text of its number", () => {
    const bind = "const ts: T[] = []; const q = ts[0] ?? two;";
    // TypeScript: false, false, true, because a number equals no text; and 2.
    assertGives({ '(q || "2") === "2"': true, '"2" === (q || "2")': true, '(q || "2") !== "2"': false }, bind);
    assert.equal(run(`${bind} switch (q || "2") { case "2": return 1; default: return 2; }`), 1);
  });

  test("`+` of two members of an enum of numbers under the types of enums of texts joins the texts of their numbers", () => {
    const bind = "const ts: T[] = []; const us: U[] = []; const q = ts[0] ?? two; const r = us[0] ?? nine;";
    // TypeScript adds the numbers: 4, 11, 11, 4.
    assertGives(
      { "q + q": "22", "q + r": "29", '(q || "else") + (r || "else")': "29", '(q || "else") + (q || "else")': "22" },
      bind
    );
  });

  test("a member of value 0 under the type of an enum of texts is truthy in `||`", () => {
    const bind = "const ts: T[] = []; const q = ts[0] ?? zero;";
    // TypeScript: "else!", "<else>", false.
    assertGives({ '(q || "else") + "!"': "0!", '`<${q || "else"}>`': "<0>", '(q || "else") !== "else"': true }, bind);
  });

  test("a number or a boolean under the type of an enum of texts gives nothing or false with a literal", () => {
    for (const value of ["5", "true"]) {
      const bind = `const ts: T[] = []; const q = ts[0] ?? ${value};`;
      // TypeScript joins the text of the value, and has it unequal to "else".
      assert.equal(run(`${bind} return (q || "else") + "!";`, "string | undefined"), undefined, value);
      assert.equal(run(`${bind} return \`<\${q || "else"}>\`;`, "string | undefined"), undefined, value);
      assertGives({ '(q || "else") !== "else"': false }, bind);
    }
  });

  test("two members of an enum of texts are not ordered", () => {
    // TypeScript: false.
    assertRefused("return word < id<T>(T.None) ? 1 : 0;", LoweringDiagCode.NoOperatorOverload);
  });
});
