/**
 * The label and icon user code gives the tiles it declares, asserted on the
 * tiles of the registered bundle. A modifier or named parameter declares them
 * in its options; a `StructType` declares them for its accessor and
 * variable-factory tiles. A tile several declarations share shows the first
 * label and the first icon whose file exists, over the programs compiled from
 * current source in the order of their keys (a key starts with the namespace of
 * its project) and then the tile definitions in the same order. The last good
 * programs that failed files keep decide, in that order, only a tile none of
 * those declares.
 *
 * Exception to the display-prose rule: a label authored in a source is data
 * here, and the tests assert the tile carries it.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type BrainServices, type IBrainTileDef, mkAccessorTileId, mkVariableFactoryTileId } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { BrainTileModifierDef, BrainTileParameterDef, tileDefaultLabel } from "@wendoo/core/brain/tiles";
import { CoreTypeIds, mkModifierTileId, mkParameterTileId, mkTypeId, NativeType } from "@wendoo/core/runtime";
import { CompileDiagCode, DescriptorDiagCode, LoweringDiagCode } from "../compiler/diag-codes.js";
import type { ProjectCompileResult } from "../compiler/project.js";
import { MultiRootSession, type ProjectRoot } from "../compiler/project-set.js";
import { privateArgTileId } from "../compiler/symbol-keys.js";
import type { CompileDiagnostic } from "../compiler/types.js";
import { buildMultiRootActionBundle } from "./action-bundle.js";

/** The one writable root of a compile; each other root is an installed library. */
const HOST = "host-store-id-0001";
const LIB_A = "acme/a";
const LIB_B = "acme/b";

const SVG = "<svg></svg>";

type Files = Readonly<Record<string, string>>;

interface Compiled {
  services: BrainServices;
  roots: ReadonlyMap<string, ProjectCompileResult>;
  /** The registered tile of `tileId`. */
  tile(tileId: string): IBrainTileDef;
  /** The codes and places of every diagnostic of the file at `path` of `namespace`. */
  problems(namespace: string, path: string): CompileDiagnostic[];
}

/** Compile the roots `filesByRoot` names, each depending on those before it, and build their bundle. */
function compile(filesByRoot: Readonly<Record<string, Files>>, services = __test__createBrainServices()): Compiled {
  const session = new MultiRootSession({ services });
  const namespaces = Object.keys(filesByRoot);
  session.setRoots(
    namespaces.map(
      (namespace, i): ProjectRoot => ({
        namespace,
        files: new Map(Object.entries(filesByRoot[namespace])),
        dependencies: namespaces.slice(0, i).map((coordinate) => ({ coordinate })),
        readOnlySource: namespace !== HOST,
      })
    )
  );
  const { roots } = session.compile();
  const bundle = buildMultiRootActionBundle(roots.values(), { services });
  return {
    services,
    roots,
    tile(tileId) {
      const found = bundle?.tiles.find((candidate) => candidate.tileId === tileId);
      assert.ok(found, `expected a registered tile ${tileId}`);
      return found;
    },
    problems(namespace, path) {
      const root = roots.get(namespace);
      assert.ok(root);
      return [...(root.tsErrors.get(path) ?? []), ...(root.results.get(path)?.diagnostics ?? [])];
    },
  };
}

/** Every diagnostic code of `compiled`. */
function allCodes({ roots }: Compiled): number[] {
  return [...roots.values()].flatMap((root) =>
    [...[...root.tsErrors.values()].flat(), ...[...root.results.values()].flatMap((entry) => entry.diagnostics)].map(
      ({ code }) => code
    )
  );
}

function shown(tile: IBrainTileDef): { label?: string; iconUrl?: string } {
  return { label: tile.metadata?.label || undefined, iconUrl: tile.metadata?.iconUrl };
}

/** An actuator with the stable id `id` and the argument list `args`; `body` is the text of its `onExecute`. */
function actuator(id: string, args: string, body = ""): string {
  return `import { Actuator, choice, modifier, NumberType, optional, param, type Context } from "wendoo";

export default Actuator({
  id: "${id}",
  name: "${id}",
  args: [${args}],
  onExecute(ctx: Context, args) { ${body} },
});
`;
}

/** The 1-based place of `text`, which stands once in `source` and on one line. */
function placeOf(source: string, text: string) {
  const [before, after, ...more] = source.split(text);
  assert.ok(after !== undefined && more.length === 0, `${text} is in the source once`);
  const lines = before.split("\n");
  const column = lines[lines.length - 1].length + 1;
  return { line: lines.length, column, endLine: lines.length, endColumn: column + text.length };
}

