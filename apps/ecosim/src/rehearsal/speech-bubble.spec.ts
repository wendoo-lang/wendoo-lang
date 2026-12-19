/**
 * A speech bubble closes on simulation time. `Actor.displayString` records the
 * simulation time at which the bubble closes, and the actor closes it on the
 * first of its frames that reaches that time, so the bubble keeps the
 * simulation's clock: it stays open while no frame runs and closes sooner in
 * real time when frames carry more simulation time. A call with the text
 * already showing sets a closing time from that call's own duration. These
 * tests stage a headless world whose brains are empty, raise a bubble on one
 * herbivore, and count the world's steps of 1/60 second until the bubble's
 * container is destroyed.
 */

import assert from "node:assert/strict";
import { describe, mock, test } from "node:test";
import { createRehearsalEnvironment, createSeededRng } from "@wendoo/assistant-bridge/kit";
import { BrainDef } from "@wendoo/core/brain/model";
import type { Actor } from "@/brain/actor";
import { createEcosimModule } from "@/brain/index";
import { sourceRehearsalContent } from "./source-content";
import { createRehearsalWorld, type RehearsalWorld } from "./world";

/** The app's own assets, read from the tree these specs run in. */
const CONTENT = sourceRehearsalContent();

/** Seed every run in this file stages its world from. */
const SEED = 20261219;

/** A staged world, one of its herbivores, and a count of the bubble containers the herbivore's bubbles destroyed. */
interface BubbleWorld {
  readonly world: RehearsalWorld;
  readonly speaker: Actor;
  /** Number of bubble containers destroyed so far. */
  closed(): number;
}

/** Stage a world of empty brains, step it once to populate it, and watch the first herbivore's bubbles. */
async function stageBubbleWorld(): Promise<BubbleWorld> {
  const next = createSeededRng(SEED);
  const environment = createRehearsalEnvironment({ modules: [createEcosimModule()], rng: next });
  const empty = () => BrainDef.emptyBrainDef(environment.brainServices, "Silent Brain");
  const spawned: Actor[] = [];
  const world = await createRehearsalWorld({
    environment,
    next,
    observer: { onSpawn: (actor) => spawned.push(actor) },
    shippedBrains: CONTENT.shippedBrains,
    brains: { carnivore: empty(), herbivore: empty(), plant: empty() },
  });
  world.step();
  const speaker = spawned.find((actor) => actor.archetype === "herbivore");
  assert.ok(speaker, "the world spawned an herbivore");

  let closed = 0;
  const scene = speaker.sprite.scene as unknown as { add: { container: () => Phaser.GameObjects.Container } };
  mock.method(
    scene.add,
    "container",
    () =>
      ({
        setDepth: () => undefined,
        setPosition: () => undefined,
        destroy: () => {
          closed++;
        },
      }) as unknown as Phaser.GameObjects.Container
  );
  return { world, speaker, closed: () => closed };
}

/** Step `world` `count` times. */
function steps(world: RehearsalWorld, count: number): void {
  for (let i = 0; i < count; i++) world.step();
}

describe("a speech bubble closes on simulation time", () => {
  test("a 1-second bubble stays open for 55 steps and is closed by step 65", async () => {
    const { world, speaker, closed } = await stageBubbleWorld();
    try {
      speaker.displayString("hello", 1);
      steps(world, 55);
      assert.equal(closed(), 0, "open after 55 steps of 1/60 second");
      steps(world, 10);
      assert.equal(closed(), 1, "closed after 65 steps");
    } finally {
      world.shutdown();
    }
  });

  test("the same text said again sets the closing time from its own, shorter duration", async () => {
    const { world, speaker, closed } = await stageBubbleWorld();
    try {
      speaker.displayString("hello", 5);
      steps(world, 30);
      speaker.displayString("hello", 1);
      steps(world, 55);
      assert.equal(closed(), 0, "open 55 steps after the second call");
      steps(world, 10);
      assert.equal(closed(), 1, "closed 65 steps after the second call, long before the first call's 5 seconds");
    } finally {
      world.shutdown();
    }
  });

  test("the same text said again sets the closing time from its own, longer duration", async () => {
    const { world, speaker, closed } = await stageBubbleWorld();
    try {
      speaker.displayString("hello", 1);
      steps(world, 30);
      speaker.displayString("hello", 3);
      steps(world, 170);
      assert.equal(closed(), 0, "open 170 steps after the second call, past the first call's 1 second");
      steps(world, 20);
      assert.equal(closed(), 1, "closed 190 steps after the second call");
    } finally {
      world.shutdown();
    }
  });
});
