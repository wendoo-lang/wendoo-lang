/**
 * The folded side panel as an overlay: which one dims, what a window that changes
 * makes of one, and the buttons over the world. That a press beside it closes it
 * and that the keyboard goes back need a browser and are not covered here.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { FoldedPanelButtons } from "./FoldedPanelButtons";
import { overlayAfterRoomChange, overlayDims, overlayTakesRoom } from "./panel-overlay";

test("the overlay dims, but on the assistant", () => {
  assert.deepEqual([overlayDims(undefined), overlayDims("world"), overlayDims("assistant")], [true, true, false]);
});

test("the editor gives the overlay room from the assistant on, until the overlay closes", () => {
  const steps = [
    { isOpen: true, dims: true, takesRoom: false },
    { isOpen: true, dims: false, takesRoom: true },
    // World again: nothing behind the overlay moves.
    { isOpen: true, dims: true, takesRoom: true },
    { isOpen: false, dims: true, takesRoom: false },
    { isOpen: true, dims: true, takesRoom: false },
  ];
  let takesRoom = false;
  for (const step of steps) {
    takesRoom = overlayTakesRoom(takesRoom, step.isOpen, step.dims);
    assert.equal(takesRoom, step.takesRoom);
  }
});

describe("a window that changes", () => {
  const closed = { isEditorOpen: false, shown: "world", holdsKeyboard: false } as const;
  const open = { isEditorOpen: true, shown: "assistant", holdsKeyboard: false } as const;
  const onWorld = { ...open, shown: "world" } as const;
  const shrinks = { previous: "beside", room: "folded" } as const;
  const shrinksFar = { previous: "beside", room: "tight" } as const;
  const cases = [
    ["folds the panel", undefined, { ...open, ...shrinks }, undefined],
    ["folds it with the keyboard in it", undefined, { ...open, ...shrinks, holdsKeyboard: true }, "assistant"],
    ["folds it so with no editor", undefined, { ...closed, ...shrinks, holdsKeyboard: true }, "panel-button"],
    ["folds it far, with no editor", undefined, { ...closed, ...shrinksFar, holdsKeyboard: true }, "panel-button"],
    ["takes the assistant into the editor", undefined, { ...open, ...shrinksFar, holdsKeyboard: true }, undefined],
    ["takes it there from the overlay", "assistant", { ...open, previous: "folded", room: "tight" }, undefined],
    ["leaves World over the editor", "world", { ...onWorld, previous: "folded", room: "tight" }, "world"],
    ["folds World with the keyboard in it", undefined, { ...onWorld, ...shrinksFar, holdsKeyboard: true }, "world"],
    ["gives the assistant back from behind World", "world", { ...open, previous: "tight", room: "folded" }, undefined],
    ["gives World back", "world", { ...onWorld, previous: "tight", room: "folded" }, "world"],
    ["gives the assistant back", undefined, { ...open, previous: "tight", room: "folded" }, undefined],
    [
      "gives the assistant back with the keyboard in it",
      undefined,
      { ...open, previous: "tight", room: "folded", holdsKeyboard: true },
      "assistant",
    ],
    ["has room again", "assistant", { ...open, previous: "folded", room: "beside" }, undefined],
    ["stays without room", "panel-button", { ...closed, previous: "folded", room: "tight" }, "panel-button"],
  ] as const;
  for (const [name, openedBy, change, after] of cases) {
    test(`${name}: ${after ? `an overlay, opened by ${after}` : "no overlay"}`, () => {
      assert.equal(overlayAfterRoomChange(openedBy, change), after);
    });
  }
});

describe("the buttons over the world", () => {
  interface PartProps {
    disabled?: boolean;
    count?: number;
    onClick?: () => void;
    "aria-expanded"?: boolean;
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

  function draw(options: { canEdit?: boolean; problemCount?: number; isPanelOpen?: boolean } = {}) {
    const pressed: string[] = [];
    const drawn = parts(
      FoldedPanelButtons({
        isPanelOpen: false,
        canEdit: true,
        problemCount: 0,
        ...options,
        onOpenPanel: () => pressed.push("panel"),
        onEditBrains: () => pressed.push("editor"),
        panelButtonRef: () => {},
        editButtonRef: () => {},
      })
    );
    const byTestId = (testId: string) => drawn.find((part) => part["data-testid"] === testId);
    return { pressed, edit: byTestId("edit-brains-over-world"), panel: byTestId("open-side-panel") };
  }

  test("open the editor and the panel", () => {
    const { pressed, edit, panel } = draw();
    edit?.onClick?.();
    panel?.onClick?.();
    assert.deepEqual(pressed, ["editor", "panel"]);
  });

  test("leave the panel in reach while brains cannot be opened", () => {
    const { edit, panel } = draw({ canEdit: false });
    assert.equal(edit?.disabled, true);
    assert.ok(!panel?.disabled);
  });

  test("tell the number of problems, where there are any, and whether the panel is open", () => {
    const counts = (problemCount: number) =>
      parts(draw({ problemCount }).edit?.children).flatMap(({ count }) => (count === undefined ? [] : [count]));
    assert.deepEqual([counts(0), counts(3)], [[], [3]]);
    assert.deepEqual(
      [false, true].map((isPanelOpen) => draw({ isPanelOpen }).panel?.["aria-expanded"]),
      [false, true]
    );
  });
});