function place({ line, column, endLine, endColumn }: CompileDiagnostic) {
  return { line, column, endLine, endColumn };
}

describe("the label and icon of a parameter tile", () => {
  const SPEED = 'param("maxSpeed", { type: NumberType, label: "top speed", icon: "./icons/speed.svg" })';
  const COUNT = 'param("parameter.count", { type: NumberType, label: "how many", icon: "../shared/count.svg" })';
  const privateTile = (namespace: string, name = "maxSpeed") =>
    mkParameterTileId(privateArgTileId(namespace, "drive", name));
  const sharedTile = mkParameterTileId("parameter.count");

  const placements: Record<string, string> = {
    "at the top level": `${SPEED}, ${COUNT}`,
    "nested in optional": `optional(${SPEED}), optional(${COUNT})`,
    "nested in a choice": `choice(${SPEED}, ${COUNT})`,
  };
  for (const [title, args] of Object.entries(placements)) {
    test(`reach a private and a shared tile, ${title}`, () => {
      const compiled = compile({
        [HOST]: {
          "tiles/drive.ts": actuator("drive", args, "const n: number | undefined = args.maxSpeed ?? args.count;"),
          "tiles/icons/speed.svg": SVG,
          "shared/count.svg": SVG,
        },
      });
      assert.deepEqual(allCodes(compiled), []);
      assert.deepEqual(shown(compiled.tile(privateTile(HOST))), {
        label: "top speed",
        iconUrl: "/vfs/tiles/icons/speed.svg",
      });
      assert.deepEqual(shown(compiled.tile(sharedTile)), { label: "how many", iconUrl: "/vfs/shared/count.svg" });
    });
  }

  test("the icon of an installed library resolves to its workspace path", () => {
    const compiled = compile({ [LIB_A]: { "drive.ts": actuator("drive", SPEED), "icons/speed.svg": SVG } });
    assert.deepEqual(allCodes(compiled), []);
    assert.equal(compiled.tile(privateTile(LIB_A)).metadata?.iconUrl, "/vfs/.libraries/acme/a/icons/speed.svg");
  });

  test("a missing icon file warns at the icon value and leaves the label", () => {
    const source = actuator("drive", SPEED);
    const compiled = compile({ [HOST]: { "drive.ts": source } });
    const problems = compiled.problems(HOST, "drive.ts");
    assert.deepEqual(
      problems.map(({ code, severity }) => [code, severity]),
      [[CompileDiagCode.MetadataFileNotFound, "warning"]]
    );
    assert.deepEqual(place(problems[0]), placeOf(source, '"./icons/speed.svg"'));
    assert.deepEqual(shown(compiled.tile(privateTile(HOST))), { label: "top speed", iconUrl: undefined });
  });

  test("a file that contributes only its tile definition gives both", () => {
    const compiled = compile({
      [HOST]: { "drive.ts": actuator("drive", SPEED, 'const n: number = "one";'), "icons/speed.svg": SVG },
    });
    const entry = compiled.roots.get(HOST)?.results.get("drive.ts");
    assert.ok(entry?.definition && !entry.program, "the type error leaves the definition alone");
    assert.deepEqual(shown(compiled.tile(privateTile(HOST))), {
      label: "top speed",
      iconUrl: "/vfs/icons/speed.svg",
    });
  });

  test("with neither, the tile has no metadata and reads by the last segment of its name", () => {
    const compiled = compile({
      [HOST]: { "drive.ts": actuator("drive", 'param("maxSpeed", { type: NumberType, anonymous: false })') },
    });
    const tile = compiled.tile(privateTile(HOST));
    assert.equal(tile.metadata, undefined);
    assert.equal(tileDefaultLabel(tile), "maxSpeed");
  });

  test("an icon alone leaves the label empty, so the tile reads by its default one", () => {
    const compiled = compile({
      [HOST]: {
        "drive.ts": actuator("drive", 'param("maxSpeed", { type: NumberType, icon: "./speed.svg" })'),
        "speed.svg": SVG,
      },
    });
    assert.deepEqual(compiled.tile(privateTile(HOST)).metadata, { label: "", iconUrl: "/vfs/speed.svg" });
  });

  const nonLiteral: Record<string, { option: string; code: DescriptorDiagCode }> = {
    label: { option: 'label: "top" + "speed"', code: DescriptorDiagCode.ParamLabelMustBeStringLiteral },
    icon: { option: 'icon: "./a" + ".svg"', code: DescriptorDiagCode.ParamIconMustBeStringLiteral },
  };
  for (const [name, { option, code }] of Object.entries(nonLiteral)) {
    test(`a ${name} that is not a string literal is refused at its value`, () => {
      const source = actuator("drive", `param("maxSpeed", { type: NumberType, ${option} })`);
      const problems = compile({ [HOST]: { "drive.ts": source } }).problems(HOST, "drive.ts");
      assert.deepEqual(
        problems.map((diag) => diag.code),
        [code]
      );
      assert.equal(problems[0].line, placeOf(source, option).line);
    });
  }

  for (const option of ['label: "speed"', 'icon: "./speed.svg"']) {
    test(`\`anonymous: true\` beside \`${option}\` is a type error, and \`anonymous: false\` is not`, () => {
      const source = (anonymous: boolean) => ({
        "drive.ts": actuator("drive", `param("maxSpeed", { type: NumberType, anonymous: ${anonymous}, ${option} })`),
        "speed.svg": SVG,
      });
      const refused = compile({ [HOST]: source(true) }).problems(HOST, "drive.ts");
      assert.ok(refused.some(({ code }) => code === CompileDiagCode.TypeScriptError));
      assert.deepEqual(allCodes(compile({ [HOST]: source(false) })), []);
    });
  }

  // `args` infers the value type from `type` alone, beside either option.
  const valueTypes: Record<string, { type: string; is: string; isNot: string }> = {
    "a token": { type: "NumberType", is: "number", isNot: "string" },
    "a type name": { type: '"string"', is: "string", isNot: "number" },
    "an enum": { type: "Gear", is: "Gear", isNot: "string" },
  };
  for (const [title, { type, is, isNot }] of Object.entries(valueTypes)) {
    test(`a parameter typed by ${title} keeps its value type in \`args\``, () => {
      const problems = (valueType: string) =>
        compile({
          [HOST]: {
            "drive.ts": `enum Gear { Low, High }
${actuator("drive", `param("v", { type: ${type}, label: "l", icon: "./v.svg" })`, `const v: ${valueType} | undefined = args.v;`)}`,
            "v.svg": SVG,
          },
        }).problems(HOST, "drive.ts");
      assert.deepEqual(problems(is), []);
      assert.ok(problems(isNot).some(({ code }) => code === CompileDiagCode.TypeScriptError));
    });
  }
});

