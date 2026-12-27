/**
 * What the picker holds with and without a second group, read from server
 * markup. The dialog around it is portaled, so server markup never holds that.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ProjectGroupsProps } from "./ProjectPickerDialog";
import { ProjectGroups } from "./ProjectPickerDialog";

const own = [
  { id: "own-older", title: "Older", updatedAt: 1 },
  { id: "own-newer", title: "Newer", updatedAt: 2 },
];

/** The ids of the cards and how many can be deleted, in the first group and in the copy source. */
function draw(props: Partial<ProjectGroupsProps>) {
  const markup = renderToStaticMarkup(
    createElement(ProjectGroups, {
      emptyStateMessage: "Empty",
      projects: own,
      onSelect: () => {},
      onDelete: () => {},
      onCreate: () => {},
      confirmingDeleteId: null,
      onConfirmingDeleteChange: () => {},
      ...props,
    })
  );
  const [first, second] = markup.split("data-project-copy-source").map((group) => ({
    cards: [...group.matchAll(/data-project="([^"]+)"/g)].map(([, id]) => id),
    deletable: group.split("data-project-delete").length - 1,
  }));
  return { markup, first, second };
}

const copySource = {
  title: "Kept elsewhere",
  note: "Opens a copy",
  projects: [{ id: "shared", title: "Shared", updatedAt: 3 }],
  onCopy: () => {},
};

test("without a copy source there is one group, newest first, whose open project cannot be deleted", () => {
  const { first, second } = draw({ activeProjectId: "own-newer" });
  assert.deepEqual(first, { cards: ["own-newer", "own-older"], deletable: 1 });
  assert.equal(second, undefined);
});

test("a copy source stands apart, with the title and note it was given and no way to delete", () => {
  const { markup, first, second } = draw({ copySource });
  assert.deepEqual(first, { cards: ["own-newer", "own-older"], deletable: 2 });
  assert.deepEqual(second, { cards: ["shared"], deletable: 0 });
  assert.ok(markup.includes(copySource.title) && markup.includes(copySource.note));
});

test("a copy source without projects is not shown", () => {
  assert.equal(draw({ copySource: { ...copySource, projects: [] } }).second, undefined);
});
