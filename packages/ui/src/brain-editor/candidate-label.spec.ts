/**
 * Pins the text the picker shows on an offered tile, read through the
 * offering's own hook: the tile's label, which is also what a search matches.
 * Each assertion compares a candidate's text with the metadata field it is drawn
 * from, never with wording of its own.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { List } from "@wendoo/core";
import type { BrainServices, IBrainTileDef } from "@wendoo/core/brain";
import { RuleSide } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import type { BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainTileSensorDef } from "@wendoo/core/brain/tiles";
import { bag, CoreTypeIds, mkActionDescriptor, mkCallDef, VOID_VALUE } from "@wendoo/core/runtime";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ArmedTargetProvider, type ArmedTileTarget } from "./ArmedTargetContext";
import { type BrainEditorConfig, BrainEditorProvider } from "./BrainEditorContext";
import { type TileOfferingState, useTileOffering } from "./hooks/useTileOffering";
import { makeBrain } from "./test-only-rule-fixtures";
import { searchTileCandidates, type TileCandidate } from "./tile-offering-model";

let services: BrainServices;

/** A sensor carrying a label. */
let labelledSensor: IBrainTileDef;

/** Register a boolean sensor with no argument slot under `fnId`, carrying `metadata`. */
function registerSensor(fnId: number, sensorId: string, metadata: BrainTileSensorDef["metadata"]): IBrainTileDef {
  const fnEntry = services.runtime.functions.register(
    fnId,
    sensorId,
    false,
    { exec: () => VOID_VALUE },
    mkCallDef(bag())
  );
  const tileDef = new BrainTileSensorDef(sensorId, mkActionDescriptor("sensor", fnEntry, CoreTypeIds.Boolean), {
    metadata,
  });
  services.edit.tiles.registerTileDef(tileDef);
  return tileDef;
}

before(() => {
  services = __test__createBrainServices();
  labelledSensor = registerSensor(5702, "candidate-label-labelled", { label: "candidate-label-labelled" });
});

/** The offering the hook builds for appending to the WHEN side of `ruleDef`. */
function offeringFor(ruleDef: BrainRuleDef): TileOfferingState {
  const config: BrainEditorConfig = {
    dataTypeIcons: new Map(),
    dataTypeNames: new Map(),
    customLiteralTypes: [],
    brainServices: services,
    tileCatalogs: [services.edit.tiles],
  };
  const target: ArmedTileTarget = { ruleDef, side: RuleSide.When, mode: "append", onTileSelected: () => true };
  let captured: TileOfferingState | undefined;
  function Probe() {
    captured = useTileOffering({
      ruleDef,
      target,
      catalogs: List.from([services.edit.tiles]),
      revision: "",
    });
    return null;
  }
  renderToStaticMarkup(
    createElement(
      BrainEditorProvider,
      { config },
      createElement(
        ArmedTargetProvider,
        { value: { target, arm: () => {}, disarm: () => {}, mode: null, reportMode: () => {} } },
        createElement(Probe)
      )
    )
  );
  assert.ok(captured, "the probe rendered the offering's hook");
  return captured;
}

/** Every candidate of the offering, across its sections. */
function offeredCandidates(state: TileOfferingState): TileCandidate[] {
  return state.sections.flatMap((section) => section.entries.map((entry) => entry.candidate));
}

/** The candidate offered for `tileDef`. */
function candidateFor(state: TileOfferingState, tileDef: IBrainTileDef): TileCandidate {
  const found = offeredCandidates(state).find((candidate) => candidate.tileDef.tileId === tileDef.tileId);
  assert.ok(found, `the position offers ${tileDef.tileId}`);
  return found;
}

describe("an offered tile's label", () => {
  test("a candidate carries its tile's label", () => {
    const state = offeringFor(makeBrain(services, [], []).ruleDef);

    assert.equal(candidateFor(state, labelledSensor).label, labelledSensor.metadata?.label);
  });

  test("a search matches a tile by the label it shows", () => {
    const state = offeringFor(makeBrain(services, [], []).ruleDef);
    const label = labelledSensor.metadata?.label ?? "";
    const matched = searchTileCandidates(offeredCandidates(state), label, (text) =>
      services.app.localizer.foldForSearch(text)
    );

    assert.equal(matched[0]?.tileDef.tileId, labelledSensor.tileId);
    assert.equal(matched[0]?.label, label);
  });
});