describe("the label and icon of a tile several declarations share", () => {
  /** How a shared modifier and a shared parameter are declared with the options `options`. */
  const kinds = {
    modifier: {
      tileId: mkModifierTileId("modifier.direction.left"),
      declare: (options: string) => `optional(modifier("modifier.direction.left", { label: "left", ${options} }))`,
    },
    parameter: {
      tileId: mkParameterTileId("parameter.direction"),
      declare: (options: string) =>
        `optional(param("parameter.direction", { type: NumberType, label: "left", ${options} }))`,
    },
  };

  for (const [kind, { tileId, declare }] of Object.entries(kinds)) {
    const withIcon = { "index.ts": actuator("act", declare('icon: "./left.svg"')), "left.svg": SVG };
    const withoutIcon = { "index.ts": actuator("act", declare("")) };
    const missingIcon = { "index.ts": actuator("act", declare('icon: "./gone.svg"')) };

    test(`a ${kind} shows the one icon two libraries declare, whichever comes first`, () => {
      const second = compile({ [LIB_A]: withoutIcon, [LIB_B]: withIcon });
      assert.deepEqual(allCodes(second), []);
      assert.deepEqual(shown(second.tile(tileId)), { label: "left", iconUrl: "/vfs/.libraries/acme/b/left.svg" });
      assert.deepEqual(second.tile(tileId).provenance?.owners, [LIB_A, LIB_B]);

      const first = compile({ [LIB_A]: withIcon, [LIB_B]: withoutIcon });
      assert.equal(first.tile(tileId).metadata?.iconUrl, "/vfs/.libraries/acme/a/left.svg");
    });

    test(`a ${kind} shows the first of two icons`, () => {
      const compiled = compile({ [LIB_A]: withIcon, [LIB_B]: withIcon });
      assert.equal(compiled.tile(tileId).metadata?.iconUrl, "/vfs/.libraries/acme/a/left.svg");
    });

    test(`a ${kind} whose first icon file is missing shows the next`, () => {
      const compiled = compile({ [LIB_A]: missingIcon, [LIB_B]: withIcon });
      assert.deepEqual(allCodes(compiled), [CompileDiagCode.MetadataFileNotFound]);
      assert.equal(compiled.tile(tileId).metadata?.iconUrl, "/vfs/.libraries/acme/b/left.svg");
    });
  }

  test("a parameter takes its label from one declaration and its icon from another", () => {
    const compiled = compile({
      [LIB_A]: {
        "index.ts": actuator("act", 'param("parameter.direction", { type: NumberType, icon: "./left.svg" })'),
        "left.svg": SVG,
      },
      [LIB_B]: { "index.ts": actuator("act", 'param("parameter.direction", { type: NumberType, label: "left" })') },
    });
    assert.deepEqual(allCodes(compiled), []);
    assert.deepEqual(shown(compiled.tile(kinds.parameter.tileId)), {
      label: "left",
      iconUrl: "/vfs/.libraries/acme/a/left.svg",
    });
  });

  test("a program comes before a definition, whatever their keys", () => {
    const { tileId, declare } = kinds.parameter;
    const compiled = compile({
      [HOST]: {
        "a.ts": actuator("a", declare('icon: "./a.svg"'), 'const n: number = "one";'),
        "b.ts": actuator("b", declare('icon: "./b.svg"')),
        "a.svg": SVG,
        "b.svg": SVG,
      },
    });
    assert.equal(compiled.tile(tileId).metadata?.iconUrl, "/vfs/b.svg");
  });

  test("a surface withheld from the bundle gives neither", () => {
    const { tileId, declare } = kinds.parameter;
    const services = __test__createBrainServices();
    const { roots } = compile(
      {
        [HOST]: {
          "a.ts": actuator("a", `${declare('icon: "./a.svg"')}, param("note", { type: "string" })`),
          "b.ts": actuator("b", 'optional(param("parameter.direction", { type: NumberType }))'),
          "a.svg": SVG,
        },
      },
      services
    );
    const bundle = buildMultiRootActionBundle(roots.values(), {
      services,
      resolveTypeId: (name) => (name === "string" ? undefined : services.runtime.types.resolveByName(name)),
    });
    const tile = bundle?.tiles.find((candidate) => candidate.tileId === tileId);
    assert.ok(tile);
    assert.equal(tile.metadata, undefined);
  });
});

