/**
 * One name, `n` (`N` for a class), declared at the top level of the modules of a program, and read in
 * the module that declares it. A read that reached the declaration of another file would give another
 * number: each file's declaration holds a number of its own.
 *
 * `layout` is where the name is declared:
 *
 * - `entryImport`: in an imported module, with 5, and in the entry file, with 1. The row gives 51.
 * - `twoImports`: in two imported modules, with 5 and with 7. The row gives 57.
 * - `importOnly`: in one imported module, with 5. The row gives 5.
 *
 * `kind` is the kind of declaration, `visibility` whether the imported modules export it, and
 * `reader` the code of an imported module that reads it.
 */
import type { Row } from "../row.js";

/** One kind of declaration: its text under an `export` or none and with a number, and the expression that reads the number. */
interface Kind {
  declare: (exported: string, value: number) => string;
  read: string;
}

const KINDS: Readonly<Record<string, Kind>> = {
  let: { declare: (exported, value) => `${exported}let n = ${value};`, read: "n" },
  list: { declare: (exported, value) => `${exported}const n: number[] = [${value}];`, read: "n[0]" },
  literal: { declare: (exported, value) => `${exported}const n = ${value};`, read: "n" },
  computed: { declare: (exported, value) => `${exported}const n: number = Math.abs(${value});`, read: "n" },
  function: { declare: (exported, value) => `${exported}function n(): number { return ${value}; }`, read: "n()" },
  static: { declare: (exported, value) => `${exported}class N { static v = ${value}; }`, read: "N.v" },
};

/** One reader: the exported name it has in a module, its declaration, and the expression that gives what it read. */
interface Reader {
  name: string;
  declare: (name: string, read: string) => string;
  use: (name: string) => string;
}

const READERS: Readonly<Record<string, Reader>> = {
  function: {
    name: "get",
    declare: (name, read) => `export function ${name}(): number { return ${read}; }`,
    use: (name) => `${name}()`,
  },
  method: {
    name: "R",
    declare: (name, read) => `export class ${name} { get(): number { return ${read}; } }`,
    use: (name) => `new ${name}().get()`,
  },
  field: {
    name: "R",
    declare: (name, read) => `export class ${name} { v: number = ${read}; }`,
    use: (name) => `new ${name}().v`,
  },
  staticField: {
    name: "R",
    declare: (name, read) => `export class ${name} { static v: number = ${read}; }`,
    use: (name) => `${name}.v`,
  },
  system: {
    name: "S",
    declare: (name, read) =>
      `export const ${name} = System({ name: "${name}", state: { z: 0 }, get(): number { return ${read}; } });`,
    use: (name) => `${name}.get()`,
  },
  closure: {
    name: "make",
    declare: (name, read) => `export function ${name}(): () => number { return () => ${read}; }`,
    use: (name) => `${name}()()`,
  },
  arrow: {
    name: "get",
    declare: (name, read) => `export const ${name} = (): number => ${read};`,
    use: (name) => `${name}()`,
  },
  initializer: {
    name: "out",
    declare: (name, read) => `export const ${name}: number = ${read};`,
    use: (name) => name,
  },
};

const VISIBILITIES: Readonly<Record<string, string>> = { private: "", exported: "export " };

/** The part of a row that a layout decides. */
type Written = Required<Pick<Row, "files" | "above" | "body">>;

const LAYOUTS: Readonly<Record<string, (kind: Kind, exported: string, reader: Reader) => Written>> = {
  entryImport: (kind, exported, reader) => ({
    files: { "h.ts": moduleText(kind, exported, reader, "H", 5) },
    above: `${importOf(reader, "H", "./h")}\n${kind.declare("", 1)}`,
    body: `return ${reader.use(`${reader.name}H`)} * 10 + ${kind.read};`,
  }),
  twoImports: (kind, exported, reader) => ({
    files: {
      "a.ts": moduleText(kind, exported, reader, "A", 5),
      "b.ts": moduleText(kind, exported, reader, "B", 7),
    },
    above: `${importOf(reader, "A", "./a")}\n${importOf(reader, "B", "./b")}`,
    body: `return ${reader.use(`${reader.name}A`)} * 10 + ${reader.use(`${reader.name}B`)};`,
  }),
  importOnly: (kind, exported, reader) => ({
    files: { "h.ts": moduleText(kind, exported, reader, "H", 5) },
    above: importOf(reader, "H", "./h"),
    body: `return ${reader.use(`${reader.name}H`)};`,
  }),
};

/** An imported module: the declaration with `value`, and the reader, whose name ends in `suffix`. */
function moduleText(kind: Kind, exported: string, reader: Reader, suffix: string, value: number): string {
  return `import { System } from "wendoo";
${kind.declare(exported, value)}
${reader.declare(`${reader.name}${suffix}`, kind.read)}`;
}

function importOf(reader: Reader, suffix: string, path: string): string {
  return `import { ${reader.name}${suffix} } from "${path}";`;
}

export const rows: Row[] = Object.entries(LAYOUTS).flatMap(([layout, write]) =>
  Object.entries(KINDS).flatMap(([kind, declaration]) =>
    Object.entries(VISIBILITIES).flatMap(([visibility, exported]) =>
      Object.entries(READERS).map(([reader, readerOf]) => ({
        title: `${layout} ${kind} ${visibility} ${reader}`,
        items: { layout, kind, visibility, reader },
        ...write(declaration, exported, readerOf),
      }))
    )
  )
);
