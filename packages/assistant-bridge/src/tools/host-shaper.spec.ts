/**
 * What the assistant reads of a shaper comes from the shaper's registration,
 * whoever registered it. A host module registers `settled` through
 * `createHostShaper` and `registerHostShaper`: a value shaper reading a number
 * or a Boolean, producing a Boolean, with a parameter word of its own,
 * `margin`, and core's duration argument with a default of 2 seconds.
 * `read_catalog` lists it from that registration alone, and `propose_edit`
 * places it after a value of a kind it reads. A second host module registers
 * `onNumber`, a bit shaper requiring a Number WHEN result
 * (`consumesWhenResult`), which `read_catalog` serves from its tile. A
 * third registers two bit shapers that hand their bit on, `again`, which
 * declares `canRepeat`, and `single`, which does not: `read_catalog` marks
 * the first alone, `suggest_tiles` offers a shaper again in a run already
 * holding it only when it is marked (the picker's rule), and `propose_edit`
 * accepts a repeat of either, since the compiler accepts it.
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
import { type SuggestionView, suggestTiles } from "./suggest-tiles.js";
import type { TileRunEntry } from "./tool-schemas.js";
import { type AuthoringWorkspace, createAuthoringWorkspace } from "./workspace.js";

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

const kAgainKey = "shaper.test.again";
const kAgain = mkShaperTileId(kAgainKey);
const kSingleKey = "shaper.test.single";
const kSingle = mkShaperTileId(kSingleKey);

/** `again` and `single`: each hands its bit on; `again` alone may repeat in a run. */
const repeatModule: WendooModule = {
  id: "wendoo.assistant-bridge.test.repeat",
  install(api) {
    const handOn = { exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value => args.get(0) };
    api.registerHostShaper(
      createHostShaper({
        key: kAgainKey,
        actionId: TARGET_ACTION_ID_BASE + 112,
        fnId: TARGET_FUNC_ID_BASE + 112,
        callDef: mkShaperCallDef(bag()),
        signature: { reads: "bit", produces: "bit" },
        canRepeat: true,
        fn: handOn,
      })
    );
    api.registerHostShaper(
      createHostShaper({
        key: kSingleKey,
        actionId: TARGET_ACTION_ID_BASE + 113,
        fnId: TARGET_FUNC_ID_BASE + 113,
        callDef: mkShaperCallDef(bag()),
        signature: { reads: "bit", produces: "bit" },
        fn: handOn,
      })
    );
  },
};

/** The fake target, with the shaper modules of this file installed beside its own module. */
function adapterWithSettled(): TargetAdapter {
  const base = createTargetAdapter();
  return { ...base, modules: () => [...base.modules(), settledModule, onNumberModule, repeatModule] };
}

/** The tile ids `suggest_tiles` offers at the end of `side` of `ruleId`. */
function offeredAtEnd(workspace: AuthoringWorkspace, ruleId: string, side: "when" | "do"): string[] {
  const view = suggestTiles(workspace, { ruleId, side, mode: "insert" }) as SuggestionView;
  return [...view.exact, ...view.withConversion].map((tile) => tile.tileId);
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

  test("read_catalog marks a shaper registered to repeat, and no other", () => {
    const workspace = createAuthoringWorkspace(adapterWithSettled(), "host shaper brain");
    const tiles = catalogTiles(readCatalog(workspace, {}));
    const again = tiles.find((tile) => tile.tileId === kAgain);
    const single = tiles.find((tile) => tile.tileId === kSingle);
    assert.ok(again && single, "the catalog lists again and single");
    assert.equal(again.canRepeat, true);
    assert.equal("canRepeat" in single, false);
    assert.deepEqual(
      tiles.filter((tile) => "canRepeat" in tile).map((tile) => tile.tileId),
      [kAgain]
    );
  });

  test("suggest_tiles offers a shaper again in its own run only when it may repeat, and propose_edit accepts either repeat", () => {
    const workspace = createAuthoringWorkspace(adapterWithSettled(), "host shaper brain");
    const ruleId = ruleIdAt(workspace.brainDef, "0/0");
    const place = (tileIds: TileRunEntry[]) => {
      const edit = proposeEdit(workspace, { op: "placeTiles", ruleId, side: "when", tileIds });
      assert.equal(edit.ok, true, JSON.stringify(edit));
    };

    place([kSignal, kSingle]);
    assert.ok(!offeredAtEnd(workspace, ruleId, "when").includes(kSingle), "after signal single");
    assert.ok(offeredAtEnd(workspace, ruleId, "when").includes(kAgain), "after signal single");
    place([kSingle, kAgain]);
    assert.ok(offeredAtEnd(workspace, ruleId, "when").includes(kAgain), "after signal single single again");
    place([kAgain]);
  });
});
