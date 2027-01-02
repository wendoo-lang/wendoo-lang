---
title: Dial picker
status: In-Progress
# Active status:   Draft -> Review -> Accepted -> Committed -> In-Progress -> Shipped
# Terminal status: Rejected | Withdrawn | Superseded (set superseded-by)
created: 2026-12-28
updated: 2027-01-01
---

# Spec: Dial picker

The brain editor's tile picker: a shallow arc of tiles, the DIAL, docked at the
bottom of the rules area. The user turns it to move through every tile that
fits the armed position and taps one to place it. A bar above the arc holds the
controls that act on a placed tile. How it is built is described in
`docs/devs/dial-picker.md`.

A whole rule has a bar as well, in the same place and without the dial: the RULE
BAR.

Terms:

- ARMED POSITION: the place in a rule the next chosen tile goes, with its side
  (WHEN or DO). A side's add button arms the end of that side, and so does its half
  of the side switch; a tap on a placed tile arms Replace on it; a rule the user
  inserts is armed at the end of its WHEN side.
- MARKED TILE: the placed tile the bar acts on, lit in its rule, which is lit too.
- MARKED RULE: the rule the rule bar acts on, lit among the rules, with a white line
  around its number. One thing is marked at a time, a tile or a rule.
- LIT: drawn on a lighter ground (see How selection looks).
- A RULE'S NUMBER: the round handle at the head of a rule, which shows its
  number.
- KEYBOARD RING: the ring that shows where the keyboard is. On the dial it
  stands on the one tile that Enter places.

Every measurement below is a starting value, to be tuned in the running editor.

## How selection looks

Three signs cover the whole rule editor, each with one meaning. None of them moves
anything or changes its size.

1. LIT: this holds the selection, and the bar acts there. The ground of the rule is
   lighter while the rule is marked, and while anything in it is: a marked tile, or
   the end of a side, an empty side included. A marked tile's own ground is lighter
   too. The rules nested under a marked rule are lit one step less, since they move
   with it. Those nested under a rule that only holds a marked tile stay plain. Art,
   value frames, edges and rule numbers keep their colors, and a label stays in ink
   that reads on its ground.
2. ONE WHITE LINE: the exact spot. The lit rule holds the selection, and the white
   line in it is at the rule's number, around the tile that will be replaced, or in
   the gap the next tile goes in. Around the number, a gap of the rule's ground parts
   the line from the white number. In a gap the line is the CARET, a plain white bar,
   at Before and After. At a side's end the caret stands just before the add button,
   on an empty side as well, and the button keeps its usual look.
3. THE KEYBOARD RING: the keyboard is here. It is a thin ring in the accent color,
   the same on tiles, add buttons, trigger words, rule numbers, the bars and the
   dial. It shows only while the last input was a key, and a press ends it. Typing in
   the search box is using the keyboard. A lit tile and the number of a marked rule
   do not get the ring. The keyboard resting on something lights nothing.

The accent color is otherwise for controls, such as the chosen position in the bar.

Where an edit places or removes something, a FLASH fades within half a second: the
placed tile's ground flashes, and a soft glow stands in the gap a removed tile or
rule left. It is never a line, so it cannot be taken for the second sign.

Where the system forces its own colors, grounds are lost, so there an outline marks
what is lit.

## Place and look

- The picker is docked at the bottom of the rules area, over the rules, and is
  always wholly in view.
- The rules list gets room below its last rule equal to the picker's height, so
  the last rule can scroll clear of it. The list scrolls only as far as needed
  to show the armed position.
- Nothing in the rules changes size or position because the picker is open, but in
  a low space, where the editor's header makes room (see Low spaces).
- The dial carries real tiles, drawn as placed tiles are and smaller than in a
  rule: art above, label below, never both on one line. A literal shows its
  framed value, so ecosim's `me` looks as it does in a rule.
