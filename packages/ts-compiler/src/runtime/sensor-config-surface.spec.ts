import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { coreModule, createWendooEnvironment, List } from "@wendoo/core";
import {
  type BrainServices,
  CoreCapabilityBits,
  type IBrainTileDef,
  isActionTileDef,
  isHeadOnlyTileDef,
  mkOperatorTileId,
  mkVariableTileId,
  RuleSide,
  TilePlacement,
} from "@wendoo/core/brain";
import { __test__appendTile, __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { suggestTiles } from "@wendoo/core/brain/language-service";
import { BrainDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainTileLiteralDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import {
  CoreOpId,
  CoreParameterId,
  CoreTypeIds,
  extractNumberValue,
  mkActuatorTileId,
  mkParameterTileId,
  mkSensorTileId,
} from "@wendoo/core/runtime";
import { UserTileProject } from "../compiler/compile.js";
import { CompileDiagCode, DescriptorDiagCode } from "../compiler/diag-codes.js";
import { TEST_PROJECT_NAMESPACE } from "../testing/index.js";
import { declaredArgSlot } from "../testsupport/declared-arg-slot.js";
import { buildCompiledActionBundle } from "./action-bundle.js";
import { registerUserTile } from "./registration-bridge.js";
import { buildUserTileMetadata } from "./user-tile-metadata.js";

function resolveCoreTypeId(typeName: string): string | undefined {
  switch (typeName) {
    case "boolean":
      return CoreTypeIds.Boolean;
    case "number":
      return CoreTypeIds.Number;
    case "string":
      return CoreTypeIds.String;
    default:
      return undefined;
  }
}

/** Compile one source module through a fresh set of services and return both. */
function compileOne(
  fileName: string,
  source: string
): {
  services: BrainServices;
  result: ReturnType<UserTileProject["compileAll"]>;
} {
  const services = __test__createBrainServices();
  const project = new UserTileProject({ projectNamespace: TEST_PROJECT_NAMESPACE, services });
  project.setFiles(new Map([[fileName, source]]));
  return { services, result: project.compileAll() };
}

const INLINE_NUMBER_SENSOR = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  id: "snstick",
  name: "stick",
  onExecute(ctx: Context): number {
    return 3;
  },
});
`;

const HEAD_ONLY_NUMBER_SENSOR = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  id: "snhead",
  name: "head",
  headOnly: true,
  onExecute(ctx: Context): number {
    return 3;
  },
});
`;

const PLAIN_NUMBER_SENSOR = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  id: "snplain",
  name: "plain",
  onExecute(ctx: Context): number {
    return 3;
  },
});
`;

/** The compiled sensor tile of `source`, compiled alone as `fileName`, whose stable id is `id`. */
function compiledSensorTile(fileName: string, source: string, id: string): IBrainTileDef {
  const { services, result } = compileOne(fileName, source);
  assert.equal(result.tsErrors.size, 0, `TS errors: ${JSON.stringify([...result.tsErrors])}`);
  const bundle = buildCompiledActionBundle(result, { resolveTypeId: resolveCoreTypeId, services });
  assert.ok(bundle);
  const tile = bundle.tiles.find(
    (candidate) => candidate.tileId === mkSensorTileId(`${TEST_PROJECT_NAMESPACE}:user.sensor.${id}`)
  );
  assert.ok(tile, "expected the sensor tile in the bundle");
  return tile;
}

/** A one-sensor source whose config writes `member` among its members. */
function sensorWithMember(member: string, prelude = ""): string {
  return `
