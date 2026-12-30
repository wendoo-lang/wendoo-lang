/**
 * The `Sound` type: two sounds compare by name, and a comparison with nothing
 * is false for `equal to` and for `not equal to` alike, as core's own are. A
 * sound variable holds nothing until a brain stores a sound in it.
 */

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { mkVariableFactoryTileId } from "@wendoo/core/brain";
import { mkStringValue } from "@wendoo/core/runtime";
import { endStages, soundTile, stageSounds, word } from "./test-only-sound-stage";

// Loading the stage first makes `phaser`, which the engine's modules import, load in Node.
const { EcosimTypeIds, extractSoundName, mkSoundValue } = await import("./type-system");

const { assign, equalTo, notEqualTo } = word;

afterEach(endStages);

test("sounds are the same by name, and nothing is neither the same nor another", async () => {
  const { creatures, think } = await stageSounds({
    creatures: [["plant", 100, 100]],
    rules: {
      plant: [equalTo, notEqualTo].flatMap((op) => [
        { when: ["$s1", op, soundTile("happy")] },
        { when: [soundTile("happy"), op, "$s1"] },
      ]),
    },
  });
  const [{ brain }] = creatures as [(typeof creatures)[0]];
  let verdicts: boolean[] = [];
  brain.events().on("rule_when_evaluated", ({ fired }) => verdicts.push(fired));
  const compare = () => {
    verdicts = [];
    think();
    return verdicts;
  };

  assert.deepEqual(compare(), [false, false, false, false]);
  brain.setVariable("s1", mkSoundValue("happy"));
  assert.deepEqual(compare(), [true, true, false, false]);
  brain.setVariable("s1", mkSoundValue("sad"));
  assert.deepEqual(compare(), [false, false, true, true]);
});

test("a variable takes a sound, which reads as its name in text", async () => {
  const { creatures, engine, think } = await stageSounds({
    creatures: [["plant", 100, 100]],
    rules: { plant: [{ do: ["$s1", assign, soundTile("yum")] }, { do: ["$text", assign, "$s1"] }] },
  });
  think();
  assert.equal(extractSoundName(creatures[0]!.brain.getVariable("s1")), "yum");
  assert.deepEqual(creatures[0]!.brain.getVariable("text"), mkStringValue("yum"));
  assert.ok(engine.env.brainServices.edit.tiles.has(mkVariableFactoryTileId(EcosimTypeIds.Sound)));
});
