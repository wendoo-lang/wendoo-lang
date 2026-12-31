/**
 * Pins the room a host's panel under the rules takes and gives: that a region
 * without one is laid out as it is, that the panel stands after the rules and
 * whatever the region stands, and that the rules scroll equally far beside the
 * open panel and over the shut one. The dialog around it is portaled and renders
 * nothing on a server, so its parts are rendered here.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { BrainRulesRegion } from "./BrainRulesRegion";
import { endRoomHeight } from "./editor-zoom";
import { kPanelUnderRulesHeight, PanelUnderRulesRegion } from "./PanelUnderRules";

/** The panel of a host, open or not, beside an open tile picker or not. */
function panelRegion(isOpen: boolean, isGivingWay = false) {
  const panel = { title: <i>title</i>, content: <b>content</b>, isOpen, setOpen: () => {} };
  return <PanelUnderRulesRegion panel={panel} isGivingWay={isGivingWay} onClosePicker={() => {}} />;
}

/** The class attribute of the region's own element. */
const regionClasses = (markup: string) => /^<section[^>]* class="([^"]*)"/.exec(markup)?.[1]?.split(" ") ?? [];

describe("a panel under the rules", () => {
  test("changes the layout of the region only where there is one", () => {
    const rules = <p>rules</p>;
    const without = renderToStaticMarkup(<BrainRulesRegion stand="rules">{rules}</BrainRulesRegion>);
    const beside = renderToStaticMarkup(
      <BrainRulesRegion stand="rules" underRules={panelRegion(false)}>
        {rules}
      </BrainRulesRegion>
    );
    assert.ok(!without.includes("data-under-rules") && !regionClasses(without).includes("flex"));
    assert.ok(regionClasses(beside).includes("flex-col"));
    assert.ok(beside.indexOf("<p>rules</p>") < beside.indexOf("data-under-rules"));
  });

  test("stands while the rules are still to come", () => {
    const markup = renderToStaticMarkup(
      <BrainRulesRegion stand="loading" underRules={panelRegion(true)}>
        {null}
      </BrainRulesRegion>
    );
    assert.ok(markup.includes("data-under-rules"));
  });

  test("always has its bar, and its content in sight only while it is open and no picker is", () => {
    const kStands = [
      { isOpen: false, isGivingWay: false, holds: false, shows: false },
      { isOpen: true, isGivingWay: false, holds: true, shows: true },
      { isOpen: true, isGivingWay: true, holds: true, shows: false },
      { isOpen: false, isGivingWay: true, holds: false, shows: false },
    ];
    for (const { isOpen, isGivingWay, holds, shows } of kStands) {
      const markup = renderToStaticMarkup(panelRegion(isOpen, isGivingWay));
      assert.ok(markup.includes("<i>title</i>"));
      assert.equal(markup.includes("<b>content</b>"), holds);
      assert.equal(holds && !markup.includes(' hidden=""'), shows);
      assert.ok(markup.includes(`aria-expanded="${shows}"`));
    }
  });
});

describe("the room at the end of the rules", () => {
  test("is that of what is docked there, seen at any zoom, without a panel", () => {
    assert.equal(endRoomHeight(0, undefined, 0.5), "0px");
    assert.equal(endRoomHeight(300, undefined, 2), "150px");
  });

  test("is at least as high as a shut panel is when it is open", () => {
    const room = endRoomHeight(52, kPanelUnderRulesHeight, 0.5);
    assert.ok(room.includes(`max(52px, ${kPanelUnderRulesHeight})`) && room.endsWith("/ 0.5)"), room);
  });
});
