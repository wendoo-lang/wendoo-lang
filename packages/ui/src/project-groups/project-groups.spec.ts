/**
 * What the home screen's groups of projects hold, read from server markup.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ProjectGroupsProps } from "./ProjectGroups";
import { ProjectGroups } from "./ProjectGroups";

const own = [
  { id: "own-earlier", title: "Earlier", lastUsedAt: 1 },
  { id: "own-later", title: "Later", lastUsedAt: 2 },
];

/** The ids of the cards in `markup`, and which other controls stand among them. */
function read(markup: string) {
  return {
    cards: [...markup.matchAll(/data-project="([^"]+)"/g)].map(([, id]) => id),
    deletable: markup.split("data-project-delete").length - 1,
    creates: markup.includes("data-project-create"),
    imports: markup.includes("data-project-import"),
  };
}

/** What the first group and the copy source hold. */
function draw(props: Partial<ProjectGroupsProps>) {
  const markup = renderToStaticMarkup(
    createElement(ProjectGroups, {
      title: "Own title",
      projects: own,
      onOpen: () => {},
      onDelete: () => {},
      onCreate: () => {},
      onImport: () => {},
      ...props,
    })
  );
  const [first, second] = markup.split("data-project-copy-source").map(read);
  return { markup, first, second };
}

const copySource = {
  title: "Kept elsewhere",
  note: "Opens a copy",
  projects: [{ id: "shared", title: "Shared", lastUsedAt: 3 }],
  onCopy: () => {},
};

test("the person's group holds its projects, the one last used first, with the ways to create, import and delete", () => {
  const { markup, first, second } = draw({ note: "Own note" });
  assert.deepEqual(first, { cards: ["own-later", "own-earlier"], deletable: 2, creates: true, imports: true });
  assert.ok(markup.includes("Own title") && markup.includes("Own note"));
  assert.equal(second, undefined);
});

test("without projects the way to create one is the only card", () => {
  const { markup, first } = draw({ projects: [] });
  assert.deepEqual(first, { cards: [], deletable: 0, creates: true, imports: true });
  assert.equal(markup.split("<li").length - 1, 1);
});

test("a copy source stands apart, with the title and note it was given and nothing but its projects", () => {
  const { markup, second } = draw({ copySource });
  assert.deepEqual(second, { cards: ["shared"], deletable: 0, creates: false, imports: false });
  assert.ok(markup.includes(copySource.title) && markup.includes(copySource.note));
});

test("a copy source without projects is not shown", () => {
  assert.equal(draw({ copySource: { ...copySource, projects: [] } }).second, undefined);
});