describe("a shared tile the host registered", () => {
  const kinds = {
    modifier: {
      registered: new BrainTileModifierDef("modifier.size", { metadata: { label: "size" } }),
      args: 'modifier("modifier.size", { label: "scale" })',
    },
    parameter: {
      registered: new BrainTileParameterDef("parameter.size", CoreTypeIds.Number, { metadata: { label: "size" } }),
      args: 'param("parameter.size", { type: NumberType, label: "scale" })',
    },
  };
  for (const [kind, { registered, args }] of Object.entries(kinds)) {
    test(`takes a ${kind} declared with another label without a diagnostic`, () => {
      const services = __test__createBrainServices();
      services.edit.tiles.registerTileDef(registered);
      assert.deepEqual(allCodes(compile({ [HOST]: { "a.ts": actuator("a", args) } }, services)), []);
    });
  }
});

describe("the label and icon of the tiles a StructType derives", () => {
  /** A module that declares the struct `Position` with the tile options `options`. */
  const position = (options: string) => `import { NumberType, StructType } from "wendoo";

export const Position = StructType({
  name: "Position",
  fields: { x: NumberType, y: NumberType },
  ${options}
});
`;
  const STYLED = `accessors: { x: { label: "across", icon: "./icons/x.svg" } },
  variables: { label: "new position", icon: "./icons/position.svg" },`;

  /** A sensor that returns a `Position` of the module `from`. */
  const sensor = (id: string, from: string) => `import { Sensor, type Context } from "wendoo";
import { Position } from "${from}";

export default Sensor({
  id: "${id}",
  name: "${id}",
  returnType: Position,
  onExecute(ctx: Context) { return Position({ x: 1, y: 2 }); },
});
`;

  /** The id of the struct `Position` the file `fileName` of `namespace` declares. */
  const typeIdOf = ({ services }: Compiled, namespace: string, fileName: string): string => {
    const typeId = services.runtime.types.resolveByName(`${namespace}:/${fileName}::Position`);
    assert.ok(typeId, "expected the struct to be registered");
    return typeId;
  };

  test("reach the tiles, each path relative to the module that declares the struct", () => {
    const compiled = compile({
      [HOST]: {
        "types/position.ts": position(STYLED),
        "tiles/where.ts": sensor("where", "../types/position"),
        "types/icons/x.svg": SVG,
        "types/icons/position.svg": SVG,
      },
    });
    assert.deepEqual(allCodes(compiled), []);
    const typeId = typeIdOf(compiled, HOST, "types/position.ts");
    assert.deepEqual(shown(compiled.tile(mkAccessorTileId(typeId, "x"))), {
      label: "across",
      iconUrl: "/vfs/types/icons/x.svg",
    });
    assert.deepEqual(shown(compiled.tile(mkVariableFactoryTileId(typeId))), {
      label: "new position",
      iconUrl: "/vfs/types/icons/position.svg",
    });

    const unnamed = compiled.tile(mkAccessorTileId(typeId, "y"));
    assert.equal(unnamed.metadata, undefined);
    assert.equal(tileDefaultLabel(unnamed), "y");
  });

  test("`true` derives the tiles with their default labels, and `false` derives none", () => {
    const filesWith = (options: string) => ({
      "position.ts": position(options),
      "where.ts": sensor("where", "./position"),
    });
    const derived = compile({ [HOST]: filesWith("accessors: true, variables: true,") });
    const typeId = typeIdOf(derived, HOST, "position.ts");
    assert.equal(derived.tile(mkAccessorTileId(typeId, "x")).metadata, undefined);
    assert.equal(derived.tile(mkAccessorTileId(typeId, "y")).metadata, undefined);
    assert.deepEqual(shown(derived.tile(mkVariableFactoryTileId(typeId))), { label: "Position", iconUrl: undefined });

    const none = compile({ [HOST]: filesWith("accessors: false, variables: false,") });
    assert.throws(() => none.tile(mkAccessorTileId(typeId, "x")));
    assert.throws(() => none.tile(mkVariableFactoryTileId(typeId)));
  });

  test("empty objects derive the tiles as `true` does", () => {
    const compiled = compile({
      [HOST]: {
        "position.ts": position("accessors: {}, variables: {},"),
        "where.ts": sensor("where", "./position"),
      },
    });
    assert.deepEqual(allCodes(compiled), []);
    const typeId = typeIdOf(compiled, HOST, "position.ts");
    assert.equal(compiled.tile(mkAccessorTileId(typeId, "x")).metadata, undefined);
    assert.equal(compiled.tile(mkVariableFactoryTileId(typeId)).metadata?.label, "Position");
  });

  // Each program that reaches the struct carries its own description of the
  // tiles, and the bundle takes the first, so the two have to agree.
  test("the icons of an installed library have one URL in its own compile and in an importer's", () => {
    const library = {
      "src/position.ts": position(STYLED),
      "index.ts": `export { Position } from "./src/position";`,
      "where.ts": sensor("where", "./src/position"),
      "src/icons/x.svg": SVG,
      "src/icons/position.svg": SVG,
    };
    const compiled = compile({
      [LIB_A]: library,
      [LIB_B]: { "tiles/there.ts": sensor("there", "@lib/acme/a") },
      [HOST]: { "tiles/here.ts": sensor("here", "@lib/acme/a") },
    });
    assert.deepEqual(allCodes(compiled), []);
    const programs = [
      [LIB_A, "where.ts"],
      [LIB_B, "tiles/there.ts"],
      [HOST, "tiles/here.ts"],
    ].map(([namespace, path]) => compiled.roots.get(namespace)?.results.get(path)?.program);
    for (const program of programs) {
      const struct = program?.structTypes?.[0];
      assert.equal(struct?.fields[0].iconUrl, "/vfs/.libraries/acme/a/src/icons/x.svg");
      assert.equal(struct?.variableDisplay?.iconUrl, "/vfs/.libraries/acme/a/src/icons/position.svg");
    }
  });

  test("a path that climbs out of an installed library names no file of the project that imports it", () => {
    const compiled = compile({
      [LIB_A]: { "index.ts": position('variables: { icon: "../../../secret.svg" },') },
      [HOST]: { "here.ts": sensor("here", "@lib/acme/a"), "secret.svg": SVG },
    });
    const tile = compiled.tile(mkVariableFactoryTileId(typeIdOf(compiled, LIB_A, "index.ts")));
    assert.equal(tile.metadata?.iconUrl, undefined);
  });

  test("a missing icon file warns once, in the file that declares the struct, at the icon value", () => {
    const source = position(STYLED);
    const compiled = compile({
      [HOST]: {
        "position.ts": source,
        "a.ts": sensor("a", "./position"),
        "b.ts": sensor("b", "./position"),
        "icons/position.svg": SVG,
      },
    });
    assert.deepEqual(allCodes(compiled), [CompileDiagCode.MetadataFileNotFound]);
    const [warning] = compiled.problems(HOST, "position.ts");
    assert.equal(warning.severity, "warning");
    assert.deepEqual(place(warning), placeOf(source, '"./icons/x.svg"'));
    const typeId = typeIdOf(compiled, HOST, "position.ts");
    assert.deepEqual(shown(compiled.tile(mkAccessorTileId(typeId, "x"))), { label: "across", iconUrl: undefined });
  });

  test("a missing icon file named in another module warns at the config of the struct", () => {
    const source = `import { variables } from "./style";\n${position("variables,")}`;
    const compiled = compile({
      [HOST]: {
        "position.ts": source,
        "style.ts": '\n\n\n\nexport const variables = { label: "new", icon: "./gone.svg" };\n',
        "where.ts": sensor("where", "./position"),
      },
    });
    assert.deepEqual(allCodes(compiled), [CompileDiagCode.MetadataFileNotFound]);
    const [{ line, endLine }] = compiled.problems(HOST, "position.ts");
    assert.deepEqual([line, endLine], [placeOf(source, "StructType({").line, placeOf(source, "});").line]);
  });

  test("a library that only publishes the struct reports its missing icon file, and its importer does not", () => {
    const compiled = compile({
      [LIB_A]: { "index.ts": position('variables: { icon: "./gone.svg" },') },
      [HOST]: { "here.ts": sensor("here", "@lib/acme/a") },
    });
    assert.deepEqual(allCodes(compiled), [CompileDiagCode.MetadataFileNotFound]);
    assert.equal(compiled.problems(LIB_A, "index.ts").length, 1);
  });

  test("reach the tiles of a struct whose file has spaces and parentheses in its name", () => {
    const compiled = compile({
      [HOST]: {
        "my types (1).ts": position(STYLED),
        "where.ts": sensor("where", "./my types (1)"),
        "icons/x.svg": SVG,
        "icons/position.svg": SVG,
      },
    });
    assert.deepEqual(allCodes(compiled), []);
    const typeId = typeIdOf(compiled, HOST, "my types (1).ts");
    assert.equal(compiled.tile(mkVariableFactoryTileId(typeId)).metadata?.iconUrl, "/vfs/icons/position.svg");
  });

  test("changing a label alone keeps the type and its id", () => {
    const services = __test__createBrainServices();
    const session = new MultiRootSession({ services });
    const typeIds = ["across", "sideways"].map((label) => {
      session.setRoots([
        {
          namespace: HOST,
          files: new Map([
            ["position.ts", position(`accessors: { x: { label: "${label}" } },`)],
            ["where.ts", sensor("where", "./position")],
          ]),
        },
      ]);
      const entry = session.compile().roots.get(HOST)?.results.get("where.ts");
      assert.deepEqual(entry?.diagnostics, []);
      const struct = entry?.program?.structTypes?.[0];
      assert.equal(struct?.fields[0].label, label);
      return struct?.typeId;
    });
    assert.equal(typeIds[0], typeIds[1]);
  });

  // TypeScript refuses an unknown key of an object written in place. One that
  // reaches the config through a shorthand member is outside that check.
  const malformed: Record<string, { above?: string; options: string; codes: number[] }> = {
    "a key that is not a field": {
      options: "accessors: { z: {} },",
      codes: [CompileDiagCode.TypeScriptError],
    },
    "a key that is not a field, through a shorthand": {
      above: 'const accessors = { x: { label: "across" }, z: { label: "up" } };',
      options: "accessors,",
      // The second code is the const's own: an object of objects with no declared type is no value of user code.
      codes: [LoweringDiagCode.StructTypeMemberInvalid, LoweringDiagCode.ObjectLiteralTypeUnresolvable],
    },
    "a member that is neither label nor icon, through a shorthand": {
      above: 'const variables = { label: "new", color: "red" };',
      options: "variables,",
      codes: [LoweringDiagCode.StructTypeMemberInvalid],
    },
    "a label of an accessor that is not a literal": {
      options: 'accessors: { x: { label: "a" + "b" } },',
      codes: [LoweringDiagCode.StructTypeMemberInvalid],
    },
    "an icon of an accessor that is not a literal": {
      options: 'accessors: { x: { icon: "a" + "b" } },',
      codes: [LoweringDiagCode.StructTypeMemberInvalid],
    },
    "a label of the variable tile that is not a literal": {
      options: 'variables: { label: "a" + "b" },',
      codes: [LoweringDiagCode.StructTypeMemberInvalid],
    },
    "an accessor described by other than an object literal": {
      above: 'const style = () => ({ label: "a" });',
      options: "accessors: { x: style() },",
      codes: [LoweringDiagCode.StructTypeMemberInvalid],
    },
    "a spread in an accessor's object": {
      above: 'const style = { label: "a" };',
      options: "accessors: { x: { ...style } },",
      codes: [LoweringDiagCode.StructTypeMemberInvalid],
    },
    "a computed field name": {
      options: 'accessors: { ["x"]: { label: "a" } },',
      codes: [LoweringDiagCode.StructTypeMemberInvalid],
    },
  };
  for (const [title, { above = "", options, codes }] of Object.entries(malformed)) {
    test(`${title} is refused`, () => {
      const source = `${above}\n${position(options)}\n${actuator("act", "").replace("NumberType, ", "")}`;
      const compiled = compile({ [HOST]: { "where.ts": source } });
      assert.deepEqual(
        compiled.problems(HOST, "where.ts").map(({ code }) => code),
        codes
      );
    });
  }

  // `fields` alone gives the value its type: a key only `accessors` has is no
  // member of it.
  test("the value type of the struct comes from its fields alone", () => {
    const body = (read: string) => `${position(STYLED)}
const at = Position({ x: 1, y: 2 });
export const read: number = ${read};
`;
    const files = (read: string) => ({
      "position.ts": body(read),
      "where.ts": sensor("where", "./position"),
      "icons/x.svg": SVG,
      "icons/position.svg": SVG,
    });
    assert.deepEqual(allCodes(compile({ [HOST]: files("at.x + at.y") })), []);
    assert.ok(allCodes(compile({ [HOST]: files("at.x.label") })).includes(CompileDiagCode.TypeScriptError));
  });
});

