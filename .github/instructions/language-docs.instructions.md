---
applyTo: "packages/docs/**,packages/core/src/docs/**,apps/ecosim/src/docs/**,apps/ecosim/extensions/**/*.md"
---

<!-- Last reviewed: 2026-12-29 -->

# Language Docs -- Writing Pages and the Docs Package

This file has two parts. "Writing a Docs Page" governs the words on every page a user reads: the
core pages, an app's own pages, and the page a tile library ships. "The Docs Package" governs the
code that shows them.

# Writing a Docs Page

## The Principle: Highlights, Not Completeness

**Push back against completeness.** A page that states everything true about its subject becomes a
wall of text, and nobody reads it. One such page also teaches the reader to skip the rest. A page
states the few most important facts, shows an example, and stops.

The reader is a capable person new to programming, often with the editor open beside the page, who
wants to know what a thing does and how to use it. They scan. They learn the rest by trying it.

Before keeping a sentence, ask: **would most readers miss this if it were gone?** If only a few
would, or only once in a while, cut it. "It is true" and "it was on the page before" are not
reasons to keep a sentence. When a page grows, something else on it goes.

Exact and complete behavior belongs in `docs/specs`. What only the assistant needs belongs in the
page's `assistant` block. A docs page is neither.

## What Stays and What Goes

Keep:

- what it does, in a sentence or two;
- an example that works;
- each parameter, with its default and its unit, because a user learns them nowhere else;
- the one to four facts that explain a surprise most users will meet, such as a rule that fires on
  every frame, or an action that is dropped while another is running.

Cut:

- edge cases, rare interactions, and what happens with odd input;
- **nothing** handling, repeated page after page: the page on nothing covers it, and a tile's page
  mentions it only when it is central to that tile;
- rules of the whole language (how a value counts as true, when a child rule is evaluated, what
  resets on entering a page), unless they are the surprise for this tile;
- what the editor shows by itself: where a tile may be placed, what it offers, what it reports as a
  problem, the order of parameters, the buttons of a dialog;
- how it works inside: update rates, rounding, formulas, exact angles, limits;
- "Input", "Output" and "Behavior" sections that say the summary again at length;
- "Parameters: None", and any other section with nothing in it;
- a walk through an example that its picture and captions already explain;
- what a page it links to says.

Round a figure where the exact one does not help: "about a second", not "0.975 seconds". A page may
simplify, but it is never wrong. If the short version of a fact would mislead, leave the fact out or
say it properly.

## The Shape of a Page

**The example comes first.** It stands directly under the summary, above every heading. Readers look
at the example before they read, and many read nothing else.

A tile page:

1. the tile's own chip;
2. the title;
3. the summary: one to three short sentences;
4. one example, or two that show different uses;
5. **Parameters** (or **Modifiers**), as a table with one short line for each;
6. **Good to Know**: at most four bullets, one or two sentences each;
7. **See Also**: the two to four pages a reader is likely to want next;
8. the `assistant` block, where the page has one.

Leave out any part the tile does not need. A modifier, a parameter word, a sound or an accessor
often needs only the chip, the title, the summary, an example and See Also.

A concept page opens with the idea in two or three sentences, then an example, then a few short
sections, each with one point. An example that belongs to a later section stands at the top of that
section. A page of recipes is a list of examples, each with a heading that names the goal and a
sentence or two.

A pattern page shows its rules first, then says what each does in a sentence or two, then suggests a
few changes to try.

Rough sizes, as words of prose: 20 to 60 for a small tile, 60 to 150 for most tiles, up to 250 for the
largest, and 150 to 400 for a concept or a pattern. These are a sense of scale, not targets: a page
that is done at 30 words is done, and a page well past them is almost always doing the spec's job.

Write short paragraphs, of three sentences at most, and short bullets. A table cell holds a phrase or
a sentence, never a paragraph.

`tiles/shaper-threshold.md` and `concepts/rule-evaluation.md` in core, and `tiles/see.md`,
`tiles/modifier-wall.md` and `patterns/hunt-and-eat.md` in the ecosim app, are pages to follow.

## Examples

