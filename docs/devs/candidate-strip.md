# The Candidate Strip

This document describes the brain editor's candidate strip: what it offers at
the armed position, how a tile is committed from it, and how the keyboard works
over it. The surface is `useCandidateStripSurface` in
`packages/ui/src/brain-editor/BrainCandidateStrip.tsx`; the offering it renders
comes from `useCandidateStrip` (`packages/ui/src/brain-editor/hooks/`), and the
keyboard's decisions are made by `reduceComposerInput`
(`packages/ui/src/brain-editor/composer-input-model.ts`).

## What the Strip Is

The strip offers the tiles valid at the armed position as word-chips that
commit on tap. It has two pieces, each rendered where the rule card puts it:
the filter box, and the offering panel. A position armed from the rule's
sentence hosts the filter box inline in the sentence line; a position armed
from the tile row or an add-tile button keeps the box in the panel's own tray
row.

`useCandidateStrip` decides when the panel stands. The panel stands at every
position of an edit point opened on a placed tile from the tile row, offering a
tile or not; at every other armed position it stands exactly while the position
offers a tile. Where it stands at a position offering no tile, it keeps its
position row and shows one line saying no tile fits there, which the filter box
is described by and the strip announces. The two facts behind this are set out
in `.github/instructions/ui.instructions.md` ("When the candidate strip's panel
stands").

Where no panel stands, a position armed from the tray is disarmed, since the
panel is all the tray stands; one armed from the sentence keeps its box and its
caret, which deletes and takes typed text as at any position.

## Committing and the Filter Text

The filter box commits the top match on Enter and an exact or unique-prefix
match on Space. Filter text that matches no candidate is shown as unknown and
cannot commit. Where the position accepts a variable, that text also offers a
chip per accepted type that mints the variable, placed by tap or by
highlighting it.

Text opening with `$` names a variable outright: the offering scopes to the
variables matching the rest of the text plus the mint, which the commit keys
then place.

A typed character that belongs to another word than the one in progress ends
that word: the word is placed exactly as Space places it, and the character
starts the next one. Operator symbols and grouping brackets are the characters
this reaches, so `1+3` and `((foo+3)*energy)` are typeable without spaces;
Space keeps placing a word wherever it is pressed. The order tiles are placed
in is the order they are typed in, and how they group is the language's own.

A candidate that opens a create dialog is the one commit that lands nothing:
the word in progress and the highlight end and the dialog is asked for, and the
caret's move, the announcement, the keyboard's return to the box, and any
gesture the commit was made on the way to all wait for the tile that dialog
names. The caret stands where it stood, so a dialog abandoned leaves the rule
and the caret exactly as the commit found them.

## Text Literals

Where the position accepts a text literal, a double quote opens a text value:
the filter box holds the value between rendered quotes, the offering narrows to
the one chip that places it, and the closing quote, Enter, or a tap on that
chip places it. While the value is open every typed character edits it and
the punctuation keys reach it as content, so no character places anything
there. The keys that act are the closing quote; Enter, which places the value
exactly as the closing quote does; Backspace, which edits it and leaves the
value once it is empty; and Escape, which abandons it.

## The Removal and the Tile's Menu

An edit point opened on a placed tile from the tile row stands the position
pivot in the panel's position row, and the control opening that tile's own
menu at every position of the pivot. At the tile's own place -- the pivot's
replace position -- the row also offers the removal of that tile, which takes
it out in one undoable step and leaves editing in the gap it vacated, as
deleting it from the keyboard does. The before and after positions offer no
removal, and neither does a caret in the rule's sentence or any position
standing on no placed tile.

Delete takes the same tile out from the keyboard, for as long as the tray's
filter box stands closed. The removal and the tray's Delete each name the tile
that goes, so they reach the deletion from a position standing at no caret and
whatever the box holds.

## The Tray's Filter Box

In the tray the panel opens on its chips: the filter box holds the keyboard but
is not shown until the position row's search control shows it, or until
something is typed into it, which shows it in narrowing the offering. A box out
of sight asks for no on-screen keyboard, so arming by touch offers chips to tap
with nothing laid over them, while a physical keyboard types into it either
way.

## The Keyboard Over the Offering

The filter box is an ARIA combobox over the rendered chips: the arrow keys walk
one cursor across the offering, Enter commits the chip it stands on, and Escape
clears typed text before closing the strip. Before any arrow key the highlight
rests on the first chip a commit key may place, which is the offering's leading
chip while nothing is typed and the best match once text narrows it, so what
Enter places is always the chip drawn as selected.

The offering is one grid of rows: the chips as they wrap, and a group heading
between one section and the next. Up and down step between those rows, taking
the cell nearest the cursor's own center, and neither end wraps: up from the
first row leaves the offering for the sentence, flashing the caret's place
there, and down from the last stands where it is.

While the cursor stands on no cell, the vertical arrows step from the chip the
offering already draws highlighted, so the first press moves that highlight one
row.

Left and right step along the chips once the cursor stands on one, stopping at
the last chip and at the first. Until then they belong to the caret, save in
the tray, which stands at none: there they step from the chip already
highlighted, so one press moves that highlight along its row. On a group
heading they open and close that group instead: right opens it, left closes it,
and a closed group draws no chip, so the row below its heading is the next
heading.

## The Cursor's Anchor

The cursor is anchored on whichever element holds the keyboard: the filter box
while typing narrows the offering, the band's own listbox while its chips are
browsed, and a heading itself. Typing or committing hands the keyboard back to
the filter box. The cursor lasts as long as the keyboard stays on the element
it is anchored on: the keyboard leaving the offering, and the panel closing,
both release it, and left and right are the caret's again.

The chips are reached by the arrow keys rather than by Tab, which moves on past
them. The strip stays armed as long as the keyboard is somewhere in it; the
keyboard leaving the strip altogether closes the strip behind it as a
dismissal, ending composition.

## Moving the Armed Rule

The keys that move a rule step the rule the strip is armed on. Nothing else
moves: the word in progress, the caret, the offering and the keyboard all stand
where they were, so composition carries straight on.

## Composing in the Sentence Line

With a `StripComposerBinding` the filter box renders inside the rule's
sentence line, where the caret the binding carries is what the keyboard edits
at. The caret is where editing stands, and the position armed is projected from
it. Left and Right step it one position along the rule's run and Home and End
take that run's ends; a text cursor standing inside typed text keeps the key
for itself. A placement leaves the caret in the gap past the tile placed, and
the pivot to the DO side takes that side's end. A strip standing at no caret
leaves all of these keys alone. Left off the start of typed text abandons it and steps back, while
Right off its end places it exactly as Space would and comes to rest past the
tile placed, refusing the key where that text names nothing to place.

Four more keys apply. These sentence gestures -- the comma pivot, the period
settle, the insertion chord, and the ladder Backspace walks -- apply only to a
position armed from the sentence; a strip armed from the tray leaves those keys
to the filter box.

- A comma places the word in progress as Space would and then moves
  composition to the DO side, from any point the WHEN expression may end at;
  where it may not, or where the word in progress resolves to nothing, the
  comma does nothing.
- A period places the word in progress the same way and then ends composition
  on the rule, from any point the armed side may end at, closing the strip and
  leaving the sentence to read itself. It places no tile of its own.
- Enter ends composition on the period's terms wherever the offering leaves no
  chip highlighted for it to place.
- Backspace with no word in progress takes back the comma, and then deletes the
  tile the caret rests on or stands behind, as Delete deletes the one it stands
  in front of; each leaves the caret in the gap that tile vacated.

Every placement is asked about again once it has landed, which carries
composition on from where it left it. A word placed on the WHEN side that
leaves that side with nothing more to offer hands over to the DO side, on the
same terms and through the same move as the comma; a word that leaves nothing
to offer and nowhere to hand over to ends the rule, on the same terms as the
period. Moving the caret onto such a position does neither: the caret rests
there, where Backspace deletes the tile behind it.
