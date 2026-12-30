/**
 * Pins what a host can change of the editor around the rules: the row above the
 * header, the footer, and the brain's name. The dialog itself is portaled and
 * renders nothing on a server, so its parts are rendered here one by one, as
 * `brainEditorChrome` places them. Labels are display and are not asserted.
 */

import assert from "node:assert/strict";
import { afterEach, before, describe, test } from "node:test";
import type { BrainServices } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { BrainCommandHistory, BrainDef, type BrainPageDef } from "@wendoo/core/brain/model";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Dialog } from "../ui/dialog";
import { type BrainEditorConfig, BrainEditorProvider } from "./BrainEditorContext";
import type { BrainEditorDialogProps } from "./BrainEditorDialog";
import { BrainEditorHeader } from "./BrainEditorHeader";
import { BrainEditorTopRow, kCloseButtonAttribute, keyboardIsInTopRow, kTopRowAttribute } from "./BrainEditorTopRow";
import { BrainPrintTextView } from "./BrainPrintTextView";
import { BrainPrintView } from "./BrainPrintView";
import { brainEditorChrome } from "./editor-session";
import { steppedZoom } from "./editor-zoom";
import { fullToolbarWidth } from "./hooks/useEditorShape";
import { kPutAwayAttribute } from "./put-away";

let services: BrainServices;
let brainDef: BrainDef;

before(() => {
  services = __test__createBrainServices();
  brainDef = BrainDef.emptyBrainDef(services, "Forager");
});

const count = (markup: string, part: string) => markup.split(part).length - 1;

const tabs = <span>tabs</span>;

/** The editor's rows above the rules, as the dialog places the close button in them for `props`. */
function renderTop(
  props: { continuous?: boolean; hideFooter?: boolean; topRow?: ReactNode },
  isSlim: boolean,
  givenBrainName?: string
): { row: string; header: string } {
  const { closeButtonPlace } = brainEditorChrome(props);
  const row = renderToStaticMarkup(
    <BrainEditorTopRow window="roomy" isSlim={isSlim} onClose={closeButtonPlace === "top-row" ? () => {} : undefined}>
      {props.topRow}
    </BrainEditorTopRow>
  );
  const header = renderToStaticMarkup(
    <Dialog open>
      <BrainEditorHeader
        isSlim={isSlim}
        brainDef={brainDef}
        givenBrainName={givenBrainName}
        pageDef={brainDef.pages().get(0) as BrainPageDef}
        pageNumber={1}
        pageCount={1}
        commandHistory={new BrainCommandHistory()}
        canUndo={false}
        canRedo={false}
        actions={[]}
        onClose={closeButtonPlace === "header" ? () => {} : undefined}
        onStepToPage={() => {}}
        onChoosePage={() => {}}
        onPageMenuCloseAutoFocus={() => {}}
      />
    </Dialog>
  );
  return { row, header };
}

describe("the one control that closes the editor", () => {
  const kCases = [
    { name: "a modal session", props: {}, closes: ["footer"] },
    { name: "a modal session with a top row", props: { topRow: tabs }, closes: ["footer"] },
    { name: "a continuous session", props: { continuous: true }, closes: ["footer"] },
    { name: "a continuous session with a top row", props: { continuous: true, topRow: tabs }, closes: ["footer"] },
    { name: "no footer", props: { continuous: true, hideFooter: true }, closes: ["header"] },
    { name: "no footer, with a top row", props: { continuous: true, hideFooter: true, topRow: tabs }, closes: ["row"] },
    {
      name: "no footer, and a top row of nothing",
      props: { continuous: true, hideFooter: true, topRow: false },
      closes: ["header"],
    },
  ];
  for (const { name, props, closes } of kCases) {
    for (const isSlim of [false, true]) {
      test(`${name}, ${isSlim ? "slim" : "full"}: stands in the ${closes[0]}`, () => {
        const { row, header } = renderTop(props, isSlim);
        const { footerControls } = brainEditorChrome(props);
        const standing = [
          ...footerControls.filter((control) => control !== "submit").map(() => "footer"),
          ...Array(count(row, kCloseButtonAttribute)).fill("row"),
          ...Array(count(header, kCloseButtonAttribute)).fill("header"),
        ];
        assert.deepEqual(standing, closes);
      });
    }
  }
});