- An example shows the most common use, with as few rules and tiles as make the point.
- Each rule may carry a short caption, in its `comment`. Text around an example says only what the
  rules and the captions do not.
- Sample rules avoid parentheses, and use a child rule rather than `and` where that is clean.

## Voice

Plain adult language a beginner can follow: short concrete sentences, ordinary words, no baby talk.
Restraint means fewer facts, not vaguer ones.

- Use the standard terms: a tile **returns** a value, a parameter is **optional** and **defaults to**
  a value, a tile **resets**. These help a person learning to program. Do not invent a softer
  stand-in, or an image for something that has a name: "upper threshold", not "the high line";
  "nested rules", not "a staircase".
- A tile, a number or a word does not "say" or "give" anything.
- A tile named in a page's prose is written as its link (`` `tile:<tileId>` ``), never as a bare word such as
  "the hear tile".
- A library page names another tile of its own library by full tile id, under the coordinate the library is
  published as, in links and in `brain` fences alike. `${tileId}` is for the page's own tile only.
- A condition is "true" or "false", or "yes" or "no" where that reads better. A string is "text" or
  "a text value", never "a text".
- One run of a brain's rules is a **frame**. A rule is **evaluated** on a frame, and **fires** when its
  condition is true.
- The value **nothing** shares its name with an ordinary word. Where a sentence could be read the
  wrong way ("nothing is false"), reword it: "**nothing**, which means there is no value at all,
  counts as false".
- An optional parameter is never mentioned without its default.
- The rules for comments and developer prose in `global.instructions.md`, ASCII included, do not
  apply to docs pages.

## The Parts the Assistant Reads

The AI assistant is given two parts of a tile's page: the summary (everything between the title and
the first example, rule or heading) and the `assistant` block. So:

- the summary makes sense alone, and names what matters most about using the tile;
- the `assistant` block is written for a model, not a person. It may be denser and more exact than the
  page, and shortening a page is no reason to shorten it. It uses "true" and "false", "Boolean",
  "string" and "think". It does not repeat defaults, ranges and units, which the assistant reads
  from the argument grammar.

## Before You Finish

- Read the page as someone seeing it for the first time. Would you read all of it?
- Delete each sentence in turn. Put back only those whose absence hurts.
- When a default, a range or a unit changes in the code, change its page in the same change.
- When a claim is false, correct it or cut it.

# The Docs Package

`packages/docs` is a **source-only** React component library providing the shared documentation
sidebar, markdown renderer, and standalone docs page. No build step -- consuming apps resolve
TypeScript source directly via Vite aliases and tsconfig path mappings.

## Key Constraints

- **No path aliases** within this package -- use relative imports only
- **No app-specific types** (Archetype, Actor, etc.)
- Depends on `@wendoo/ui` for brain editor types and utilities
- Depends on `@wendoo/core` for brain tile definitions and docs content

## Package Layout

```
src/
  index.ts                Barrel export
  DocsRegistry.ts         Data store: tiles, patterns, concepts collections
  DocsSidebarContext.tsx   Provider, useDocsSidebar(), state management
  DocsSidebar.tsx          Slide-out sidebar (desktop) / fullscreen overlay (mobile)
  DocsPage.tsx             Standalone full-page docs view with URL sync
  DocMarkdown.tsx          Markdown renderer with brain-fence, tile-ref and concept-ref support
  DocsRule.tsx             Rule/tile chip rendering components
  BrainCodeBlock.tsx       Renders brain code fences as visual tiles/rules
  DocsPrintView.tsx        Print-friendly documentation layout
  AcceleratorHelp.tsx      The Keyboard category: live section plus full key reference
  brain-fence.ts           The ```brain``` fence grammar: shapes, meta tokens, tile resolution
  buildDocsRegistry.ts     Factory + shared manifest types
```

## Core Architecture

- **DocsRegistry**: Pure data store with three collections (tiles, patterns, concepts),
  keyed by ID. Populated once at startup via `registry.register(entries)`.
- **DocsSidebarContext**: React context with panel visibility, tab state, navigation,
  and `openDocsForTile`, which opens the page `docsPageForTile` names: the tile's own
  entry when the registry holds one, else the Variables or Literals concept page for a
  variable or literal tile.
