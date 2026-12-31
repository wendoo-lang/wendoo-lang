/**
 * Pins what the brain editor's header holds: every control once, both arrows with
 * any number of pages, the host's panel only where the host has it, the states the
 * controls report, and which entries each menu has. The header is described in
 * `docs/specs/live-brain-editor.md` ("The header"). Labels are display and are not
 * asserted.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu";
import type { BrainServices } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { BrainCommandHistory, BrainDef, type BrainPageDef } from "@wendoo/core/brain/model";
import { renderToStaticMarkup } from "react-dom/server";
import { Dialog } from "../ui/dialog";
import { BrainEditorHeader, type BrainEditorHeaderProps, PageList } from "./BrainEditorHeader";
import { type BrainMenuEntry, brainMenuGroups, kPageMenuGroups } from "./editor-menus";
import { kHistoryStepAttribute } from "./history-shortcut";
import { kPutAwayAttribute } from "./put-away";
import { kSidePanelRegionId } from "./side-panel";
import { menuActionsOfNothing } from "./test-only-menu-actions";

let services: BrainServices;

before(() => {
  services = __test__createBrainServices();
});

function render(props: Partial<BrainEditorHeaderProps>): string {
  const brainDef = BrainDef.emptyBrainDef(services);
  brainDef.appendNewPage();
  brainDef.setName("Forager");
  return renderToStaticMarkup(
    <Dialog open>
      <BrainEditorHeader
        isTight={false}
        brainDef={brainDef}
        pageDef={brainDef.pages().get(0) as BrainPageDef}
        pageNumber={2}
        pageCount={3}
        commandHistory={new BrainCommandHistory()}
        canUndo={true}
        canRedo={false}
        actions={menuActionsOfNothing}
        onStepToPage={() => {}}
        onChoosePage={() => {}}
        onMenuCloseAutoFocus={() => {}}
        {...props}
      />
    </Dialog>
  );
}

/** The opening tags in `markup` that carry `marker`. */
function tags(markup: string, marker: string): string[] {
  return [...markup.matchAll(/<[a-z0-9]+ [^>]*>/g)].map(([tag]) => tag).filter((tag) => tag.includes(marker));
}

const kPanels = {
  docs: { isOpen: false, toggle: () => {} },
  sidePanel: { isOpen: true, isInRulesPlace: false, toggle: () => {} },
};

test("stands Undo and Redo once each, saying which has nothing to do", () => {
  const markup = render({});
  const [undo, ...otherUndos] = tags(markup, `${kHistoryStepAttribute}="undo"`);
  const [redo, ...otherRedos] = tags(markup, `${kHistoryStepAttribute}="redo"`);
  assert.equal(otherUndos.length + otherRedos.length, 0);
  assert.ok(undo.includes('aria-disabled="false"'));
  assert.ok(redo.includes('aria-disabled="true"'));
});

test("stands the page menu and the brain menu, and one live region", () => {
  const markup = render(kPanels);
  assert.equal(tags(markup, 'aria-haspopup="menu"').length, 2);
  assert.equal(tags(markup, 'aria-live="polite"').length, 1);
});

test("stands the side panel's button only for a host that has the panel", () => {
  const marker = `aria-controls="${kSidePanelRegionId}"`;
  assert.equal(tags(render({}), marker).length, 0);
  const [button, ...others] = tags(render(kPanels), marker);
  assert.equal(others.length, 0);
  assert.ok(button.includes('aria-expanded="true"'));
});

describe("the arrows beside the page control", () => {
  // Undo and Redo report `aria-disabled` and stay in reach, so the arrows alone are `disabled`.
  const unavailable = (pageNumber: number, pageCount: number) => {
    const buttons = tags(render({ pageNumber, pageCount }), "<button");
    const control = buttons.findIndex((tag) => tag.includes('aria-live="polite"'));
    assert.equal(control, 1, "one arrow stands before the page control");
    return [buttons[0], buttons[2]].map((tag) => tag.includes('disabled=""'));
  };
  const kCases = [
    { pageNumber: 1, pageCount: 1, expected: [true, true] },
    { pageNumber: 1, pageCount: 3, expected: [true, false] },
    { pageNumber: 2, pageCount: 3, expected: [false, false] },
    { pageNumber: 3, pageCount: 3, expected: [false, true] },
  ];
  for (const { pageNumber, pageCount, expected } of kCases) {
    test(`both stand on page ${pageNumber} of ${pageCount}, unavailable where they lead nowhere`, () => {
      assert.deepEqual(unavailable(pageNumber, pageCount), expected);
    });
  }
});

