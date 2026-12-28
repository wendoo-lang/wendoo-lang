/**
 * Where an actor stands after its position is assigned: the nearest place
 * inside the world where its whole body fits. The body is a circle, 15 pixels
 * in radius for a herbivore and 7.5 for a plant, and the world is 1024 by 768,
 * so a herbivore's center stands from (15, 15) to (1009, 753).
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { coreModule, createWendooEnvironment, Vector2 } from "@wendoo/core/app";
import type { ExecutionContext, StructTypeDef } from "@wendoo/core/runtime";
import type { Actor, Archetype } from "./actor";
import { createEcosimModule } from "./index";
import { creatureAt, libraryEnvironment, placeInWorld, projectSensorTile, runRules } from "./test-only-library-stage";
import { EcosimTypeIds, mkActorRefDirect, mkVector2Value } from "./type-system";

/** An actor at (400, 300), alone in the world, whose sprite goes where it is told. */
function movable(archetype: Archetype): Actor {
  const actor = creatureAt(1, archetype, 400, 300);
  Object.assign(actor.sprite, {
    setPosition: (x: number, y: number) => Object.assign(actor.sprite, { x, y }),
  });
  placeInWorld(actor, []);
  return actor;
}

/** Where an actor at (400, 300) stands once (`x`, `y`) is assigned to its position. */
function placeAfterAssigning(x: number, y: number, archetype: Archetype = "herbivore"): [number, number] {
  const environment = createWendooEnvironment({ modules: [coreModule(), createEcosimModule()] });
  const { runtime } = environment.brainServices;
  const typeDef = runtime.types.get(EcosimTypeIds.ActorRef) as StructTypeDef;
  const ctx = { services: { runtime } } as unknown as ExecutionContext;
  const actor = movable(archetype);
  const position = typeDef.fieldIndexByName.get("position")!;
  const value = mkVector2Value(ctx, new Vector2(x, y));
  assert.equal(typeDef.fieldSetter!(mkActorRefDirect(actor), position, value, ctx), true);
  return [actor.sprite.x, actor.sprite.y];
}

describe("assigning an actor's position", () => {
  test("a place beyond an edge puts its body against that edge", () => {
    assert.deepEqual(placeAfterAssigning(-200, 300), [15, 300]);
    assert.deepEqual(placeAfterAssigning(1500, 300), [1009, 300]);
    assert.deepEqual(placeAfterAssigning(400, -200), [400, 15]);
    assert.deepEqual(placeAfterAssigning(400, 1500), [400, 753]);
  });

  test("a place beyond two edges puts it in the corner", () => {
    assert.deepEqual(placeAfterAssigning(-200, 1500), [15, 753]);
  });

  test("a place where the body reaches past the edge is moved in by its radius", () => {
    assert.deepEqual(placeAfterAssigning(10, 300), [15, 300]);
    assert.deepEqual(placeAfterAssigning(10, 300, "plant"), [10, 300]);
    assert.deepEqual(placeAfterAssigning(0, 0, "plant"), [7.5, 7.5]);
  });

  test("a place where the body fits is taken exactly", () => {
    assert.deepEqual(placeAfterAssigning(612.25, 99.5), [612.25, 99.5]);
    assert.deepEqual(placeAfterAssigning(15, 753), [15, 753]);
  });

  test("an infinite coordinate goes to that edge", () => {
    assert.deepEqual(placeAfterAssigning(Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY), [1009, 15]);
  });

  test("a coordinate that is not a number stays as it was", () => {
    assert.deepEqual(placeAfterAssigning(Number.NaN, 200), [400, 200]);
    assert.deepEqual(placeAfterAssigning(200, Number.NaN), [200, 300]);
  });

  test("user TypeScript assigning it places the actor the same way", () => {
    const environment = libraryEnvironment({
      "leave.ts": `import { Sensor, type Context } from "wendoo";
export default Sensor({
  name: "leave",
  id: "leaveWorldStage1",
  onExecute(ctx: Context): boolean {
    ctx.self.position = ctx.self.position.mul(-1);
    return true;
  },
});
`,
    });
    const actor = movable("herbivore");
    const think = runRules(environment, actor, [{ when: [projectSensorTile("leaveWorldStage1")], do: [] }]);

    assert.deepEqual(think().fired, [true]);
    assert.deepEqual([actor.sprite.x, actor.sprite.y], [15, 15]);
  });
});
