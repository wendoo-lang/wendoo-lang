# The Candidate Strip

This document describes the brain editor's candidate strip, the tile picker's
panel: what it offers at the armed position, how a tile is placed from it, and
how the keyboard works over it. The surface is `useCandidateStripSurface` in
`packages/ui/src/brain-editor/BrainCandidateStrip.tsx`; the offering it renders
comes from `useCandidateStrip` (`packages/ui/src/brain-editor/hooks/`), and the
keyboard's decisions are made by `reduceStripInput`
(`packages/ui/src/brain-editor/strip-input-model.ts`).

## What the Strip Is

The strip offers the tiles valid at the armed position as chips that place on
tap. A position is armed from a rule's tile row: a side's add-tile button arms
the end of that side, and a tap on a placed tile opens an edit point on it. A
rule an insertion makes -- the page's add-rule button, or Cmd/Ctrl+Enter on any
cell of the page -- is armed at the end of its WHEN side, exactly as its WHEN
add-tile button arms it.

The panel is laid over the rules below the armed rule. Its first row, the
position row, names the armed position and stands the control that shows the
filter box; at an edit point it also stands the position pivot, the tile's menu
and, at the tile's own place, the removal. Below it the panel stands the filter
box, hidden until shown, then the best-next row and the accordion of groups.

`useCandidateStrip` decides when the panel stands. The panel stands at every
position of an edit point opened on a placed tile from the tile row, offering a
tile or not; at every other armed position it stands exactly while the position
offers a tile. Where it stands at a position offering no tile, it keeps its
position row and shows one line saying no tile fits there, which the filter box
is described by and the strip announces. The two facts behind this are set out
in `.github/instructions/ui.instructions.md` ("When the candidate strip's panel
stands"). A position whose panel closes holds nothing of the strip, so the
arming ends.

## The Best-Next Row

The best-next row holds the six leading tiles of the offering. The offering is
ranked by tile kind, then by the layer a tile is defined at
(`categoryPriorityCandidateRanker`), and the groups below the row keep that
order. On a WHEN side, while nothing is typed, the row takes its six after
`orderBestNext` applies these rules:

- Comparisons come before arithmetic operators.
- AND and OR come before comparisons, except where an ordering comparison (less
  than, greater than and their or-equal forms) fits directly. The value so far
  is then not yet true or false, so comparing it is the likely next step, and
  comparisons lead.
- Where a boolean literal fits directly, the literals and variables read
  through their fields come before the other literals and variables and before
  every tile that fits by conversion. A value is read through its fields when a
  catalog holds an accessor tile for its type. Such a value cannot be the answer
  itself, so it begins a condition. On an empty WHEN side sensors still lead.

Operators that fit directly stay ahead of operators that fit by conversion. The
DO side takes the first six of the ranking as it stands, and typed text takes
the six best matches.

## Choosing a Tile

A tap on a chip places its tile, and so does a chip dragged onto the armed rule.
From the keyboard, Enter places the chip drawn as highlighted, or runs the
command chip the cursor stands on. With nothing highlighted Enter does nothing.

A placement at an append leaves the picker armed at the next position of the
same side, so a side is written tile after tile; an insert or a replace ends
with its placement. `armingContinuesAfterPlacement` in `ArmedTargetContext.tsx`
is the one rule, read by every placement path.

## Literals and Variables

Numbers, texts, variables and the host's own literal types are made by
choosing their factory chip (for example "create a number tile"), which opens
the create dialog for its value or name. Nothing is placed until the dialog is
submitted, and a dialog abandoned places nothing and ends the arming. A tile made in the dialog is placed at the armed position and
follows the same rule as a chosen tile: at an append the picker stays armed at
the side's next position with the keyboard back in it, and an insert or a
replace ends (`armingAfterCreatedPlacement`).

The duplicate command chip opens the same dialog, seeded from the literal the
position stands on.

## The Filter Box

The filter box searches the offering. Every printable character, Space
included, is text of the filter: the offering narrows to the chips whose label
or alias the text matches, best match first, and a label holding a space is
found by typing it with its space. An operator is also found by its symbol (`+`
finds the add tile), and the search folds the locale's accents and case, so a
query typed without an accent finds the accented label. A leading `$` is a
character of the text like any other.

Text that matches no tile shows one line saying so, marks the box invalid, and
offers no chip.

In the panel the box holds the keyboard but is not shown until the position
row's search control shows it, or until something is typed into it, which shows
it in narrowing the offering. A box out of sight asks for no on-screen keyboard,
so arming by touch offers chips to tap with nothing laid over them, while a
physical keyboard types into it either way.

The keys the box serves:

- Enter places the highlighted chip, as above. Cmd/Ctrl+Enter places nothing
  and does nothing in the box.
- Escape clears the text, then closes the strip.
- Backspace, Home, End and the other text-editing keys are the box's own. While
  the box is hidden, Delete takes out the tile the edit point stands on, in one
  undoable step, and leaves the picker armed in the gap that tile left.
- Cmd/Ctrl with an arrow moves the armed rule one step; the filter text, the
  offering and the keyboard stand where they were.

## The Removal and the Tile's Menu

An edit point opened on a placed tile from the tile row stands the position
pivot in the panel's position row -- insert before, replace, insert after --
and the control opening that tile's own menu at every position of the pivot. At
the tile's own place -- the pivot's replace position -- the row also offers the
removal of that tile, which takes it out in one undoable step and leaves the
picker armed in the gap it vacated, as Delete does. The before and after
positions offer no removal, and neither does any position standing on no placed
tile.

## The Keyboard Over the Offering

The filter box is an ARIA combobox over the rendered chips: the arrow keys walk
one cursor across the offering. Before any arrow key the highlight rests on the
offering's leading chip while nothing is typed, and on the best match once text
narrows it, so what Enter places is always the chip drawn as selected.

The offering is one grid of rows: the chips as they wrap, and a group heading
between one section and the next. Up and down step between those rows, taking
the cell nearest the cursor's own center, and neither end wraps: up from the
first row hands the keyboard back to the filter box, and down from the last
stands where it is. While the cursor stands on no cell, the arrows step from
the chip the offering already draws highlighted, so the first press moves that
highlight one step.

Left and right step along the chips, stopping at the last chip and at the
first. On a group heading they open and close that group instead: right opens
it, left closes it, and a closed group draws no chip, so the row below its
heading is the next heading.

## The Cursor's Anchor

The cursor is anchored on whichever element holds the keyboard: the filter box
while typing narrows the offering, the band's own listbox while its chips are
browsed, and a heading itself. Typing or placing hands the keyboard back to the
filter box; Backspace pressed on a chip or a heading shortens the text and
hands the keyboard to the box. The cursor lasts as long as the keyboard stays on
the element it is anchored on: the keyboard leaving the offering, and the panel
closing, both release it.

The chips are reached by the arrow keys rather than by Tab, which moves on past
them. The strip stays armed as long as the keyboard is somewhere in it; the
keyboard leaving the strip altogether closes it. When the strip closes with
nothing else holding the keyboard, the keyboard returns to the cell of the
page's selection grid the arming leaves behind.

## The Input Model's Vocabulary

`reduceStripInput` reads one token, the strip's state (the filter text, the
cursor, and the element the highlight is anchored on) and the facts of the
offering at that moment, and returns the next state and the effects to carry
out, in order.

