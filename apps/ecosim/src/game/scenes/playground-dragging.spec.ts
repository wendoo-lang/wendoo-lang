/** Creatures and obstacles are dragged with the pointer, but not while a brain editor or the side panel stands in front of them. */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { type HeadlessGame, startHeadlessGame } from "../test-only-headless-game";

describe("dragging a creature", () => {
  let game: HeadlessGame;

  beforeEach(async () => {
    game = await startHeadlessGame({ brains: () => ({}), counts: { carnivore: 0, herbivore: 1, plant: 0 } });
    while (!creature()) game.refresh(60, 1);
  });

  afterEach(() => game.destroy());

  const creature = () => game.engine().getActorsByArchetype("herbivore")[0]!;

  /** Hold the pointer down on the creature. The canvas has one pixel for each of the world. */
  function pressOnCreature(): void {
    const { x, y } = creature().sprite;
    game.scene.input.emit("pointerdown", { x, y, isDown: true, camera: game.scene.cameras.main });
    game.refresh(60, 1);
  }

  test("begins with a press on it", () => {
    pressOnCreature();
    assert.equal(creature().isBeingDragged, true);
  });

  for (const place of ["over-world", "dialog"] as const) {
    test(`ends as a brain editor opens, ${place}, and begins again once it has closed`, () => {
      pressOnCreature();
      game.scene.setBrainEditorPlace(place);
      assert.equal(creature().isBeingDragged, false);
      game.refresh(60, 1);
      assert.equal(creature().isBeingDragged, false, "the button still held drags nothing");

      pressOnCreature();
      assert.equal(creature().isBeingDragged, false);

      game.scene.input.emit("pointerup", undefined);
      game.scene.setBrainEditorPlace("closed");
      pressOnCreature();
      assert.equal(creature().isBeingDragged, true);
    });
  }

  test("ends as the world is covered, and begins again once both that and the editor are gone", () => {
    pressOnCreature();
    game.scene.setCovered(true);
    assert.equal(creature().isBeingDragged, false);

    game.scene.setBrainEditorPlace("closed");
    pressOnCreature();
    assert.equal(creature().isBeingDragged, false);

    game.scene.input.emit("pointerup", undefined);
    game.scene.setCovered(false);
    pressOnCreature();
    assert.equal(creature().isBeingDragged, true);
  });
});