- **buildDocsRegistry**: Merges core docs (from `@wendoo/core/docs`) with optional
  app-specific entries. Apps supply `{ meta, content }` for tiles and patterns.
- **DocsPage**: Full-page view with URL sync (`/docs/{tab}/{entryKey}`).
- **Unlisted tile entries**: a `DocsTileEntry` carrying no `category` is in no
  list and no search result -- `listedTileEntries` in `DocsSidebar.tsx` and the
  registry's `tileCategories` both skip it -- yet opens by its tile id like any
  other entry: from a `tile:` reference, `openDocsForTile`, or its
  `/docs/tiles/<tileId>` page. Use it for a page reached only from the pages
  and tiles that point to it.
- **Entries no tile stands for**: a `DocsTileEntry` may carry its own `label`
  and `iconUrl`, which the docs show for it while the tile catalog holds no
  tile under its `tileId`; a tile the catalog holds always shows its own.
  `tileEntryVisual` in `DocsSidebar.tsx` is the one resolution, read by the
  list card, the search, and the no-docs fallback; a `tile:` reference to the
  entry draws the same label and icon, in `DocMarkdown` and `DocsPrintView`
  alike. Use it for a page naming
  something no tile is. A type no variable factory tile stands for keys its
  page under the id that factory tile would hold, so the type has one page
  under one id -- listed once, its deep link unchanged -- whether or not a
  factory stands for it.
- **Tile chrome**: `DocsRule.tsx` draws its own read-only tile and rule chrome, but
  from the same source as the editor -- the `--color-brain-*` tokens, which it picks
  up by inheritance from whichever host app renders it, the shared derivation in
  `@wendoo/ui/brain-editor/tile-visual-utils`, the tile sizes of
  `@wendoo/ui/brain-editor/tile-size`, and the panels behind the tiles that
  belong together, which `BrainCodeBlock.tsx` reads from core's own parse of
  each side. See the color token contract
  in `ui.instructions.md`. A literal of an app-defined type draws its value as the
  editor does where the app passes its `customLiteralTypes` to `DocsSidebarProvider`
  and `DocsPage`, the same ones its `BrainEditorConfig` takes.

## Tab Taxonomy -- Three Collections and the Keyboard Category

`DocTab` has four members. `tiles`, `patterns` and `concepts` are registry
collections a reader navigates into, each with a list view and a detail view
keyed by entry id. `keyboard` is a fourth TOP-LEVEL category and holds no
registry entries: it renders `AcceleratorHelp` directly in place of a list, has
no detail view, and never sets `navKey`.

Four places carry the taxonomy and must stay in step:

- `DocTab` in `DocsSidebarContext.tsx`;
- `TABS` in `DocsSidebar.tsx`, which draws the tab bar, and the `activeTab`
  branch below it that renders each tab's body;
- the search live region in `DocsSidebar.tsx`, which counts registry entries and
  therefore says nothing for `keyboard`;
- `VALID_TABS` in `DocsPage.tsx`, which is what makes `/docs/keyboard` a real
  standalone route rather than a fallback to Tiles.

The keyboard category's content comes from `kAcceleratorContributions` in
`@wendoo/ui/brain-editor/accelerators`, not from the registry. A
contribution carries structured keys -- `bindings`, each a chord of modifiers
plus the keys any one of which completes it, or a named gesture -- so the page
can draw one bordered chip per key. Modifiers are drawn as glyphs on macOS and
spelled out everywhere else by `acceleratorChips`. Contributions carry no
markdown; long-form prose belongs in a concept page.

`accelerators.spec.ts` in `packages/ui` runs the drift checks that keep the
category honest: every claimed press acts in every mode it is claimed for, every
press left to the browser reaches no decision, every press a mode acts on is
claimed, and every claimed press is drawn by one of that contribution's
bindings. A binding may draw a key no claim covers, which is how a press live
only at some moments still gets documented.

## The Live Section Needs an Editor