import { Sensor, type Context } from "wendoo";
${prelude}
export default Sensor({
  name: "member probe",
  ${member}
  onExecute(ctx: Context): number {
    return 1;
  },
});
`;
}

/** The 1-based line of `source` that holds `text`. */
function lineOf(source: string, text: string): number {
  const index = source.split("\n").findIndex((line) => line.includes(text));
  assert.ok(index >= 0, `expected a line holding ${text}`);
  return index + 1;
}

describe("SensorConfig `headOnly`", () => {
  test("a sensor that declares no class is inline from the config to the tile", () => {
    const { result } = compileOne("stick.ts", INLINE_NUMBER_SENSOR);
    const entry = result.results.get("stick.ts");
    assert.ok(entry?.program, "expected a compiled program");
    assert.notEqual(entry.program.headOnly, true, "the program carries no head-only class");

    const tile = compiledSensorTile("stick.ts", INLINE_NUMBER_SENSOR, "snstick");
    assert.equal(
      tile.placement,
      TilePlacement.EitherSide | TilePlacement.Inline,
      "an inline tile stands on either side, inline"
    );
    assert.equal(isHeadOnlyTileDef(tile), false);
  });

  test("headOnly: false declares an inline sensor", () => {
    const source = sensorWithMember('id: "snfalse", headOnly: false,');
    const { result } = compileOne("false.ts", source);
    const entry = result.results.get("false.ts");
    assert.ok(entry?.program, "expected a compiled program");
    assert.equal(entry.program.headOnly, false);
    assert.equal(isHeadOnlyTileDef(compiledSensorTile("false.ts", source, "snfalse")), false);
  });

  test("headOnly: true declares a head-only sensor from the config to the tile", () => {
    const { result } = compileOne("head.ts", HEAD_ONLY_NUMBER_SENSOR);
    const entry = result.results.get("head.ts");
    assert.ok(entry?.program, "expected a compiled program");
    assert.equal(entry.program.headOnly, true, "the program carries the head-only class");

    const tile = compiledSensorTile("head.ts", HEAD_ONLY_NUMBER_SENSOR, "snhead");
    assert.equal(tile.placement, TilePlacement.WhenSide, "a head-only tile stands on the WHEN side alone");
    assert.equal(isHeadOnlyTileDef(tile), true);
  });

  test("the definition of a file that does not compile carries the class its config declares", () => {
    // A type error in the body fails the file; its declared surface resolves, so
    // the file contributes a definition in place of a program.
    const source = (id: string, member: string) => `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  id: "${id}",
  name: "broken ${id}",
  ${member}
  onExecute(ctx: Context): number {
    const wrong: string = 1;
    return 1;
  },
});
`;
    const services = __test__createBrainServices();
    const project = new UserTileProject({ projectNamespace: TEST_PROJECT_NAMESPACE, services });
    project.setFiles(
      new Map([
        ["broken-head.ts", source("snbrokenhead", "headOnly: true,")],
        ["broken-inline.ts", source("snbrokeninline", "")],
      ])
    );
    const result = project.compileAll();
    const head = result.results.get("broken-head.ts");
    const inline = result.results.get("broken-inline.ts");
    assert.equal(head?.program, undefined, "the file does not compile");
    assert.equal(head?.definition?.headOnly, true, "the head-only definition carries its class");
    assert.equal(inline?.program, undefined, "the file does not compile");
    assert.ok(inline?.definition, "the inline file contributes a definition");
    assert.notEqual(inline.definition.headOnly, true, "the inline definition carries no head-only class");

    const bundle = buildCompiledActionBundle(result, { resolveTypeId: resolveCoreTypeId, services });
    assert.ok(bundle);
    const tileOf = (id: string) => {
      const tile = bundle.tiles.find(
        (candidate) => candidate.tileId === mkSensorTileId(`${TEST_PROJECT_NAMESPACE}:user.sensor.${id}`)
      );
      assert.ok(tile, `expected the definition's tile ${id}`);
      return tile;
    };
    assert.equal(isHeadOnlyTileDef(tileOf("snbrokenhead")), true);
    assert.equal(isHeadOnlyTileDef(tileOf("snbrokeninline")), false);
  });

  test("an inline sensor with a non-empty args compiles to an inline tile whose call definition holds the argument", () => {
    const source = `
import { Sensor, param, type Context } from "wendoo";

export default Sensor({
  id: "snamount",
  name: "amount-inline",
  args: [param("amount", { type: "number", anonymous: true })],
  onExecute(ctx: Context, args: { amount: number | undefined }): number {
    return args.amount!;
  },
});
`;
    const { services, result } = compileOne("amount-inline.ts", source);
    assert.equal(result.tsErrors.size, 0, `TS errors: ${JSON.stringify([...result.tsErrors])}`);
    const entry = result.results.get("amount-inline.ts");
    assert.ok(entry, "expected a compile entry");
    assert.deepEqual(
      entry.diagnostics.map((d) => d.code),
      [],
      "an inline sensor with arguments raises no descriptor diagnostic"
    );
    assert.ok(entry.program, "expected a compiled program");
    assert.notEqual(entry.program.headOnly, true);

    const bundle = buildCompiledActionBundle(result, { resolveTypeId: resolveCoreTypeId, services });
    assert.ok(bundle);
    const sensorTile = bundle.tiles.find(
      (tile) => tile.tileId === mkSensorTileId(`${TEST_PROJECT_NAMESPACE}:user.sensor.snamount`)
    );
    assert.ok(sensorTile && isActionTileDef(sensorTile), "expected the sensor tile in the bundle");
    assert.ok(
      sensorTile.placement !== undefined && (sensorTile.placement & TilePlacement.Inline) !== 0,
      "an inline sensor tile must carry the Inline placement bit"
    );
    const callDef = sensorTile.action.callDef;
    assert.equal(callDef.argSlots.size(), 1);
    const slot = declaredArgSlot(callDef, 0);
    assert.equal(slot.argSpec.tileId, mkParameterTileId(CoreParameterId.AnonymousNumber));
    assert.equal(slot.argSpec.anonymous, true);
  });

  // `headOnly` is read off the source as written: a member written as the
  // keyword `true` or `false` under a plain or quoted name, or a shorthand whose
  // declaration's initializer is that keyword. Every other value reports
  // `HeadOnlyMustBeBoolean`, even one TypeScript folds to a boolean.
  const kHeadOnlySpellings: readonly { label: string; member: string; prelude?: string; id: string }[] = [
    { label: "a quoted name", member: '"headOnly": true,', id: "snquoted" },
    {
      label: "a shorthand of a const in the file",
      member: "headOnly,",
      prelude: "const headOnly = true;",
      id: "snshort",
    },
  ];
  for (const spelling of kHeadOnlySpellings) {
    test(`headOnly: true written with ${spelling.label} declares a head-only sensor`, () => {
      const source = sensorWithMember(`id: "${spelling.id}", ${spelling.member}`, spelling.prelude);
      assert.equal(isHeadOnlyTileDef(compiledSensorTile(`${spelling.id}.ts`, source, spelling.id)), true);
    });
  }

  test("headOnly written as a shorthand of a const imported from another module declares a head-only sensor", () => {
    const services = __test__createBrainServices();
    const project = new UserTileProject({ projectNamespace: TEST_PROJECT_NAMESPACE, services });
    project.setFiles(
      new Map([
        ["flags.ts", "export const headOnly = true;\n"],
        ["imported.ts", sensorWithMember('id: "snimported", headOnly,', 'import { headOnly } from "./flags";')],
      ])
    );
    const result = project.compileAll();
    assert.equal(result.tsErrors.size, 0, `TS errors: ${JSON.stringify([...result.tsErrors])}`);
    assert.equal(result.results.get("imported.ts")?.program?.headOnly, true);
  });

  const kNotALiteral: readonly { label: string; member: string; prelude?: string }[] = [
    { label: "a const reference", member: "headOnly: dynamic,", prelude: "const dynamic: boolean = 1 > 0;" },
    { label: "a const holding true", member: "headOnly: yes,", prelude: "const yes = true;" },
    { label: "a parenthesized true", member: "headOnly: (true)," },
    { label: "true as const", member: "headOnly: true as const," },
    { label: "!0", member: "headOnly: !0," },
    { label: "undefined", member: "headOnly: undefined," },
    { label: "a shorthand of a computed value", member: "headOnly,", prelude: "const headOnly = 1 > 0;" },
  ];
  for (const spelling of kNotALiteral) {
    test(`headOnly written as ${spelling.label} reports HeadOnlyMustBeBoolean`, () => {
      const { result } = compileOne("not-literal.ts", sensorWithMember(spelling.member, spelling.prelude));
      assert.equal(result.tsErrors.size, 0, `TS errors: ${JSON.stringify([...result.tsErrors])}`);
      const entry = result.results.get("not-literal.ts");
      assert.ok(entry);
      assert.deepEqual(
        entry.diagnostics.map((d) => d.code),
        [DescriptorDiagCode.HeadOnlyMustBeBoolean]
      );
      assert.equal(entry.program, undefined);
    });
  }

  test("headOnly written as a string is TypeScript's error and reports HeadOnlyMustBeBoolean", () => {
    const { result } = compileOne("string.ts", sensorWithMember('headOnly: "yes",'));
    assert.ok(
      result.tsErrors.get("string.ts")?.some((d) => d.severity === "error"),
      "a string is not a boolean"
    );
    const entry = result.results.get("string.ts");
    assert.ok(entry);
    assert.ok(entry.diagnostics.some((d) => d.code === DescriptorDiagCode.HeadOnlyMustBeBoolean));
    assert.equal(entry.program, undefined);
  });

  // The config type has no member of these names, so TypeScript reports each as
  // an excess property at the member, and the file compiles no program.
  const kUnknownMembers: readonly string[] = ["inline: true,", "inline: false,", "headonly: true,"];
  for (const member of kUnknownMembers) {
    test(`a sensor config writing \`${member}\` is TypeScript's error at the member`, () => {
      const source = sensorWithMember(member);
      const { result } = compileOne("unknown.ts", source);
      const errors = result.tsErrors.get("unknown.ts") ?? [];
      assert.deepEqual(
        errors.map((d) => d.line),
        [lineOf(source, member)],
        "one TypeScript error, on the member's line"
      );
      assert.equal(result.results.get("unknown.ts")?.program, undefined);
    });
  }
});

