/**
 * When a creature thinks, and what it does between two thinks. A brain thinks
 * 10 times in a second of simulation time, whatever the time scale: each
 * creature has turns 100 ms apart, offset by its id, and thinks in the first
 * engine tick at or after one. It keeps to the course it set until its next
 * think, and finds there what happened since the last.
 */

import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import type { Vector2 } from "@wendoo/core/app";
import type { BrainPageDef } from "@wendoo/core/brain/model";
import { BrainDef } from "@wendoo/core/brain/model";
import { mkNumberValue, mkSensorTileId, NIL_VALUE } from "@wendoo/core/runtime";
import { EcosimHostActions } from "./abi-ids";
import type { Actor } from "./actor";
import type { Engine } from "./engine";
import type { Steering } from "./movement";
import { endStages, type SoundRule, soundTile, stageSounds, word } from "./test-only-sound-stage";

// Loading the stage first makes `phaser`, which the engine's modules import, load in Node.
const { ARCHETYPES } = await import("./archetypes");
const { findSound } = await import("./sounds");
const { extractSoundName, mkSoundValue } = await import("./type-system");
const { Mover, steerAvoid, steerForward, steerWander, turnToAngle } = await import("./movement");

/** One engine tick at time scale 1, in ms. */
const TICK = 1000 / 60;

afterEach(endStages);

/** Note the engine tick of each think of `actor` from here on, and the time its brain is given. */
function watchThinks(engine: Engine, actor: Actor): { readonly ticks: number[]; readonly times: number[] } {
  const ticks: number[] = [];
  const times: number[] = [];
  const think = actor.brain.think.bind(actor.brain);
  actor.brain.think = (time) => {
    ticks.push(engine.tickCount);
    times.push(time);
    think(time);
  };
  return { ticks, times };
}

/** Stage `count` plants that do nothing, in one row. */
async function plants(count: number) {
  return stageSounds({
    creatures: Array.from({ length: count }, (_, index) => ["plant", 40 + 60 * index, 400] as const),
  });
}

/** Stage one herbivore that runs `rules`, beside a plant that does nothing. */
async function herbivoreWith(...rules: SoundRule[]) {
  const stage = await stageSounds({
    creatures: [
      ["herbivore", 500, 400],
      ["plant", 600, 400],
    ],
    rules: { herbivore: rules },
  });
  const [herbivore, plant] = stage.creatures;
  // The first tick holds the thinks owed since the brains were put in, so what follows starts from a think of each.
  stage.think();
  return { ...stage, herbivore: herbivore!, plant: plant! };
}

/** Run single ticks until `actor` has just thought. */
function untilThink(stage: { engine: Engine; tick(): void }, actor: Actor): void {
  do stage.tick();
  while (actor.lastThinkTick !== stage.engine.tickCount);
}

describe("the rate of thinking", () => {
  // Ten seconds of simulation time each.
  for (const [timeScale, ticks] of [
    [1, 600],
    [2, 300],
    [0.5, 1200],
    [0.7, 857],
  ] as const) {
    test(`is 10 times in a second of simulation time at time scale ${timeScale}`, async () => {
      const { engine, creatures } = await plants(6);
      const watched = creatures.map((creature) => watchThinks(engine, creature));
      for (let i = 0; i < ticks; i++) engine.tick(0, TICK * timeScale);

      for (const { ticks: thinks, times } of watched) {
        assert.ok(Math.abs(thinks.length - 100) <= 1, `${thinks.length} thinks`);
        const steps = times.slice(1).map((time, index) => time - times[index]!);
        assert.deepEqual([...new Set(steps.slice(1))], [100], "the brain's clock goes 100 ms from one to the next");
      }
    });
  }

  test("is one think in a tick longer than the time between two", async () => {
    const { engine, creatures } = await plants(1);
    const { ticks } = watchThinks(engine, creatures[0]!);
    for (let i = 0; i < 5; i++) engine.tick(0, 350);
    assert.equal(ticks.length, 5);
  });

  test("is none in a tick that covers no time, as at time scale 0", async () => {
    const { engine, creatures } = await plants(2);
    const newborn = engine.spawn("plant")!;
    const watched = [...creatures, newborn].map((creature) => watchThinks(engine, creature));
    for (let i = 0; i < 60; i++) engine.tick(0, 0);
    assert.deepEqual(
      watched.map(({ ticks }) => ticks.length),
      [0, 0, 0]
    );
  });
});

