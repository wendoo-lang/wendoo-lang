/**
 * What the assistant reads of a shaper comes from the shaper's registration,
 * whoever registered it. A host module registers `settled` through
 * `createHostShaper` and `registerHostShaper`: a value shaper reading a number
 * or a Boolean, producing a Boolean, with a parameter word of its own,
 * `margin`, and core's duration argument with a default of 2 seconds.
 * `read_catalog` lists it from that registration alone, and `propose_edit`
 * places it after a value of a kind it reads. A second host module registers
 * `onNumber`, a bit shaper requiring a Number WHEN result
 * (`consumesWhenResult`), which `read_catalog` serves from its tile.
 *
 * The brain is the fake target's: `signal` a Boolean sensor of the WHEN side.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  bag,
  CoreTypeIds,
  createHostShaper,
  type ExecutionContext,
  FALSE_VALUE,
  isBooleanValue,
  isNumberValue,
  List,
  mkParameterTileId,
  mkShaperCallDef,
  mkShaperTileId,
  NativeType,
  optional,
  param,
  type ReadonlyList,
  TARGET_ACTION_ID_BASE,
  TARGET_FUNC_ID_BASE,
  TRUE_VALUE,
  timingDurationArg,
  type Value,
  type WendooModule,
} from "@wendoo/core/app";
import type { TargetAdapter } from "../target/adapter.js";
import { FakeActionKeys } from "../testing/fake-module.js";
import { createTargetAdapter, ruleIdAt } from "../testing/index.js";
import { proposeEdit } from "./propose-edit.js";
import { catalogTiles, readCatalog } from "./read-catalog.js";
import type { TileRunEntry } from "./tool-schemas.js";
import { createAuthoringWorkspace } from "./workspace.js";

const kSettledKey = "shaper.test.settled";
const kMarginId = "parameter:test.margin";
const kSettled = mkShaperTileId(kSettledKey);
const kMargin = mkParameterTileId(kMarginId);
const kSignal = `tile.sensor->${FakeActionKeys.Signal}`;
const kNumber = (value: number): TileRunEntry => ({ tileId: "tile.lit.factory->number", value });

/** `settled`: true on a sample whose value is true or a number other than 0. */
const settledModule: WendooModule = {
  id: "wendoo.assistant-bridge.test.settled",
  install(api) {
    api.registerParameters([{ id: kMarginId, dataType: CoreTypeIds.Number, label: "margin" }]);
    api.registerHostShaper(
      createHostShaper({
        key: kSettledKey,
        actionId: TARGET_ACTION_ID_BASE + 110,
        fnId: TARGET_FUNC_ID_BASE + 110,
        callDef: mkShaperCallDef(bag(optional(param(kMarginId, { name: "margin" })), optional(timingDurationArg(2)))),
        signature: {
          reads: "value",
          inputKinds: List.from([NativeType.Number, NativeType.Boolean]),
          produces: "value",
          outputType: CoreTypeIds.Boolean,
        },
        fn: {
          exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value => {
            const signal = args.get(0);
            const on = (isBooleanValue(signal) && signal.v) || (isNumberValue(signal) && signal.v !== 0);
            return on ? TRUE_VALUE : FALSE_VALUE;
          },
        },
      })
    );
  },
};

const kOnNumberKey = "shaper.test.onNumber";
const kOnNumber = mkShaperTileId(kOnNumberKey);

/** `onNumber`: hands its bit on; it requires a Number WHEN result. */
const onNumberModule: WendooModule = {
  id: "wendoo.assistant-bridge.test.on-number",
  install(api) {
    api.registerHostShaper(
      createHostShaper({
        key: kOnNumberKey,
        actionId: TARGET_ACTION_ID_BASE + 111,
        fnId: TARGET_FUNC_ID_BASE + 111,
        callDef: mkShaperCallDef(bag()),
        signature: { reads: "bit", produces: "bit" },
        consumesWhenResult: CoreTypeIds.Number,
        fn: { exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value => args.get(0) },
      })
    );
  },
};

/** The fake target, with {@link settledModule} and {@link onNumberModule} installed beside its own module. */
function adapterWithSettled(): TargetAdapter {
  const base = createTargetAdapter();
  return { ...base, modules: () => [...base.modules(), settledModule, onNumberModule] };
}

describe("a shaper a host registers through the assistant's tools", () => {
  test("read_catalog lists it from its registration, and propose_edit places it after a value of a kind it reads", () => {
    const workspace = createAuthoringWorkspace(adapterWithSettled(), "host shaper brain");
    const tiles = catalogTiles(readCatalog(workspace, {}));
    const settled = tiles.find((tile) => tile.tileId === kSettled);
    assert.ok(settled, "the catalog lists settled");
    assert.equal(settled.kind, "shaper");
    assert.equal(settled.reads, "value");
    assert.deepEqual(settled.inputKinds, ["number", "boolean"]);
    assert.equal(settled.inputType, undefined);
    assert.equal(settled.produces, "value");
    assert.equal(settled.outputType, CoreTypeIds.Boolean);
    assert.deepEqual(settled.placement, ["when", "do"]);
    assert.equal(settled.args, `any-order(optional(${kMargin}), optional(seconds:${CoreTypeIds.Number}(seconds)=2))`);
    assert.equal(tiles.find((tile) => tile.tileId === kMargin)?.kind, "parameter");

    const ruleId = ruleIdAt(workspace.brainDef, "0/0");
    const edit = proposeEdit(workspace, {
      op: "placeTiles",
      ruleId,
      side: "when",
      tileIds: [kSignal, kSettled, kMargin, kNumber(1), kNumber(3)],
    });
    assert.equal(edit.ok, true, JSON.stringify(edit));
  });

  test("read_catalog serves the WHEN result a shaper requires, and none for a shaper that requires none", () => {
    const workspace = createAuthoringWorkspace(adapterWithSettled(), "host shaper brain");
    const tiles = catalogTiles(readCatalog(workspace, {}));
    const onNumber = tiles.find((tile) => tile.tileId === kOnNumber);
    assert.ok(onNumber, "the catalog lists onNumber");
    assert.equal(onNumber.consumesWhenResult, CoreTypeIds.Number);
    assert.equal(tiles.find((tile) => tile.tileId === kSettled)?.consumesWhenResult, undefined);
  });
});
