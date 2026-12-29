/**
 * Pins what both prints of a brain show of its rules, the visual one and the
 * text-only one: each rule's own trigger mode, its number as the editor counts
 * it, and no rule comment.
 *
 * The mode words are read from the localizer, never spelled here.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { RuleTriggerMode } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import type { BrainDef, BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { createDefaultLocalizer } from "@wendoo/core/localization";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BrainEditorProvider } from "./BrainEditorContext";
import { BrainPrintTextView } from "./BrainPrintTextView";
import { BrainPrintView } from "./BrainPrintView";
import { makeActuator, makeBrain, makeSensor } from "./test-only-rule-fixtures";
import { triggerModeLabel } from "./trigger-mode";

const services = __test__createBrainServices();
const sensor = makeSensor(services, "print-sensor");
const actuator = makeActuator(services, "print-actuator");
const localizer = createDefaultLocalizer();
const kComment = "print-comment";

const word = (mode: RuleTriggerMode) => triggerModeLabel(mode, localizer).toUpperCase();

/**
 * A page of these rules, by the numbers the editor shows:
 *
 *   1 when, commented
 *     2 when, blank, holding rule 3
 *       3 when
 *   4 else, no WHEN tile
 *   5 then
 *   6 when, blank
 */
function nestedBrain(): BrainDef {
  const { brainDef, pageDef, ruleDef: first } = makeBrain(services, [sensor], [actuator]);
  first.setComment(kComment);
  const third = first.appendNewRule().appendNewRule();
  third.do().appendTile(actuator);
  const otherwise = (pageDef as BrainPageDef).appendNewRule() as BrainRuleDef;
  otherwise.setTrigger(RuleTriggerMode.Otherwise);
  otherwise.do().appendTile(actuator);
  const then = pageDef.appendNewRule() as BrainRuleDef;
  then.setTrigger(RuleTriggerMode.Then);
  then.when().appendTile(sensor);
  then.do().appendTile(actuator);
  pageDef.appendNewRule();
  return brainDef;
}

function print(view: typeof BrainPrintView | typeof BrainPrintTextView): string {
  return renderToStaticMarkup(
    createElement(
      BrainEditorProvider,
      { config: { dataTypeIcons: new Map(), dataTypeNames: new Map(), customLiteralTypes: [] } },
      createElement(view, { brainDef: nestedBrain() })
    )
  );
}

/** The text of every element of `markup` whose class list is `className`, in order. */
function textsOf(markup: string, className: string): string[] {
  return [...markup.matchAll(new RegExp(`class="${className}"[^>]*>([^<]*)<`, "g"))].map((match) => match[1]);
}

describe("the printed brain", () => {
  const markup = print(BrainPrintView);

  test("heads each rule with its own trigger mode", () => {
    assert.deepEqual(textsOf(markup, "brain-print-chip brain-print-chip-when"), [
      word(RuleTriggerMode.When),
      word(RuleTriggerMode.When),
      word(RuleTriggerMode.When),
      word(RuleTriggerMode.Otherwise),
      word(RuleTriggerMode.Then),
    ]);
  });

  test("numbers its rules as the editor does, leaving out the blank one that holds nothing", () => {
    assert.deepEqual(textsOf(markup, "brain-print-rule-number"), ["1", "2", "3", "4", "5"]);
  });

  test("shows no rule comment", () => {
    assert.ok(!markup.includes(kComment), markup);
  });
});

describe("the text-only print", () => {
  const markup = print(BrainPrintTextView);
  /** The WHEN cell of each printed rule. */
  const whenCells = textsOf(markup, "brain-print-text-td").filter((_, index) => index % 2 === 0);

  test("names a mode other than WHEN in the rule's cell, alone where the side holds no tile", () => {
    assert.equal(whenCells.length, 5);
    assert.equal(whenCells[3], word(RuleTriggerMode.Otherwise));
    assert.ok(whenCells[4].startsWith(`${word(RuleTriggerMode.Then)} `) && whenCells[4].includes("print-sensor"));
    for (const cell of whenCells.slice(0, 3)) assert.ok(!cell.startsWith(word(RuleTriggerMode.When)), cell);
  });

  test("numbers its rules as the editor does, leaving out the blank one that holds nothing", () => {
    assert.deepEqual(textsOf(markup, "brain-print-text-td brain-print-text-td-num"), ["1", "2", "3", "4", "5"]);
  });

  test("shows no rule comment", () => {
    assert.ok(!markup.includes(kComment), markup);
  });
});
