/**
 * Pins the accelerator registry against the editor's own key decisions, both
 * ways round.
 *
 * Forward: every press a contribution claims reaches a decision that does
 * something, in every mode the contribution stands in, and every press it
 * claims the browser keeps reaches none.
 *
 * Reverse: every press the decisions act on is claimed by some contribution of
 * that mode, so an accelerator nobody wrote up fails here.
 *
 * Shown: every press a contribution claims appears in one of the chip bindings
 * the help page draws, so a claim the reader never sees fails here too. The
 * other direction stays open: a binding may draw a key that is live only at
 * some moments, which the forward check cannot prove from one moment.
 *
 * The presses run through the real decision functions over one representative
 * moment per mode: a rule holding a tile on each side, and a dial of three
 * parts of one tile each with the ring on the middle one. Claims and
 * modes are asserted; the markdown a contribution emits is display prose and is
 * asserted nowhere.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { RuleSide } from "@wendoo/core/brain";
import {
  type AcceleratorBinding,
  type AcceleratorClaim,
  acceleratorsForMode,
  kAcceleratorContributions,
} from "./accelerators";
import { type EditorMode, kEditorModes } from "./editor-mode";
import { decideHistoryShortcut } from "./history-shortcut";
import {
  decideMarkedRuleKey,
  decidePageGridOperation,
  decidePageKey,
  type PageGridCell,
  pageGridRows,
  resolvePageGridCursor,
} from "./page-grid-model";
import { type PickerFacts, type PickerPress, pickerKeyEffect } from "./strip-input-model";

/** One press, as the decisions read it. */
interface Press {
  readonly key: string;
  readonly withCommand: boolean;
}

/** The keys the sweep presses, with and without the command modifier. */
const kProbedKeys: readonly string[] = [
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Enter",
  " ",
  "Escape",
  "Tab",
  "Home",
  "End",
  "Delete",
  "Backspace",
  ",",
  ".",
  '"',
  "a",
  "1",
  "+",
  "(",
  "c",
  "x",
  "v",
  "z",
  "Z",
  "y",
];

let rows: readonly (readonly PageGridCell[])[];

/** Every cell of the page's grid a press can land on. */
const kCells: readonly PageGridCell[] = [
  { kind: "handle", ruleId: "r1" },
  { kind: "tile", ruleId: "r1", side: RuleSide.When, tileIndex: 0 },
  { kind: "append", ruleId: "r1", side: RuleSide.When },
  { kind: "append-rule" },
];

before(() => {
  rows = pageGridRows([
    {
      ruleId: "r1",
      whenTileCount: 1,
      doTileCount: 1,
      whenAppendable: true,
      doAppendable: true,
      triggerSwitchable: true,
    },
  ]);
});

/** What the picker makes of `press` in `mode`, with the keyboard on the dial, or in the search box while one is open. */
function pickerEffect(mode: EditorMode, press: Press) {
  const searchIsOpen = mode === "tray-filtering";
  const on: PickerPress["on"] = searchIsOpen ? "search" : "dial";
  const facts: PickerFacts = {
    searchIsOpen,
    ringed: 1,
    firstWholeTile: 0,
    tileCount: 3,
    partStarts: [0, 1, 2],
    tileIsMarked: true,
  };
  return pickerKeyEffect({ ...press, on }, facts);
}

/** Whether `press` marks a rule, which Enter and Space do on its number as on any button. */
function marksRule(cell: PageGridCell, press: Press): boolean {
  return cell.kind === "handle" && !press.withCommand && (press.key === "Enter" || press.key === " ");
}

/** What every page-grid decision makes of `press`, over every cell. */
function gridOutcome(press: Press): string {
  return JSON.stringify(
    kCells.map((cell) => {
      const full = { ...press, placement: "on-cell" } as const;
      return [
        decidePageKey(rows, resolvePageGridCursor(rows, cell), full),
        decidePageGridOperation(cell, full) ?? null,
        marksRule(cell, press),
      ];
    })
  );
}

/** What `press` asks of the marked rule, with the keyboard on its number. */
function markedOutcome(press: Press): string {
  return JSON.stringify(decideMarkedRuleKey(press, "number") ?? null);
}

/** The step `press` takes along the editor's history, or null for none. */
function historyOutcome(press: Press): string {
  return JSON.stringify(decideHistoryShortcut(press) ?? null);
}

/** What every decision of `mode` makes of `press`, as a value two presses compare by. */
function outcome(mode: EditorMode, press: Press): string {
  const surface =
    mode === "grid-selection"
      ? gridOutcome(press)
      : mode === "rule-marked"
        ? markedOutcome(press)
        : JSON.stringify(pickerEffect(mode, press) ?? null);
  return `${surface}|${historyOutcome(press)}`;
}

