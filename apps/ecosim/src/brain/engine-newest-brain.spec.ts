/**
 * What a rebuild for changed TypeScript code builds: the newest def of a kind of
 * creature, though the creature had run on undisturbed as the def came, its
 * program being the same.
 */

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { Dict, List } from "@wendoo/core";
import { endStages, stageSounds } from "./test-only-sound-stage";

const sources = {
  "hum.ts": `import { Actuator, type Context } from "wendoo";
export default Actuator({
  id: "newestBrainHum01",
  name: "hum",
  onExecute(ctx: Context): void {},
});
`,
};

afterEach(endStages);

test("a creature due a rebuild takes up the newest def of its kind", async () => {
  const { engine, creatures, think } = await stageSounds({ creatures: [["herbivore", 200, 200]], sources });
  const [creature] = creatures;
  const { env } = engine;
  const hum = env
    .tileCatalogs()
    .flatMap((catalog) => catalog.getAll().toArray())
    .find(({ tileId }) => tileId.endsWith("newestBrainHum01"))!;
  const humming = engine.getBrainDef("herbivore")!.workingCopy(List.from(env.tileCatalogs()));
  humming.pages().get(0).children().get(0).do().appendTile(hum);
  engine.updateBrainDef("herbivore", humming);
  const renamed = humming.workingCopy();
  renamed.setName("Hummer");
  engine.updateBrainDef("herbivore", renamed);
  assert.ok(creature!.brainDef === humming);

  const bundle = env.appliedActionBundle()!;
  env.replaceActionBundle({ ...bundle, revision: "none", tiles: [], actions: Dict.empty() });
  assert.equal(creature!.brain.status, "invalidated");
  think();

  assert.ok(creature!.brainDef === renamed);
  assert.equal(creature!.brain.status, "invalidated", "its action is gone");
  env.replaceActionBundle(bundle);
  env.rebuildInvalidatedBrains();
  assert.equal(creature!.brain.status, "active");
});
