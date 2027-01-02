# The Dial Picker

This document describes the brain editor's tile picker and its rule bar as they
are built. The design, with its sizes and its keys, is
`docs/specs/dial-picker.md`. Paths are under `packages/ui/src/brain-editor/`.

## The Parts

| Part | Home |
| --- | --- |
| The picker: bar, search, keyboard, announcements, room among the rules | `TilePicker.tsx` |
| The side switch, in the row of group names | `SideSwitch` in `TilePicker.tsx` |
| The dial: arc, tiles, track, group names | `TileDial.tsx`, geometry in `tile-dial-geometry.ts` |
| What the armed position offers, and the search over it | `useTileOffering` in `hooks/` |
| Ranking, suggestion order, grouping, matching, the tiles typed text offers | `tile-offering-model.ts` |
| What typed text reads as | `readTypedTileText` in `typed-tile-text.ts` |
| What a key does | `pickerKeyEffect` in `picker-keys.ts` |
| Every arming, and what a placement or another edit leaves armed | `rule-arming.ts` |
| The marked tile's menu | `BrainTileMenu.tsx`, its entries in `tile-menu-model.ts` |
| The rule bar, and the marked rule's menu | `RuleBar.tsx`, `RuleMenu.tsx` |
| A round button of either bar | `BarButton.tsx` |
| Which rule is marked, and the steps it has taken | `MarkedRuleContext.tsx`, `marked-rule-steps.ts` |
| A rule's number | `RuleNumber.tsx` |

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

## Low Spaces

`dialLayout` sizes the dial from the rules' frame. It makes tiles smaller to keep two
rules clear, down to 50 px, and then the arc flatter to keep one clear. In a low editor
the arc is never as steep as in others; the picker reads from `--in-low-editor`, which
`ui.css` sets there, that it is in one.

`kPutAwayAttribute` (`put-away.ts`) marks the header, the host's row above it and the
footer, with `picker`, and the picker's bar, with `search`. The editor's dialog is a size container named
`brain-editor`, and one container query in `ui.css` leaves the marked elements out of
the layout while the container is less than 520 px high and the picker, or its search
box, stands in it, or while a text field of a side panel in the rules' place holds the
keyboard. No component holds a state for this. `:focus-within` keeps what holds the
keyboard.

The picker measures its own height, since its bar may be away, and shows the armed
rule again whenever that height or the frame's changes. The frame changes as a
keyboard slides in.

## The Marked Tile

On a side that holds tiles, every armed position is an edit point on one placed
tile, the marked tile (`anchorTileIndex` on the target, read through
`markedTile`): before it, in its place, or after it. An empty side has one
position and no marked tile.

- A tap on a placed tile marks it at Replace.
- A side's add-tile button marks the side's last tile at After, and so do its half of
  the side switch and, from the other side, Space on the dial (`armRuleSideEnd`). A rule an
  insertion makes is armed at the end of its WHEN side, as that button arms it.
- A placement marks the tile placed: at Replace where it took another's place,
  at After everywhere else.
- A removal marks the tile before the gap at After, or the next one at Before
  where the gap is at the side's head.

`armRuleSide` builds every target, and each target's placement arms the next one,
so a tile chosen on the dial and one made in a create dialog leave the picker in
the same place.

The tile's menu ends with the entries that put a new rule above or below the tile's
rule. `kNewRuleEntries` (`page-grid-model.ts`) defines them for this menu and the
rule's own, and both run them through the page's `operateRule`. The menu then leaves
the keyboard to the picker, which opens on the new rule.

## How Selection Is Drawn

- LIT. `tileFace` mixes white into the ground of a lit tile and picks the label's
  ink for the ground that comes of it, for a placed tile and for its twin on the
  dial. The share is a constant there and not a token, since a tile's hue comes from
  the host and the ink is computed from it. A rule card takes its ground from the
  `--color-brain-rule-lit-*` tokens while the rule is marked or the armed target is
  on it, and from `--color-brain-rule-half-lit-*` while it is nested under a marked
  rule. `data-lit` is on a card that holds the selection, and `data-rule-mark` tells
  a marked rule and those moving with it alone. Write token names out in full:
  Tailwind keeps only those it finds in the source.
