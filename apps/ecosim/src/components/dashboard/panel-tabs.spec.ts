/**
 * The panel tabs and what they show. The components keep no state, so each is
 * called as a function and its handlers are read off the elements it returns. That
 * nothing in the panel moves as the tabs come needs a browser; pinned here is that
 * they stand in the same box as Edit Brains.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  type AssistantPanelStanding,
  initialPanelStanding,
  panelAtBrainTurn,
  panelAtEditorOpening,
  panelSetByPerson,
} from "@wendoo/assistant-panel";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import type { AssistantNews } from "@/hooks/use-assistant-news";
import { EditBrainsSection } from "./EditBrainsSection";
import { PanelCards, type PanelTab, PanelTabs, panelTabFor, WorldButton } from "./PanelTabs";

interface PartProps {
  id?: string;
  role?: string;
  tabIndex?: number;
  className?: string;
  onClick?: (event: unknown) => void;
  onPointerDown?: (event: unknown) => void;
  onKeyDown?: (event: unknown) => void;
  "aria-controls"?: string;
  "aria-labelledby"?: string;
  "aria-selected"?: boolean;
  "aria-expanded"?: boolean;
  "data-news"?: string;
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

const byTestId = (node: ReactNode, testId: string) => parts(node).find((part) => part["data-testid"] === testId);

const tabs = (shown: PanelTab, asked: unknown[] = [], news?: AssistantNews) =>
  PanelTabs({
    shown,
    onChoose: (tab, isByTouch) => asked.push([tab, isByTouch]),
    news,
    pressedWithRef: { current: undefined },
  });
const tabsOf = (node: ReactNode) => parts(node).filter(({ role }) => role === "tab");

describe("the heading of the panel", () => {
  const heading = (content?: ReactNode) =>
    byTestId(
      EditBrainsSection({ problemCount: 0, canEdit: true, loadFailure: undefined, onEdit: () => {}, tabs: content }),
      "panel-heading"
    );

  test("is one box of a fixed height, with Edit Brains or the tabs in it", () => {
    const closed = heading();
    const open = heading(tabs("world"));
    assert.equal(open?.className, closed?.className);
    assert.match(closed?.className ?? "", /\bh-\d+\b/);
    assert.ok(byTestId(closed?.children, "edit-brains"));
    assert.equal(tabsOf(closed?.children).length, 0);
    assert.ok(!byTestId(open?.children, "edit-brains"));
    assert.equal(tabsOf(open?.children).length, 2);
  });
});

describe("the tab shown", () => {
  const brain = "project:brain";
  const withProvider = panelAtEditorOpening(initialPanelStanding, true);
  const withoutProvider = panelAtEditorOpening(initialPanelStanding, false);
  const cases: readonly (readonly [string, AssistantPanelStanding, PanelTab])[] = [
    ["the editor opens with a provider in use", withProvider, "assistant"],
    ["the editor opens with none", withoutProvider, "world"],
    ["the person chose World", panelSetByPerson(withProvider, brain, false), "world"],
    ["the person chose Assistant", panelSetByPerson(withoutProvider, brain, true), "assistant"],
    [
      "the editor opens anew on a brain the person chose World for",
      panelAtEditorOpening(panelSetByPerson(withProvider, brain, false), true),
      "world",
    ],
    [
      "the editor turns here from a brain the person chose World for",
      panelAtBrainTurn(panelSetByPerson(withProvider, "project:other", false), "project:other", brain),
      "world",
    ],
  ];
  for (const [name, standing, tab] of cases) {
    test(`is ${tab} where ${name}`, () => {
      assert.equal(panelTabFor(standing, brain), tab);
    });
  }
});

describe("the tabs", () => {
  test("have one stop for Tab, the one shown, and each names what it shows", () => {
    for (const shown of ["world", "assistant"] as const) {
      const drawn = tabsOf(tabs(shown));
      const cards = parts(PanelCards({ shown, world: "world", assistant: "assistant" }));
      for (const tab of drawn) {
        assert.equal(tab.tabIndex, tab["aria-selected"] ? 0 : -1);
        const shows = cards.find(({ id }) => id === tab["aria-controls"]);
        assert.equal(shows?.role, "tabpanel");
        assert.equal(shows?.["aria-labelledby"], tab.id);
      }
      assert.equal(drawn.filter((tab) => tab["aria-selected"]).length, 1);
    }
  });

  test("ask for the other tab alone, and tell a touch from a mouse and a key", () => {
    const asked: unknown[] = [];
    const [world, assistant] = tabsOf(tabs("world", asked));
    world.onClick?.({ detail: 1 });
    assistant.onPointerDown?.({ pointerType: "mouse" });
    assistant.onClick?.({ detail: 1 });
    assistant.onPointerDown?.({ pointerType: "touch" });
    assistant.onClick?.({ detail: 1 });
    assistant.onClick?.({ detail: 0 });
    assert.deepEqual(asked, [
      ["assistant", false],
      ["assistant", true],
      ["assistant", false],
    ]);
  });

  test("pass the keyboard on by the arrows, Home and End, and show nothing by it", () => {
    for (const [key, from, to] of [
      ["ArrowRight", 0, 1],
      ["ArrowRight", 1, 0],
      ["ArrowLeft", 0, 1],
      ["Home", 1, 0],
      ["End", 0, 1],
      ["Tab", 0, undefined],
    ] as const) {
      const asked: unknown[] = [];
      const focused: string[] = [];
      const drawn = tabsOf(tabs("world", asked));
      drawn[from].onKeyDown?.({
        key,
        preventDefault() {},
        currentTarget: {
          ownerDocument: { getElementById: (id: string) => ({ focus: () => focused.push(id) }) },
        },
      });
      assert.deepEqual(focused, to === undefined ? [] : [drawn[to].id], `${key} on ${from}`);
      assert.deepEqual(asked, []);
    }
  });

  test("carry a dot on Assistant alone, only while there is news", () => {
    for (const news of ["working", "answered", undefined] as const) {
      const [world, assistant] = tabsOf(tabs("world", [], news));
      assert.equal(byTestId(world.children, "assistant-news"), undefined);
      assert.equal(byTestId(assistant.children, "assistant-news")?.["data-news"], news);
    }
  });
});

test("the button for World in the editor's top row takes a press, and tells whether World is in sight", () => {
  let presses = 0;
  const [closed, open] = [false, true].map(
    (isInSight) => parts(WorldButton({ isInSight, onPress: () => presses++, buttonRef: () => {} }))[0]
  );
  closed.onClick?.({ detail: 1 });
  assert.equal(presses, 1);
  assert.deepEqual([closed["aria-expanded"], open["aria-expanded"]], [false, true]);
});

describe("what the tabs show", () => {
  const isHidden = (part: PartProps | undefined) => /(^| )hidden( |$)/.test(part?.className ?? "");
  const cards = (shown: PanelTab | undefined) => {
    const node = PanelCards({ shown, world: "world", assistant: "assistant" });
    return { world: byTestId(node, "world-cards"), assistant: byTestId(node, "assistant-cards") };
  };

  test("is one of the two, with the assistant's panel mounted behind World", () => {
    const onWorld = cards("world");
    assert.deepEqual([isHidden(onWorld.world), isHidden(onWorld.assistant)], [false, true]);
    assert.equal(onWorld.assistant?.children, "assistant");
    const onAssistant = cards("assistant");
    assert.deepEqual([isHidden(onAssistant.world), isHidden(onAssistant.assistant)], [true, false]);
    assert.equal(onAssistant.world?.children, "world");
  });

  test("is the world's cards alone, and no tab panel, while there are no tabs", () => {
    const { world, assistant } = cards(undefined);
    assert.equal(isHidden(world), false);
    assert.equal(world?.role, undefined);
    assert.equal(assistant, undefined);
  });
});
