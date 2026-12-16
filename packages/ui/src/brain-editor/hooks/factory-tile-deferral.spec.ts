/**
 * Characterization suite for the tile selection flow's factory deferral.
 *
 * Pins that selecting a variable or literal factory tile returns false (the
 * picker stays open), does not run the selection action, and hands the same
 * pending action to the matching deferral effect -- so the command eventually
 * executed for the manufactured tile is the same AddTileCommand a direct
 * selection would execute.
 *
 * Pins with it where the picker stands once that manufactured tile has been
 * placed: armed again at the next position of the side for an append, as a tile
 * chosen from the offering leaves it, and ended for an insert or a replace.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { List } from "@wendoo/core";
import type { BrainServices, IBrainTileDef } from "@wendoo/core/brain";
import {
  CoreLiteralFactoryId,
  CoreVariableFactoryId,
  mkLiteralFactoryTileId,
  mkVariableFactoryTileId,
  RuleSide,
} from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { AddTileCommand, BrainCommandHistory, BrainDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import type { BrainTileFactoryDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import { registerLiteralFactoryTileDef } from "@wendoo/core/brain/tiles";
import { TARGET_TYPE_ATOM_BASE } from "@wendoo/core/runtime";
import {
  type ArmedTargetMode,
  type ArmedTileTarget,
  armingAfterCreatedPlacement,
  armingContinuesAfterPlacement,
} from "../ArmedTargetContext";
import { routeTileSelection, type TileSelectionDeferralEffects } from "./useTileSelection";

/** Factory id of the literal factory these specs register outside the core set. */
const kSwatchFactoryId = "swatch";

let services: BrainServices;

before(() => {
  services = __test__createBrainServices();
  const swatchTypeId = services.runtime.types.addStructType("Swatch", {
    atomId: TARGET_TYPE_ATOM_BASE,
    fields: List.empty(),
  });
  registerLiteralFactoryTileDef(kSwatchFactoryId, swatchTypeId, {}, services);
});

function registeredTile(tileId: string): IBrainTileDef {
  const tileDef = services.edit.tiles.get(tileId);
  assert.ok(tileDef, `tile not registered: ${tileId}`);
  return tileDef;
}

function variableFactoryTile(): BrainTileFactoryDef {
  return registeredTile(mkVariableFactoryTileId(CoreVariableFactoryId.Number)) as BrainTileFactoryDef;
}

function literalFactoryTile(): BrainTileFactoryDef {
  return registeredTile(mkLiteralFactoryTileId(CoreLiteralFactoryId.Number)) as BrainTileFactoryDef;
}

/** The literal factory registered outside the core set, as an application registers one. */
function appLiteralFactoryTile(): BrainTileFactoryDef {
  return registeredTile(mkLiteralFactoryTileId(kSwatchFactoryId)) as BrainTileFactoryDef;
}

interface RecordedDeferral {
  kind: "variable" | "literal";
  factoryTileDef: BrainTileFactoryDef;
  action: (tileDef: IBrainTileDef) => void;
}

function recordingEffects(record: RecordedDeferral[]): TileSelectionDeferralEffects {
  return {
    deferVariableCreation: (factoryTileDef, action) => {
      record.push({ kind: "variable", factoryTileDef, action });
    },
    deferLiteralCreation: (factoryTileDef, action) => {
      record.push({ kind: "literal", factoryTileDef, action });
    },
  };
}