- THE WHITE LINE. `--color-brain-armed` draws it: a shadow around the marked tile at
  Replace, an outline around the marked rule's number, and `EditPointCaret` in a gap.
  `SideTiles` draws the caret beside its tiles. An empty side has none, so there the
  rule card draws it before the add button. All are out of the layout.
- THE KEYBOARD RING is one rule in `ui.css`. `useKeyboardUse` keeps
  `data-keyboard-use` on the rules' frame while the last input was a key. Inside such
  a frame the ring is on the focused button, or on the dial's selected option while
  the listbox or the search box has the focus. `data-lit` keeps it off what is lit.
- THE FLASH of an edit is under "Edit marks" in `ui.css`.

## What Closes the Picker

Close, Escape, a tap on the empty desk, a move to another page, marking a rule,
and the armed rule leaving its page close it. The keyboard moving elsewhere does
not, so the rule can be edited by other means while the picker is open.
`followRuleEdits` then keeps the arming good: after an undo or a redo, and after any
other edit that leaves the armed side with more or fewer tiles, the picker is armed
at the end of that side.

The documentation panel opening builds the editor's content anew. The armed
rule's new card arms the same position for itself, since a target places through
the card that made it.

As the picker closes with nothing else holding the keyboard, the keyboard goes to
the cell of the page's selection grid in the armed rule, or to the rule's handle.

## The Suggestions

The suggestions are the six leading tiles of the offering. The offering is ranked
by tile kind, then by the layer a tile is defined at
(`categoryPriorityCandidateRanker`), and the groups keep that order. The
suggestions are taken after `orderBestNext` applies its rules. On a WHEN side:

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

Operators that fit directly stay ahead of operators that fit by conversion.

Right after an actuator, the values that fit directly, and the tiles that make a
literal that does, come before the actuator's modifiers and parameters: an
action's main value comes before a word that qualifies it. Nothing is not moved
up. Everywhere else the DO side takes the first six of the ranking as it stands.

Inside a group the application's own tiles come first, then those of each
installed library by the library's name, then the core built-ins. In each of
these the tiles that fit directly come before those that fit by conversion.

## Literals, Variables and Duplicates

Numbers, text values and variables are made by typing them in the search (see The
Search), or, as the host's own literal types are, by choosing their factory tile, which
opens the create dialog. Nothing is placed until the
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
it. Blank text narrows nothing. Any other text narrows the dial to one part, which
`offerTypedTiles` fills: the tiles whose label or alias the text matches, best match
first, and the finished tiles it reads as. An operator is also found by its symbol, and
the locale's accents and case are folded.

A finished tile that no catalog holds is a candidate with `making`, which says what its
factory is to make. Its `tileDef` is a preview to draw: registered nowhere, and for a
variable built without the factory, which would draw a new document id. Its key is the
factory's, so the dial keeps the tile's element while the text changes. `commit` passes a
chosen one through `makeCandidateTile`, which calls the functions the create dialogs
call (`manufactureLiteralTile`, `manufactureVariableTile`), and then places the tile as
any other.

The box stands only while a search is open. A character but a space pressed on the dial or on
one of the picker's buttons opens it: the box is rendered and given the keyboard
while the key is still being handled, so the browser types that character into it.
A dead key and a key an input method takes open it the same way. While text is
being composed every key is the text's own.

## The Keyboard

The keyboard rests on the dial's listbox, or in the search box while a search is
open, and `aria-activedescendant` names the ringed tile from either. The ring
stands on the first tile whenever the dial's parts change, which `TilePicker`
derives from the parts themselves, and is undefined once a turn by hand dropped
it. It is painted while the keyboard is on the dial or in the search box, and only
while the person is using the keyboard.

