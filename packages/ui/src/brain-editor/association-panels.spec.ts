/**
 * Pins which tiles of a side the editor stands panels behind: the spans
 * `associationSpans` reads from the side's parse, as `<from>-<to>` over the
 * side's tile positions, `to` exclusive, outer spans before the ones inside.
 * Also pins that a rule card stands no panel from a parse of other tiles than
 * the ones it holds.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { List } from "@wendoo/core";
import type { IBrainTileDef } from "@wendoo/core/brain";
import { CoreControlFlowId, mkControlFlowTileId, mkOperatorTileId, mkVariableTileId } from "@wendoo/core/brain";
import { __test__createBrainServices, __test__mkShaperTileDef } from "@wendoo/core/brain/__test__";
import { parseBrainTiles } from "@wendoo/core/brain/compiler";
import { BrainCommandHistory, type BrainRuleDef } from "@wendoo/core/brain/model";
import {
  BrainTileAccessorDef,
  BrainTileActuatorDef,
  BrainTileLiteralDef,
  BrainTileModifierDef,
  BrainTileParameterDef,
  BrainTileSensorDef,
  BrainTileVariableDef,
} from "@wendoo/core/brain/tiles";
import { bag, CoreOpId, CoreTypeIds, mkCallDef, mod, optional, param } from "@wendoo/core/runtime";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { type ArmedTargetController, ArmedTargetProvider } from "./ArmedTargetContext";
import { associationSpans } from "./association-panels";
import { BrainEditorProvider } from "./BrainEditorContext";
import { BrainRuleEditor } from "./BrainRuleEditor";
import { kAssociationPanelAttribute } from "./rule-elements";
import { makeBrain } from "./test-only-rule-fixtures";

const services = __test__createBrainServices();
const reg = services.edit.tiles;

const operator = (id: string) => reg.get(mkOperatorTileId(id))!;
const and = operator(CoreOpId.And);
const or = operator(CoreOpId.Or);
const not = operator(CoreOpId.Not);
const less = operator(CoreOpId.LessThan);
const plus = operator(CoreOpId.Add);
const gets = operator(CoreOpId.Assign);
const open = reg.get(mkControlFlowTileId(CoreControlFlowId.OpenParen))!;
const close = reg.get(mkControlFlowTileId(CoreControlFlowId.CloseParen))!;

const one = new BrainTileLiteralDef(CoreTypeIds.Number, 1, {}, services);
const count = new BrainTileVariableDef(mkVariableTileId("panels.count"), "count", CoreTypeIds.Number, "panels.count");

const animal = new BrainTileModifierDef("panels.animal");
const nearby = new BrainTileModifierDef("panels.nearby");
const forward = new BrainTileModifierDef("panels.forward");
const priority = new BrainTileParameterDef("panels.priority", CoreTypeIds.Number);
for (const tile of [animal, nearby, forward, priority]) reg.registerTileDef(tile);

/** A Boolean sensor taking the modifiers `animal` and `nearby`. */
const see = new BrainTileSensorDef("panels.see", {
  key: "panels.see",
  kind: "sensor",
  callDef: mkCallDef(bag(optional(mod("panels.animal")), optional(mod("panels.nearby")))),
  isAsync: false,
  outputType: CoreTypeIds.Boolean,
});
/** An actuator taking the modifier `forward`, the parameter `priority` and a bare Number. */
const move = new BrainTileActuatorDef("panels.move", {
  key: "panels.move",
  kind: "actuator",
  callDef: mkCallDef(
    bag(
      optional(mod("panels.forward")),
      optional(param("panels.priority")),
      optional(param("anon.number", { anonymous: true }))
    )
  ),
  isAsync: false,
});

