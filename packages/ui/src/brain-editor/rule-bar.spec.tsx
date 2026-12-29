/**
 * Pins which controls of the rule bar can be used where a rule stands, and what
 * the rule's menu holds. Structure only: a control is found by its data
 * attribute and read for its state. The menu's panel is a portal, which server
 * markup does not hold, so its entries are read from the list behind them.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { BrainEditorProvider } from "./BrainEditorContext";
import type { RuleMoveDirection } from "./page-grid-model";
import { RuleBar } from "./RuleBar";
import { ruleMenuOperations } from "./RuleMenu";

/** The rule bar of rule 7, which can take the steps `directions`. */
function render(directions: readonly RuleMoveDirection[], isBusy = false): string {
  return renderToStaticMarkup(
    <BrainEditorProvider config={{ dataTypeIcons: new Map(), dataTypeNames: new Map(), customLiteralTypes: [] }}>
      <RuleBar
        lineNumber={7}
        directions={directions}
        isBusy={isBusy}
        onStep={() => {}}
        onOperate={() => {}}
        onClose={() => {}}
        onKeyEffect={() => {}}
      />
    </BrainEditorProvider>
  );
}

/** The opening tags of the buttons in `markup`. */
function buttons(markup: string): string[] {
  return markup.match(/<button\b[^>]*>/g) ?? [];
}

/** The steps whose arrow can be used, from left to right. */
function usableSteps(markup: string): (string | undefined)[] {
  return buttons(markup)
    .filter((tag) => tag.includes("data-rule-step=") && !tag.includes('aria-disabled="true"'))
    .map((tag) => /data-rule-step="([a-z]+)"/.exec(tag)?.[1]);
}

/** What each control asks for, from left to right: a step, an operation, the menu or to close. */
function controlsInOrder(markup: string): (string | undefined)[] {
  return buttons(markup).map(
    (tag) => /data-rule-(?:step|operation)="([a-z-]+)"/.exec(tag)?.[1] ?? /data-rule-(menu|bar-close)=/.exec(tag)?.[1]
  );
}

describe("the rule bar", () => {
  test("holds a new rule above between the arrows and the menu", () => {
    assert.deepEqual(controlsInOrder(render([])), [
      "delete",
      "up",
      "down",
      "outdent",
      "indent",
      "insert-above",
      "menu",
      "bar-close",
    ]);
  });

  test("offers the steps the rule can take and no other", () => {
    assert.deepEqual(usableSteps(render(["up", "down", "indent"])), ["up", "down", "indent"]);
    assert.deepEqual(usableSteps(render(["outdent"])), ["outdent"]);
    assert.deepEqual(usableSteps(render([])), []);
  });

  test("leaves an arrow that cannot be used able to hold the keyboard", () => {
    for (const tag of buttons(render([]))) assert.doesNotMatch(tag, /\sdisabled=/);
  });

  test("names the rule by its number on every control", () => {
    const controls = buttons(render(["up"])).filter((tag) => !tag.includes("data-rule-step="));
    assert.equal(controls.length, 4);
    for (const tag of buttons(render(["up"]))) assert.match(tag, /aria-label="[^"]*\b7\b/);
  });

  test("deletes and adds nothing while a tool is part way through an edit", () => {
    for (const operation of ["delete", "insert-above"]) {
      const tagOf = (isBusy: boolean) =>
        buttons(render([], isBusy)).find((tag) => tag.includes(`data-rule-operation="${operation}"`));
      assert.match(tagOf(true) ?? "", /aria-disabled="true"/);
      assert.match(tagOf(false) ?? "", /aria-disabled="false"/);
    }
  });
});

describe("the rule's menu", () => {
  test("holds the two pastes only while a rule is on the clipboard", () => {
    const without = ruleMenuOperations(false);
    assert.deepEqual(without, ["insert-above", "insert-below", "copy", "cut"]);
    assert.deepEqual(ruleMenuOperations(true), [...without, "paste-above", "paste-below"]);
  });
});
