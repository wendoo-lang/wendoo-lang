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
tap. The panel is laid over the rules below the armed rule. At its head stands
the bar, then the filter box, hidden until shown, then the best-next row and the
accordion of groups.

The panel stands for as long as a position is armed. Where the position offers
no tile, it keeps the bar and shows one line saying no tile fits there, which
the filter box is described by and the strip announces.

## The Marked Tile

On a side that holds tiles, every armed position is an edit point on one placed
tile, the marked tile (`anchorTileIndex` on the target, read through
`markedTile`): before it, in its place, or after it. An empty side has one
position and no marked tile.

- A tap on a placed tile marks it at Replace.
- A side's add-tile button marks the side's last tile at After. A rule an
  insertion makes -- the page's add-rule button, or Cmd/Ctrl+Enter on any cell
  of the page -- is armed at the end of its WHEN side, exactly as that button
  arms it.
- A placement marks the tile placed: at Replace where it took another's place,
  at After everywhere else.
- A removal marks the tile before the gap at After, or the next one at Before
  where the gap is at the side's head.

`armRuleSide` in `rule-arming.ts` builds every target, and each target's
placement arms the next one, so a tile chosen from the offering, one dragged
from it and one made in a create dialog all leave the picker in the same place.
Undo, redo, a page switch, Escape, Close and the keyboard leaving the strip end
the arming.

In the rule, the marked tile wears a ring: the armed ring at Replace, a thinner
one in the accent color at Before and After. At Before and After a caret stands
over the gap the next tile goes in. At a side's end where the add-tile button
stands, the button's armed look marks the place and no caret is drawn. The rings
and the caret are painted out of the layout, so nothing in the rule moves.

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

A placement leaves the picker armed on the tile placed, as above, so a side is
written tile after tile from any position, and at Replace one choice after
another can be tried in the same place. It also ends the search: the filter box
is emptied and hidden. Arming another position by hand leaves the box shown or
hidden as it was, and empties it.

## Literals and Variables

Numbers, texts, variables and the host's own literal types are made by
choosing their factory chip (for example "create a number tile"), which opens
the create dialog for its value or name. Nothing is placed until the dialog is
submitted, and the tile made there is placed at the armed position as a chosen
one is. A dialog abandoned places nothing and leaves the picker armed where it
was. Either way the keyboard goes back to the picker as the dialog closes.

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

In the panel the box holds the keyboard but is not shown until the bar's search
control shows it, or until something is typed into it, which shows
it in narrowing the offering. A box out of sight asks for no on-screen keyboard,
so arming by touch offers chips to tap with nothing laid over them, while a
physical keyboard types into it either way.

The keys the box serves:

- Enter places the highlighted chip, as above. Cmd/Ctrl+Enter places nothing
  and does nothing in the box.
- Escape clears the text, then closes the strip.
- Home, End and the other text-editing keys are the box's own, and so are
  Delete and Backspace while the box is shown. While it is hidden, Delete takes
  out the marked tile, and Backspace does too as long as the box holds no text.
  Holding either key down takes out one tile only.
- Cmd/Ctrl with an arrow moves the armed rule one step; the filter text, the
  offering and the keyboard stand where they were.

## The Bar

The bar is one row holding the same controls in the same places at every
position: Delete, Before / Replace / After, the marked tile's menu, the control
that shows the filter box, and Close. On an empty side the first three are
disabled. The row carries the armed position's name for assistive technology,
and the strip announces it with the number of tiles offered.

- DELETE takes the marked tile out at any position, in one undoable step, and
  marks the tile beside the gap.
- BEFORE / REPLACE / AFTER move the edit point around the marked tile.
- THE MENU holds the entries a right-click on the tile opens, and is disabled
  for a tile that has none. Duplicate goes where the next tile would: beside the
  marked tile at Before and After, offered only where the position takes a value
  of its type, and in its place at Replace. A right-click on the marked tile
  reads the same. On any other tile, Duplicate takes that tile's place.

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
- `delete-tile` -- take out the marked tile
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
- `arm-gap` -- the picker is armed on the tile beside the gap a removed tile left
- `close-strip` -- the strip closes, placing nothing
- `move-rule` -- the armed rule takes one step, and the strip carries on