`pickerKeyEffect` reads one press and the facts of that moment, and answers with
one effect, or with undefined for a key that is not the picker's. The picker
keeps every key it answers from the browser, except the one that opens a search.
A press inside a menu or a dialog the picker opened is that popup's. The undo and
redo chords are left to rise to the editor, and so is Tab, which the dialog's focus
trap has to see where the picker holds the last stop.

The editor leaves an undo or a redo to the text field it is pressed in, which
`keepsHistoryKeys` in `history-shortcut.ts` decides. The search box carries
`kEditorHistoryWhenEmptyAttribute`, so the chords are the brain's there while the
box is empty.

Arming takes the keyboard from the rules and from nothing else, so a step along
the history taken from the toolbar leaves it on the toolbar's button.

## For a Screen Reader

- The bar's controls name the marked tile.
- The side switch is a group of two buttons, the armed side's pressed.
- The status line tells the armed position, or the tile just placed, with the
  number of tiles offered; while a search is open it tells the number that match.
  Where no tile fits, or none by the name searched for, it tells the line the
  dial shows.
- A tile that is out of view stays in the listbox. Activated without a pointer,
  it turns into view and is placed.

## The Rule Bar

One rule at most is marked, and `MarkedRuleContext.tsx` holds its id for the
editor. The page (`BrainPageEditor.tsx`) renders the bar in the picker's dock
while the marked rule stands on it, and hands each rule card its part of the
marking: the steps the marked rule can take, or that the card moves with it.
Arming a position lets the marked rule go, in the dialog's own `arm`, and marking
one disarms the picker, so the two bars never stand together.

A rule's number tells a press apart: one that is released where it landed is a
tap, one that moves is a drag (5 px for a mouse, 10 px for a finger), and a
finger that rests for half a second opens the rule's menu there, as a right-click
does. What a press has done, its release does not do again.

The bar's controls are never `disabled`. One with nothing to do carries
`aria-disabled` and ignores its press, so the keyboard stays on an arrow that has
taken the rule as far as it goes. The editor's Undo and Redo do the same.

The bar is a size container, and New rule above is laid out by a container query on
it, from the width at which every control keeps 44 px. The menu holds the same
operation at every width.

### The Steps on the History

`MarkedRuleSteps` runs each step through `BrainCommandHistory.executeInEntry`,
which puts one entry on the history with the first step and has each later one
join it. The entry is on the undo stack from the start, so the Undo button and
the question about discarding changes count it while the rule is still marked.

- The entry is open while it is the newest one and no other command has taken an
  entry since it was made. An undo takes all of it back and a redo opens it again.
- Letting the rule go forgets the entry (`close`), which changes nothing on the
  history. A drag of the marked rule does so too, before its own entry.
- Escape undoes the entry where it is open (`takeBack`), so a redo can bring the
  steps back.
- Listeners are told of each step as an executed command. A host saves after each,
  and the count of edits counts each.

An open batch on the history is a tool's, part way through an edit. Until it
closes, the marked rule takes no step and only Copy and Close act, since a command
run now would join the tool's entry. Escape then lets the rule go where it stands.

### What Lets the Rule Go

A tap anywhere but on the bar, its menu, Undo, Redo or a rule's number lets the
rule go. It is read from the click, so a finger that scrolls the rules leaves the
rule marked. A page switch lets it go, and so does its leaving the page by an undo
or a tool's edit. The documentation panel opening does not of itself, though a
tap on its button is a tap elsewhere.

As the rule is let go, the keyboard goes from the bar to the cell the page's
selection rests on, which is the rule's number, or to the cell that took its place.

### Showing a Change

While a rule is marked the page renders every change of the history at once.
Where the person made it, the cards glide from where they stood before
(`rule-glide.ts`). The glide is a transform laid over the finished layout, so what
scrolls the marked rule into view measures the places the rules come to rest at.

### Keys

`decideMarkedRuleKey` reads a key pressed on the rule's number or on the bar. The
bar leaves Enter and Space to the control that has the keyboard, and answers every
other key as the number does. Holding a key repeats a step and nothing else.
