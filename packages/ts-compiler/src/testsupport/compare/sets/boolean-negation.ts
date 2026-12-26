/**
 * `!x` on an operand typed `boolean`, by the value that stands there and by the
 * place the negation is used in. A number or nothing comes from a function that
 * returns it behind a cast.
 */
import type { Row } from "../row.js";

/** The expression the function `v(): boolean` returns. */
const VALUES: Record<string, string> = {
  zero: "(0 as number | boolean) as boolean",
  one: "(1 as number | boolean) as boolean",
  three: "(3 as number | boolean) as boolean",
  notANumber: "(Math.sqrt(-1) as number | boolean) as boolean",
  true: "true",
  false: "false",
  nothing: "(undefined as boolean | undefined) as boolean",
};

/** The statements that negate `x` and return a number the negation decides. */
const USES: Record<string, string> = {
  ternary: "return !x ? 1 : 0;",
  double: "return !!x ? 1 : 0;",
  if: "if (!x) return 1; return 0;",
  isBoolean: "const b = !x; return b === true ? 1 : b === false ? 0 : 2;",
  and: "return !x && ctx.time >= 0 ? 1 : 0;",
  or: "return !x || ctx.time < 0 ? 1 : 0;",
  loop: "let n = 0; while (!x && n < 2) n += 1; return n;",
  paren: "return !(x) ? 1 : 0;",
  argument: "return f(!x);",
};

/** Every value in every use. */
export const rows: Row[] = Object.entries(VALUES).flatMap(([value, make]) =>
  Object.entries(USES).map(([use, body]) => ({
    title: `${value} ${use}`,
    items: { value, use },
    above: `function v(): boolean { return ${make}; }\nfunction f(b: boolean): number { return b ? 1 : 0; }`,
    body: `const x = v(); ${body}`,
  }))
);
