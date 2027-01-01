import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  type BrainDef,
  coreModule,
  createWendooEnvironment,
  encodePersistedBrainJson,
  type WendooEnvironment,
} from "@wendoo/core/app";
import { compileTiles } from "./compile-tiles";
import { BUTTON_TILE_ID, type Lamp, lampModule, starterBrain } from "./lamp";

const PROJECT_ID = "spec-project";

const coreDeclarations = readFileSync(fileURLToPath(import.meta.resolve("@wendoo/core/lib/wendoo.core.d.ts")), "utf8");

function createEnvironment(): WendooEnvironment {
  return createWendooEnvironment({ modules: [coreModule(), lampModule()] });
}

/** Starts `brainDef` against a new lamp. `tick` clears the lamp, runs one think and returns whether it is lit. */
function run(environment: WendooEnvironment, brainDef: BrainDef) {
  const lamp: Lamp = { isButtonPressed: false, isLit: false };
  const brain = environment.createBrain(brainDef, { context: lamp });
  brain.startup();
  let now = 0;
  return {
    lamp,
    brain,
    tick(): boolean {
      lamp.isLit = false;
      now += 16;
      brain.think(now);
      return lamp.isLit;
    },
  };
}

describe("the lamp", () => {
  it("is lit while the button is pressed", () => {
    const environment = createEnvironment();
    const { lamp, tick } = run(environment, starterBrain(environment));

    assert.equal(tick(), false);
    lamp.isButtonPressed = true;
    assert.equal(tick(), true);
    lamp.isButtonPressed = false;
    assert.equal(tick(), false);
  });

  it("runs a brain restored from its saved JSON", () => {
    const environment = createEnvironment();
    const saved = JSON.stringify(encodePersistedBrainJson(starterBrain(environment), PROJECT_ID));

    const restored = environment.deserializeBrainJsonFromPlain(JSON.parse(saved), PROJECT_ID) as BrainDef;
    const { lamp, tick } = run(environment, restored);

    lamp.isButtonPressed = true;
    assert.equal(tick(), true);
  });
});

describe("a tile written in TypeScript", () => {
  const sensor = (body: string) => `
import { Sensor } from "wendoo";

export default Sensor({
  name: "ready",
  id: "lampSpecReady001",
  onExecute(): boolean {
    return ${body};
  },
});
`;

  function compile(environment: WendooEnvironment, source: string) {
    return compileTiles({
      environment,
      projectId: PROJECT_ID,
      coreDeclarations,
      sources: new Map([["ready.ts", source]]),
    });
  }

  it("drives a brain, which takes up a recompiled version once it is rebuilt", () => {
    const environment = createEnvironment();
    compile(environment, sensor("false"));

    const [, compiledTiles] = environment.tileCatalogs();
    const ready = compiledTiles.find((tile) => tile.kind === "sensor");
    assert.ok(ready, "the compiled sensor is in the environment's second catalog");

    const brainDef = starterBrain(environment);
    const when = brainDef.pages().get(0)!.children().get(0)!.when();
    assert.equal(when.tiles().get(0)!.tileId, BUTTON_TILE_ID);
    when.replaceTileAtIndex(0, ready);

    const { brain, tick } = run(environment, brainDef);
    assert.equal(tick(), false);

    compile(environment, sensor("true"));
    assert.equal(brain.status, "invalidated");
    environment.rebuildInvalidatedBrains();
    assert.equal(brain.status, "active");
    assert.equal(tick(), true);
  });

  it("is returned with an id when its source has none", () => {
    const environment = createEnvironment();
    const source = sensor("true").replace(/^ {2}id: .*\n/m, "");

    const { projectResult } = compile(environment, source);

    assert.match(projectResult.sourceRewrites.get("ready.ts") ?? "", /id: "\w+"/);
  });

  it("reports type errors by file", () => {
    const { files } = compile(createEnvironment(), sensor('"not a boolean"'));

    assert.ok((files.get("ready.ts") ?? []).some((diagnostic) => diagnostic.severity === "error"));
  });
});