describe("routeTileSelection", () => {
  test("a variable factory tile defers: returns false, action not run, pending action preserved", () => {
    const deferrals: RecordedDeferral[] = [];
    const actionCalls: IBrainTileDef[] = [];
    const action = (tileDef: IBrainTileDef) => {
      actionCalls.push(tileDef);
    };

    const completed = routeTileSelection(variableFactoryTile(), action, recordingEffects(deferrals));

    assert.equal(completed, false);
    assert.equal(actionCalls.length, 0);
    assert.equal(deferrals.length, 1);
    assert.equal(deferrals[0].kind, "variable");
    assert.equal(deferrals[0].factoryTileDef, variableFactoryTile());
    assert.equal(deferrals[0].action, action, "the pending action is the same function the caller supplied");
  });

  test("a literal factory tile defers to the literal effect", () => {
    const deferrals: RecordedDeferral[] = [];
    const completed = routeTileSelection(literalFactoryTile(), () => {}, recordingEffects(deferrals));

    assert.equal(completed, false);
    assert.equal(deferrals.length, 1);
    assert.equal(deferrals[0].kind, "literal");
    assert.equal(deferrals[0].factoryTileDef, literalFactoryTile());
  });

  test("a literal factory tile registered outside the core set defers the same way", () => {
    const deferrals: RecordedDeferral[] = [];
    const actionCalls: IBrainTileDef[] = [];
    const completed = routeTileSelection(
      appLiteralFactoryTile(),
      (tileDef) => {
        actionCalls.push(tileDef);
      },
      recordingEffects(deferrals)
    );

    assert.equal(completed, false);
    assert.equal(actionCalls.length, 0, "nothing is placed until the dialog manufactures the tile");
    assert.equal(deferrals.length, 1);
    assert.equal(deferrals[0].kind, "literal");
    assert.equal(deferrals[0].factoryTileDef, appLiteralFactoryTile());
  });

  test("a non-factory tile runs the action immediately and completes", () => {
    const deferrals: RecordedDeferral[] = [];
    const actionCalls: IBrainTileDef[] = [];
    const brain = BrainDef.emptyBrainDef(services);
    const varTile = manufactureNumberVariable(brain, "score");

    const completed = routeTileSelection(
      varTile,
      (tileDef) => {
        actionCalls.push(tileDef);
      },
      recordingEffects(deferrals)
    );

    assert.equal(completed, true);
    assert.deepEqual(actionCalls, [varTile]);
    assert.equal(deferrals.length, 0);
  });

  test("the deferred action executes the same AddTileCommand as a direct selection", () => {
    // Direct path: the manufactured variable tile is selected directly.
    const directBrain = BrainDef.emptyBrainDef(services);
    const directRule = firstRule(directBrain);
    const directHistory = new BrainCommandHistory();
    const directVar = manufactureNumberVariable(directBrain, "score");
    routeTileSelection(
      directVar,
      (tile) => {
        directHistory.executeCommand(new AddTileCommand(directRule, RuleSide.Do, tile));
      },
      recordingEffects([])
    );

    // Deferred path: the factory tile is selected, the action is parked, then
    // invoked with the manufactured tile once the variable exists.
    const deferredBrain = BrainDef.emptyBrainDef(services);
    const deferredRule = firstRule(deferredBrain);
    const deferredHistory = new BrainCommandHistory();
    const deferrals: RecordedDeferral[] = [];
    const completed = routeTileSelection(
      variableFactoryTile(),
      (tile) => {
        deferredHistory.executeCommand(new AddTileCommand(deferredRule, RuleSide.Do, tile));
      },
      recordingEffects(deferrals)
    );
    assert.equal(completed, false);
    assert.equal(deferredHistory.canUndo(), false, "no command runs until the tile is manufactured");

    const deferredVar = manufactureNumberVariable(deferredBrain, "score");
    deferrals[0].action(deferredVar);

    assert.equal(deferredHistory.canUndo(), true);
    // Both paths appended exactly their manufactured variable tile.
    assert.equal(directRule.do().tiles().size(), 1);
    assert.equal(directRule.do().tiles().get(0), directVar);
    assert.equal(deferredRule.do().tiles().size(), 1);
    assert.equal(deferredRule.do().tiles().get(0), deferredVar);
    deferredHistory.undo();
    assert.equal(deferredRule.do().tiles().size(), 0, "the deferred command undoes like a direct one");
  });
});

describe("where a placed created tile leaves the picker", () => {
  /** A target of `mode` on the WHEN side of a fresh brain's first rule. */
  function targetOf(mode: ArmedTargetMode): ArmedTileTarget {
    const ruleDef = firstRule(BrainDef.emptyBrainDef(services));
    return {
      ruleDef,
      side: RuleSide.When,
      mode,
      tileIndex: mode === "append" ? undefined : 0,
      onTileSelected: () => true,
    };
  }

  test("an appending picker stays armed at the side's next position, as a chosen tile leaves it", () => {
    const target = targetOf("append");
    const next = armingAfterCreatedPlacement(target);
    assert.ok(next !== null, "the picker stays armed");
    assert.notEqual(next, target, "under a fresh identity, which takes the keyboard back");
    assert.deepEqual({ ...next }, { ...target }, "at the same append");
    assert.ok(armingContinuesAfterPlacement("append"), "the rule a chosen tile follows agrees");
  });

  test("an inserting or a replacing picker ends with the placement, as a chosen tile ends it", () => {
    for (const mode of ["insert", "replace"] as const) {
      assert.equal(armingAfterCreatedPlacement(targetOf(mode)), null, mode);
      assert.equal(armingContinuesAfterPlacement(mode), false, `the rule a chosen tile follows agrees for ${mode}`);
    }
  });
});

function firstRule(brain: BrainDef): BrainRuleDef {
  return brain.pages().get(0).children().get(0) as BrainRuleDef;
}

/** Manufacture a number variable tile through its factory and register it in the brain's catalog. */
function manufactureNumberVariable(brain: BrainDef, varName: string): BrainTileVariableDef {
  const factory = variableFactoryTile();
  const tileDef = factory.manufacture(factory, { name: varName }) as BrainTileVariableDef;
  brain.catalog().registerTileDef(tileDef);
  return tileDef;
}