test("the page menu marks the page shown, and no other", () => {
  const brainDef = BrainDef.emptyBrainDef(services);
  brainDef.appendNewPage();
  brainDef.appendNewPage();
  // A menu's content stands in a portal, which a server renders nothing of, so the list stands in one without.
  const markup = renderToStaticMarkup(
    <DropdownMenuPrimitive.Root open>
      <DropdownMenuPrimitive.Trigger />
      <DropdownMenuPrimitive.Content>
        <PageList pages={brainDef.pages().toArray()} pageNumber={2} onChoosePage={() => {}} />
      </DropdownMenuPrimitive.Content>
    </DropdownMenuPrimitive.Root>
  );
  const marks = tags(markup, 'role="menuitemradio"').map((tag) => tag.includes('aria-checked="true"'));
  assert.deepEqual(marks, [false, true, false]);
});

describe("the entries of the menus", () => {
  test("the page menu has the commands on a page, deletion apart from the others", () => {
    assert.deepEqual(kPageMenuGroups, [["rename-page", "add-page-before", "add-page-after"], ["delete-page"]]);
  });

  const kCases: { name: string; without: BrainMenuEntry[]; groups: BrainMenuEntry[][] }[] = [
    {
      name: "all of them",
      without: [],
      groups: [
        ["zoom"],
        ["rename-brain"],
        ["docs", "undo-all-changes"],
        ["copy", "paste"],
        ["save-file", "load-file", "print"],
        ["exports"],
      ],
    },
    {
      name: "one of a group left out",
      without: ["rename-brain", "docs", "exports"],
      groups: [["zoom"], ["undo-all-changes"], ["copy", "paste"], ["save-file", "load-file", "print"]],
    },
    {
      name: "whole groups left out",
      without: ["zoom", "rename-brain", "docs", "undo-all-changes", "exports"],
      groups: [
        ["copy", "paste"],
        ["save-file", "load-file", "print"],
      ],
    },
  ];
  for (const { name, without, groups } of kCases) {
    test(`the brain menu has those on the brain, ${name}`, () => {
      assert.deepEqual(brainMenuGroups(new Set(without)), groups);
    });
  }
});

describe("the button of a side panel that the host stands outside the editor", () => {
  const button = (isOpen: boolean, news?: { mark: string; words: string }) => {
    const markup = render({
      sidePanel: { isOpen, isInRulesPlace: false, toggle: () => {}, regionId: "panel-of-the-host", news },
    });
    assert.equal(tags(markup, `aria-controls="${kSidePanelRegionId}"`).length, 0);
    const found = tags(markup, 'aria-controls="panel-of-the-host"');
    assert.equal(found.length, 1);
    return { markup, tag: found[0] };
  };

  test("stands once, and tells whether the panel is in sight", () => {
    assert.ok(button(false).tag.includes('aria-expanded="false"'));
    assert.ok(button(true).tag.includes('aria-expanded="true"'));
  });

  test("carries the host's news, its words in the button's name", () => {
    const { markup, tag } = button(false, { mark: "(mark)", words: "words of the host" });
    assert.ok(markup.includes("(mark)"));
    assert.match(tag, /aria-label="[^"]+, words of the host"/);
  });
});

// Named as the way back to the rules, the button would contradict itself by
// reporting an expanded panel.
test("the side panel's button reports a panel only while it is not the way back to the rules", () => {
  const reports = (isOpen: boolean) =>
    tags(
      render({ sidePanel: { isOpen, isInRulesPlace: true, toggle: () => {} } }),
      `aria-controls="${kSidePanelRegionId}"`
    ).length;
  assert.deepEqual([reports(false), reports(true)], [1, 0]);
});

test("the documentation has no button in the header", () => {
  assert.equal(tags(render(kPanels), 'aria-controls="docs-sidebar"').length, 0);
});

test("one button in the header carries the brain's name, unless the host gives another name", () => {
  const buttonsWithName = (givenBrainName?: string) =>
    tags(render({ givenBrainName }), "<button").filter((tag) => /Forager|Herbivore/.test(tag)).length;
  assert.equal(buttonsWithName(), 1);
  assert.equal(buttonsWithName("Herbivore"), 0);
});

test("ui.css puts away what the editor marks for it", () => {
  const css = readFileSync(fileURLToPath(new URL("../ui.css", import.meta.url)), "utf8");
  for (const makesRoomFor of ["picker", "search"]) {
    assert.ok(css.includes(`[${kPutAwayAttribute}="${makesRoomFor}"]:not(:focus-within)`), makesRoomFor);
  }
});