The tokens:

- `text` -- the filter box's content changed, which is how every character
  typed into it arrives
- `enter` -- choose what the cursor stands on, from the box or a band
- `escape` -- clear the filter text, then close
- `backspace` -- from the box, the box's own edit; from a chip or a heading, an
  edit made by the model, which hands the keyboard back to the box
- `delete-tile` -- take out the placed tile the armed position stands on
- `printable` -- a character typed while the offering is browsed
- `candidate-tapped` -- a chip was tapped or dropped on the armed rule
- `arrow` -- a step of the cursor, from the box, a band or the close button
- `move-rule` -- a step of the armed rule itself
- `heading-arrow` -- an arrow pressed on an accordion heading
- `focus-lost` -- the element the highlight was anchored on no longer holds the
  keyboard; `leftStrip` says the keyboard went outside the strip altogether,
  which closes it

The effects:

- `consume-key` -- the keystroke belongs to the strip, not the browser
- `set-filter` -- the filter text becomes `text`
- `highlight` -- the cursor stands at `cursor`, anchored per `mode`
- `open-section`, `close-section` -- the accordion section opens or closes
- `place-tile` -- the candidate is placed at the armed position
- `run-command` -- a command chip's command runs
- `announce-placement` -- assistive technology hears what was placed
- `move-focus` -- the keyboard goes to the box, a band or a heading
- `delete-tile` -- the placed tile leaves the rule
- `arm-gap` -- the picker is armed at the gap a removed tile left
- `close-strip` -- the strip closes, placing nothing
- `move-rule` -- the armed rule takes one step, and the strip carries on