test("the zoom stands in the menu only where there is no footer", () => {
  const places = [{}, { continuous: true }, { continuous: true, topRow: tabs }, { continuous: true, hideFooter: true }];
  assert.deepEqual(
    places.map((props) => brainEditorChrome(props).zoomPlace),
    ["footer", "footer", "footer", "menu"]
  );
});

test("a modal session cannot be without its footer", () => {
  // @ts-expect-error OK and Cancel stand in the footer
  const props: BrainEditorDialogProps = { isOpen: true, onOpenChange: () => {}, onSubmit: () => {}, hideFooter: true };
  assert.deepEqual(brainEditorChrome(props).footerControls, ["cancel", "submit"]);
});

describe("a step of the zoom in the menu", () => {
  const kCases = [
    { zoom: 1, out: 0.9, in: 1.1 },
    { zoom: 1.1, out: 1, in: 1.25 },
    { zoom: 1.3, out: 1.25, in: 1.5 },
    { zoom: 0.5, out: undefined, in: 0.6 },
    { zoom: 3, out: 2.5, in: undefined },
  ];
  for (const { zoom, ...steps } of kCases) {
    test(`from ${zoom} goes to the next stop, and past the last to none`, () => {
      assert.deepEqual({ out: steppedZoom(zoom, "out"), in: steppedZoom(zoom, "in") }, steps);
    });
  }
});

describe("a brain the host names", () => {
  for (const isSlim of [false, true]) {
    test(`goes by that name alone in the ${isSlim ? "slim" : "full"} header, which only a screen reader is told`, () => {
      const { header } = renderTop({}, isSlim, "Herbivore");
      assert.ok(!header.includes("Forager"));
      assert.equal(count(header, "Herbivore"), 1);
      assert.match(header, /<h2[^>]*class="[^"]*sr-only[^"]*"[^>]*>Herbivore<\/h2>/);
    });
  }

  test("is printed under that name, and under its own without one", () => {
    const config: BrainEditorConfig = {
      dataTypeIcons: new Map(),
      dataTypeNames: new Map(),
      customLiteralTypes: [],
      brainServices: services,
      resolveTileVisual: () => ({ label: "", colorDef: { when: "#123456", do: "#abcdef" } }),
    };
    for (const View of [BrainPrintView, BrainPrintTextView]) {
      const print = (name?: string) =>
        renderToStaticMarkup(
          <BrainEditorProvider config={config}>
            <View brainDef={brainDef} name={name} />
          </BrainEditorProvider>
        );
      assert.match(print("Herbivore"), /<h1[^>]*>Herbivore<\/h1>/);
      assert.match(print(), /<h1[^>]*>Forager<\/h1>/);
    }
  });
});

test("the full toolbar needs less width without the brain's name, and more with a close button", () => {
  for (const pointer of ["fine", "coarse"] as const) {
    const width = (withoutBrainName: boolean, withCloseButton: boolean) =>
      fullToolbarWidth(pointer, { withoutBrainName, withCloseButton });
    assert.ok(width(true, false) < width(true, true));
    assert.ok(width(true, true) < width(false, false));
    assert.ok(width(false, false) < width(false, true));
  }
});

test("the top row is put away with the header", () => {
  const { row, header } = renderTop({ topRow: tabs }, true);
  for (const markup of [row, header]) assert.equal(count(markup, `${kPutAwayAttribute}="picker"`), 1);
});

describe("the keyboard in the top row", () => {
  afterEach(() => {
    (globalThis as { document?: unknown }).document = undefined;
  });

  test("is read from what holds it", () => {
    const inRow = { closest: (selector: string) => (selector === `[${kTopRowAttribute}]` ? {} : null) };
    for (const [activeElement, isIn] of [
      [inRow, true],
      [{ closest: () => null }, false],
      [null, false],
    ] as const) {
      (globalThis as { document?: unknown }).document = { activeElement };
      assert.equal(keyboardIsInTopRow(), isIn);
    }
  });
});