describe("a modifier only a last good program declares", () => {
  test("is declared for a bare reference, in its project and in a later root", () => {
    const declaring = (body = "") => actuator("a", 'modifier("modifier.size", { label: "size" })', body);
    const reference = actuator("z", 'modifier("modifier.size")');
    const layouts: ((declaration: string) => Record<string, Files>)[] = [
      (declaration) => ({ [HOST]: { "a.ts": declaration, "z.ts": reference } }),
      (declaration) => ({ [LIB_A]: { "a.ts": declaration }, [HOST]: { "z.ts": reference } }),
    ];
    for (const layout of layouts) {
      const session = new MultiRootSession({ services: __test__createBrainServices() });
      const pass = (declaration: string) => {
        session.setRoots(
          Object.entries(layout(declaration)).map(([namespace, files]) => ({
            namespace,
            files: new Map(Object.entries(files)),
          }))
        );
        return session.compile().roots;
      };
      pass(declaring());
      const roots = pass(declaring('const wrong: number = "one";'));
      const entries = [...roots.values()].flatMap((root) => [...root.results]);
      assert.equal(entries.find(([path]) => path === "a.ts")?.[1].lastGood, true);
      assert.deepEqual(entries.find(([path]) => path === "z.ts")?.[1].diagnostics, []);
    }
  });
});