describe("config member forms the extractor cannot read", () => {
  // `configMember` reads `name: value` and shorthand members. An accessor or a
  // computed name TypeScript accepts is reported where it stands, in every
  // config object the descriptor reads (a sensor's, an actuator's, a
  // conversion's, an argument's options, an output entry), so no member the
  // source declares is passed over. A `StructType` config is held to the same
  // forms under its own code (`struct-type-decl.spec.ts`).
  const kSensorMembers: readonly { label: string; member: string }[] = [
    { label: "a headOnly accessor", member: "get headOnly() { return true; }," },
    { label: "a computed headOnly name", member: '["headOnly"]: true,' },
    { label: "a label accessor", member: 'get label() { return "probe"; },' },
    { label: "a computed icon name", member: '["icon"]: "probe.svg",' },
    { label: "a computed onPageEntered method name", member: '["onPageEntered"](ctx: Context): void {},' },
  ];
  for (const { label, member } of kSensorMembers) {
    test(`${label} on a sensor config reports ConfigMemberNotInline at the member`, () => {
      const source = sensorWithMember(member);
      const { result } = compileOne("member.ts", source);
      assert.equal(result.tsErrors.size, 0, `TS errors: ${JSON.stringify([...result.tsErrors])}`);
      const entry = result.results.get("member.ts");
      assert.ok(entry);
      assert.deepEqual(
        entry.diagnostics.map((d) => `${d.code}@${d.line}`),
        [`${DescriptorDiagCode.ConfigMemberNotInline}@${lineOf(source, member)}`]
      );
      assert.equal(entry.program, undefined);
    });
  }

  test("an accessor and a computed name in an output entry and an argument's options are each reported", () => {
    const source = `
import { Sensor, param, type Context } from "wendoo";

export default Sensor({
  name: "nested probe",
  args: [param("amount", { get type() { return "number" as const; } })],
  outputs: [{ name: "spot", type: "number", ["label"]: "spot" }],
  onExecute(ctx: Context): number {
    return 1;
  },
});
`;
    const { result } = compileOne("nested.ts", source);
    assert.equal(result.tsErrors.size, 0, `TS errors: ${JSON.stringify([...result.tsErrors])}`);
    const entry = result.results.get("nested.ts");
    assert.ok(entry);
    const notInline = entry.diagnostics.filter((d) => d.code === DescriptorDiagCode.ConfigMemberNotInline);
    assert.deepEqual(
      notInline.map((d) => d.line),
      [lineOf(source, "get type()"), lineOf(source, '["label"]')]
    );
    assert.equal(entry.program, undefined);
  });

  test("a method under a quoted name works where the config takes a method", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  id: "snquotedmethod",
  name: "quoted method",
  "onExecute"(ctx: Context): number {
    return 1;
  },
  "onPageEntered"(ctx: Context): void {},
});
`;
    const { result } = compileOne("quoted-method.ts", source);
    assert.equal(result.tsErrors.size, 0, `TS errors: ${JSON.stringify([...result.tsErrors])}`);
    const entry = result.results.get("quoted-method.ts");
    assert.ok(entry?.program, `expected a compiled program: ${JSON.stringify(entry?.diagnostics)}`);
    assert.notEqual(entry.program.activationFuncId, undefined, "the quoted onPageEntered method is compiled");
  });
});

describe("SensorConfig `presenceGated`", () => {
  test("presenceGated: true is extracted and sets the tile def's PresenceGated capability bit", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  id: "sngate",
  name: "gate",
  presenceGated: true,
  onExecute(ctx: Context): number {
    return 0;
  },
});
`;
    const { services, result } = compileOne("gate.ts", source);
    assert.equal(result.tsErrors.size, 0);
    const entry = result.results.get("gate.ts");
    assert.ok(entry?.program);
    assert.equal(entry.program.presenceGated, true);

    const bundle = buildCompiledActionBundle(result, { resolveTypeId: resolveCoreTypeId, services });
    assert.ok(bundle);
    const sensorTile = bundle.tiles.find(
      (tile) => tile.tileId === mkSensorTileId(`${TEST_PROJECT_NAMESPACE}:user.sensor.sngate`)
    );
    assert.ok(sensorTile);
    assert.equal(sensorTile.capabilities().get(CoreCapabilityBits.PresenceGated), 1);
  });

  test("a sensor without presenceGated does not carry the PresenceGated bit", () => {
    const { services, result } = compileOne("plain.ts", PLAIN_NUMBER_SENSOR);
    assert.equal(result.tsErrors.size, 0);
    const entry = result.results.get("plain.ts");
    assert.ok(entry?.program);
    assert.notEqual(entry.program.presenceGated, true);

    const bundle = buildCompiledActionBundle(result, { resolveTypeId: resolveCoreTypeId, services });
    assert.ok(bundle);
    const sensorTile = bundle.tiles.find(
      (tile) => tile.tileId === mkSensorTileId(`${TEST_PROJECT_NAMESPACE}:user.sensor.snplain`)
    );
    assert.ok(sensorTile);
    assert.equal(sensorTile.capabilities().get(CoreCapabilityBits.PresenceGated), 0);
  });

  test("presenceGated: false is not presence-gated", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  id: "snoff",
  name: "off",
  presenceGated: false,
  onExecute(ctx: Context): number {
    return 0;
  },
});
`;
    const { services, result } = compileOne("off.ts", source);
    assert.equal(result.tsErrors.size, 0);
    const entry = result.results.get("off.ts");
    assert.ok(entry?.program);
    assert.notEqual(entry.program.presenceGated, true);

    const bundle = buildCompiledActionBundle(result, { resolveTypeId: resolveCoreTypeId, services });
    assert.ok(bundle);
    const sensorTile = bundle.tiles.find(
      (tile) => tile.tileId === mkSensorTileId(`${TEST_PROJECT_NAMESPACE}:user.sensor.snoff`)
    );
    assert.ok(sensorTile);
    assert.equal(sensorTile.capabilities().get(CoreCapabilityBits.PresenceGated), 0);
  });

  test("a non-boolean-literal presenceGated value emits PresenceGatedMustBeBoolean", () => {
    const source = `
