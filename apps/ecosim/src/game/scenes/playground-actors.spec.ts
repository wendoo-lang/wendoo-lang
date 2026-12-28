/**
 * A creature is two objects on the screen: the Matter sprite, which turns and
 * draws the eyes, and an image of the body, which stays upright so that its
 * shade is always at the bottom. On every refresh the two stand in one place,
 * and they come and go together.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import type { Actor, Archetype } from "@/brain/actor";
import { ARCHETYPES } from "@/brain/archetypes";
import { type HeadlessGame, startHeadlessGame } from "../test-only-headless-game";

/** Clear space around the circle on a creature's textures, in units of its radius. */
const TEXTURE_MARGIN = 1;

const KINDS: readonly Archetype[] = ["carnivore", "herbivore", "plant"];

const assertClose = (actual: number, expected: number, message: string) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${message}: ${actual} is not ${expected}`);

describe("a creature on the screen", () => {
  let game: HeadlessGame;

  beforeEach(async () => {
    game = await startHeadlessGame({ brains: () => ({}), counts: { carnivore: 1, herbivore: 1, plant: 1 } });
    while (KINDS.some((kind) => !creature(kind))) game.refresh(60, 1);
  });

  afterEach(() => game.destroy());

  const creature = (kind: Archetype): Actor | undefined => game.engine().getActorsByArchetype(kind)[0];

  const drawn = () => game.scene.children.list;

  /** The body images on the screen. Nothing else in the scene is an image. */
  const bodyImages = () => drawn().filter(({ type }) => type === "Image") as Phaser.GameObjects.Image[];

  /** The object drawn right before the sprite, which is to be its body. */
  function bodyUnder({ sprite }: Actor): Phaser.GameObjects.Image {
    const under = drawn()[drawn().indexOf(sprite) - 1] as Phaser.GameObjects.Image;
    assert.ok(bodyImages().includes(under), "a body image lies right under the eyes");
    return under;
  }

  function assertTogether(actor: Actor): void {
    const image = bodyUnder(actor);
    assert.deepEqual([image.x, image.y], [actor.sprite.x, actor.sprite.y], actor.archetype);
    assert.equal(image.rotation, 0, actor.archetype);
  }

  test("is drawn at the size and place of its physics body, from the refresh it appears on", () => {
    for (const kind of KINDS) {
      const actor = creature(kind)!;
      const { radius, scale, mass } = ARCHETYPES[kind].physics;
      const body = actor.sprite.body as MatterJS.BodyType;
      assert.equal(body.circleRadius, radius * scale, kind);
      // Matter keeps the density of a body it scales, so the mass follows the area.
      assertClose(body.mass, mass * scale ** 2, kind);
      for (const part of [actor.sprite, bodyUnder(actor)]) {
        assertClose(part.displayWidth, 2 * (radius + TEXTURE_MARGIN) * scale, kind);
        assert.deepEqual([part.originX, part.originY], [0.5, 0.5], kind);
      }
      assertTogether(actor);
    }
  });

  test("keeps its body upright and under its eyes as it moves, turns and is put elsewhere", () => {
    const { sprite } = creature("herbivore")!;
    sprite.setPosition(300, 300).setVelocity(3, 2).setAngularVelocity(0.2);
    game.refresh(60, 1);
    assertTogether(creature("herbivore")!);

    const { x, rotation } = sprite;
    game.refresh(60, 5);
    assert.notEqual(sprite.x, x);
    assert.notEqual(sprite.rotation, rotation);
    assertTogether(creature("herbivore")!);

    game.scene.setPaused(true);
    sprite.setPosition(600, 200);
    game.refresh(60, 1);
    assertTogether(creature("herbivore")!);
  });

  test("takes its body with it when it dies", () => {
    const actor = creature("carnivore")!;
    const image = bodyUnder(actor);
    actor.energy = 0;
    while (creature("carnivore") === actor) game.refresh(60, 1);

    assert.ok(!drawn().includes(image));
    assert.equal(bodyImages().length, 2);
  });

  test("keeps its body while its world waits to be replaced, and both go when the scene restarts", () => {
    const actors = KINDS.map((kind) => creature(kind)!);
    actors[0]!.sprite.setVelocity(3, 2);
    game.engine().shutdown();
    game.refresh(60, 3);
    for (const actor of actors) assertTogether(actor);

    game.scene.scene.restart();
    game.refresh(60, 1);
    assert.deepEqual(bodyImages(), []);
  });
});