/**
 * A file that fails keeps its last good program, which describes its tiles as
 * older source did. What a tile shows is taken from the files that compiled and
 * from the tile definitions, and from a last good program only for a tile none
 * of them declares. The broken file's key comes first or last, as named.
 */
describe("a tile a broken file also declares", () => {
  /** Compile `before`, then the same project with the files of `edit` replaced, or removed where undefined. */
  function recompile(before: Files, edit: Readonly<Record<string, string | undefined>>, broken: string) {
    const services = __test__createBrainServices();
    const session = new MultiRootSession({ services });
    const pass = (files: Readonly<Record<string, string | undefined>>) => {
      const present = Object.entries(files).filter((entry): entry is [string, string] => entry[1] !== undefined);
      session.setRoots([{ namespace: HOST, files: new Map(present) }]);
      const { roots } = session.compile();
      const bundle = buildMultiRootActionBundle(roots.values(), { services });
      assert.ok(bundle);
      return { bundle, result: roots.get(HOST)?.results.get(broken) };
    };
    const first = pass(before);
    const second = pass({ ...before, ...edit });
    const program = first.result?.program;
    assert.ok(program && second.result?.program === program, `${broken} keeps its last good program`);
    assert.equal(second.bundle.actions.get(program.key), program, "the last good program stays executable");
    return (tileId: string) => {
      const tile = second.bundle.tiles.find((candidate) => candidate.tileId === tileId);
      assert.ok(tile, `expected a registered tile ${tileId}`);
      return shown(tile);
    };
  }

  const struct = (options: string, name = "Position") => `import { NumberType, StructType } from "wendoo";

export const Position = StructType({
  name: "${name}",
  fields: { x: NumberType },
  ${options}
});
`;
  const sensor = (id: string, tail = "") => `import { Sensor, type Context } from "wendoo";
import { Position } from "./p";

export default Sensor({
  id: "${id}",
  name: "${id}",
  returnType: Position,
  onExecute(ctx: Context) { return Position({ x: 1 }); },
});
${tail}`;
  const ERROR = 'const wrong: number = "one";';
  const typeId = mkTypeId(NativeType.Struct, `${HOST}:/p.ts::Position`);
  const variableTile = mkVariableFactoryTileId(typeId);

  const styled = {
    "p.ts": struct('accessors: { x: { label: "OLD" } }, variables: { label: "OLD", icon: "./x.svg" },'),
    "a.ts": sensor("a"),
    "b.ts": sensor("b"),
    "x.svg": SVG,
  };

  test("takes a struct's new label, and not the deleted icon the last good program has", () => {
    const show = recompile(
      styled,
      {
        "p.ts": struct('variables: { label: "NEW", icon: "./x.svg" },'),
        "b.ts": sensor("b", ERROR),
        "x.svg": undefined,
      },
      "b.ts"
    );
    assert.deepEqual(show(variableTile), { label: "NEW", iconUrl: undefined });
  });

  test("takes the defaults where a struct no longer declares a label or an icon", () => {
    const show = recompile(
      styled,
      { "p.ts": struct("accessors: true, variables: true,"), "b.ts": sensor("b", ERROR) },
      "b.ts"
    );
    assert.deepEqual(show(variableTile), { label: "Position", iconUrl: undefined });
    assert.deepEqual(show(mkAccessorTileId(typeId, "x")), { label: undefined, iconUrl: undefined });
  });

  test("takes a struct's new label where the broken file comes first", () => {
    const show = recompile(
      styled,
      { "p.ts": struct('variables: { label: "NEW" },'), "a.ts": sensor("a", ERROR) },
      "a.ts"
    );
    assert.deepEqual(show(variableTile), { label: "NEW", iconUrl: undefined });
  });

  test("takes a struct's new name as its default label where the broken file comes first", () => {
    const show = recompile(
      { ...styled, "p.ts": struct("variables: true,", "Old") },
      { "p.ts": struct("variables: true,", "New"), "a.ts": sensor("a", ERROR) },
      "a.ts"
    );
    assert.equal(show(variableTile).label, "New");
  });

  const args = {
    modifier: {
      tileId: mkModifierTileId("modifier.size"),
      declare: (label: string) => `modifier("modifier.size", { label: "${label}", icon: "./x.svg" })`,
    },
    parameter: {
      tileId: mkParameterTileId("parameter.size"),
      declare: (label: string) => `param("parameter.size", { type: NumberType, label: "${label}", icon: "./x.svg" })`,
    },
  };
  for (const [kind, { tileId, declare }] of Object.entries(args)) {
    const before = { "a.ts": actuator("a", declare("OLD")), "b.ts": actuator("b", declare("OLD")), "x.svg": SVG };
    const broken = { "a.ts": actuator("a", declare("OLD"), ERROR) };

    test(`takes a shared ${kind}'s new label, and not the deleted icon the last good program has`, () => {
      const show = recompile(before, { ...broken, "b.ts": actuator("b", declare("NEW")), "x.svg": undefined }, "a.ts");
      assert.deepEqual(show(tileId), { label: "NEW", iconUrl: undefined });
    });

    test(`keeps its label where no other file declares the ${kind}`, () => {
      const show = recompile(before, { ...broken, "b.ts": actuator("b", "") }, "a.ts");
      assert.deepEqual(show(tileId), { label: "OLD", iconUrl: "/vfs/x.svg" });
    });
  }

  test("keeps its label where another file only refers to the modifier", () => {
    const { tileId, declare } = args.modifier;
    const show = recompile(
      { "a.ts": actuator("a", declare("OLD")), "b.ts": actuator("b", 'modifier("modifier.size")'), "x.svg": SVG },
      { "a.ts": actuator("a", declare("OLD"), ERROR) },
      "a.ts"
    );
    assert.deepEqual(show(tileId), { label: "OLD", iconUrl: "/vfs/x.svg" });
  });

  test("keeps a struct's label where no other file reaches the struct", () => {
    const show = recompile(styled, { "a.ts": sensor("a", ERROR), "b.ts": undefined }, "a.ts");
    assert.deepEqual(show(variableTile), { label: "OLD", iconUrl: "/vfs/x.svg" });
  });
});