import { Sensor, type Context } from "wendoo";
const dynamic: boolean = 1 > 0;
export default Sensor({
  name: "dyn-gate",
  presenceGated: dynamic,
  onExecute(ctx: Context): number {
    return 1;
  },
});
`;
    const { result } = compileOne("dyn-gate.ts", source);
    assert.equal(result.tsErrors.size, 0);
    const entry = result.results.get("dyn-gate.ts");
    assert.ok(entry);
    assert.ok(
      entry.diagnostics.some((d) => d.code === DescriptorDiagCode.PresenceGatedMustBeBoolean),
      "expected PresenceGatedMustBeBoolean"
    );
  });
});

describe("inline sensor picker offering", () => {
  test("both classes are offered at the head, and off the head only the inline sensor is", () => {
    const services = __test__createBrainServices();
    const project = new UserTileProject({ projectNamespace: TEST_PROJECT_NAMESPACE, services });
    project.setFiles(
      new Map([
        ["stick.ts", INLINE_NUMBER_SENSOR],
        ["head.ts", HEAD_ONLY_NUMBER_SENSOR],
      ])
    );
    const result = project.compileAll();
    assert.equal(result.tsErrors.size, 0, `TS errors: ${JSON.stringify([...result.tsErrors])}`);

    const bundle = buildCompiledActionBundle(result, { resolveTypeId: resolveCoreTypeId, services });
    assert.ok(bundle);
    for (const tile of bundle.tiles) {
      services.edit.tiles.registerTileDef(tile);
    }

    // Build `[1] [+] _`: the RHS is a mid-rule value slot, off the head. Head-only
    // sensors are excluded there; an inline sensor is offered as an operand.
    const oneLit = new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, services);
    const addOp = services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add))!;
    const tiles = List.from<IBrainTileDef>([oneLit, addOp]);

    const suggestionsAfter = (tilesBefore: List<IBrainTileDef>) =>
      suggestTiles({ ruleSide: RuleSide.When, tilesBefore }, List.from([services.edit.tiles]), services);
    const offeredIn = (suggestions: ReturnType<typeof suggestionsAfter>, id: string) =>
      suggestions.exact.toArray().some((s) => s.tileDef.tileId === id) ||
      suggestions.withConversion.toArray().some((s) => s.tileDef.tileId === id);

    const inlineTileId = mkSensorTileId(`${TEST_PROJECT_NAMESPACE}:user.sensor.snstick`);
    const headOnlyTileId = mkSensorTileId(`${TEST_PROJECT_NAMESPACE}:user.sensor.snhead`);
    const atHead = suggestionsAfter(List.empty<IBrainTileDef>());
    assert.equal(offeredIn(atHead, inlineTileId), true, "the inline sensor is offered at the head");
    assert.equal(offeredIn(atHead, headOnlyTileId), true, "the head-only sensor is offered at the head");
    const offHead = suggestionsAfter(tiles);
    assert.equal(offeredIn(offHead, inlineTileId), true, "the inline sensor must be offered in a value slot");
    assert.equal(offeredIn(offHead, headOnlyTileId), false, "a head-only sensor must not be offered off the head");
  });

  test("an inline sensor placed in a value slot compiles into an active brain", () => {
    const { services, result } = compileOne("stick.ts", INLINE_NUMBER_SENSOR);
    assert.equal(result.tsErrors.size, 0);
    const bundle = buildCompiledActionBundle(result, { resolveTypeId: resolveCoreTypeId, services });
    assert.ok(bundle);
    const inlineTile = bundle.tiles.find(
      (tile) => tile.tileId === mkSensorTileId(`${TEST_PROJECT_NAMESPACE}:user.sensor.snstick`)
    );
    assert.ok(inlineTile);

    const brainDef = BrainDef.emptyBrainDef(services, "Inline Placement Brain");
    const when = brainDef.pages().get(0)!.children().get(0)!.when();
    __test__appendTile(when, new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, services));
    __test__appendTile(when, services.edit.tiles.get(mkOperatorTileId(CoreOpId.Add))!);
    __test__appendTile(when, inlineTile);

    const environment = createWendooEnvironment({ modules: [coreModule()] });
    environment.hydrateTileMetadata({ revision: bundle.revision, tiles: bundle.tiles });
    environment.replaceActionBundle(bundle);

    const brain = environment.createBrain(environment.deserializeBrainJson(brainDef.toJson()));
    assert.equal(brain.status, "active", "a brain reading the inline sensor in a value slot must build");
  });
});

const INLINE_SCALED_SENSOR = `
import { Sensor, param, type Context } from "wendoo";