`AcceleratorHelp` shows a "Right now" section only while `editorMode` in
`DocsSidebarContext` names a mode. The mode arrives through
`docsIntegration.reportMode`, which `BrainEditorDialog` calls on every change
and calls with `undefined` when it closes or unmounts. With no editor -- closed,
or the standalone `/docs` route, which wires no editor at all -- the section is
absent entirely and only the full reference renders. A 250 ms trailing debounce
holds the previous mode's rows through fast transitions.

`docsIntegration` is optional on `BrainEditorConfig` and so is `reportMode`.
The brain editor must keep working in a host that installs no docs provider;
such a host simply gets no keyboard reference.

## Brain Editor Integration

The docs package does not import from the brain editor context. Integration uses
dependency inversion through `BrainEditorConfig`:

- `onTileDocs` -- opens a tile's documentation from the editor (hidden when not provided)
- `docsIntegration` -- `{ isOpen, toggle, close }` for Documentation in the editor's `...` menu (left out when not provided)

The host app wires these via `useDocsSidebar()` callbacks.

## Panel Footprint -- `--docs-panel-inset`

`DocsSidebar` publishes its footprint through the inset seam `packages/ui`
owns, `publishInset(kDocsPanelInsetVar, value)` from
`@wendoo/ui/ui/surface-insets`: the share of the viewport width the
open desktop panel covers, written as a CSS percentage, and `0%` whenever it
covers nothing a desktop layout has to avoid -- closed, unmounted, or in the
mobile full-screen shape. The seam writes the value onto the elements that read
it, and only onto those.

**Never write this property onto `document.documentElement`.** Custom
properties inherit, so a write on the root invalidates style recalculation for
every element in the document -- with the brain editor open on a large brain
that is ~336ms per write, and the resize separator writes per pointer event.
`DocsSidebar.spec.ts` pins that the panel names `documentElement` nowhere.

Three places write it and all must stay in step:

- the effect keyed on the open flag, the mobile flag, and the settled width,
  which also withdraws the footprint when the sidebar unmounts;
- the resize separator's pointer-move handler, which republishes beside the
  inline width it applies to the `aside`, so consumers follow a live drag
  without a React render per pointer event;
- its drag-end handler, which writes the settled width and footprint together
  before handing the width back to React. It leaves the inline width standing:
  clearing it reverts the panel to the last committed width until React's
  commit lands, which on a slow machine paints as a jump opposite to the drag.

The drag-end handler runs on `pointerup`, on `pointercancel` and on
`lostpointercapture`, and the first of the three to arrive settles the width
while the rest find no drag recorded. A drag ends no other way, so the
pointer-move handler carries the last resort: `separatorMoveAction` in
`DocsSidebar.tsx` reads a move carrying no held button while a drag is recorded
as a drag that ended out of the separator's hearing, and ends it without moving
the panel edge. Without that reading the panel follows a bare hover -- the
separator behaves as though grabbed, and closing and reopening the panel does
not clear it, because the drag record is a ref on a component the desktop panel
never unmounts. `DocsSidebar.spec.ts` pins both halves.

Keep the value a percentage: the panel's own width is viewport-relative, so a
window resize reflows consumers with no listener.

`packages/ui`'s `DialogContent` is the consumer -- every dialog centres itself
in the width this leaves free rather than sliding under the panel. Nothing in
the type system checks the pairing; `ui.instructions.md` carries the consumer's
half.

## Markdown Syntax Extensions

**Brain code fences** render visual tile/rule blocks:

    ```brain
    [{ "when": ["tile.sensor->sensor.see"], "do": ["tile.actuator->actuator.move"] }]
    ```

Accepted JSON formats: array of rules, clipboard wrapper (`{ ruleJsons }`), single tile
(`{ tile }` or `{ tileId }`), multiple tiles (`{ tiles }`). All support optional `catalog`
for local variables/literals. Fence meta tokens: `noframe`, `do`.

A rule object is the `RuleJson` shape the editor serializes, so a copied rule pastes into a
page verbatim. Its optional `trigger` names the mode arming the rule -- `"otherwise"` or
`"then"` -- and an absent `trigger` reads as `"when"`:

    ```brain
    {
      "ruleJsons": [
        { "version": 1, "when": ["tile.sensor->sensor.see"], "do": ["tile.actuator->actuator.eat"] },
        { "version": 1, "trigger": "otherwise", "when": [], "do": ["tile.actuator->actuator.move"] }
      ]
    }
    ```