describe("the turns to think", () => {
  test("are spread over the ticks, so that none carries much more than its part of them", async () => {
    const { engine, tick, creatures } = await plants(12);
    tick(60);
    const perTick = new Map<number, number>();
    const watched = creatures.map((creature) => watchThinks(engine, creature));
    tick(60);
    for (const at of watched.flatMap(({ ticks }) => ticks)) perTick.set(at, (perTick.get(at) ?? 0) + 1);
    // Twelve creatures over six ticks are two in each.
    assert.equal(perTick.size, 60, "a creature thinks in every tick");
    assert.ok(Math.max(...perTick.values()) <= 3, `${Math.max(...perTick.values())} in one tick`);
  });

  test("begin with the first tick after the creature is spawned", async () => {
    const { engine, tick } = await plants(1);
    const newborns = Array.from({ length: 6 }, () => engine.spawn("plant")!);
    const watched = newborns.map((newborn) => watchThinks(engine, newborn));
    tick();
    assert.deepEqual(
      watched.map(({ ticks }) => ticks),
      newborns.map(() => [engine.tickCount])
    );
  });

  test("pass a creature by while it is dragged, and come again after", async () => {
    const { engine, tick, creatures } = await plants(1);
    const [creature] = creatures;
    tick(6);
    const { ticks } = watchThinks(engine, creature!);
    creature!.isBeingDragged = true;
    tick(60);
    assert.deepEqual(ticks, []);
    creature!.isBeingDragged = false;
    tick(60);
    assert.ok(Math.abs(ticks.length - 10) <= 1, `${ticks.length} thinks`);
  });

  test("have a changed brain run from the next one", async () => {
    const stage = await herbivoreWith();
    const { engine, tick, herbivore } = stage;
    untilThink(stage, herbivore);
    const at = engine.tickCount;
    herbivore.replaceBrain();
    const { ticks } = watchThinks(engine, herbivore);
    tick(12);
    assert.equal(ticks[0], at + 6);
  });
});

describe("the course of a creature", () => {
  /** The steering the mover of `actor` is given in each tick from here on. */
  const watchSteering = (actor: Actor): Steering[][] => {
    const given: Steering[][] = [];
    const step = actor.mover.step.bind(actor.mover);
    actor.mover.step = (sprite, dtSec, contributions) => {
      given.push([...contributions]);
      return step(sprite, dtSec, contributions);
    };
    return given;
  };

  for (const [title, stop] of [
    ["does not renew it", ({ brain }: Actor) => brain.setVariable("sound", NIL_VALUE)],
    ["finds the brain stopped", ({ brain }: Actor) => brain.shutdown()],
  ] as const) {
    test(`is held between two thinks, and ends at the one that ${title}`, async () => {
      const stage = await herbivoreWith({ when: ["$sound"], do: [word.move] });
      const { herbivore, tick } = stage;
      herbivore.brain.setVariable("sound", mkSoundValue("happy"));
      untilThink(stage, herbivore);
      const intent = herbivore.lastIntent;
      assert.ok(intent && intent.throttle > 0);

      stop(herbivore);
      const given = watchSteering(herbivore);
      tick(5);
      assert.equal(herbivore.lastIntent, intent, "the arrow of the debug drawing stands");
      tick();
      assert.deepEqual(
        given.map((contributions) => contributions.length),
        [1, 1, 1, 1, 1, 0]
      );
      assert.equal(herbivore.lastIntent, undefined);
    });
  }

  // The body turns on between two thinks, so a turn held as it was would swing past what the course aims at.
  test("that aims somewhere turns the body as steering anew in every tick does", async () => {
    const { herbivore } = await herbivoreWith();
    const place = { X: 550, Y: 400 } as Vector2;
    for (const steer of [
      () => turnToAngle(herbivore, 0, 0.5, 2.5),
      () => steerAvoid(herbivore, place, 0.5, 2.5),
      () => steerWander(herbivore, place, herbivore.engine.barriers, 0.5, 2.5),
    ]) {
      const headings = (ticksHeld: number): number[] => {
        const mover = new Mover(ARCHETYPES.herbivore.mover);
        herbivore.sprite.setRotation(1.5);
        let course: Steering[] = [];
        return Array.from({ length: 60 }, (_, tick) => {
          if (tick % ticksHeld === 0) course = [steer()];
          mover.step(herbivore.sprite, TICK / 1000, course);
          return herbivore.sprite.rotation;
        });
      };
      const anew = headings(1);
      headings(6).forEach((heading, tick) => {
        assert.ok(Math.abs(heading - anew[tick]!) < 1e-9, `${heading} for ${anew[tick]} in tick ${tick}`);
      });
    }
  });

  test("costs the energy of steering anew in every tick", async () => {
    const { herbivore, tick } = await herbivoreWith({ do: [word.move] });
    const { mover: cfg, energy } = ARCHETYPES.herbivore;
    herbivore.mover = new Mover(cfg);
    herbivore.energy = 80;
    tick(60);

    // The same second for a body of its own, steered in each tick.
    const anew = new Mover(cfg);
    let spent = energy.decayRate;
    for (let i = 0; i < 60; i++) {
      const force = anew.step(herbivore.sprite, TICK / 1000, [steerForward(herbivore, 0.5)]);
      spent += (force * energy.movementCostPerForce * TICK) / 1000;
    }
    assert.ok(spent > energy.decayRate + 1);
    assert.ok(Math.abs(80 - herbivore.energy - spent) < 1e-9, `${80 - herbivore.energy} for ${spent}`);
  });
});

