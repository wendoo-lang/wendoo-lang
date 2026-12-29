/**
 * Pins which rule cards are lit, and what the card of the marked rule says of the
 * marking. A lit card carries the lit attribute and a ground of its own. The rule
 * holding the selection is lit: the marked rule, or the one the picker is armed
 * on. A rule nested under it is not acted on: it moves with a marked rule, which
 * has a ground of its own, and stays plain beside an armed one.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { type BrainServices, RuleSide } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { BrainCommandHistory, type BrainPageDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { type ArmedTargetController, ArmedTargetProvider, type ArmedTileTarget } from "./ArmedTargetContext";
import { BrainEditorProvider } from "./BrainEditorContext";
import { BrainPageEditor } from "./BrainPageEditor";
import { MarkedRuleProvider } from "./MarkedRuleContext";
import { MarkedRuleSteps } from "./marked-rule-steps";
import { kLitAttribute } from "./rule-elements";
import { makeBrain, makeSensor } from "./test-only-rule-fixtures";

let services: BrainServices;

before(() => {
  services = __test__createBrainServices();
});

/** A page of a rule holding one WHEN tile, an empty rule nested under it, and an empty rule below both. */
function threeRules() {
  const { ruleDef: parent } = makeBrain(services, [makeSensor(services, "lit-see")], []);
  const pageDef = parent.page() as BrainPageDef;
  const nested = parent.appendNewRule();
  while (pageDef.children().size() > 1) pageDef.removeRuleAtIndex(1);
  const below = pageDef.appendNewRule() as BrainRuleDef;
  return { pageDef, parent, nested, below };
}

interface Selection {
  readonly marked?: BrainRuleDef;
  readonly armed?: Pick<ArmedTileTarget, "ruleDef" | "side" | "mode" | "tileIndex" | "anchorTileIndex">;
}

/** The page as the editor renders it with `selection`, as the opening tags of its cards and of its rules' numbers. */
function render(pageDef: BrainPageDef, { marked, armed }: Selection): { cards: string[]; numbers: string[] } {
  const commandHistory = new BrainCommandHistory();
  const controller: ArmedTargetController = {
    target: armed === undefined ? null : { ...armed, onTileSelected: () => {} },
    arm: () => {},
    disarm: () => {},
    mode: null,
    reportMode: () => {},
  };
  const steps = new MarkedRuleSteps(commandHistory);
  const markup = renderToStaticMarkup(
    createElement(
      BrainEditorProvider,
      { config: { dataTypeIcons: new Map(), dataTypeNames: new Map(), customLiteralTypes: [] } },
      createElement(
        ArmedTargetProvider,
        { value: controller },
        createElement(
          MarkedRuleProvider,
          { value: { ruleId: marked?.ruleId(), steps, mark: () => {}, letGo: () => {} } },
          createElement(BrainPageEditor, { pageDef, commandHistory })
        )
      )
    )
  );
  return {
    cards: markup.match(/<div[^>]*data-rule-id=[^>]*>/g) ?? [],
    numbers: markup.match(/<button[^>]*data-rule-handle=[^>]*>/g) ?? [],
  };
}

/** For each tag, whether it carries the lit attribute. */
function lit(tags: readonly string[]): boolean[] {
  return tags.map((tag) => tag.includes(`${kLitAttribute}=`));
}

/** The ground each card is drawn on. */
function grounds(cards: readonly string[]): (string | undefined)[] {
  return cards.map((card) => /background:([^"]*)/.exec(card)?.[1]);
}

describe("the rule holding the selection", () => {
  test("is none while nothing is armed or marked", () => {
    const { pageDef } = threeRules();
    const { cards, numbers } = render(pageDef, {});
    assert.deepEqual(lit(cards), [false, false, false]);
    assert.deepEqual(lit(numbers), [false, false, false]);
    assert.equal(new Set(grounds(cards)).size, 1);
  });

  test("is the marked rule, whose number is lit with it, and the rules nested under it have a ground of their own", () => {
    const { pageDef, parent } = threeRules();
    const { cards, numbers } = render(pageDef, { marked: parent });
    assert.deepEqual(lit(cards), [true, false, false]);
    assert.deepEqual(lit(numbers), [true, false, false]);
    assert.equal(new Set(grounds(cards)).size, 3);
    assert.deepEqual(
      cards.map((card) => /data-rule-mark="([a-z-]+)"/.exec(card)?.[1]),
      ["marked", "moves-along", undefined]
    );
    assert.deepEqual(
      numbers.map((tag) => /aria-pressed="([a-z]+)"/.exec(tag)?.[1]),
      ["true", "false", "false"]
    );
  });

  test("is the rule of an armed tile, on the marked rule's ground, with its number and the rules nested under it plain", () => {
    const { pageDef, parent } = threeRules();
    const armed = { ruleDef: parent, side: RuleSide.When, mode: "replace", tileIndex: 0, anchorTileIndex: 0 } as const;
    const { cards, numbers } = render(pageDef, { armed });
    assert.deepEqual(lit(cards), [true, false, false]);
    assert.deepEqual(lit(numbers), [false, false, false]);
    const [holding, nested, below] = grounds(cards);
    assert.equal(holding, grounds(render(pageDef, { marked: parent }).cards)[0]);
    assert.equal(nested, below);
    assert.ok(cards.every((card) => !card.includes("data-rule-mark=")));
  });

  test("is the rule whose empty side is armed, nested or not", () => {
    const { pageDef, nested, below } = threeRules();
    const at = (ruleDef: BrainRuleDef, side: RuleSide) =>
      lit(render(pageDef, { armed: { ruleDef, side, mode: "append" } }).cards);
    assert.deepEqual(at(below, RuleSide.Do), [false, false, true]);
    assert.deepEqual(at(nested, RuleSide.When), [false, true, false]);
  });
});