The rule's capsule reads the mode's display word (WHEN / ELSE / THEN) in that mode's chrome,
from the same `triggerModeLabel` and `--color-brain-capsule*` tokens the editor's trigger
switch uses, and the copy affordance carries the mode into the destination brain.

`brain-fence.ts` owns the grammar: both `DocMarkdown` and `DocsPrintView` parse fences
through it, so the two surfaces accept exactly the same shapes.

**Inline tile refs**: `` `tile:tile.op->add` `` renders as a colored tile chip.

**Inline concept refs**: `` `concept:nothing` `` renders as a link reading the concept page's
registered title, opening that page. Write the reference where the title would stand in the
sentence: `` `concept:nothing` has the details. ``

A tile ref naming a tile the catalog does not hold draws the label and icon of the registry entry
it names while that entry carries a label. Any other tile ref naming a tile the catalog does not
hold, and a concept ref naming a concept the registry does not hold, render the id as
warning-colored code. `DocMarkdown` and `DocsPrintView` both resolve both forms; the print view
prints a concept ref as the title alone.
`core-content-concept-refs.spec.ts` sweeps the core content's concept refs against the core
manifest's concept ids, and `core-content-tile-refs.spec.ts` its tile refs against the core
catalog.

**Inline tag pills**: `` `tag:Operator;color:#FFE500` `` renders as a colored badge.

**Assistant fences**: a fence whose info string is `assistant` holds the notes the
assistant reads beside a tile's name, description and argument grammar
(`assistantSectionFromMarkdown` in `packages/assistant-bridge`). A core concept page may
carry one too, at its end: `languageGrammarLegend` serves it after the language's fixed
rules, under the page's registered title, so it holds what belongs to a group of tiles
rather than to one. It is raw text: plain sentences or `- ` lines, tiles
named in plain words, no `tile:` or `concept:` refs. `DocMarkdown` shows it closed under a
toggle; `DocsPrintView` prints nothing for it.

## Doc Content Sources

- **Core docs**: `packages/core/scripts/build-docs.js` reads the markdown under
  `packages/core/src/docs/content/{locale}/` and writes one module per locale straight into
  core's build output, at `dist/{node,esm}/docs/_generated/{locale}.js`, reached as
  `@wendoo/core/docs/{locale}`. Nothing under core's `src/` imports it, so a docs
  edit needs only `npm run build:docs` -- no compiler pass. A change to the manifest
  (`packages/core/src/docs/manifest.ts`: a page or entry added, removed or renamed) also needs
  core's `npm run build:node` before the docs specs read it, because they import the manifest
  from core's build output.
- **App docs**: Loaded at build time via Vite `import.meta.glob` with `?raw`, passed to `buildDocsRegistry()`
- **Manifests**: Map tile IDs to content keys, tags, and categories

Core content ships to every app, so a fence there may name only tiles the core catalog
holds plus the fence's own `catalog` entries. An app-only tile id draws in the app that
registers it and drops silently in the other, because `resolveBrainFenceTiles` skips an id
nothing resolves. `core-content-fences.spec.ts` sweeps the markdown under
`packages/core/src/docs/content` for both halves -- every fence parses, and every tile id
resolves -- reading the markdown source, so an edit is swept before core's `build:docs`
runs. It resolves the `${tileId}` placeholder the way `DocsRegistry.register` does, and
names the tile pages the core manifest registers no entry for, whose fences it skips.

## Consuming This Package

1. Add to package.json: `"@wendoo/docs": "file:../../packages/docs"`
2. Add Vite alias: `"@wendoo/docs": path.resolve(__dirname, "../../packages/docs/src")`
3. Add tsconfig paths for `@wendoo/docs` and `@wendoo/docs/*`
4. Create manifest, write markdown content, build registry with `buildDocsRegistry()`
5. Wrap app in `<DocsSidebarProvider>`, render `<DocsSidebar />`
6. Optionally wire `useDocsSidebar()` into `BrainEditorConfig` and add `/docs` route