- A dark fade lies behind the whole picker, clear at its top, so that it reads as one
  surface in front of the rules. The rule bar has the same fade. It takes no presses
  and the armed or marked rule stands clear of it.
- The arc is lighter at its crown than down its shoulders, with a bright top edge and a
  shadow cast up over the rules.
- Every tile takes its color for the armed side.
- A tile that fits only by converting its value has a dashed edge.
- A long label wraps. A word too long for the tile is set smaller, never cut.
- Tiles are tilted to stand square to the arc. Some art means something by its
  angle: a times sign leaning past about 22 degrees reads as a plus. A phone's
  arc is flat enough that its edge tile leans at most 12 degrees, and so is the arc
  in a low editor of any width; a desktop's edge tile leans at most 21 degrees. That is near the limit: lower it if a times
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
- In a low editor (see Low spaces) the edge tile leans at most 12 degrees at any
  width. The flatter arc is lower, and the tiles are larger by what that frees: the
  dial takes no more height than the steeper one would.
- Where even tiles of 50 px leave less than the bar and one rule (194 px) clear
  above the dial, the arc is flatter still: its edge tile leans less, down to 4
  degrees, until they are clear. Tiles are never smaller than 50 px.

| Rules area | Tiles in view | Tile width | Edge lean | Dial height | Picker height, with the bar |
| --- | --- | --- | --- | --- | --- |
| 320 x 548 | 5 | 50 px | 11 degrees | 160 px | 212 px |
| 360 x 548 | 6 | 52 px | 12 degrees | 164 px | 216 px |
| 430 x 548 | 6 | 63 px | 12 degrees | 177 px | 229 px |
| 700 x 760 | 8 | 75 px | 17 degrees | 211 px | 263 px |
| 920 x 760 | 10 | 82 px | 21 degrees | 246 px | 298 px |
| 1280 x 760 | 10 | 86 px | 21 degrees | 258 px | 310 px |
| 920 x 548 | 10 | 67 px | 21 degrees | 220 px | 272 px |
| 667 x 367 | 8 | 54 px | 12 degrees | 173 px | 225 px |
| 844 x 390 | 9 | 60 px | 12 degrees | 186 px | 238 px |
| 932 x 430 | 10 | 62 px | 12 degrees | 190 px | 242 px |
| 740 x 352 | 8 | 50 px | 5 degrees | 158 px | 210 px |

An editor in a 1280x800 window has a rules area about 548 px high. The last four
rows are phones held sideways, whose editor is low.

### Low spaces

- In a window less than 640 px wide or 560 px high the editor as a dialog fills the
  window. In any other it is a dialog, 90% of the height in sight and at least 640 px while
  there is as much. An app can give it an area of the page to fill in place of the
  window, as ecosim does with the world's.
- The editor counts as LOW while it is less than 520 px high inside its border and
  padding. About that much holds its header and footer, the bar, the dial and one
  whole rule. A phone with its keyboard up is low, and so is one held sideways; a
  tablet, a desktop window and an upright phone without its keyboard normally are
  not.
- In a low editor the header, the row an app may have above it, and the footer are
  put away while the picker is open, and return as it closes. The picker's bar is put away too while a search is open.
- In a low editor the arc of the dial is flatter, in a window of any width (see
  Sizes).
- The height alone decides, whatever the device. It follows from the window and the
  keyboard and not from what is put away, so putting something away never brings it
  back.
- What is put away keeps its state and is out of reach of Tab and of a screen
  reader. What holds the keyboard, such as a name being edited, stays until it lets
  go. The search box keeps the keyboard throughout.
- The rule bar takes little room, so a marked rule puts nothing away.
- A side panel takes at most a title row of the picker's space. One below the rules, as the
  assistant stands on most phones, is its title row alone while the picker is open, and
  away while it searches (`docs/specs/live-brain-editor.md`, "The split"). One in the
  rules' place closes the picker as it is shown. The same rows are put away in a low
  editor while a request is typed as well.

