/**
 * Pins what the steps of one marking come to on the history, and which rule is
 * marked once the marked one is taken out. Letting a rule go by any way but
 * Escape is `close`, and Escape is `takeBack`.
 *
 * Exercised over real rules and a real command history.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import type { BrainServices } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import {
  AddRuleCommand,
  BrainCommandHistory,
  BrainDef,
  type BrainPageDef,
  type BrainRuleDef,
  DeleteRuleCommand,
} from "@wendoo/core/brain/model";
import { flattenRules } from "./flatten-rules";
import { currentMoveDirections, MarkedRuleSteps, ruleInPlaceOf } from "./marked-rule-steps";

let services: BrainServices;

before(() => {
  services = __test__createBrainServices();
});

/** A page of the rules a, b, c and d, all at its top level, and the steps of a rule marked on it. */
function markedPage() {
  const pageDef = BrainDef.emptyBrainDef(services).pages().get(0) as BrainPageDef;
  const rules = [pageDef.children().get(0) as BrainRuleDef];
  while (rules.length < 4) rules.push(pageDef.appendNewRule() as BrainRuleDef);
  const names = new Map(rules.map((ruleDef, index) => [ruleDef, "abcd"[index]]));
  const history = new BrainCommandHistory();
  /** The page's rules in order, each after as many dots as rules it is nested under. */
  const order = () =>
    flattenRules(pageDef.children().toArray() as BrainRuleDef[])
      .map(({ ruleDef, depth }) => ".".repeat(depth) + (names.get(ruleDef) ?? "new"))
      .join(" ");
  return { pageDef, rules, history, steps: new MarkedRuleSteps(history), order };
}

describe("the steps offered where a rule stands", () => {
  test("follow from its place", () => {
    const { rules, steps } = markedPage();
    const [first, second, , last] = rules;
    assert.deepEqual(currentMoveDirections(first), ["down"]);
    assert.deepEqual(currentMoveDirections(second), ["up", "down", "indent"]);
    assert.deepEqual(currentMoveDirections(last), ["up", "indent"]);
    steps.take(second, "indent");
    assert.deepEqual(currentMoveDirections(second), ["outdent"]);
  });

  test("a step that is not offered changes nothing", () => {
    const { rules, history, steps, order } = markedPage();
    assert.equal(steps.take(rules[0], "up"), false);
    assert.equal(order(), "a b c d");
    assert.equal(history.canUndo(), false);
  });
});

describe("the steps of one marking", () => {
  test("can be undone from the first of them on, as one, and redone", () => {
    const { rules, history, steps, order } = markedPage();
    steps.take(rules[0], "down");
    assert.equal(history.canUndo(), true);
    steps.take(rules[0], "down");
    steps.take(rules[0], "indent");
    assert.equal(order(), "b c .a d");
    assert.equal(history.undoDepth(), 1);

    history.undo();
    assert.equal(order(), "a b c d");
    history.redo();
    assert.equal(order(), "b c .a d");
  });

  test("taken again by a redo are open to further steps", () => {
    const { rules, history, steps, order } = markedPage();
    steps.take(rules[0], "down");
    history.undo();
    history.redo();
    steps.take(rules[0], "down");
    assert.equal(history.undoDepth(), 1);
    history.undo();
    assert.equal(order(), "a b c d");
  });

  test("Escape puts the rule back where it was marked", () => {
    const { rules, history, steps, order } = markedPage();
    steps.take(rules[3], "up");
    steps.take(rules[3], "indent");
    assert.equal(order(), "a b .d c");
    steps.takeBack();
    assert.equal(order(), "a b c d");
    assert.equal(history.canUndo(), false);
  });

  test("letting the rule go any other way keeps them, and the next marking starts an entry of its own", () => {
    const { rules, history, steps, order } = markedPage();
    steps.take(rules[0], "down");
    steps.close();
    steps.takeBack();
    assert.equal(order(), "b a c d");
    steps.take(rules[0], "down");
    assert.equal(history.undoDepth(), 2);
    history.undo();
    assert.equal(order(), "b a c d");
  });

  test("another edit closes them, though it is undone", () => {
    const { pageDef, rules, history, steps, order } = markedPage();
    steps.take(rules[0], "down");
    history.executeCommand(new AddRuleCommand(pageDef));
    history.undo();
    steps.takeBack();
    assert.equal(order(), "b a c d", "Escape takes back open steps alone");
  });

  test("Escape after a further step takes back what came after the other edit", () => {
    const { pageDef, rules, history, steps, order } = markedPage();
    steps.take(rules[0], "down");
    history.executeCommand(new AddRuleCommand(pageDef));
    steps.take(rules[0], "down");
    steps.takeBack();
    assert.equal(order(), "b a c d new");
  });
});

describe("a tool's batch standing open", () => {
  test("takes in no step of the marked rule, and leaves Escape nothing to take back", () => {
    const { pageDef, rules, history, steps, order } = markedPage();
    steps.take(rules[0], "down");
    history.beginBatch("Apply 2 edits");
    history.executeCommand(new AddRuleCommand(pageDef));

    assert.equal(steps.take(rules[0], "down"), false);
    steps.takeBack();
    assert.equal(order(), "b a c d new");
    assert.equal(history.isBatchOpen(), true);
    history.endBatch();
    history.undo();
    assert.equal(order(), "b a c d");
  });
});

describe("the rule marked once the marked one is taken out", () => {
  test("is the one that has its number now", () => {
    const { pageDef, rules, history } = markedPage();
    history.executeCommand(new DeleteRuleCommand(rules[1]));
    assert.equal(ruleInPlaceOf(pageDef, 2), rules[2]);
  });

  test("is the last rule where none has that number, counting the rules nested under it as gone", () => {
    const { pageDef, rules, history } = markedPage();
    rules[3].indent();
    history.executeCommand(new DeleteRuleCommand(rules[2]));
    assert.equal(ruleInPlaceOf(pageDef, 3), rules[1]);
  });

  test("is none on a page left empty", () => {
    const { pageDef, rules, history } = markedPage();
    for (const ruleDef of rules) history.executeCommand(new DeleteRuleCommand(ruleDef));
    assert.equal(ruleInPlaceOf(pageDef, 1), undefined);
  });
});