describe("what happens between two thinks", () => {
  /** Whether each rule fired at every think of `actor` from here on. */
  const watchRules = (actor: Actor): boolean[] => {
    const fired: boolean[] = [];
    actor.brain.events().on("rule_when_evaluated", (rule) => fired.push(rule.fired));
    return fired;
  };

  test("a touch is there for `bump` at the next think, and only there", async () => {
    const stage = await herbivoreWith({ when: [mkSensorTileId(EcosimHostActions.Bump.key)] });
    const { engine, tick, herbivore, plant } = stage;
    untilThink(stage, herbivore);
    const fired = watchRules(herbivore);
    tick(2);
    engine.handleActorCollision(herbivore.actorId, plant.actorId);
    tick(10);
    assert.deepEqual(fired, [true, false]);
  });

  test("a sound cut off before the next think is heard there once, ahead of the one in its place", async () => {
    const stage = await herbivoreWith(
      { when: [word.hear, soundTile("sad")] },
      { when: [word.hear, soundTile("ouch")] },
      { when: [word.hear], do: ["$sound", word.assign, word.heardSound] }
    );
    const { engine, tick, herbivore, plant } = stage;
    untilThink(stage, herbivore);
    const fired = watchRules(herbivore);
    engine.playSound(plant, findSound("sad")!);
    tick(2);
    engine.playSound(plant, findSound("ouch")!, undefined, true);
    tick(4);
    assert.deepEqual(fired, [true, true, true]);
    assert.equal(extractSoundName(herbivore.brain.getVariable("sound")), "sad");
    tick(6);
    assert.deepEqual(fired.slice(3), [false, true, true]);
    assert.equal(extractSoundName(herbivore.brain.getVariable("sound")), "ouch");
  });

  test("a sound that has ended before the next think is heard there once", async () => {
    const stage = await herbivoreWith({ when: [word.hear] });
    const { engine, tick, herbivore, plant } = stage;
    untilThink(stage, herbivore);
    const fired = watchRules(herbivore);
    engine.playSound(plant, { ...findSound("sad")!, ms: 40 });
    tick(18);
    assert.deepEqual(fired, [true, false, false]);
  });
});

describe("the sight a think finds", () => {
  test("is of its own tick, also for a page that is entered at that think and is the first to look", async () => {
    const stage = await herbivoreWith();
    const { engine, tick, herbivore, plant } = stage;
    const { brainServices } = engine.env;
    const def = BrainDef.emptyBrainDef(brainServices, "Looks on its second page");
    def.appendNewPage();
    const [rule] = (def.pages().get(1) as BrainPageDef).children().toArray();
    rule!.when().appendTile(brainServices.edit.tiles.get(mkSensorTileId(EcosimHostActions.See.key))!);
    engine.updateBrainDef("herbivore", def);

    herbivore.sprite.setRotation(0);
    plant.sprite.setPosition(100, 400);
    untilThink(stage, herbivore);
    assert.equal(herbivore.sightQueue.length, 0, "the first page does not look");

    herbivore.brain.requestPageChange(1);
    tick(5);
    plant.sprite.setPosition(600, 400);
    const fired: boolean[] = [];
    herbivore.brain.events().on("rule_when_evaluated", (evaluated) => fired.push(evaluated.fired));
    tick();
    assert.deepEqual(fired, [true]);
  });
});

describe("what a rule does at a rate", () => {
  test("shoot fires as often in a second as its rate says, also where that is not a whole number of thinks", async () => {
    for (const rate of [2, 3, 4, 5]) {
      const { engine, tick, herbivore } = await herbivoreWith({ do: [word.shoot, word.rate, "$number"] });
      herbivore.brain.setVariable("number", mkNumberValue(rate));
      let shots = 0;
      const spawnBlip = engine.spawnBlip.bind(engine);
      engine.spawnBlip = (...args) => {
        shots++;
        return spawnBlip(...args);
      };
      for (let i = 0; i < 600; i++) {
        herbivore.energy = 100;
        tick();
      }
      assert.ok(Math.abs(shots - 10 * rate) <= 1, `${shots} shots in 10 seconds at ${rate}`);
      endStages();
    }
  });
});
