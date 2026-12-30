/**
 * The tabs of the brain editor, one for each creature. The component keeps no
 * state, so it is called as a function and its handlers are read off the elements
 * it returns. That the editor keeps each brain's state and stops the assistant as
 * it turns is pinned in `live-brain-edits.spec.ts` of `@wendoo/ui`.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { BrainDiagnosticEntry } from "@wendoo/bridge-app";
import { kBrainRulesRegionId } from "@wendoo/ui";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import type { Archetype } from "@/brain/actor";
import { CreatureTabs, type CreatureTabsProps, tabAfterKey } from "./CreatureTabs";

interface PartProps {
  id?: string;
  role?: string;
  tabIndex?: number;
  count?: number;
  diagnostics?: readonly BrainDiagnosticEntry[];
  onClick?: () => void;
  onKeyDown?: (event: unknown) => void;
  "aria-controls"?: string;
  "aria-selected"?: boolean;
  "data-testid"?: string;
  children?: ReactNode;
}

/** The props of every element in `node`, none of its components drawn. */
function parts(node: ReactNode): PartProps[] {
  return Children.toArray(node).flatMap((child) => {
    if (!isValidElement(child)) return [];
    const { props } = child as ReactElement<PartProps>;
    return [props, ...parts(props.children)];
  });
}

const problem: BrainDiagnosticEntry = { code: 1008, location: "Page 1/Rule 1", message: "message" };

function tabs(props: Partial<CreatureTabsProps> = {}, asked: Archetype[] = []): ReactNode {
  return CreatureTabs({
    shown: "herbivore",
    onShow: (archetype) => asked.push(archetype),
    problems: { carnivore: [], herbivore: [], plant: [] },
    ...props,
  });
}

const tabsOf = (node: ReactNode) => parts(node).filter(({ role }) => role === "tab");

describe("the creature tabs", () => {
  test("have one stop for Tab, the creature shown", () => {
    const drawn = tabsOf(tabs());
    assert.deepEqual(
      drawn.map((tab) => [tab["aria-selected"], tab.tabIndex]),
      [
        [false, -1],
        [true, 0],
        [false, -1],
      ]
    );
    assert.ok(drawn.every((tab) => tab["aria-controls"] === kBrainRulesRegionId));
  });

  test("ask for a creature that is pressed, and not for the one shown", () => {
    const asked: Archetype[] = [];
    for (const tab of tabsOf(tabs({}, asked))) tab.onClick?.();
    assert.deepEqual(asked, ["carnivore", "plant"]);
  });

  test("move by Left and Right, around the ends too, and by Home and End", () => {
    for (const [key, from, to] of [
      ["ArrowRight", "carnivore", "herbivore"],
      ["ArrowRight", "plant", "carnivore"],
      ["ArrowLeft", "herbivore", "carnivore"],
      ["ArrowLeft", "carnivore", "plant"],
      ["Home", "plant", "carnivore"],
      ["End", "carnivore", "plant"],
      ["Tab", "carnivore", undefined],
      ["ArrowDown", "carnivore", undefined],
    ] as const) {
      assert.equal(tabAfterKey(key, from), to, `${key} on ${from}`);
    }
  });

  test("give the tab moved to the keyboard and show it at once", () => {
    const asked: Archetype[] = [];
    const drawn = tabsOf(tabs({}, asked));
    const focused: string[] = [];
    drawn[1].onKeyDown?.({
      key: "ArrowRight",
      preventDefault() {},
      currentTarget: {
        ownerDocument: { getElementById: (id: string) => ({ focus: () => focused.push(id) }) },
      },
    });
    assert.deepEqual(asked, ["plant"]);
    assert.deepEqual(focused, [drawn[2].id]);
  });
});

describe("the problems of a creature's brain", () => {
  test("are counted by a control beside its tab, which opens the list of them", () => {
    const node = tabs({ problems: { carnivore: [], herbivore: [], plant: [problem, problem] } });
    const all = parts(node);
    assert.deepEqual(
      ["carnivore", "herbivore", "plant"].map((archetype) =>
        all.some((part) => part["data-testid"] === `${archetype}-problems`)
      ),
      [false, false, true]
    );
    assert.deepEqual(
      all.flatMap(({ count }) => count ?? []),
      [2]
    );
    assert.deepEqual(
      all.flatMap(({ diagnostics }) => diagnostics ?? []),
      [problem, problem]
    );
    const list = all.find(({ role }) => role === "tablist");
    assert.equal(
      parts(list?.children).filter((part) => part["data-testid"]).length,
      0,
      "the tab list holds tabs alone"
    );
  });
});
