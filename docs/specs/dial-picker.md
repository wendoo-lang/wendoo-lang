---
title: Dial picker
status: Draft
# Active status:   Draft -> Review -> Accepted -> Committed -> In-Progress -> Shipped
# Terminal status: Rejected | Withdrawn | Superseded (set superseded-by)
created: 2026-12-28
updated: 2026-12-28
---

# Spec: Dial picker

The brain editor's tile picker: a shallow arc of tiles, the DIAL, docked at the
bottom of the rules area. The user turns it to move through every tile that
fits the armed position and taps one to place it. A bar above the arc holds the
controls that act on a placed tile. The dial picker replaces the candidate
strip. How it is built is described in `docs/devs/dial-picker.md`.

Terms:

- ARMED POSITION: the place in a rule the next chosen tile goes, with its side
  (WHEN or DO). A side's add button arms the end of that side; a tap on a placed
  tile arms Replace on it; a rule the user inserts is armed at the end of its
  WHEN side.
- MARKED TILE: the placed tile the bar acts on, ringed in its rule.
- KEYBOARD RING: the ring on the one dial tile that Enter places.

Every measurement below is a starting value, to be tuned in the running editor.

## Place and look

- The picker is docked at the bottom of the rules area, over the rules, and is
  always wholly in view.
- The rules list gets room below its last rule equal to the picker's height, so
  the last rule can scroll clear of it. The list scrolls only as far as needed
  to show the armed position.
- Nothing in the rules changes size or position because the picker is open.
- The dial carries real tiles, drawn as placed tiles are and smaller than in a
  rule: art above, label below, never both on one line. A literal shows its
  framed value, so ecosim's `me` looks as it does in a rule.
- Every tile takes its color for the armed side.
- A tile that fits only by converting its value has a dashed edge.
- A long label wraps. A word too long for the tile is set smaller, never cut.
- Tiles are tilted to stand square to the arc. Some art means something by its
  angle: a times sign leaning past about 22 degrees reads as a plus. A phone's
  arc is flat enough that its edge tile leans at most 12 degrees; a desktop's
  edge tile leans at most 21 degrees. That is near the limit: lower it if a times
  sign at the edge is mistaken for a plus.

### Sizes

One rule sets the dial for every rules area from 320 px wide, with no step at
any width or height but the whole number of tiles in view:

- From 430 px of width to 900 px, two values grow in a straight line: the tiles
  WANTED in view, from 6 to 10, and the LEAN of the edge tile, from 12 to 21
  degrees. Below and above, they stay at those ends.
- A tile is as wide as it can be, from 50 to 86 px, while the wanted tiles stand
  side by side in the width, and the dial leaves the bar and two rules (328 px)
  clear above it.
- As many whole tiles are in view as the arc then has room for: the wanted
  number, rounded down. The limit of 50 px takes a tile away on a phone narrower
  than about 345 px.
- Tiles stand 3 px apart at their closest corners. Where the width allows more,
  the space grows to 7 px, and past that the dial stays as it is, in the middle.
- The name row, 46 px, is part of the dial's height.

| Rules area | Tiles in view | Tile width | Edge lean | Dial height | Picker height, with the bar |
| --- | --- | --- | --- | --- | --- |
| 320 x 548 | 5 | 50 px | 11 degrees | 160 px | 212 px |
| 360 x 548 | 6 | 52 px | 12 degrees | 164 px | 216 px |
| 430 x 548 | 6 | 63 px | 12 degrees | 177 px | 229 px |
| 700 x 760 | 8 | 75 px | 17 degrees | 211 px | 263 px |
| 920 x 760 | 10 | 82 px | 21 degrees | 246 px | 298 px |
| 1280 x 760 | 10 | 86 px | 21 degrees | 258 px | 310 px |
| 920 x 548 | 10 | 67 px | 21 degrees | 220 px | 272 px |

An editor in a 1280x800 window has a rules area about 548 px high.