/** True when `mode` acts on `press` at the moment it is probed in. */
function isLive(mode: EditorMode, press: Press): boolean {
  if (decideHistoryShortcut(press) !== undefined) return true;
  if (mode === "grid-selection") {
    for (const cell of kCells) {
      const full = { ...press, placement: "on-cell" } as const;
      if (decidePageKey(rows, resolvePageGridCursor(rows, cell), full).kind !== "inert") return true;
      if (decidePageGridOperation(cell, full) !== undefined) return true;
      if (marksRule(cell, press)) return true;
    }
    return false;
  }
  if (mode === "rule-marked") {
    const effect = decideMarkedRuleKey(press, "number");
    return effect !== undefined && effect.kind !== "none";
  }
  const effect = pickerEffect(mode, press);
  return effect !== undefined && effect.kind !== "none";
}

/** True when `mode` takes text typed into its surface. */
function takesTyping(mode: EditorMode): boolean {
  // An open search box takes characters for itself.
  return mode === "tray-filtering" || (mode === "tray-armed" && isLive(mode, { key: "a", withCommand: false }));
}

/** How a press reads in a failure message. */
function pressName(press: Press): string {
  return `${press.withCommand ? "Command+" : ""}${press.key === " " ? "Space" : press.key}`;
}

/** True when `claim` claims `press`, counting a typing claim for any single character. */
function claimCovers(claim: AcceleratorClaim, press: Press): boolean {
  if (claim.kind === "typing") return !press.withCommand && press.key.length === 1;
  if (claim.kind === "pointer") return false;
  return claim.key === press.key && (claim.withCommand ?? false) === press.withCommand;
}

/** True when `binding` draws the press `claim` names. */
function bindingDraws(binding: AcceleratorBinding, claim: AcceleratorClaim): boolean {
  if (binding.kind !== "chord") return false;
  if (claim.kind !== "key" && claim.kind !== "browser") return false;
  const withCommand = (binding.modifiers ?? []).includes("command");
  return binding.keys.includes(claim.key) && withCommand === (claim.withCommand ?? false);
}

describe("accelerator registry", () => {
  test("every contribution has a unique id and at least one claim and binding in at least one mode", () => {
    const ids = kAcceleratorContributions.map((contribution) => contribution.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const contribution of kAcceleratorContributions) {
      assert.ok(contribution.when.length > 0, `${contribution.id} stands in no mode`);
      assert.ok(contribution.claims.length > 0, `${contribution.id} claims nothing`);
      assert.ok(contribution.bindings.length > 0, `${contribution.id} draws nothing`);
      for (const binding of contribution.bindings) {
        if (binding.kind === "chord") {
          assert.ok(binding.keys.length > 0, `${contribution.id} draws a chord with no key`);
        }
      }
      for (const mode of contribution.when) {
        assert.ok(kEditorModes.includes(mode), `${contribution.id} names the unknown mode ${mode}`);
      }
    }
  });

  test("every press a contribution claims is drawn by one of its bindings", () => {
    for (const contribution of kAcceleratorContributions) {
      for (const claim of contribution.claims) {
        if (claim.kind !== "key" && claim.kind !== "browser") continue;
        const press = { key: claim.key, withCommand: claim.withCommand ?? false };
        assert.ok(
          contribution.bindings.some((binding) => bindingDraws(binding, claim)),
          `${contribution.id} claims ${pressName(press)}, which none of its bindings draw`
        );
      }
    }
  });

  test("every key a contribution claims does something in every mode it stands in", () => {
    for (const contribution of kAcceleratorContributions) {
      for (const mode of contribution.when) {
        for (const claim of contribution.claims) {
          if (claim.kind === "key") {
            const press = { key: claim.key, withCommand: claim.withCommand ?? false };
            assert.ok(isLive(mode, press), `${contribution.id} claims ${pressName(press)}, inert in ${mode}`);
          }
          if (claim.kind === "typing") {
            assert.ok(takesTyping(mode), `${contribution.id} claims typing, which ${mode} does not take`);
          }
        }
      }
    }
  });

  test("every key a contribution leaves to the browser reaches no decision", () => {
    for (const contribution of kAcceleratorContributions) {
      for (const claim of contribution.claims) {
        if (claim.kind !== "browser") continue;
        for (const mode of contribution.when) {
          const press = { key: claim.key, withCommand: claim.withCommand ?? false };
          assert.ok(!isLive(mode, press), `${contribution.id} leaves ${pressName(press)} alone, acted on in ${mode}`);
        }
      }
    }
  });

  test("every press a mode acts on is claimed by a contribution of that mode", () => {
    for (const mode of kEditorModes) {
      const claims = acceleratorsForMode(mode).flatMap((contribution) => contribution.claims);
      for (const key of kProbedKeys) {
        for (const withCommand of [false, true]) {
          const press = { key, withCommand };
          if (!isLive(mode, press)) continue;
          // A chord reading exactly as its unmodified press is the same
          // accelerator, documented once.
          if (withCommand && outcome(mode, press) === outcome(mode, { key, withCommand: false })) continue;
          assert.ok(
            claims.some((claim) => claimCovers(claim, press)),
            `${mode} acts on ${pressName(press)}, which no contribution claims`
          );
        }
      }
    }
  });

  test("every mode offers at least one contribution", () => {
    for (const mode of kEditorModes) {
      const live = acceleratorsForMode(mode);
      assert.ok(live.length > 0, `${mode} documents nothing`);
    }
    assert.deepEqual(acceleratorsForMode(undefined), []);
  });
});