The armed rule is then wholly in view above the picker, without a keyboard from 320
px of width and 352 px of rules area on. The space for the rules above the picker,
where a rule needs 126 px on a phone held upright and 134 px elsewhere:

| Window | Picker open | Searching, with a keyboard of |
| --- | --- | --- |
| 320 x 568 | 241 px | 145 px (250 px) |
| 360 x 640 | 311 px | 167 px (300 px) |
| 375 x 667 | 336 px | 194 px (300 px) |
| 360 x 740 | 411 px | 219 px (340 px) |
| 390 x 844 | 510 px | 322 px (340 px) |
| 667 x 375 | 142 px | 12 px (200 px) |
| 740 x 360 | 142 px | none (200 px) |
| 844 x 390 | 145 px | 25 px (200 px) |
| 1014 x 620 | 250 px | |
| 1280 x 720 | 238 px | |

A phone held sideways has no room for a rule beside its keyboard. The box and the
row of tiles stay usable there, and the rule is back as the keyboard goes.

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

### Group names

The group names stand in a row below the arc, without a count of the tiles.
Tapping one turns the dial so that the group starts at the left. The names of the groups in view are
highlighted.

Where the names overflow, the row scrolls sideways and its edge fades. The row
follows the dial only when the groups in view change, so it otherwise stays
where a finger left it.

The names stand in the middle of the row where there is room, between the search
button at its left end and the side switch at its right.

### The side switch

One pill of two words in the rule's order, its trigger word (WHEN, ELSE or THEN) and
DO, takes the armed position from one side of the rule to the other. On a phone the
other side is often scrolled out of sight.

- Pressing a half arms the end of that side, as the side's add button does, and the
  rules scroll to show it. The half of the armed side does the same, which leads from
  the middle of a side back to its end.
- It works as well where nothing more fits at that end and the add button is away. The
  picker then says so.
- The armed side's half is filled in the color of that side's tiles. The other is
  plain. In forced colors the armed half has the system's highlight.
- Each half takes a finger's 44 px of height, and at least that of width. The pill is
  drawn lower.
- It is there at every width from 320 px, and away with the rest of the row while a
  search is open.

## The bar

Above the arc, from left to right: Delete; Before / Replace / After; the tile's
menu; Close.

### The marked tile

Delete, Before / Replace / After and the menu always act on the marked tile.

- Arming a side's end marks its last tile, at After.
- On an empty side there is no tile to mark, and these controls are disabled.
- REPLACE also lights the same tile on the dial, wherever the dial offers it.
- In the rule, the marked tile is lit at every position, and so is the rule. The
  white line shows where the next tile lands: around the tile at Replace, and in the
  gap at Before and After.
- The rule is lit for as long as a position in it is armed. The light goes with the
  arming from rule to rule, and goes out as the picker closes.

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
Duplicate, Rename and Docs, each where it applies to the tile. Below a line it
holds New rule above and New rule below. A right-click or a long press on a placed
tile opens the same menu.

New rule above and New rule below act on the rule holding the tile, and do what the
entries of the same name in the rule's menu do: an empty rule goes beside it at its
own level, and the new rule's WHEN side is armed.

Duplicate follows Before / Replace / After: the copy goes where the next tile
would go. At Before and After it is offered only where the position takes a
value of that type. On a tile that is not the marked one, the copy goes in the
tile's place, as at Replace.

### Closing

Close, Escape, or a tap on the empty desk closes the picker. A page switch and
the removal of the armed rule close it too. Marking a rule puts the rule bar in
its place. The keyboard moving elsewhere in the editor leaves the picker open.

Undo and redo leave the picker open. After the step the end of the same side is
armed, with its last tile marked at After. Where the step takes the armed rule
away or shows another page, the picker closes. Any other edit that adds a tile to
the armed side or takes one out, made past the picker, arms the end of the side
as well.

## The rule bar