## The list

The dial is one linear list in two parts:

1. SUGGESTIONS: the six leading tiles for the position, on a lighter part of
   the dial.
2. GROUPS: every offered tile, in its group. The application's tiles lead a
   group, then each library's, then the core ones. Pages lead the groups after a
   tile that switches pages.

A suggested tile stands in its group as well, so a group is always whole. The
suggestions part is left out where all offered tiles are in view at once.

What is offered is the oracle's answer, from `suggestTiles`.

### Suggestion order

The suggestions take the offering's ranking with the rules below. They
apply to the suggestions on a WHEN side; the DO side takes the ranking as it
stands, and groups keep their order.

- COMPARISONS come before arithmetic operators.
- AND and OR come before comparisons, except where an ordering comparison (less
  than, greater than and their or-equal forms) fits directly. The value so far
  is then not yet true or false, so comparing it is the likely next step, and
  comparisons lead.
- VALUES READ THROUGH THEIR FIELDS come before the other literals and variables,
  and before every tile that fits by conversion, where a boolean literal fits
  directly. A value is one of these when a catalog holds an accessor tile for
  its type. It cannot be the answer itself, so it begins a condition. In ecosim
  these are `me`, `it`, actor variables and position values such as `origin`. On
  an empty WHEN side sensors still lead.

Replaying ecosim's shipped brains tile by tile (386 placements), the tile used
is among the first six 89% of the time (345) with the ranking alone and 96%
(372) with these rules.

## Turning

The dial stands at the start of the list at each newly armed position, after
each placement, and when a search is closed.

- DRAG: a swipe or a mouse drag on the band of tiles turns the dial, and the
  tiles follow the pointer around the arc. A tap on a tile places it. A drag
  past a small threshold turns the dial and never places.
- FLICK: the dial carries on a little after a flick, by at most 2.5 tiles, so
  that no tile passes unseen.
- SETTLING: the dial comes to rest with a whole tile at its start, at the end of
  the list as well.
- EDGES: a little room parts the suggestions and each group. A tile that this
  room, or a turn, takes past the edge of the view fades as it goes.
- WHEEL: a mouse wheel and a trackpad turn the dial.
- TRACK: a track runs along the arc's lower edge, with one segment for the
  suggestions and one for each group, in proportion to their tiles, and a grip
  showing which part of the list is in view. Dragging the grip, or pressing
  anywhere on the track, moves through the whole list.
- ENDS: the dial stops at the first and the last tile.
- SHORT LISTS: where every tile fits, the tiles are centered, nothing turns, and the
  track has no grip.
- REDUCED MOTION: turns jump instead of gliding.

### Group names

The group names stand in a row below the arc. Tapping one turns the dial so
that the group starts at the left. The names of the groups in view are
highlighted.

Where the names overflow, the row scrolls sideways and its edge fades. The row
follows the dial only when the groups in view change, so it otherwise stays
where a finger left it.

## The bar

Above the arc, from left to right: Delete; Before / Replace / After; the tile's
menu; Close.

### The marked tile

Delete, Before / Replace / After and the menu always act on the marked tile.

- Arming a side's end marks its last tile, at After.
- On an empty side there is no tile to mark, and these controls are disabled.
- REPLACE also marks the same tile on the dial, wherever the dial offers it.
- In the rule, the marked tile is ringed: the armed ring at Replace, and a ring
  in the accent color at Before and After.
- BEFORE and AFTER draw a caret over the gap the next tile goes in. At a side's
  end where the add button stands, the button's armed look marks the place
  instead of a caret. The rings and the caret move nothing in the rule.

### Placing and deleting

- After a placement the new tile becomes the marked tile, at After. After a
  Replace the position stays Replace, on the new tile.
- The picker stays open after every placement, whether it appended, inserted or
  replaced. It also stays open where nothing more fits, and says so in place of
  the tiles.
