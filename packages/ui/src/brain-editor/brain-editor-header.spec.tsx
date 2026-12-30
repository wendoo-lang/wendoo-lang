/**
 * Pins what the brain editor's header stands in each of its two shapes: every
 * control once, the host's panels only where the host has them, and the states the
 * controls report. How a shape is chosen is described in `ui.instructions.md`
 * ("The editor's shapes"). Labels are display and are not asserted.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { BrainServices } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { BrainCommandHistory, BrainDef, type BrainPageDef } from "@wendoo/core/brain/model";
import { renderToStaticMarkup } from "react-dom/server";
import { Dialog } from "../ui/dialog";
import { BrainEditorHeader, type BrainEditorHeaderProps } from "./BrainEditorHeader";
import { kHistoryStepAttribute } from "./history-shortcut";
import { kPutAwayAttribute } from "./put-away";
import { kSidePanelRegionId } from "./side-panel";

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
        isSlim={false}
        brainDef={brainDef}
        pageDef={brainDef.pages().get(0) as BrainPageDef}
        pageNumber={2}
        pageCount={3}
        commandHistory={new BrainCommandHistory()}
        canUndo={true}
        canRedo={false}
        actions={[]}
        onStepToPage={() => {}}
        onChoosePage={() => {}}
        onPageMenuCloseAutoFocus={() => {}}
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

for (const isSlim of [false, true]) {
  describe(isSlim ? "the slim row" : "the full toolbar", () => {
    test("stands Undo and Redo once each, saying which has nothing to do", () => {
      const markup = render({ isSlim });
      const [undo, ...otherUndos] = tags(markup, `${kHistoryStepAttribute}="undo"`);
      const [redo, ...otherRedos] = tags(markup, `${kHistoryStepAttribute}="redo"`);
      assert.equal(otherUndos.length + otherRedos.length, 0);
      assert.ok(undo.includes('aria-disabled="false"'));
      assert.ok(redo.includes('aria-disabled="true"'));
    });

    test("stands one list of pages and one menu, and one live region", () => {
      const markup = render({ isSlim, ...kPanels });
      assert.equal(tags(markup, 'aria-haspopup="menu"').length, 2);
      assert.equal(tags(markup, 'aria-live="polite"').length, 1);
    });

    test("stands the side panel's button only for a host that has the panel", () => {
      const marker = `aria-controls="${kSidePanelRegionId}"`;
      assert.equal(tags(render({ isSlim }), marker).length, 0);
      const [button, ...others] = tags(render({ isSlim, ...kPanels }), marker);
      assert.equal(others.length, 0);
      assert.ok(button.includes('aria-expanded="true"'));
    });
  });
}

describe("the button of a side panel that the host stands outside the editor", () => {
  const button = (isSlim: boolean, isOpen: boolean, news?: { mark: string; words: string }) => {
    const markup = render({
      isSlim,
      sidePanel: { isOpen, isInRulesPlace: false, toggle: () => {}, regionId: "panel-of-the-host", news },
    });
    assert.equal(tags(markup, `aria-controls="${kSidePanelRegionId}"`).length, 0);
    const found = tags(markup, 'aria-controls="panel-of-the-host"');
    assert.equal(found.length, 1);
    return { markup, tag: found[0] };
  };

  for (const isSlim of [false, true]) {
    const shape = isSlim ? "slim row" : "full toolbar";
    test(`stands once in the ${shape}, and tells whether the panel is in sight`, () => {
      assert.ok(button(isSlim, false).tag.includes('aria-expanded="false"'));
      assert.ok(button(isSlim, true).tag.includes('aria-expanded="true"'));
    });

    test(`carries the host's news in the ${shape}, its words in the button's name`, () => {
      const { markup, tag } = button(isSlim, false, { mark: "(mark)", words: "words of the host" });
      assert.ok(markup.includes("(mark)"));
      assert.match(tag, /aria-label="[^"]+, words of the host"/);
    });
  }
});

// Named as the way back to the rules, the button would contradict itself by
// reporting an expanded panel.
test("the side panel's button reports a panel only while it is not the way back to the rules", () => {
  const reports = (isOpen: boolean) =>
    tags(
      render({ isSlim: true, sidePanel: { isOpen, isInRulesPlace: true, toggle: () => {} } }),
      `aria-controls="${kSidePanelRegionId}"`
    ).length;
  assert.deepEqual([reports(false), reports(true)], [1, 0]);
});

test("the brain's name and the documentation's button stand in the full toolbar, and in the slim row's menu", () => {
  const holds = (isSlim: boolean) => {
    const markup = render({ isSlim, ...kPanels });
    return [markup.includes("Forager"), tags(markup, 'aria-controls="docs-sidebar"').length];
  };
  assert.deepEqual(holds(false), [true, 1]);
  assert.deepEqual(holds(true), [false, 0]);
});

test("the documentation's button leaves the full toolbar where the host has it in the menu", () => {
  const markup = render({ isSlim: false, ...kPanels, docs: { isOpen: false, toggle: () => {}, isInMenu: true } });
  assert.equal(tags(markup, 'aria-controls="docs-sidebar"').length, 0);
});

test("ui.css puts away what the editor marks for it", () => {
  const css = readFileSync(fileURLToPath(new URL("../ui.css", import.meta.url)), "utf8");
  for (const makesRoomFor of ["picker", "search"]) {
    assert.ok(css.includes(`[${kPutAwayAttribute}="${makesRoomFor}"]:not(:focus-within)`), makesRoomFor);
  }
});