The rule bar acts on the marked rule. Marking a rule is picking it up: the two
are one state, in which the rule can be moved step by step.

- A tap on a rule's number, or Enter or Space on it, marks the rule and opens
  the rule bar, whether or not the picker is open. A tap on the number of the
  marked rule lets it go.
- Marking a rule ends the arming of a position, and arming a position lets the
  marked rule go.
- Dragging a number moves its rule by hand, as an undo step of its own. The
  marked rule stays marked, with its open steps closed before the drag. Dragging
  any other rule marks nothing and lets the marked rule go.
- The trigger word (WHEN, ELSE or THEN) keeps its own switch in the rule. It is
  not in the rule bar.

### Look

- The dial slides away and the bar drops to the bottom of the rules area, so the
  rules around the marked one stay in view.
- The marked rule is lit, and the rules nested under it one step less. The white
  line stands around its number and no other. The bar's arrows show which steps it
  can take.
- The rules list keeps room for the bar below its last rule, and shows the marked
  rule after every step.
- Moved rules glide to their places.

### Controls

Each control stands where its counterpart for a tile does, from left to right:

| Control | Effect |
| --- | --- |
| Delete | takes out the rule, with its nested rules |
| Move up, Move down | trades places with the rule before or after it at its own level |
| Bring out | moves the rule out of its parent, to stand just after it |
| Tuck under | nests the rule under the rule above it at its own level |
| New rule above | adds an empty rule just above the rule; there only where the bar has room for it |
| "..." | opens the rule's menu |
| Close | lets the rule go |

The four arrows take the place of Before / Replace / After. Each is disabled
where the rule cannot take that step.

New rule above is a plus alone. It is there where the bar is wide enough for every
control, each arrow too, to have a finger's 44 px: from 380 px in a window less than
640 px wide, where the controls stand closer together, and from 404 px in a wider
one. The width is that of the bar's own place, so a side panel or the documentation
beside the rules counts.

The menu holds New rule above, New rule below, Copy, Cut, Paste above and Paste
below, at every width. The two pastes are there only while a rule is on the
clipboard. A right-click, or a long press that does not move, on any rule's number
marks that rule and opens the same menu.

The rule bar is the same on a phone, but for New rule above, which a narrow one
has in the menu alone. On a phone the bar is the only visible way to delete,
copy, paste, insert and move a rule without dragging.

### What each action leaves marked

- A step leaves the rule marked, and so does Copy.
- Delete and Cut mark the rule that now has the number of the one taken out, or
  the last rule where none has. With no rule left, the bar closes.
- Paste marks the pasted rule, the first one where the clipboard holds several.
- New rule arms the new rule's WHEN side, which brings the dial back.

### Letting go and undo

- All steps taken while a rule is marked are one undo step. It is closed when the
  rule is let go or any other edit is made.
- Enter, Space, Close, a tap elsewhere, marking something else and a page switch let the
  rule go where it stands. They keep its steps.
- The keyboard moving elsewhere in the editor leaves the rule marked.
- Escape takes back the steps still open, which puts the rule back where it was
  marked, and closes the bar.
- Undo while steps are open puts the rule back and leaves it marked. Redo then
  takes the steps again.
- Any other undo or redo leaves the rule marked where it still stands, and closes
  the bar where it is gone. The toolbar's buttons and the keys do the same.

### Keys

Marking a rule puts the keyboard on its number. Tab reaches the bar's controls,
where Enter and Space press the control.

| Key | Effect |
| --- | --- |
| Up, Down | move the rule up or down |
| Left, Right | bring the rule out, or tuck it under the rule above |
| Enter, Space | lets the rule go |
| Escape | puts the rule back and closes the bar |
| Delete, Backspace | delete the rule |
| Cmd/Ctrl+C, Cmd/Ctrl+X | copy or cut the rule |
| Cmd/Ctrl+V | pastes below the rule |
| Cmd/Ctrl+Enter | puts a new rule below the rule |
| Cmd/Ctrl+Z, Shift+Cmd/Ctrl+Z, Cmd/Ctrl+Y | undo and redo |