export default Sensor({
  id: "snscaled",
  name: "scaled",
  args: [param("amount", { type: "number", anonymous: true })],
  onExecute(ctx: Context, args: { amount: number | undefined }): number {
    return args.amount! * 10;
  },
});
`;

describe("inline sensor with arguments in a running brain", () => {
  test("the call's bare value reaches args and its result feeds the comparison and the sum around it", () => {
    const { services, result } = compileOne("scaled.ts", INLINE_SCALED_SENSOR);
    assert.equal(result.tsErrors.size, 0, `TS errors: ${JSON.stringify([...result.tsErrors])}`);
    const entry = result.results.get("scaled.ts");
    assert.ok(entry?.program, `expected a compiled program: ${JSON.stringify(entry?.diagnostics)}`);
    registerUserTile(entry.program, services);
    const metadata = buildUserTileMetadata(entry.program, (name) => services.runtime.types.resolveByName(name));
    assert.ok(metadata);
    const scaled = metadata.actionTile;

    const num = (value: number) => new BrainTileLiteralDef(CoreTypeIds.Number, value, {}, services);
    const op = (id: string) => {
      const tile = services.edit.tiles.get(mkOperatorTileId(id));
      assert.ok(tile, `expected operator tile ${id}`);
      return tile;
    };
    const numVar = (name: string) =>
      new BrainTileVariableDef(
        mkVariableTileId(`inline-args-${name}`),
        name,
        CoreTypeIds.Number,
        `inline-args-${name}`
      );
    const passed = numVar("passed");
    const failed = numVar("failed");

    const brainDef = new BrainDef(services);
    const pageResult = brainDef.appendNewPage();
    assert.ok(pageResult.success);
    const page = pageResult.value!.page;
    // WHEN scaled 3 > 25 DO passed = 1 + scaled 3
    const first = page.children().get(0) as BrainRuleDef;
    for (const tile of [scaled, num(3), op(CoreOpId.GreaterThan), num(25)]) {
      __test__appendTile(first.when(), tile as never);
    }
    for (const tile of [passed, op(CoreOpId.Assign), num(1), op(CoreOpId.Add), scaled, num(3)]) {
      __test__appendTile(first.do(), tile as never);
    }
    // WHEN scaled 2 > 25 DO failed = 1
    const second = page.appendNewRule();
    for (const tile of [scaled, num(2), op(CoreOpId.GreaterThan), num(25)]) {
      __test__appendTile(second.when(), tile as never);
    }
    for (const tile of [failed, op(CoreOpId.Assign), num(1)]) {
      __test__appendTile(second.do(), tile as never);
    }

    const brain = brainDef.compile();
    brain.initialize();
    brain.startup();
    brain.think(16);
    const read = (name: string) => {
      const value = brain.getVariable(name);
      return value === undefined ? undefined : extractNumberValue(value);
    };
    assert.equal(read("passed"), 31, "scaled 3 is 30, which passes the comparison and adds to 1");
    assert.equal(read("failed"), 0, "scaled 2 is 20, which fails the comparison, so the variable keeps its initial 0");
  });

  test("an optional modifier and an optional named parameter reach args as an operand and nested in the call's own parameter value", () => {
    const source = `
