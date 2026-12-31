/**
 * What the home screen's groups of projects hold, read from server markup.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ExampleCards } from "./example-cards";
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

test("a project with a picture shows it, and one without shows a block, in the person's group and the copy source", () => {
  const { markup } = draw({
    projects: [own[0]!, { ...own[1]!, picture: "data:image/jpeg;base64,b3du" }],
    copySource: {
      ...copySource,
      projects: [...copySource.projects, { id: "pictured", title: "P", lastUsedAt: 1, picture: "/shared.jpg" }],
    },
  });
  const pictures = markup
    .split(/data-project="/)
    .slice(1)
    .map((card) => [card.slice(0, card.indexOf('"')), card.match(/<img src="([^"]+)" alt=""/)?.[1]]);

  assert.deepEqual(pictures, [
    ["own-later", "data:image/jpeg;base64,b3du"],
    ["own-earlier", undefined],
    ["shared", undefined],
    ["pictured", "/shared.jpg"],
  ]);
});

const examples = {
  title: "Ready made",
  note: "Opens a copy of one",
  examples: [
    { id: "zebra", title: "Zebra", description: "First", picture: "/zebra.webp" },
    { id: "ant", title: "Ant", description: "Second", picture: "/ant.webp" },
  ],
  onOpen: () => {},
};

test("a drawing stands in place of a picture, once in its card, out of the reach of every kind of use", () => {
  const drawing = createElement("i", { id: "drawn" });
  const { markup } = draw({
    projects: [{ ...own[0]!, picture: "/own.jpg", drawing }],
    examples: { ...examples, examples: [{ id: "drawn-example", title: "D", description: "Drawn", drawing }] },
  });

  for (const card of markup.split("data-project-examples")) {
    assert.equal(card.split("<i ").length - 1, 1);
    assert.match(card, /<div aria-hidden="true" inert=""[^>]*><i id="drawn"><\/i><\/div>/);
    assert.doesNotMatch(card, /<img/);
  }
});

/** The part of the markup that holds the examples, up to the copy source. */
function examplesPart(markup: string): string {
  return markup.split("data-project-examples")[1]!.split("data-project-copy-source")[0]!;
}

test("the examples stand between the person's projects and the copy source, in the order given, without deletion", () => {
  const { markup } = draw({ examples, copySource });
  const part = examplesPart(markup);

  assert.deepEqual(
    [...part.matchAll(/data-example="([^"]+)"/g)].map(([, id]) => id),
    ["zebra", "ant"]
  );
  assert.deepEqual(read(part), { cards: [], deletable: 0, creates: false, imports: false });
  assert.ok(part.includes(examples.title) && part.includes(examples.note));
  assert.ok(markup.indexOf("data-project-examples") > markup.lastIndexOf('data-project="own-'));
  assert.ok(markup.indexOf("data-project-examples") < markup.indexOf("data-project-copy-source"));
});

test("an example's picture is given to no screen reader", () => {
  const pictures = examplesPart(draw({ examples }).markup).match(/<img[^>]*>/g) ?? [];
  assert.equal(pictures.length, 2);
  for (const picture of pictures) assert.match(picture, /alt=""/);
});

test("no section stands for examples a host does not give", () => {
  assert.ok(!draw({}).markup.includes("data-project-examples"));
});

test("hidden when empty, the person's group goes while it holds no project, and Import stands with the examples", () => {
  const empty = draw({ hideWhenEmpty: true, projects: [], examples }).markup;
  const [ownPart, examplesOnly] = empty.split("data-project-examples");
  assert.ok(!ownPart!.includes("<h2"));
  assert.deepEqual(read(examplesOnly!), { cards: [], deletable: 0, creates: false, imports: true });

  assert.equal(draw({ hideWhenEmpty: true, examples }).markup, draw({ examples }).markup);
});

test("the person's group stays while it is empty for a host that does not hide it", () => {
  const { markup } = draw({ projects: [], examples });
  assert.ok(markup.indexOf("data-project-create") < markup.indexOf("data-project-examples"));
  assert.equal(read(examplesPart(markup)).imports, false);
});

test("the examples are inside the part that reads as busy", () => {
  // React puts preload links for the pictures ahead of the component's own one root element.
  const root = draw({ examples, isBusy: true }).markup.replace(/^(<link[^>]*>)*/, "");
  assert.match(root, /^<div aria-busy="true"[^>]*><section/);
  assert.ok(root.includes("data-project-examples"));
});

test("choosing an example names it to the host", () => {
  const chosen: string[] = [];
  /** Draws the cards, and presses the button of each as it goes. */
  function PressedCards() {
    const list = ExampleCards({ examples: examples.examples, labelledBy: "title", onSelect: (id) => chosen.push(id) });
    for (const card of list.props.children as ReactElement<{ children: ReactElement[] }>[]) {
      for (const part of card.props.children) (part.props as { onClick?: () => void }).onClick?.();
    }
    return list;
  }
  renderToStaticMarkup(createElement(PressedCards));
  assert.deepEqual(chosen, ["zebra", "ant"]);
});
