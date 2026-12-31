---
title: Live brain editor
status: In-Progress
# Active status:   Draft -> Review -> Accepted -> Committed -> In-Progress -> Shipped
# Terminal status: Rejected | Withdrawn | Superseded (set superseded-by)
created: 2026-12-29
updated: 2026-12-31
---

# Spec: Live brain editor

In ecosim a person edits a creature's brain with the world in sight, and the creatures take each
change as it is made. The editor stands over the world, partly see-through, in every window. Where
there is room, a side panel beside it stays in use.

Terms:

- CREATURE: here a kind of creature, carnivore, herbivore or plant. Each kind has one brain, which
  every living creature of the kind runs.
- THE WORLD'S AREA: the part of the window the side panel leaves to the world.
- CREATURE TABS, PANEL TABS: the editor's tabs, one for each creature, and the side panel's two,
  World and Assistant.
- GOING LIVE: an edit reaching the project, and the creatures where it changes what they run.
- EDITING STATE: what the editor keeps of one creature's brain: its content as it is edited, its
  undo history, the page shown and the scroll position.
- SMALL WINDOW: one less than 640 px wide or 560 px high.
- TURN: one request to the assistant, from its start to its end (`docs/specs/assistant.md`, "A
  turn").

Every measurement below is a starting value, to be tuned in the running app.

## The side panel

From top to bottom:

1. The row with sign-in, About and Documentation. The profile chip is unavailable while the editor
   is open.
2. Playback, in one row: play or pause, the time scale with its figure, and a speaker button for the
   sound.
3. Edit Brains. While the editor is open the panel tabs, WORLD and ASSISTANT, take its exact place
   and height, so nothing else moves as the editor opens or closes.
4. Liveliness and Populations, which are the World tab with the Dev Panel. The Assistant tab holds
   the conversation, down to the bottom of the panel. While the editor is closed, and in a small window, World's cards stand
   without tabs.
5. The Dev Panel, at the bottom of the panel wherever World's cards are shown. It opens upward. The
   VS Code bridge is in it, and the GitHub link stands under it. The cards above scroll where they do
   not fit.

THE SPEAKER BUTTON looks and is named differently on and off. It is off while the sounds are muted
or blocked by the browser. A press that finds it off turns the sounds on, even when that press
itself lifts the block. The first sound missed in a blocked spell, unless the sounds are muted,
makes the button glow once.

EDIT BRAINS opens the editor on the creature last edited in this project, and on the herbivore where
none has been. It carries a mark with the number of problems in all brains together. It is disabled
while brains cannot be opened. Where they failed to load, a notice under it says so.

LIVELINESS is a card with the score and the chart of the last minute, with its line of running time
and deaths. Its label folds it down to the label and the score.

### Populations

A card of its own: a row for each creature, with its face and one bar on a track from 0 to 100.

- The FLAG marks how many are wanted and carries that number. It is what the person drags, and it is
  the slider for keys, one creature a step. A screen reader hears the number wanted and how many are
  alive.
- The FILL shows how many are alive. Up to the flag it is solid. Where it falls short of the flag,
  the rest of the bar is outlined. Past the flag it goes on in a dimmer shade.
- The scale is by square root, which gives small numbers more room. No second number is shown.
- More alive than wanted is a lasting state: the engine never removes a surplus, which goes down
  only as creatures die.

### The panel tabs

In a small window the assistant is part of the editor, and there are no tabs ("Small windows").

- As the editor opens, Assistant shows where the assistant's panel would be open by
  `docs/specs/assistant.md`, "The panel", and World where it would be closed. Choosing a panel tab
  counts as opening or closing the assistant for the brain that is open.
- Changing the creature tab leaves the panel tab as it is.
- A dot on the Assistant tab says, while World is shown, that the assistant is working or has
  answered. Showing the Assistant tab clears an answer's dot.

## The editor over the world

The editor covers the world's area. The side panel keeps its place, its width and its use. Nothing
moves as the editor opens or closes, and the world runs on behind it. "Windows without room" says
how it stands where the side panel is folded away.

### Its parts

- TOP ROW: the creature tabs, each with a face and a name, and the editor's close button at the end.
  Where the side panel is folded away, the button for World stands before the close button.
- SECOND ROW, the header: the page control between two arrows, then at the right end Undo, Redo and
  the "..." menu. Where the side panel is folded away, the button for Assistant stands before the
  menu, since the assistant works on the brain that is open. "The header" has the details.
- THE ASSISTANT, in a small window alone, in the space it shares with the rules.
- There is no OK, no Cancel and no footer. The brain's name is not shown and cannot be renamed. A
  saved file, a print and the assistant's panel name the brain after its creature.

### The header

One row in every window and every app, from the left:

1. an arrow to the page before;
2. the PAGE CONTROL: the page's icon, its name, its number as in "1/2", and a mark that it opens;
3. an arrow to the page after;
4. in the middle the brain's name with its icon, where the app shows that name;
5. at the right end Undo, Redo, the button of the host's side panel, the "..." button, and the close
   button where it has no other place ("The shared editor").

- The page control is as wide as what it holds, and the rest of the row is empty. A long name is cut
  short, so that nothing leaves the row.
- The arrows stand where the editor is at least 480 px wide. Both always stand there, also with a
  single page: they hint that there can be more, and nothing new appears with the second page. One
  that leads nowhere is dimmed and unavailable. Showing a page by an arrow brings back rules that the
  side panel stands in the place of.
- In a narrower editor the page control fills the space the buttons leave.
- The brain's name stands where the editor is at least 704 px wide. Pressing it renames the brain. It
  is cut short before anything else gives way. In a narrower editor the name is in the brain menu
  alone.

The page control opens the PAGE MENU:

1. the pages in order, with their numbers, the current one marked for the eye and for a screen reader;
2. Rename Page, Add Page Before, Add Page After;
3. Delete Page, as a destructive command.

The list of pages scrolls by itself where it is long, so that the commands stay in reach, in a low
window too. It opens with the current page in view.

The "..." button opens the BRAIN MENU. It has no submenus, and leaves out what the app does not have:

1. the zoom, where there is no footer to hold it;
2. the brain's name with Rename, where the app shows that name;
3. Documentation, and Undo All Changes where the editing state is kept;
4. Copy Brain, Paste Brain;
5. Save to File, Load from File, Print;
6. what else the app can export the brain as, such as the `.hex` file of the micro:bit app.

A name is edited in a field in its own place in the row: the page's in that of the page control and
its arrows, the brain's in the middle. Where the row has no room for that, the field takes all of it
but the close button. The keyboard goes to the field at once, and afterwards to the button it was
opened from. After a page is
chosen, added or deleted the page shown takes the keyboard.

### Seeing the world through it

| Part | Ground |
| --- | --- |
| the rules area, between and around the rules | about 55% solid |
| a rule, lit or not | about 92% solid |
| an association panel, whose color is a tint | as its rule |
| tiles, rows of controls, the dial, the bars, the assistant, menus, dialogs | solid |

Creatures are drawn with the same art as tiles. What shows between the rules must therefore stay
clearly behind them, and nothing shows through a tile. The world is not blurred. The
grounds are the same whatever the system's transparency setting.

### Pointer and keyboard

- The editor takes every press over its area, on empty ground too: no creature is dragged through
  it. What it covers, such as the project's name and its controls, is out of reach of Tab and of a
  screen reader.
- The editor is not modal. The side panel can be used at any time, and the keyboard moves freely
  between the two. Undo and redo keys act on the brain from both, except in a text field, which
  keeps them.
- Escape takes the first of these that applies: it closes the dial, or puts a marked rule back; it
  closes an open documentation panel; it closes the side panel where that is open as an overlay; it
  closes the editor. In a name being edited it takes that edit back. While the keyboard is in a side
  panel that is not an overlay, it does nothing to the editor.
- Closing the editor gives the keyboard to Edit Brains, or where the side panel is folded away, to
  the button that opens the editor.

### Zoom and documentation

The editor opens at 70% with a fine pointer. The longest page of the shipped brains, seven rules, is
then whole in a window of 1440 x 900. With a coarse pointer it opens at 100%, so that touch targets
keep their size. One zoom serves all creatures and stays as the person set it while the app runs.

A pinch over the rules sets the same zoom as the menu, freely between 50% and 300%: two fingers on a
touch screen, a pinch on a trackpad, or Ctrl with the mouse wheel. The place of the rules under the
middle of the fingers, or under the pointer, stays there as far as the rules can scroll. At every
zoom they scroll as far as they reach and no further, and not at all where all are in sight. Two
fingers moving together pan, and a finger left after the other is lifted goes on panning. A second
finger takes back what the first began: a rule being dragged goes back to its place, and nothing is
pressed. An open dial stays open and a marked rule stays marked. The page itself never zooms from a
pinch over the rules; everywhere else a pinch is the browser's.

The documentation panel opens at the right edge of the window, over the side panel. The editor ends
where the documentation begins, so no rule is covered. The side panel, the assistant included, is
back in sight as it closes.

## Creature tabs

- A tab shows its creature's brain in the same place. Changing tab first sends a waiting edit live.
- Each creature keeps its editing state for as long as the project is open, closing the editor
  included.
- A creature whose brain has problems has a mark with their number on its tab. Pressing the mark
  opens the list of them.
- The tabs are one stop for Tab. Left and Right move between them, Home and End go to the first and
  the last, and the tab moved to is shown. The problem mark is a control of its own beside the tab,
  with its own stop.

## Live edits

### When an edit goes live

Edits go live 700 ms after the last one, and at once when the editor closes, the creature tab
changes, the project is left, saved or exported, or the page is hidden. A paused world takes an edit
all the same and shows it when it plays on. Undo, redo, Load from File and Paste Brain are
edits like any other.

### What reaches the creatures

The project always gets the edit. The creatures get it only when the brain as compiled and linked
differs from the one they run. An edit undone before it goes live leaves them undisturbed. Every
other change of the program reaches them, and that includes an added rule that is still empty, a new
page and a renamed page.

A creature that takes an edited brain:

- keeps its variables, each where the new brain has one of its name that can hold the value;
- stays on its page, found by the page's identity and not by its number or name. Where that page is
  gone, it starts on the first page;
- begins that page afresh: timers and shapers such as `once` start over, and the page counts as just
  entered.

This is a rule of core, wherever one program takes another's place in a running brain, an update of
TypeScript code included. A creature that spawns starts on the first page.

### Unfinished rules

Unfinished rules run as the language has them. A condition that lacks something does not fire, and
the ELSE after it runs. A rule with an empty WHEN always runs. An action that lacks something it
needs is left out. The editor holds nothing back and adds no notice.

A tile with a problem has a BADGE at its corner, red for one that keeps the brain from being built and
yellow for one it runs with. A press on the badge, by mouse, finger or key, says in plain words what is
wrong, in a small pop-up over the editor; a mouse resting there shows the same. A press elsewhere or
Escape closes it, and does nothing else to the rules. For the keys the badge is the stop of Tab after
its tile. The badges of a rule's trigger and of an action that may take time work alike.

A tile whose library or TypeScript file is missing is a placeholder, and its rule runs as an unfinished one. What
keeps the whole brain from being built, such as an action with nothing bound to it, stops the
creatures of that kind. The tab's mark says so. They go on with the next edit that builds, with their
variables and on their page.

### Changes from outside

In folder mode a brain can change outside the app, in the project's `wendoo.json`. The creatures
take it as they take an edit. Where the brain has an editing state, the new content replaces the old
as one step of its history, which undo takes back. That step is not written to the project again. It
takes the place of an edit still waiting, and it ends a running turn on that brain.

A compile of TypeScript code updates the running brains. A tile whose declaration it changed takes
its new form at once in every brain that uses it, the open editor and the editing states included,
and the rules show its problems. A tile whose file is gone turns into a placeholder, and back when
the file is there again. This is no edit: it is no step of a history and is not saved, a waiting edit
keeps its delay, and a running turn goes on.

### What every app shares, and what each chooses

The rules above are written for ecosim. These hold in every app with live edits, whatever its brains
are called:

- An edit waits for the next one, and goes live at once when the editor closes or shows another
  brain, or when the app asks for it, as before a save.
- A turn of the assistant's goes live as one, at its end.
- Each brain keeps its editing state until the app forgets it. An app forgets a brain that is
  removed, and all of them as the project closes or what they were made in is replaced. Forgetting
  saves nothing, so an app that wants the edits has them handed over first.
- A save that fails is made again with the next edit or the next hand-over.
- Content from outside that is taken up is one undoable step, and is not written back.

Each app chooses:

| Choice | ecosim | What else an app may need |
| --- | --- | --- |
| the delay | 700 ms, the value where an app states none | An app whose store limits how often it can be written keeps the delay above what that allows. The Arcade editor must not go under 667 ms. The micro:bit app takes 700 ms too. |
| when what runs the brain is updated | each time edits go live | As the editor closes or turns to another brain: the project still gets the edits as they are made, and what runs the brain gets one update, if there were edits since its last. The micro:bit app does as ecosim. An update restarts the brain's micro:bits, each only where the program differs from the one it runs. |
| who wins when content changes outside | the content from outside | The person's edits, while one of them is not stored. The Arcade editor takes a change from outside only when none is. |

## Going back

- A history lasts as long as the project is open, and holds up to 100 steps.
- UNDO ALL CHANGES, in the menu, returns the brain to how it was when the editor was opened, or for
  a tab first shown later in that opening, when it was first shown. It is one step, which can itself
  be undone, and it reaches past the limit of the history. It is disabled when nothing differs.
  Nothing ever asks whether to discard.

## The assistant

The assistant works on the brain that is open. It stands in the side panel's Assistant tab, and in a
small window in the editor. It names the creature in the empty request box, which asks for a change
to that creature, and in the heading of the conversation where it has one of its own. The
conversation is the open creature's and changes with the creature tab.

During a turn:

- An edit of the person's that is still waiting goes live as the turn starts.
- The assistant's edits show in the rules one by one. They go live together when the turn ends,
  however it ends.
- Stop, an edit of the person's, changing the creature tab, closing the editor and leaving the
  project each end the turn. What it has done stays, and goes live.
- After an edit of the person's nothing more of the turn can land, so the 700 ms run from that edit,
  whether or not the model has finished its answer.
- A page that is hidden during a turn saves what stands to the project, since the browser may end
  the page. The turn goes on, and the creatures get its edits at its end.

## Windows without room

The side panel folds away in a window narrower than 1120 px, where the world would have less than
800 px beside it, and in a small window. The world then has the whole window.

- A button over the world opens the panel as an OVERLAY over the right edge, at most 20rem and 88%
  of the window wide. A second button beside it opens the editor directly, on the creature Edit
  Brains would.
- While the editor is open it covers the whole window, with the world centered behind it. The world
  keeps its place and size.
- The editor has a button for World in the top row, before the close button, and one for the
  assistant in the header, beside Undo and Redo. Each opens what it names, and closes it where that
  is in sight. The Assistant button carries the dot while the conversation is not in sight. Where the
  top row has no room for the creatures' names, their tabs show the faces alone.
- World opens as the overlay. It dims what is behind it, and a press there closes it.
- The editor opens without the overlay, also from Edit Brains in the overlay. Opening an overlay
  that dims closes the dial and lets a marked rule go. Closing the overlay gives the keyboard to the
  button that opened it. Closing documentation that was opened from inside the overlay gives it
  back to the overlay.
- Where a window grows and the panel has room again, it stands in its place on the same tab. Where
  it loses the room, the panel folds away, but stays as an overlay while it holds the keyboard.
- The overlay stands above an on-screen keyboard.
- The header and the top row are put away as in `docs/specs/dial-picker.md`, "Low spaces".

### Mid-size windows

In a folded window that is not small the assistant is the overlay's other tab. It dims nothing and is
not modal. The editor ends where the overlay begins, or where the documentation does if that reaches
further, so that Undo, the dial and the ends of the rules stay in reach, and the rules are seen
changing and can be edited. Turned to World, the overlay leaves the editor as wide as it was, and
nothing behind it moves.

### Small windows

In a small window the assistant is part of the editor, and the overlay shows World's cards alone,
without tabs. The place of the tabs and of Edit Brains is left out while the editor is open. How the
assistant and the rules share the editor follows from the size of the editor's area:

| Area | The assistant stands |
| --- | --- |
| at least 1024 px wide: a wide, low window | beside the rules |
| narrower, at least 600 px high: most phones held upright | below them, in THE SPLIT |
| any other: a small phone, a phone held sideways | in the rules' place: one or the other |

600 px hold the rows above, one whole rule at 100%, the title row, a few lines of conversation and
the request box. The on-screen keyboard changes nothing of this choice.

The assistant is open or closed in the editor as `docs/specs/assistant.md` has it, "The panel", and
"In the rules' place" there says how one gives way to the other. As the window turns from small to
mid-size, to wide or back, the assistant moves between the editor and the side panel. It stays in
sight where it was in sight and has the room, and an overlay of World closes where the panel would
come back on the assistant.

### The split

The rules stand above and the assistant below, with its TITLE ROW between them: a grip mark, the
assistant's glyph and name, the controls of the conversation, the dot where there is news, and a close
button. The conversation has no heading of its own there.

- THE TITLE ROW IS THE DIVIDER. Dragged with a mouse or a finger anywhere but on its buttons, it
  follows the pointer. A press on it that does not move does nothing. The page neither scrolls nor
  zooms by it.
- For the keyboard and a screen reader it is a separator with a value, the part of the height the
  rules have. The up and down arrows move it, and Home and End go to its ends.
- The rules keep at least 140 px, about one whole rule, and the assistant at least 200 px.
- Dragged well past the assistant's least, it leaves the title row alone, and let go there it closes
  the assistant. Dragged well past the rules' least, the assistant takes the whole space. Dragging it
  down again brings the rules back, and so does the button in the header.
- THE SHARE each has starts at half. It is one for all brains, stays as the person set it while the
  app runs, and is fitted anew to another height. Closing the assistant or giving it the whole space
  leaves the share as it was.
- Closing it from its title row gives the keyboard to its button in the header.

The split gives way, and comes back with the same share:

| While | The assistant is |
| --- | --- |
| the dial is open | its title row alone, with the last words of the conversation. A press on the row closes the dial and brings the split back |
| the dial searches | away |
| an on-screen keyboard is up for the assistant | all there is: the rules and the rows above are away until the box lets go or the keyboard goes |
| an on-screen keyboard is up for a name in the header | its title row alone |
| only a hardware keyboard is used | as it was |

What the assistant holds stays through all of this, through a drag, a turn of the phone and a move to
the side panel and back: the text typed, the scroll position, the keyboard, a running turn. A place
in the rules that the assistant names is scrolled into view in the split, and brings the rules back
where they are away. News counts as seen where the conversation is in sight; the title row alone does
not show it.

## Sound

The world is in sight behind the editor, so its sounds are at their full level.

## The shared editor

`packages/ui` serves other apps too. It knows neither tabs nor creatures: it edits one brain at a
time, the one its host gives it. The creature tabs, the panel tabs and the populations are ecosim's
own. What of them stands in the editor comes through the host's row and slots below.

Everything here is optional for a host. An editor whose host asks for none of it is a dialog with
the brain's name in its header, a footer and solid grounds.

A host must be able to give, each on its own:

- the area the editor stands in, in place of the window;
- a row above the header, here with the creature tabs and the button for World;
- that there is no footer;
- the files of its own that the brain can be exported as;
- that the brain's name is not shown, and what a file and a print are named instead;
- see-through grounds for the rules area and the rules, and that the editor is not modal;
- the zoom it opens at, and that the zoom stands in the menu;
- the share a side panel below the rules has of the height;
- a panel of its own under the rules, such as a console. Its bar always stands. Open, it takes its height
  from the lower end of the rules and moves none of them, and it gives way to the dial;
- what a press on the badge of a tile whose code does not compile does, in place of the pop-up;
- an editing state for each brain, which the host keeps, so that it outlives a close;
- a place for the assistant's panel outside the editor, still bound to the brain that is open, and
  word when the person asks for a place in the rules;
- that an editor in an area leaves the keyboard with what holds it as the editor opens;
- where the keyboard goes as the editor closes;
- that an editor in an area of the page never closes.

THE SPLIT is the shared editor's own, in every app: any side panel a host puts in it stands below the
rules, with the same divider, in a window or an area narrower than 1024 px and at least 600 px high. The
title row shows what the host calls the panel, and has a place that the panel can put its own controls
in.

THE CLOSE BUTTON is the editor's own and no part of the host's row. It stands at the end of that row
where a host gives one, and otherwise at the end of the header. A host that
keeps the footer has Close there instead. An editor that never closes has none, and Escape is the
page's once nothing in the editor takes it.

### The editor of one brain

An app with no tabs opens the editor on one brain, chosen elsewhere in the app, and closes it before
another is chosen. The micro:bit app and the Arcade editor are such apps.

- There is no top row. The header is the first row, with the close button at its end.
- The brain's name stands in the header and can be renamed there and in the brain menu, unless the
  host hides it. In a narrow editor it is in the menu alone.
- The editor is a dialog with solid grounds, unless the host asks otherwise.
- Everything else is as with tabs: edits go live as they are made, the history and the page are kept
  after a close, and the menu holds Undo All Changes.

It needs no world behind it and nothing that runs the brain: the edits then reach the project alone.
It needs no assistant either: the editor then has no panel for one, and every edit goes by the
delay.

## What changes elsewhere

| Document or code | What changes |
| --- | --- |
| `docs/specs/assistant.md` | "When the person edits during a turn" and "In ecosim". "Where the panel stands": beside, below in the split, and in the rules' place, and ecosim's tab and overlay |
| `docs/specs/dial-picker.md` | the header, the footer and the dialog's size, in "Low spaces" |
| `docs/specs/apps/ecosystem-sim.md` | the React and Phaser bridge, the sounds, the layout, the sidebar, the editor |
| `docs/specs/contracts/vm-contract.md` | what carries over when a program replaces a running one: "The brain starts on its first page". `apps/ecosim-rbx` follows through the shared core |
| `ui.instructions.md`, `ecosim.instructions.md` | the editor's shapes and host contract; the usage event `brain.submit`, sent once for each creature and opening of the editor, when its first edit is stored |
| ecosim's docs pages `about`, `assistant`, `world-details` | OK, Edit Brain, the cards, the Sound switch, where the assistant is, and the page a creature is on after an edit |

## Order of work

Each step leaves a working app.

1. LIVE EDITS in the dialog: the continuous session, the delay, the comparison, staying on the page,
   histories that last, Undo All Changes, one update for each turn.
2. THE SIDE PANEL: the playback row, Edit Brains, Liveliness, Populations, the Dev Panel at the
   bottom, and no creature cards. The creature tabs come to the editor in the same step.
3. THE EDITOR OVER THE WORLD: see-through, not modal, with the panel tabs.
4. WINDOWS WITHOUT ROOM, in three parts:
   1. THE FOLDING PANEL, built: the panel as an overlay, the buttons over the world and in the
      editor, and the editor over the whole window.
   2. SMALL WINDOWS, built: the assistant in the editor, the split, what gives way to the dial and
      the on-screen keyboard. It has not been tried on a phone.
   3. PINCH ZOOM, built, in the shared editor. It has not been tried in Safari, nor on a phone.

## Testing

Each is a fixed list of cases. None pins display prose.

- DELAY: edits within 700 ms go live as one; each event that sends an edit at once does.
- COMPARISON: the creatures get no update for an unchanged program, and the project still gets the
  edit.
- PAGE: a creature stays on its page, also where pages before it were added or removed; it starts on
  the first where its page is gone; a page begins afresh. Variables are kept, also through a brain
  that does not build.
- POPULATIONS: the bar's parts where fewer, as many and more are alive than wanted; keys change the
  number wanted by one; the slider tells both numbers.
- PANEL: the parts around Edit Brains keep their place as the editor opens and closes.
- HISTORY: it is there after a close, a change of tab and a save. Undo All Changes restores the
  brain at opening, and its undo brings the edits back.
- TURN: one update for a turn, at each kind of ending; an edit of the person's goes live without
  waiting for the model.
- OUTSIDE CHANGE: it is one undoable step, and is not written back.
- TILE CHANGE: a tile declared anew, deleted or back again reaches the project's brains, what runs
  them and the editing states, with no step, no save and no end of a turn; an undo to before the
  compile gives the tile there is now; a compile that changes no tile touches no brain.
- WHAT AN APP CHOOSES: another delay; one update at the close, and none without an edit since the
  last; a save that is done at once and one that is not; a brain that is forgotten; no assistant.
- SPLIT: which arrangement stands at which size; the ends of the divider, what each key and a drag past
  an end does; what gives way when; the share kept through a close and a change of brain.
- PINCH: the place under the fingers stays there, at both ends of the zoom and past an end of the
  scroll too; which events are a pinch; a second finger cancels what the first pressed.
- CLOSE BUTTON: there is one, at the end of the host's row, of the header, or in the footer, and none
  in an editor that never closes.
- HEADER: both arrows with one page, and which of them leads nowhere; which entries each menu has, and
  what is left out for an app without it; the brain's
  name in the header, and not where the app gives another; the current page marked in the page menu.

Staying on the page changes core's behavior, so core has a case that a runtime without it fails. The
Luau build of core has the same case in ecosim-rbx's suites. The conformance corpus cannot hold it,
since it replays one program from its start, and the C++ port only ever starts a program afresh.

## Open questions

| Question | Recommendation |
| --- | --- |
| Should a click on a creature in the world open its brain? | Not planned. Dragging a creature uses the same press. |
| Should the assistant be able to edit every brain of the project? | Decide it on its own, after this is built. Until then it names the creature it works on. |
| How solid are the rules area and the rules? | Start at 55% and 92%, and settle it in the running app over a busy world. |
