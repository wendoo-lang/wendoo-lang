import { HOST_ENUMS, HOST_STRUCTS, type HostAddition, hostStruct } from "./host.js";

/** How the program of a row is run. Without one of these the entry is called once. */
export type RowRun =
  /** A brain whose one rule sets a variable to what the tile gives, thinking `thinks` times. */
  | { thinks: number }
  /**
   * A brain of one page with a rule for each line, thinking `thinks` times (2
   * by default). A line is the DO side of the rule, its tiles separated by
   * spaces: `tile` is the row's own, `=` and `+` are operators, a number is a
   * literal, `.x` is the accessor of field `x` of what stands before it, and
   * `$name` is a variable. `$n` holds a number, `$s` a text, `$v` and `$w` a
   * `HostVec`, `$o` and `$p` what the tile gives.
   */
  | { rules: readonly string[]; thinks?: number };

/**
 * One source of a set. It is written either as the `body` of a sensor's
 * `onExecute`, with every name of the host and the declaration functions of
 * `wendoo` imported, or as whole `files`, whose `entry.ts` is the tile.
 */
export interface Row {
  /** Names the row in a report. */
  title: string;
  /**
   * The list items the row is generated from, each under the name of its list,
   * as `{ value: "K", operation: "readG" }`. The register of known differences
   * names rows by them; a set outside the agreement corpus can leave them out.
   */
  items?: Readonly<Record<string, string>>;
  /** The statements of `onExecute(ctx, args)`. */
  body?: string;
  /** Module-level text before the sensor of `body`. */
  above?: string;
  /** The return type of `onExecute` with `body`; `number` by default. */
  returns?: string;
  /** Whether `onExecute` with `body` is `async`. */
  async?: boolean;
  /** Source files by path: with `body` the modules it imports, without it the whole row. */
  files?: Readonly<Record<string, string>>;
  /**
   * Host values given to the row: the struct type by name. When the entry is
   * called once they are its arguments, in this order, and `files` declares
   * them itself. A slot of `args` can hold nothing, so `body` reads a host value
   * as `args.<name>!`. In a brain each is the brain variable of its name, set
   * before every think.
   */
  hostValues?: Readonly<Record<string, string>>;
  /** What this row adds to the host. */
  host?: readonly HostAddition[];
  run?: RowRun;
}

const WENDOO_IMPORT = `import { Sensor, StructType, System, param, type Context, type StructOf, ${[
  ...HOST_STRUCTS.map(({ name }) => `type ${name}`),
  ...HOST_ENUMS.map(({ name }) => name),
].join(", ")} } from "wendoo";`;

/** The source files of `row`, `entry.ts` among them. */
export function filesOf(row: Row): Record<string, string> {
  if (row.body === undefined) return { ...row.files };
  const values = row.run ? [] : Object.entries(row.hostValues ?? {});
  const params = values.map(([name, type]) => `param("${name}", { type: "${type}" })`).join(", ");
  const args = values.map(([name, type]) => `${name}: ${type} | undefined`).join("; ");
  const returns = row.returns ?? "number";
  const entry = `${WENDOO_IMPORT}
${row.above ?? ""}
export default Sensor({
  name: "row",${values.length > 0 ? `\n  args: [${params}],` : ""}
  ${row.async ? "async " : ""}onExecute(ctx: Context${values.length > 0 ? `, args: { ${args} }` : ""}): ${row.async ? `Promise<${returns}>` : returns} {
    ${row.body}
  },
});
`;
  return { ...row.files, "entry.ts": entry };
}

/** A word of a rule; see `RowRun`. */
const RULE_WORD = /^(tile|=|\+|\$[nsvwop]|\.[A-Za-z_]\w*|-?\d+(\.\d+)?)$/;

/** Throws, naming the row, when `row` cannot be run as written. */
export function checkRow(row: Row, index: number): void {
  const problem = (text: string): never => {
    throw new Error(`row ${index} (${row?.title ?? "no title"}): ${text}`);
  };
  if (typeof row?.title !== "string") problem("a row has a `title`");
  if (row.body === undefined && row.files?.["entry.ts"] === undefined) problem("a row has a `body` or an `entry.ts`");
  for (const type of Object.values(row.hostValues ?? {})) {
    if (!hostStruct(type)) problem(`the host has no struct type "${type}"`);
  }
  for (const line of row.run && "rules" in row.run ? row.run.rules : []) {
    for (const word of line.split(" ")) {
      if (!RULE_WORD.test(word)) problem(`"${word}" is no word of a rule`);
    }
  }
}
