/**
 * The name a user tile goes by: the `label` of its `Sensor`/`Actuator` config,
 * else its `name`, carried onto the registered tile def's `metadata.label` and
 * read by core's `tileLabel`; an output tile goes by its own name. Pins that a
 * recompile carries an edited label onto the live registered tile, that a warm
 * project compiles a label as a fresh one does, and that a config member the
 * config types do not declare -- `language` among them -- is TypeScript's own
 * error where it is written in the config, and is blocked by the descriptor's
 * own diagnostic where it arrives through a spread.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { coreModule, createWendooEnvironment } from "@wendoo/core";
import type { IBrainTileDef, ITileCatalog } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { tileLabel } from "@wendoo/core/brain/tiles";
import { createDefaultLocalizer } from "@wendoo/core/localization";
import { CoreTypeIds, mkActuatorTileId, mkSensorTileId } from "@wendoo/core/runtime";
import { UserTileProject } from "../compiler/compile.js";
import { DescriptorDiagCode } from "../compiler/diag-codes.js";
import { TEST_PROJECT_NAMESPACE } from "../testing/index.js";
import { buildCompiledActionBundle } from "./action-bundle.js";

// -- sources -----------------------------------------------------------------

/** A sensor authoring a label beside its name. */
const LABELED_SENSOR = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  id: "snsight",
  name: "sight",
  label: "spots",
  onExecute(ctx: Context): boolean {
    return true;
  },
});
`;

/** The same sensor authoring no label. */
const UNLABELED_SENSOR = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  id: "snsight",
  name: "sight",
  onExecute(ctx: Context): boolean {
    return true;
  },
});
`;

/** The same sensor under a different label. */
const RELABELED_SENSOR = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  id: "snsight",
  name: "sight",
  label: "glimpses",
  onExecute(ctx: Context): boolean {
    return true;
  },
});
`;

/** An actuator authoring a label beside its name. */
const LABELED_ACTUATOR = `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  id: "acleap",
  name: "leap",
  label: "jumps",
  onExecute(ctx: Context): void {},
});
`;

/** A sensor declaring an output, which surfaces as an output tile of its own. */
const OUTPUT_SENSOR = `
import { param, Sensor, setOutput, type Context } from "wendoo";