- Delete takes out the marked tile in one undoable step. It then marks the tile
  before the gap, at After; with no tile before the gap, it marks the next one,
  at Before.

### The tile's menu

The menu holds the entries a placed tile's menu has: Edit Format, Edit Value,
Duplicate, Rename and Docs, each where it applies to the tile. A right-click or
a long press on a placed tile opens the same menu.

Duplicate follows Before / Replace / After: the copy goes where the next tile
would go. At Before and After it is offered only where the position takes a
value of that type. On a tile that is not the marked one, the copy goes in the
tile's place, as at Replace.

### Closing

Close, Escape, or a tap on the empty desk closes the picker. A page switch and
the removal of the armed rule close it too. The keyboard moving elsewhere in the
editor leaves the picker open.

Undo and redo leave the picker open. After the step the end of the same side is
armed, with its last tile marked at After. Where the step takes the armed rule
away or shows another page, the picker closes. Any other edit that adds a tile to
the armed side or takes one out, made past the picker, arms the end of the side
as well.

## Search

- A button beside the group names opens search, and so does typing any
  character. The search box takes the place of the group names.
- The dial narrows to the matches, best first. Matching reads
  labels, aliases and operator symbols, with accents and case folded.
- The keyboard ring starts on the first match. Left and right move it, and
  Enter places the ringed tile. Turning the matches by hand drops the ring, as
  on the full dial (see Keyboard).
- Text that matches no tile shows a line saying so, and Enter does nothing.
- Escape, or the box's close button, restores the full dial. Escape again
  closes the picker.
- Placing a tile ends the search, and so does arming another position.

Typed text only searches. It never makes a value or a variable.

## New values and variables

A number, a text value, a variable or a host's own literal type is made from its
factory tile on the dial, which opens the create dialog. Submitting the dialog
places the new tile at the armed position, and the picker carries on as after
any placement. Closing the dialog without submitting it places nothing and
leaves the picker open at the same position.

## Keyboard

The picker's keys act only while the keyboard is in the picker. Tab goes through
the bar, the dial (one stop), the search button and the group names.

The keyboard ring stands on the first tile whenever the dial returns to the
start of the list. Turning the dial by hand drops the ring. The next Left, Right
or Enter then rings the first whole tile in view; that Enter places nothing, and
a second Enter places the ringed tile. Enter therefore never places a tile that
is out of view.

| Key | Effect |
| --- | --- |
| Left, Right | move the keyboard ring along the list; the dial turns to keep it in view |
| Up, Down | step to the previous or next group and ring its first tile; the suggestions count as one group |
| Enter | places the ringed tile; with no ring, rings the first whole tile in view |
| Delete, Backspace | removes the marked tile, while no search box is shown |
| any character | opens search with that character |
| Escape | closes search, then the picker |
| Cmd/Ctrl+arrow | moves the armed rule |
| Cmd/Ctrl+Z, Shift+Cmd/Ctrl+Z, Cmd/Ctrl+Y | undo and redo, which arm the end of the same side |

While the search box is shown, Delete and Backspace edit its text, and Up and
Down do nothing, since the matches stand in no groups.

## Screen reader

- The dial is a listbox. Its options are named by kind, label, library where
  there is one, and "fits by converting the value" where that applies.
- The suggestions and each group are named option groups.
- The status region reads the number of tiles offered or matched, each
  placement, and the line shown where no tile fits.
- Delete, Before / Replace / After and the menu name the tile they act on.

## Phone

The editor dialog gives up the height of the on-screen keyboard, read from
`--keyboard-inset`, so the picker stands above the keyboard. With the editor's
header and footer, the keyboard and the dial all up, roughly 25 px would stay
for the rule. While searching on a phone, the editor's header and footer and
the picker's bar are therefore put away; they return when the search ends.

Arming a position by touch raises no on-screen keyboard. Opening search does.

Whether the dial serves phones at all is decided on a real phone. If it does
not, phones get a control of their own over the same logic.

## Where it lands