import { Sensor, modifier, optional, param, type Context } from "wendoo";

export default Sensor({
  id: "snshift",
  name: "shift",
  args: [
    optional(modifier("double", { label: "double" })),
    optional(param("offset", { type: "number" })),
  ],
  onExecute(ctx: Context, args: { double: number | undefined; offset: number | undefined }): number {
    const base = args.double ? 20 : 10;
    return base + (args.offset ?? 0);
  },
});
`;
    const { services, result } = compileOne("shift.ts", source);
    assert.equal(result.tsErrors.size, 0, `TS errors: ${JSON.stringify([...result.tsErrors])}`);
    const entry = result.results.get("shift.ts");
    assert.ok(entry?.program, `expected a compiled program: ${JSON.stringify(entry?.diagnostics)}`);
    registerUserTile(entry.program, services);
    const metadata = buildUserTileMetadata(entry.program, (name) => services.runtime.types.resolveByName(name));
    assert.ok(metadata);
    const shift = metadata.actionTile;
    const double = metadata.modifierTiles[0];
    const offset = metadata.parameterTiles[0];
    assert.ok(double && offset, "expected the modifier tile and the parameter tile");

    const num = (value: number) => new BrainTileLiteralDef(CoreTypeIds.Number, value, {}, services);
    const op = (id: string) => {
      const tile = services.edit.tiles.get(mkOperatorTileId(id));
      assert.ok(tile, `expected operator tile ${id}`);
      return tile;
    };
    const numVar = (name: string) =>
      new BrainTileVariableDef(
        mkVariableTileId(`inline-shift-${name}`),
        name,
        CoreTypeIds.Number,
        `inline-shift-${name}`
      );
    const nested = numVar("nested");
    const product = numVar("product");

    const brainDef = new BrainDef(services);
    const pageResult = brainDef.appendNewPage();
    assert.ok(pageResult.success);
    const page = pageResult.value!.page;
    // DO nested = 1 + shift double offset shift offset 3
    const first = page.children().get(0) as BrainRuleDef;
    for (const tile of [
      nested,
      op(CoreOpId.Assign),
      num(1),
      op(CoreOpId.Add),
      shift,
      double,
      offset,
      shift,
      offset,
      num(3),
    ]) {
      __test__appendTile(first.do(), tile as never);
    }
    // DO product = shift double * 2
    const second = page.appendNewRule();
    for (const tile of [product, op(CoreOpId.Assign), shift, double, op(CoreOpId.Multiply), num(2)]) {
      __test__appendTile(second.do(), tile as never);
    }

    const brain = brainDef.compile();
    brain.initialize();
    brain.startup();
    brain.think(16);
    const read = (name: string) => {
      const value = brain.getVariable(name);
      return value === undefined ? undefined : extractNumberValue(value);
    };
    assert.equal(read("nested"), 34, "the inner shift offset 3 is 13, the outer shift double offset 13 is 33, plus 1");
    assert.equal(read("product"), 40, "shift double is 20, and * after the modifier takes the call's result");
  });
});

describe("removed capabilities surface", () => {
  test("capabilities: [PresenceGated] is a type error", () => {
    const source = `