export default Sensor({
  id: "snscan",
  name: "scan",
  label: "spot",
  args: [param("range", { type: "number" })],
  outputs: [{ name: "distance", type: "number" }],
  onExecute(ctx: Context, args: { range: number | undefined }): boolean {
    setOutput(ctx, "distance", args.range!);
    return true;
  },
});
`;

// -- harness -----------------------------------------------------------------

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

/** Compile `sources` through one project and return the bundle's tiles by tile id. */
function compileTiles(sources: Record<string, string>): Map<string, IBrainTileDef> {
  const services = __test__createBrainServices();
  const project = new UserTileProject({ projectNamespace: TEST_PROJECT_NAMESPACE, services });
  project.setFiles(new Map(Object.entries(sources)));
  const result = project.compileAll();
  assert.equal(result.tsErrors.size, 0, `TS errors: ${JSON.stringify([...result.tsErrors])}`);
  const bundle = buildCompiledActionBundle(result, { resolveTypeId: resolveCoreTypeId, services });
  assert.ok(bundle, "expected a compiled bundle");
  const tiles = new Map<string, IBrainTileDef>();
  for (const tile of bundle.tiles) {
    tiles.set(tile.tileId, tile);
  }
  return tiles;
}

function sensorTileId(actionId: string): string {
  return mkSensorTileId(`${TEST_PROJECT_NAMESPACE}:user.sensor.${actionId}`);
}

function actuatorTileId(actionId: string): string {
  return mkActuatorTileId(`${TEST_PROJECT_NAMESPACE}:user.actuator.${actionId}`);
}

function requireTile(tiles: Map<string, IBrainTileDef>, tileId: string): IBrainTileDef {
  const tile = tiles.get(tileId);
  assert.ok(tile, `expected tile ${tileId} in the bundle`);
  return tile;
}

/** Read the tile registered under `tileId` from an environment's live catalog chain. */
function registeredTile(catalogs: Iterable<ITileCatalog>, tileId: string): IBrainTileDef | undefined {
  for (const catalog of catalogs) {
    const found = catalog.get(tileId);
    if (found) return found;
  }
  return undefined;
}

const localizer = createDefaultLocalizer();

// -- the name a tile goes by -------------------------------------------------

describe("a user tile's name", () => {
  test("a sensor goes by its label", () => {
    const tile = requireTile(compileTiles({ "sight.ts": LABELED_SENSOR }), sensorTileId("snsight"));
    assert.equal(tile.metadata?.label, "spots");
    assert.equal(tileLabel(tile, localizer), "spots");
  });

  test("an actuator goes by its label", () => {
    const tile = requireTile(compileTiles({ "leap.ts": LABELED_ACTUATOR }), actuatorTileId("acleap"));
    assert.equal(tileLabel(tile, localizer), "jumps");
  });

  test("a tile authoring no label goes by its name", () => {
    const tile = requireTile(compileTiles({ "sight.ts": UNLABELED_SENSOR }), sensorTileId("snsight"));
    assert.equal(tileLabel(tile, localizer), "sight");
  });

  test("an output tile goes by its own name, whatever its sensor's label", () => {
    const tiles = compileTiles({ "scan.ts": OUTPUT_SENSOR });
    const sensor = requireTile(tiles, sensorTileId("snscan"));
    const outputTile = [...tiles.values()].find((tile) => tile.kind === "output");
    assert.ok(outputTile, "expected the sensor's output value-tile in the bundle");
    assert.equal(tileLabel(sensor, localizer), "spot");
    assert.equal(tileLabel(outputTile, localizer), "distance");
  });
});

// -- reconcile and compile-history independence ------------------------------

describe("recompiling a tile's label", () => {
  test("adding, changing and removing the label each reach the live registered tile", () => {
    const env = createWendooEnvironment({ modules: [coreModule()] });
    const project = new UserTileProject({ projectNamespace: TEST_PROJECT_NAMESPACE, services: env.brainServices });

    const applyCompile = (): void => {
      const result = project.compileAll();
      assert.equal(result.tsErrors.size, 0, `TS errors: ${JSON.stringify([...result.tsErrors])}`);
      const bundle = buildCompiledActionBundle(result, { services: env.brainServices });
      assert.ok(bundle);
      env.replaceActionBundle(bundle);
    };
    const liveName = (): string => {
      const tile = registeredTile(env.tileCatalogs(), sensorTileId("snsight"));
      assert.ok(tile, "the sensor tile is registered");
      return tileLabel(tile, localizer);
    };

    project.setFiles(new Map([["sight.ts", UNLABELED_SENSOR]]));
    applyCompile();
    assert.equal(liveName(), "sight", "the unlabeled tile goes by its name");

    project.updateFile("sight.ts", LABELED_SENSOR);
    applyCompile();
    assert.equal(liveName(), "spots", "the added label reaches the registered tile");

    project.updateFile("sight.ts", RELABELED_SENSOR);
    applyCompile();
    assert.equal(liveName(), "glimpses", "the changed label reaches the registered tile");

    project.updateFile("sight.ts", UNLABELED_SENSOR);
    applyCompile();
    assert.equal(liveName(), "sight", "removing the label returns the tile to its name");
  });
});

describe("compile-history independence", () => {
  test("a warm project compiles the label identically to a fresh one", () => {
    const services = __test__createBrainServices();
    const warm = new UserTileProject({ projectNamespace: TEST_PROJECT_NAMESPACE, services });

    warm.setFiles(new Map([["other.ts", RELABELED_SENSOR]]));
    warm.compileAll();
    warm.deletePath("other.ts");
    warm.updateFile("sight.ts", LABELED_SENSOR);
    const warmResult = warm.compileAll();
    const warmBundle = buildCompiledActionBundle(warmResult, { resolveTypeId: resolveCoreTypeId, services });
    assert.ok(warmBundle);
    const warmTile = warmBundle.tiles.find((tile) => tile.tileId === sensorTileId("snsight"));
    assert.ok(warmTile);

    const freshTile = requireTile(compileTiles({ "sight.ts": LABELED_SENSOR }), sensorTileId("snsight"));

    assert.deepEqual(warmTile.metadata, freshTile.metadata);
    assert.equal(tileLabel(warmTile, localizer), tileLabel(freshTile, localizer));
  });
});

// -- an undeclared config member ---------------------------------------------

/**
 * The TypeScript errors compiling `source` alone reports, and the 1-based line
 * of the first line of `source` holding `marker`.
 */
function compileWithErrors(fileName: string, source: string, marker: string) {
  const services = __test__createBrainServices();
  const project = new UserTileProject({ projectNamespace: TEST_PROJECT_NAMESPACE, services });
  project.setFiles(new Map([[fileName, source]]));
  const result = project.compileAll();
  const markerLine = source.split("\n").findIndex((line) => line.includes(marker)) + 1;
  assert.ok(markerLine > 0, `the source holds ${marker}`);
  return { result, tsErrors: [...result.tsErrors.values()].flat(), markerLine };
}

describe("a config member the config types do not declare", () => {
  const cases: readonly { title: string; source: string }[] = [
    {
      title: "a `language` member of a Sensor config",
      source: `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "worded",
  language: { form: "see" },
  onExecute(ctx: Context): boolean {
    return true;
  },
});
`,
    },
    {
      title: "a `language` member of an Actuator config",
      source: `
import { Actuator, type Context } from "wendoo";

export default Actuator({
  name: "worded",
  language: { form: "jump" },
  onExecute(ctx: Context): void {},
});
`,
    },
    {
      title: "a `language` member written as shorthand",
      source: `
import { Sensor, type Context } from "wendoo";

const language = { form: "see" };

export default Sensor({
  name: "worded",
  language,
  onExecute(ctx: Context): boolean {
    return true;
  },
});
`,
    },
  ];

  for (const { title, source } of cases) {
    test(`${title} is a TypeScript error at the member`, () => {
      const { result, tsErrors, markerLine } = compileWithErrors("worded.ts", source, "  language");
      assert.ok(tsErrors.length > 0, "the config types reject the member");
      assert.ok(
        tsErrors.some((diag) => diag.line === markerLine),
        `a TypeScript error stands on line ${markerLine}: ${JSON.stringify(tsErrors)}`
      );
      assert.equal(result.results.get("worded.ts")?.program, undefined, "the file compiles no program");
    });
  }

  test("a `language` member reaching the config through a spread is blocked by the spread's own diagnostic", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

const base = { language: { form: "see" } };

export default Sensor({
  ...base,
  name: "worded",
  onExecute(ctx: Context): boolean {
    return true;
  },
});
`;
    const { result } = compileWithErrors("worded.ts", source, "...base");
    const entry = result.results.get("worded.ts");
    assert.ok(entry);
    assert.ok(
      entry.diagnostics.some((d) => d.code === DescriptorDiagCode.ConfigMemberNotInline),
      `expected ConfigMemberNotInline, got ${JSON.stringify(entry.diagnostics)}`
    );
    assert.equal(entry.program, undefined, "the file compiles no program");
  });
});