## Search

- A button beside the group names opens search, and so does typing any
  character but a space. The search box takes the place of the group names.
- The dial narrows to the matches, best first. Matching reads
  labels, aliases and operator symbols, with accents and case folded.
- Text that reads as a number, a text value or a variable offers that tile finished
  (see Typed values).
- The keyboard ring starts on the first tile. Left and right move it, and
  Enter places the ringed tile. Turning the matches by hand drops the ring, as
  on the full dial (see Keyboard).
- Text that offers no tile shows a line saying so, and Enter does nothing.
- Escape, or the box's close button, restores the full dial. Escape again
  closes the picker.
- Placing a tile ends the search, and so does arming another position.

Typing offers, and only choosing makes: no value or variable joins the brain until its
tile is chosen.

### Typed values

| Typed | Offered, in order |
| --- | --- |
| a number: `5`, `-5`, `.5`, `2.25` | that number, then the matches |
| a number with a unit: `50%`, `2s`, `500ms` | that number in the percent format or the format for seconds or milliseconds, then the matches |
| `"hello` or `"hello"` | the text value; `""` is the empty text |
| `"` | the tile that creates a text value |
| `$score` | the variables whose names start with `score` or `$score`, an exact one first, then a new variable of that name for each type |
| `$` | the variables, then the tiles that create one |
| a word that matches no tile, or only letter by letter | a new variable of that name for each type, the text value, then the matches |
| any other text | the matches |

- No typed digit is rounded away. A number with a unit takes the unit's plain format,
  as in the create dialog, and one with a count of decimals only where the plain one
  would round it, as for `0.125s`. Zeros at the end are not kept: `7.50%` shows as 7.5%.
  A space may stand before the unit.
- A double quote may be straight or curly.
- New variables come as number, text and boolean, then the other types in the order
  the position offers them. There is none where the brain has a variable of exactly
  that name, whatever its type.
- A finished tile is offered only where the position offers the tile that creates its
  type, and fits as that one does, directly or by conversion.
- A value the position already offers is that same tile, in first place.

## New values and variables

A number, a text value or a variable is made by typing it, or from its factory tile on
the dial, which opens the create dialog. A host's own literal type is made from its
factory tile. Choosing a typed tile and submitting the dialog do the same: the new tile
is placed at the armed position in one undo step, and the picker carries on as after
any placement. Closing the dialog without submitting it places nothing and leaves the
picker open at the same position.

On the dial a new variable shows its name in the value frame and its type's mark in the
corner, as a placed one does. Its label names the type, such as "new number", and a
small white round plus stands a little over its top right corner. A typed value looks as
any literal does.

## Keyboard

The picker's keys act only while the keyboard is in the picker. Tab goes through
the bar, the dial (one stop), the search button, the group names and the side
switch. The keys of a marked rule are listed under The rule bar.

The keyboard ring shows as "How selection looks" describes. Where it stands, and
what Enter does, are the same whether it shows or not.

It stands on the first tile whenever the dial returns to the start of the list.
Turning the dial by hand drops the ring. The next Left, Right or Enter then rings
the first whole tile in view; that Enter places nothing, and a second Enter places
the ringed tile. Enter therefore never places a tile that is out of view.

| Key | Effect |
| --- | --- |
| Left, Right | move the keyboard ring along the list; the dial turns to keep it in view |
| Up, Down | step to the previous or next group and ring its first tile; the suggestions count as one group |
| Enter | places the ringed tile; with no ring, rings the first whole tile in view |
| Delete, Backspace | removes the marked tile, while no search box is shown |
| Space | on the dial, arms the end of the other side; holding it does nothing more |
| any other character | opens search with that character |
| Escape | closes search, then the picker |
| Cmd/Ctrl+arrow | moves the armed rule |
| Cmd/Ctrl+Z, Shift+Cmd/Ctrl+Z, Cmd/Ctrl+Y | undo and redo, which arm the end of the same side |