Offering, search, suggestion order, arming, placement, keys and announcements
know nothing of the arc. The arc is a surface over them, and a second surface
can stand over the same logic. Paths are under `packages/ui/src/brain-editor/`
unless they start with `packages/`.

| Concern | Home |
| --- | --- |
| Which tiles fit a position | `suggestTiles`, `packages/core/src/brain/language-service/tile-suggestions.ts` |
| Querying the oracle, search text, placing | `hooks/useCandidateStrip.ts` |
| Grouping, suggestion order, matching | `candidate-strip-model.ts` |
| Keys to effects | `strip-input-model.ts` |
| The armed position | `ArmedTargetContext.tsx` |
| What a placement, an undo or another edit leaves armed | `rule-arming.ts` |
| Before / Replace / After as armings | `edit-point.ts` |
| The create dialogs | `hooks/useTileSelection.ts` |
| The tile's menu | `BrainTileMenu.tsx`, `tile-menu-model.ts` |
| The ring and the caret in the rule | `BrainTileEditor.tsx`, `BrainRuleEditor.tsx` |
| Room below the last rule, the dock, scrolling to the armed position | `BrainPageEditor.tsx` |
| The arc's geometry | `tile-dial-geometry.ts` |
| The arc, the track and the group names | `TileDial.tsx` |
| A tile's face, shared by a placed tile and the dial | `TileFace.tsx` |
| The bar, the search box and the dial in the editor | `TilePicker.tsx` |

## Where each piece of the candidate strip goes

| Candidate strip | Dial picker |
| --- | --- |
| Panel laid over the rules below the armed rule | the dial, docked at the bottom of the rules area |
| Chips with icon and label on one line | tiles |
| Best-next row of six | the suggestions part |
| Accordion of groups, with counts | groups along the list, the track and the group names; no counts |
| Library headings inside a group | gone; the library stays in the tile's accessible name |
| The bar, with the ring and the caret in the rule | the same, without the search control |
| Edit and duplicate command chips | Edit Value and Duplicate in the tile's menu; Duplicate follows Before / Replace / After |
| Search control and filter box | the search button and box, in the place of the group names |
| Dragging a chip onto the armed rule | gone; a drag turns the dial |
| The keyboard leaving the strip closes it | the picker stays open |
| Factory chips and create dialogs | factory tiles and the same dialogs |

Dragging placed tiles is unaffected.

## Scope

The picker offers tiles and acts on the marked tile. The assistant is a
separate surface with its own spec (`docs/specs/assistant.md`).

## Testing

- GEOMETRY, as pure functions: tile spacing, no two tiles overlapping, the lean
  of the edge tile, clamping at both ends, settling on a whole tile, mapping
  between the track and the list, and which groups are in view.
- BEHAVIOR: a tile is offered or not offered; what a placement, a Replace, a
  Delete, a Duplicate and an abandoned dialog leave marked and armed; a drag
  never places; what each key does, and that Enter after a turn by hand rings
  before it places; what opens, narrows and ends a search; what closes the
  picker and what leaves it open.
- No test pins a list of suggestions, a label, or any other display prose.

## Rulings

All 2026-12-28.

- SHALLOW ARC, not a half circle. A half circle shows no more tiles and costs
  72 to 92 px of height.
- SUGGESTIONS FIRST: the list opens with the suggestions, then the groups.
- TILTED TILES, with the phone's arc made flatter to limit the lean.
- GROUP NAMES scroll sideways on overflow.
- REGROUPING the tiles is deferred.
- This spec replaces the lens picker (`docs/specs/lens-picker.md`).
- UNDO AND REDO leave the picker open, at the end of the same side.
- The picker does not absorb the assistant.

## Deferred

- REGROUPING the tiles by what they are for, with short groups and ids shared
  across libraries.
- HELP on an offered tile without placing it.
- A PHONE-SPECIFIC CONTROL over the same logic, if the dial does not work well
  on a phone.