import { Sensor, PresenceGated, type Context } from "wendoo";

export default Sensor({
  name: "old-surface",
  capabilities: [PresenceGated],
  onExecute(ctx: Context): number {
    return 0;
  },
});
`;
    const { result } = compileOne("old-surface.ts", source);
    assert.ok(result.tsErrors.size > 0, "the old capabilities/PresenceGated surface must be a TS error");
  });
});

describe("actuators are unaffected by the sensor-only fields", () => {
  test("headOnly on an actuator is TypeScript's error at the member", () => {
    const source = `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  name: "act-head",
  headOnly: true,
  onExecute(ctx: Context): void {},
});
`;
    const { result } = compileOne("act-head.ts", source);
    assert.deepEqual(
      (result.tsErrors.get("act-head.ts") ?? []).map((d) => d.line),
      [lineOf(source, "headOnly")],
      "headOnly is not a member of ActuatorConfig"
    );
    assert.equal(result.results.get("act-head.ts")?.program, undefined);
  });

  test("presenceGated on an actuator is a TS error", () => {
    const source = `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  name: "act-gate",
  presenceGated: true,
  onExecute(ctx: Context): void {},
});
`;
    const { result } = compileOne("act-gate.ts", source);
    assert.ok(result.tsErrors.size > 0, "presenceGated is not a member of ActuatorConfig");
  });
});

describe("SensorConfig / ActuatorConfig `consumesWhenResult`", () => {
  test("consumesWhenResult on a sensor forwards the resolved type to the tile def", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  id: "snwhen",
  name: "when reader",
  consumesWhenResult: "number",
  onExecute(ctx: Context): number {
    const result = ctx.getWhenResult();
    return typeof result === "number" ? result : 0;
  },
});
`;
    const { services, result } = compileOne("when-sensor.ts", source);
    assert.equal(result.tsErrors.size, 0, `TS errors: ${JSON.stringify([...result.tsErrors])}`);
    const entry = result.results.get("when-sensor.ts");
    assert.ok(entry?.program);
    assert.equal(entry.program.consumesWhenResult, CoreTypeIds.Number, "program carries the resolved WHEN-result type");

    const bundle = buildCompiledActionBundle(result, { resolveTypeId: resolveCoreTypeId, services });
    assert.ok(bundle);
    const sensorTile = bundle.tiles.find(
      (tile) => tile.tileId === mkSensorTileId(`${TEST_PROJECT_NAMESPACE}:user.sensor.snwhen`)
    );
    assert.ok(sensorTile);
    assert.equal(sensorTile.consumesWhenResult(), CoreTypeIds.Number, "the sensor tile declares consumesWhenResult");
  });

  test("consumesWhenResult on an actuator forwards the resolved type to the tile def", () => {
    const source = `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  id: "acwhen",
  name: "when actuator",
  consumesWhenResult: "number",
  onExecute(ctx: Context): void {
    ctx.getWhenResult();
  },
});
`;
    const { services, result } = compileOne("when-actuator.ts", source);
    assert.equal(result.tsErrors.size, 0, `TS errors: ${JSON.stringify([...result.tsErrors])}`);
    const entry = result.results.get("when-actuator.ts");
    assert.ok(entry?.program);
    assert.equal(entry.program.consumesWhenResult, CoreTypeIds.Number);

    const bundle = buildCompiledActionBundle(result, { resolveTypeId: resolveCoreTypeId, services });
    assert.ok(bundle);
    const actuatorTile = bundle.tiles.find(
      (tile) => tile.tileId === mkActuatorTileId(`${TEST_PROJECT_NAMESPACE}:user.actuator.acwhen`)
    );
    assert.ok(actuatorTile);
    assert.equal(actuatorTile.consumesWhenResult(), CoreTypeIds.Number);
  });

  test("consumesWhenResult named by a TypeRef token resolves and forwards", () => {
    const source = `
import { NumberType, Sensor, type Context } from "wendoo";

export default Sensor({
  id: "snwhenref",
  name: "when ref reader",
  consumesWhenResult: NumberType,
  onExecute(ctx: Context): number {
    const result = ctx.getWhenResult();
    return typeof result === "number" ? result : 0;
  },
});
`;
    const { services, result } = compileOne("when-ref.ts", source);
    assert.equal(result.tsErrors.size, 0, `TS errors: ${JSON.stringify([...result.tsErrors])}`);
    const entry = result.results.get("when-ref.ts");
    assert.ok(entry?.program);
    assert.equal(entry.program.consumesWhenResult, CoreTypeIds.Number, "the TypeRef token resolves to its TypeId");

    const bundle = buildCompiledActionBundle(result, { resolveTypeId: resolveCoreTypeId, services });
    assert.ok(bundle);
    const sensorTile = bundle.tiles.find(
      (tile) => tile.tileId === mkSensorTileId(`${TEST_PROJECT_NAMESPACE}:user.sensor.snwhenref`)
    );
    assert.ok(sensorTile);
    assert.equal(sensorTile.consumesWhenResult(), CoreTypeIds.Number);
  });

  test("a tile without consumesWhenResult reports no declared consumption", () => {
    const { services, result } = compileOne("plain.ts", PLAIN_NUMBER_SENSOR);
    assert.equal(result.tsErrors.size, 0);
    const bundle = buildCompiledActionBundle(result, { resolveTypeId: resolveCoreTypeId, services });
    assert.ok(bundle);
    const sensorTile = bundle.tiles.find(
      (tile) => tile.tileId === mkSensorTileId(`${TEST_PROJECT_NAMESPACE}:user.sensor.snplain`)
    );
    assert.ok(sensorTile);
    assert.equal(sensorTile.consumesWhenResult(), undefined);
  });

  test("a sensor whose consumesWhenResult resolves to the top type is rejected", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  id: "snwhenany",
  name: "when any reader",
  consumesWhenResult: "any",
  onExecute(ctx: Context): number {
    const result = ctx.getWhenResult();
    return typeof result === "number" ? result : 0;
  },
});
`;
    const { result } = compileOne("when-any-sensor.ts", source);
    assert.equal(result.tsErrors.size, 0, `TS errors: ${JSON.stringify([...result.tsErrors])}`);
    const entry = result.results.get("when-any-sensor.ts");
    assert.ok(entry, "expected a compile entry");
    const error = entry.diagnostics.find((d) => d.code === CompileDiagCode.ConsumesWhenResultIsAny);
    assert.ok(error, "expected the ConsumesWhenResultIsAny error");
    assert.equal(error.severity, "error");
    assert.equal(entry.program, undefined, "an unofferrable tile is a compile failure, not a forwarded declaration");
  });

  test("an actuator whose consumesWhenResult resolves to the top type is rejected", () => {
    const source = `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  id: "acwhenany",
  name: "when any actuator",
  consumesWhenResult: "any",
  onExecute(ctx: Context): void {
    ctx.getWhenResult();
  },
});
`;
    const { result } = compileOne("when-any-actuator.ts", source);
    assert.equal(result.tsErrors.size, 0, `TS errors: ${JSON.stringify([...result.tsErrors])}`);
    const entry = result.results.get("when-any-actuator.ts");
    assert.ok(entry, "expected a compile entry");
    const error = entry.diagnostics.find((d) => d.code === CompileDiagCode.ConsumesWhenResultIsAny);
    assert.ok(error, "the actuator path rejects the top type too");
    assert.equal(error.severity, "error");
    assert.equal(entry.program, undefined, "an unofferrable tile is a compile failure, not a forwarded declaration");
  });

  test("a concrete consumesWhenResult TypeRef token resolves and is not mistaken for the top type", () => {
    const source = `