Space leaves the keyboard on the dial. In the search box it is text, and on a button
it presses the button.

While the search box is shown, Delete and Backspace edit its text, and Up and
Down do nothing, since the matches stand in no groups. While it holds text, undo
and redo are the text's; in an empty box they are the brain's. Every other text
field, in the editor or beside it, keeps undo and redo for itself, empty or not.

## Screen reader

- The dial is a listbox. Its options are named by kind, label, library where
  there is one, and "fits by converting the value" where that applies. A new
  variable's name says that it is new, and gives its name and type.
- The suggestions and each group are named option groups.
- The status region reads the number of tiles offered or matched, each
  placement, and the line shown where no tile fits.
- Delete, Before / Replace / After and the menu name the tile they act on.
- The side switch is a named group of two buttons, the armed side's pressed. Each name
  says that it goes to the end of its side.
- The rule bar's controls name the rule they act on by its number. The page
  announces where the rule stands as it is marked and after each step.

## Phone

The editor stands exactly in what is in sight. It gives up the height of the
on-screen keyboard, read from `--keyboard-inset`, so the picker stands above the
keyboard. Where the browser pans the page to show the search box, the editor starts
that much lower, read from `--viewport-pan`, so that its top stays in sight. A
pinch-zoom of the page moves nothing. A pinch over the rules zooms them alone, and
the dial stays open at its size. What makes room for the rule is under Low spaces.

The search box takes no autocorrection, capitals or spelling marks. Its text is 16
px, so that the browser does not zoom in on it, and the keyboard's Enter key reads as
one that acts. The keyboard may be put away while the search stays open.

Arming a position or marking a rule by touch raises no on-screen keyboard.
Opening search does.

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
| Querying the oracle, search text, placing | `hooks/useTileOffering.ts` |
| Grouping, suggestion order, matching, the finished tiles typed text offers | `tile-offering-model.ts` |
| What typed text reads as | `typed-tile-text.ts` |
| Keys to effects | `picker-keys.ts` |
| The armed position | `ArmedTargetContext.tsx` |
| What a placement, an undo or another edit leaves armed | `rule-arming.ts` |
| Before / Replace / After as armings | `edit-point.ts` |
| The create dialogs | `hooks/useTileSelection.ts` |
| The tile's menu | `BrainTileMenu.tsx`, `tile-menu-model.ts`; its new-rule entries, which the rule's menu shares, in `page-grid-model.ts` |
| The lit ground of a tile | `TileFace.tsx` |
| The white line around a tile, the caret, and the line around a number | `BrainTileEditor.tsx`, `SideTiles.tsx`, `RuleNumber.tsx` |
| The keyboard ring, and the flash of an edit | `packages/ui/src/ui.css`, with `hooks/useKeyboardUse.ts` |
| What is put away in a low editor | `put-away.ts`, with the container query in `packages/ui/src/ui.css` |
| The edges of what is in sight | `packages/ui/src/ui/keyboard-inset.ts` |
| Room below the last rule, the dock, scrolling to the armed position | `BrainPageEditor.tsx` |
| The arc's geometry | `tile-dial-geometry.ts` |
| The arc, the track and the group names | `TileDial.tsx` |
| The fade behind the picker and the rule bar | `packages/ui/src/ui.css`, `.brain-dock-fade` |
| A tile's face, shared by a placed tile and the dial | `TileFace.tsx` |
| The bar, the search box, the side switch and the dial in the editor | `TilePicker.tsx` |
| The color that stands for a side | `sideColor` in `tile-visual-utils.ts` |

The rule bar is a component of its own in the same dock. It stands on what the
editor has for a rule:

| Concern | Home |
| --- | --- |
| The bar | `RuleBar.tsx` |
| The rule's menu | `RuleMenu.tsx` |
| Which rule is marked | `MarkedRuleContext.tsx` |
| The steps a rule can take, gathering them into one undo step, taking them back | `marked-rule-steps.ts`, over `executeInEntry` in `packages/core/src/brain/model/commands/BrainCommand.ts` |
| Marking and letting go, delete, copy, cut, paste and insert, showing the rule, announcing | `BrainPageEditor.tsx` |
| Letting go at a page switch and as a position is armed | `BrainEditorDialog.tsx` |
| Keys to steps and operations | `page-grid-model.ts` |
| Undo and redo keys | `history-shortcut.ts` |
| The number: its tap, long press and right-click | `RuleNumber.tsx` |
| The lit ground of a rule | `BrainRuleEditor.tsx`, from the rule tokens in `packages/ui/src/ui.css` |
| Moved rules gliding, the dial sliding away | `rule-glide.ts` |
| Dragging a number | `hooks/useRuleDrag.ts` |
| The rule clipboard | `rule-clipboard.ts` |
| The bar's round buttons | `BarButton.tsx` |

## Scope

The picker offers tiles and acts on the marked tile, and the rule bar acts on the
marked rule. The assistant is a separate surface with its own spec
(`docs/specs/assistant.md`).

## Testing

- GEOMETRY, as pure functions: tile spacing, no two tiles overlapping, the lean
  of the edge tile, the room left above the dial in a low area, clamping at both
  ends, settling on a whole tile, mapping between the track and the list, and
  which groups are in view.
- BEHAVIOR: a tile is offered or not offered; what a placement, a Replace, a
  Delete, a Duplicate and an abandoned dialog leave marked and armed; a drag
  never places; what each key does, and that Enter after a turn by hand rings
  before it places; what opens, narrows and ends a search; what typed text offers,
  and that only choosing makes it; what closes the picker and what leaves it open.
- RULE BAR: which steps are offered where a rule stands; what each action leaves
  marked; that the steps of one marking undo as one; that Escape puts the rule
  back, and that letting it go any other way keeps its steps.
- No test pins a list of suggestions, a label, or any other display prose.

## Rulings

All 2026-12-28, but where a date is given.

- SHALLOW ARC, not a half circle. A half circle shows no more tiles and costs
  72 to 92 px of height.
- SUGGESTIONS FIRST: the list opens with the suggestions, then the groups.
- TILTED TILES, with the phone's arc made flatter to limit the lean.
- IN A LOW SPACE the editor's header and footer make room for the armed rule, on a
  phone held sideways as well.
- GROUP NAMES scroll sideways on overflow.
- REGROUPING the tiles is deferred.
- This spec replaces the lens picker (`docs/specs/lens-picker.md`).
- UNDO AND REDO leave the picker open, at the end of the same side.
- The picker does not absorb the assistant.
- A RULE'S NUMBER MARKS THE RULE, and the bar switches to it. Marking is the
  pickup, not a second state beside it.
- ONE LOOK FOR SELECTION, "lit", in the whole rule editor, with one white line at
  the exact spot and one ring for the keyboard. The rule holding the selection is
  lit, whatever in it is selected, and the marked rule's number has the white
  line. Movement markers on a rule's number are left out: the bar's arrows say the
  same.
- THE RULE'S FURTHER ACTIONS are in "...", not on the dial. A dial would cover
  the rules a rule moves past.
- THE SIDE SWITCH stands in the bottom row (2027-01-01). Under the arc there is no
  room on a phone, and the bar is full at 320 px.
- TYPED VALUES (2027-01-01): typing offers finished tiles; choosing one is what makes
  it.

## Deferred

- REGROUPING the tiles by what they are for, with short groups and ids shared
  across libraries.
- HELP on an offered tile without placing it.
- A PHONE-SPECIFIC CONTROL over the same logic, if the dial does not work well
  on a phone.