const actorType = services.runtime.types.addStructType("PanelsActor", {
  atomId: 29140,
  fields: List.from([{ name: "id", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
});
const me = new BrainTileVariableDef(mkVariableTileId("panels.me"), "me", actorType, "panels.me");
const id = new BrainTileAccessorDef(actorType, "id", CoreTypeIds.Number);

/** A shaper that ends a side, taking the modifier `nearby`. */
const gate = __test__mkShaperTileDef(
  "panels.gate",
  { reads: "bit", produces: "bit" },
  bag(optional(mod("panels.nearby")))
);
/** A shaper reading the value before it. */
const smooth = __test__mkShaperTileDef("panels.smooth", {
  reads: "value",
  inputType: CoreTypeIds.Number,
  produces: "value",
  outputType: CoreTypeIds.Number,
});

/** The spans of the side holding `tiles`. */
function spansOf(...tiles: IBrainTileDef[]): string[] {
  const parsed = parseBrainTiles(
    List.from(tiles),
    services.shared.conversions,
    services.runtime.types,
    services.app.localizer
  );
  return associationSpans(parsed).map(({ from, to }) => `${from}-${to}`);
}

describe("the tiles of a side that belong together", () => {
  test("an empty side and a lone tile hold no association", () => {
    assert.deepEqual(spansOf(), []);
    assert.deepEqual(spansOf(see), []);
    assert.deepEqual(spansOf(count), []);
  });

  test("a sensor with its modifiers is one", () => {
    assert.deepEqual(spansOf(see, animal, nearby), ["0-3"]);
  });

  test("a parameter with its value stands inside the action holding it", () => {
    assert.deepEqual(spansOf(move, forward, priority, one), ["0-4", "2-4"]);
  });

  test("a comparison of two fields holds each field access", () => {
    assert.deepEqual(spansOf(me, id, less, me, id), ["0-5", "0-2", "3-5"]);
  });

  test("an assignment and a prefix operator each hold their operands", () => {
    assert.deepEqual(spansOf(count, gets, count, plus, one), ["0-5", "2-5"]);
    assert.deepEqual(spansOf(not, see, animal), ["0-3", "1-3"]);
  });

  test("a value shaper holds the value it reads", () => {
    assert.deepEqual(spansOf(count, gets, me, id, smooth), ["0-5", "2-5", "2-4"]);
  });
});

describe("AND and OR", () => {
  test("the chain joining a side's main conditions is no association, whatever its length", () => {
    assert.deepEqual(spansOf(see, animal, and, see, nearby), ["0-2", "3-5"]);
    assert.deepEqual(spansOf(see, and, see, and, see, animal), ["4-6"]);
  });

  test("an AND inside an OR is one", () => {
    assert.deepEqual(spansOf(see, or, see, and, see, nearby), ["2-6", "4-6"]);
    assert.deepEqual(spansOf(see, and, see, or, see), ["0-3"]);
  });

  test("a chain directly in parentheses is one association, the group's, however many conditions it joins", () => {
    assert.deepEqual(spansOf(open, see, or, see, or, see, close, and, see), ["0-7"]);
  });

  test("an AND inside an OR in parentheses is one inside the group's", () => {
    assert.deepEqual(spansOf(open, see, or, see, and, see, close), ["0-7", "3-6"]);
  });

  test("a chain in a group adds none where an error node holds it, nor where a shaper ending the side reads the group", () => {
    assert.deepEqual(spansOf(open, see, or, see, one, close), ["0-6"], "a value the group has no place for");
    assert.deepEqual(spansOf(open, see, or, see, gate, close), ["0-6"], "a shaper that cannot stand in a group");
    assert.deepEqual(spansOf(open, see, or, see, close, gate), ["0-5"], "a shaper after the group");
  });
});

describe("parentheses", () => {
  test("a group and an expression in it that is no AND or OR chain are two, directly nested groups each one more", () => {
    assert.deepEqual(spansOf(open, see, animal, close), ["0-4", "1-3"]);
    assert.deepEqual(spansOf(open, open, see, close, close), ["0-5", "1-4"]);
  });

  test("an unclosed group reaches through the last tile it holds", () => {
    assert.deepEqual(spansOf(open, me, id, less, one), ["0-5", "1-5", "1-3"]);
    assert.deepEqual(spansOf(open), []);
  });
});

describe("a shaper ending the side", () => {
  test("it stands no panel around the condition before it, only around its own call", () => {
    assert.deepEqual(spansOf(see, animal, gate), ["0-2"]);
    assert.deepEqual(spansOf(see, animal, gate, nearby), ["0-2", "2-4"]);
  });

  test("the chain it reads still joins the side's main conditions", () => {
    assert.deepEqual(spansOf(see, animal, and, see, gate, gate), ["0-2"]);
  });
});

describe("an incomplete or surplus side", () => {
  test("what parsed keeps its associations, and an error node adds none", () => {
    assert.deepEqual(spansOf(see, animal, and), ["0-2"], "a missing operand");
    assert.deepEqual(spansOf(me, id, less), ["0-3", "0-2"], "an unfinished comparison");
    assert.deepEqual(spansOf(move, forward, priority), ["0-3"], "a lone parameter word");
    assert.deepEqual(spansOf(see, animal, one, one, one), ["0-2"], "surplus after the expression");
  });
});

describe("the panels a rule card stands", () => {
  const controller: ArmedTargetController = {
    target: null,
    arm: () => {},
    disarm: () => {},
    mode: null,
    reportMode: () => {},
  };

  /** How many panels the card of `ruleDef` renders. */
  function panelCount(ruleDef: BrainRuleDef): number {
    const card = createElement(BrainRuleEditor, {
      ruleDef,
      lineNumber: 1,
      ruleCount: 1,
      revision: "",
      commandHistory: new BrainCommandHistory(),
    });
    const markup = renderToStaticMarkup(
      createElement(
        BrainEditorProvider,
        { config: { dataTypeIcons: new Map(), dataTypeNames: new Map(), customLiteralTypes: [] } },
        createElement(ArmedTargetProvider, { value: controller }, card)
      )
    );
    return markup.split(kAssociationPanelAttribute).length - 1;
  }

  test("one per association of both sides, and none on a side edited since its parse", () => {
    const { brainDef, ruleDef } = makeBrain(services, [see, animal], [move, forward, priority, one]);
    brainDef.typecheck();
    assert.equal(panelCount(ruleDef), 3);

    ruleDef.do().removeTileAtIndex(0);
    assert.equal(panelCount(ruleDef), 1, "the WHEN side's panel alone");

    brainDef.typecheck();
    assert.equal(panelCount(ruleDef), 1, "the tiles left on DO parse to no association");
  });
});
