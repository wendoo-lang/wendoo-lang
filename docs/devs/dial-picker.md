# The Dial Picker

This document describes the brain editor's tile picker as it is built. The
design, with its sizes and its keys, is `docs/specs/dial-picker.md`. Paths are
under `packages/ui/src/brain-editor/`.

## The Parts

| Part | Home |
| --- | --- |
| The picker: bar, search, keyboard, announcements, room among the rules | `TilePicker.tsx` |
| The dial: arc, tiles, track, group names | `TileDial.tsx`, geometry in `tile-dial-geometry.ts` |
| What the armed position offers, and the search over it | `useCandidateStrip` in `hooks/` |
| Ranking, suggestion order, grouping, matching | `candidate-strip-model.ts` |
| What a key does | `pickerKeyEffect` in `strip-input-model.ts` |
| Every arming, and what a placement or another edit leaves armed | `rule-arming.ts` |
| The marked tile's menu | `BrainTileMenu.tsx` |

The card of the armed rule renders the picker for as long as a position is
armed, and the page docks it: a portal stands it in `pickerDock`, at the bottom
of the rules' frame and outside what scrolls and zooms. The picker takes its size
from that frame. It takes no presses itself; its controls and the arc do, so a
press beside them reaches the rules.

While it is open the picker keeps room for itself through the page
(`keepRoomForPicker`): as much space below the last rule, and a
`scroll-padding-bottom` that everything the editor scrolls into view is held
clear of. At each new position it has the page show the armed rule and the
position in it (`showCell`), by the least scrolling that takes.

## The Marked Tile

On a side that holds tiles, every armed position is an edit point on one placed
tile, the marked tile (`anchorTileIndex` on the target, read through
`markedTile`): before it, in its place, or after it. An empty side has one
position and no marked tile.

- A tap on a placed tile marks it at Replace.
- A side's add-tile button marks the side's last tile at After. A rule an
  insertion makes is armed at the end of its WHEN side, as that button arms it.
- A placement marks the tile placed: at Replace where it took another's place,
  at After everywhere else.
- A removal marks the tile before the gap at After, or the next one at Before
  where the gap is at the side's head.

`armRuleSide` builds every target, and each target's placement arms the next one,
so a tile chosen on the dial and one made in a create dialog leave the picker in
the same place.

In the rule, the marked tile wears a ring: the armed ring at Replace, a thinner
one in the accent color at Before and After. At Before and After a caret stands
over the gap the next tile goes in. At a side's end where the add-tile button
stands, the button's armed look marks the place and no caret is drawn. The rings
and the caret are painted out of the layout, so nothing in the rule moves. The
ring of the page's own selection is not painted while the keyboard is in the
picker.

## What Closes the Picker

Close, Escape, a tap on the empty desk, a move to another page, and the armed
rule leaving its page close it. The keyboard moving elsewhere does not, so the
rule can be edited by other means while the picker is open. `followRuleEdits`
then keeps the arming good: after an undo or a redo, and after any other edit
that leaves the armed side with more or fewer tiles, the picker is armed at the
end of that side.

The documentation panel opening builds the editor's content anew. The armed
rule's new card arms the same position for itself, since a target places through
the card that made it.

As the picker closes with nothing else holding the keyboard, the keyboard goes to
the cell of the page's selection grid in the armed rule, or to the rule's handle.

## The Suggestions

The suggestions are the six leading tiles of the offering. The offering is ranked
by tile kind, then by the layer a tile is defined at
(`categoryPriorityCandidateRanker`), and the groups keep that order. On a WHEN
side the suggestions are taken after `orderBestNext` applies these rules:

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
DO side takes the first six of the ranking as it stands.

Inside a group the application's own tiles come first, then those of each
installed library by the library's name, then the core built-ins. In each of
these the tiles that fit directly come before those that fit by conversion.

## Literals, Variables and Duplicates

Numbers, texts, variables and the host's own literal types are made by choosing
their factory tile, which opens the create dialog. Nothing is placed until the
dialog is submitted, and the tile made there is placed at the armed position as a
chosen one is. A dialog abandoned places nothing and leaves the picker, a search
included, as it was. Either way the keyboard goes back to the picker as the
dialog closes.

Duplicate, in the marked tile's menu, chooses the factory of the literal's type at
the armed position, with the literal's value for the dialog to open on
(`duplicateMarked`).

## The Search

`search` is the text of the search box, undefined while no search is open. It
belongs to the target it was opened at, so a placement and any other arming end
it. Blank text narrows nothing. Any other text narrows the dial to one part, the
tiles whose label or alias it matches, best match first. An operator is also
found by its symbol, and the locale's accents and case are folded.

The box stands only while a search is open. A character pressed on the dial or on
one of the picker's buttons opens it: the box is rendered and given the keyboard
while the key is still being handled, so the browser types that character into it.
A dead key and a key an input method takes open it the same way. While text is
being composed every key is the text's own.

## The Keyboard

The keyboard rests on the dial's listbox, or in the search box while a search is
open, and `aria-activedescendant` names the ringed tile from either. The ring
stands on the first tile whenever the dial's parts change, which `TilePicker`
derives from the parts themselves, and is undefined once a turn by hand dropped
it. The dial draws it while the keyboard is in the dial, in the row of group
names or in the search box.

`pickerKeyEffect` reads one press and the facts of that moment, and answers with
one effect, or with undefined for a key that is not the picker's. The picker
keeps every key it answers from the browser, except the one that opens a search.
A press inside a menu or a dialog the picker opened is that popup's, and the
undo and redo chords are left to rise to the editor.

Arming takes the keyboard from the rules and from nothing else, so a step along
the history taken from the toolbar leaves it on the toolbar's button.

## For a Screen Reader

- The bar's controls name the marked tile.
- The status line tells the armed position, or the tile just placed, with the
  number of tiles offered; while a search is open it tells the number that match.
  Where no tile fits, or none by the name searched for, it tells the line the
  dial shows.
- A tile that is out of view stays in the listbox. Activated without a pointer,
  it turns into view and is placed.