import { BufferType, Sensor, type Context } from "wendoo";

export default Sensor({
  id: "snwhenbuf",
  name: "when buffer reader",
  consumesWhenResult: BufferType,
  onExecute(ctx: Context): number {
    return 0;
  },
});
`;
    const { result } = compileOne("when-buffer-sensor.ts", source);
    assert.equal(result.tsErrors.size, 0, `TS errors: ${JSON.stringify([...result.tsErrors])}`);
    const entry = result.results.get("when-buffer-sensor.ts");
    assert.ok(entry?.program, "a concrete type compiles clean");
    assert.equal(entry.program.consumesWhenResult, CoreTypeIds.Buffer, "the concrete type is forwarded");
    assert.ok(
      !entry.diagnostics.some((d) => d.code === CompileDiagCode.ConsumesWhenResultIsAny),
      "a concrete type must not trip the top-type check"
    );
  });

  test("a concrete required type with no producer in scope still compiles clean", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  id: "snwhennp",
  name: "when no producer reader",
  consumesWhenResult: "number",
  onExecute(ctx: Context): number {
    return 0;
  },
});
`;
    const { result } = compileOne("when-no-producer.ts", source);
    assert.equal(result.tsErrors.size, 0, `TS errors: ${JSON.stringify([...result.tsErrors])}`);
    const entry = result.results.get("when-no-producer.ts");
    assert.ok(
      entry?.program,
      "a concrete no-producer-yet consumer must compile -- the producer gate is not a compile error"
    );
    assert.equal(entry.program.consumesWhenResult, CoreTypeIds.Number);
    assert.ok(
      !entry.diagnostics.some((d) => d.code === CompileDiagCode.ConsumesWhenResultIsAny),
      "no producer in scope is not the top-type category error"
    );
  });
});
