---
title: Lens picker (ghost, bloom and lens)
status: Draft
# Active status:   Draft -> Review -> Accepted -> Committed -> In-Progress -> Shipped
# Terminal status: Rejected | Withdrawn | Superseded (set superseded-by)
created: 2026-10-14
updated: 2026-12-02
---

# Spec: Lens picker (ghost, bloom and lens)

The tile picker of the redesigned brain editor. Instead of a candidate strip
laid across the rules, the rule itself shows a GHOST of the next tile; tapping
it opens the offering IN PLACE as a BLOOM, a ring of tiles around the insertion
point. The LENS is the navigation model on top of that: the focused element is
always at the centre of the view, the bloom is always open there, and the user
drags the brain underneath it.

This spec covers the picker only: where tiles are offered, how one is chosen,
and how the focus moves. The language model is fixed; the picker renders and
edits it.

## Prerequisite

The sentence builder (the sentence line, its caret composer and the sentence
caption) and the type-to-place input are removed from the editor before this
picker is built. Type-to-place is typing as a way of WRITING a rule: a typed
word commits a tile on Space or Enter, typed digits and quotes mint literals,
and an unknown word mints a variable. The picker supports neither mode.

Type-to-search stays. Typing while the picker is open narrows what it offers;
the user still chooses a result the same way as any other tile (see
Searching).

## Where it lands in this repo

| Concern | Today | Home |
| --- | --- | --- |
| Which tiles fit a position (the oracle) | `suggestTiles` | `packages/core/src/brain/language-service/tile-suggestions.ts` |
| Building the position's context | `buildInsertionContext` | `packages/core/src/brain/language-service/insertion-context.ts` |
| Ordering, grouping, filtering, minting | `categoryPriorityCandidateRanker`, `resolveStripOffering` | `packages/ui/src/brain-editor/candidate-strip-model.ts` |
| Query and commit state | `useCandidateStrip` | `packages/ui/src/brain-editor/hooks/useCandidateStrip.ts` |
| The offering's surface | `BrainCandidateStrip.tsx` | `packages/ui/src/brain-editor/` (replaced by the bloom) |
| The armed position | `ArmedTargetContext.tsx` | `packages/ui/src/brain-editor/` |

What the oracle accepts at a position is unchanged by this spec. The surface
changes, and because a ring shows eight tiles where the strip shows twenty,
the ORDERING of the offering carries far more weight than it does today; Part
3 designs it, and has the oracle tag each suggestion with its role.

## The desk the picker sits on

The picker assumes this layout, which the redesign settled independently of the
picker:

- The desk fills the frame: page tabs across the top, with the brain name and
  undo, redo, docs and menu in the same row.
- Rule cards stand in a column. Each card is a number gutter, the trigger
  word, the WHEN chain and the DO chain. Child cards are indented under a
  connector line and collapse.
- BLANKS are drawn where the grammar expects values: the call spec's expected
  slots appear as dotted chips after an action chip.
- A rule is lifted by its gutter and dropped on an insertion line.
- There is no bottom bar and no palette dock. The whole frame is rules.

## Part 1. Ghost and bloom

### At rest

Each chain ends in its GHOSTS:

- the blanks the grammar still expects after the last action ("direction",
  "speed", "a sprite"), drawn as dotted chips;
- after them one small round "+" ghost wherever the oracle still offers
  something (an operator after a value, "and" after a complete trigger).

A new rule shows two ghosts: "a trigger" on WHEN and "an action" on DO. A side
that can take nothing more shows no ghost. Between placed chips nothing shows
at rest.

### The bloom

Tapping a ghost opens the offering around that point:

- a ring of up to eight PETALS, the oracle's best next tiles for that slot,
  drawn as chips coloured by kind, on a 96px radius;
- a CENTRE disc that reads the place ("after move", "speed");
- a ninth petal, "more", which opens the full offering as a panel anchored to
  the same point (groups, provenance clusters, counts), sized
  to the room around the point and scrolling inside itself.

Near a frame edge the ring flattens into an arc on the open side. Tapping
outside, or Escape, closes the bloom. Nothing changes until a petal is chosen.

### Choosing

- A tap on a petal places it.
- A press on the ghost, a slide toward a petal and a release also places it:
  the pie-menu gesture, one motion, no second tap, no distance to cross. The
  nearest petal by angle highlights as the finger moves.

### Searching

While a bloom is open, typing searches the position's full offering by tile
name and alias. Search only narrows: a result is placed by choosing it, and
typed text never mints a literal or a variable.

How results are shown is open (see Open decisions). One candidate: while a
search is in progress the ring gives way to a flat list of results anchored
at the same point, best match first, and clearing the search brings the ring
back. A flat list reads top to bottom, holds more than eight results, and
avoids petals jumping around the ring with every keystroke.

### Continuing

After a placement the bloom closes and the next ghost takes the selection,
drawn as the armed one. When the placed chip is an action that still expects
something (a blank stands after it), the bloom reopens at that blank at once,
so "move" offers its direction and speed without a second tap. This is a dial
(decision D-13): on, off, or on for required slots only. From the keyboard
Enter always continues at the next ghost.

### A placed tile's action bloom

Tapping a placed chip opens an ACTION BLOOM around it whose petals sit where
they act:

| Petal | Position | Effect |
| --- | --- | --- |
| insert before | left | opens the tile bloom at that gap |
| insert after | right | opens the tile bloom at that gap |
| replace | above | opens the tile bloom around the chip, with the tiles that fit in its place |
| remove | below | removes the chip |
| docs | upper corner | opens the tile's docs |
| more | upper corner | opens the tile menu (format, rename, duplicate, copy, cut, paste after, docs) |
| edit | lower corner | edits a literal's value; shown for a literal only |

The second ring stands where the gap is, so the eye stays put. The pie slide
works here too: press the centre disc and slide left to insert before, right to
insert after. Long-press and right-click open the tile menu directly.

No hover affordance exists between chips. Gaps are reached through the chip's
action bloom, and light up as drop targets only while a chip is being carried,
without changing the chain's layout.

### Editing operations

- INSERT VERSUS APPEND: the end "+" ghost appends; a blank fills its slot (an
  insert at the action's argument run); inserting between two placed chips
  goes through the chip's action bloom. The before / replace / after pivot of
  today is replaced by places.
- REPLACE: the "replace" petal of a chip's action bloom, or Enter then
  "replace" from the keyboard; the tile bloom then rings the chip. Dropping a
  carried chip on a chip's centre also replaces.
- DELETE: the "remove" petal; Delete or Backspace on a selected chip; dragging
  a chip off the rules. Each is one undoable step.
- CREATE A VARIABLE OR LITERAL: a factory petal ("new number variable", "a
  number", "a text") turns the centre disc into a field for the name or the
  value; Enter mints and places. A host literal type with fields opens its
  dialog from the bloom.
- WHEN NOTHING FITS: a slot the oracle offers nothing at never shows a ghost.

### Keyboard

- One roving selection over gutters, trigger words, chips, gaps and ghosts.
- Enter or Space on a ghost opens its bloom; Enter on a chip opens its replace
  bloom.
- Inside a bloom: Left and Right walk the petals around the ring; Down opens
  "more" (a listbox with groups walked by the arrows, Up returns to the ring);
  typing searches; Enter places; Escape clears a search, then closes.
- Space on a chip or gutter lifts it; arrows walk the lit places; Enter drops;
  Escape returns it.
- Delete removes. Cmd+C, Cmd+X, Cmd+V and Cmd+Enter stay.

### Screen reader

- The bloom is a dialog-less listbox named by its place ("tiles for speed in
  rule 2: 8 shown of 23").
- Petals are options read with kind and provenance ("move, actuator, from
  Arcade").
- The status region reads counts, placements, and the reopened place ("now:
  speed").

### Touch

Ghosts are 44px. Petals are 44px on a 96px radius, which keeps 44px of clear
space between them. The pie gesture suits a thumb. The "more" panel scrolls
within itself. A long-press on a chip opens its menu.

### Fit

With no bottom bar the whole frame is rules: in the MakeCode tab (1014x620)
about 572px of rules under a 48px toolbar. The bloom needs 96px of radius
around a point, which the ring's edge arc and the desk's padding provide. The
"more" panel anchors to the point and flips above or below.

### Costs

- A ring shows eight tiles, so the ordering carries more weight than in a
  strip of twenty.
- Discovery of the full catalog is behind "more".
- The pie gesture and the reopen-on-blank behaviour both need tuning.
- Blooms stack over neighbouring rules while open; they close on any outside
  tap.

## Part 2. The lens

A navigation variant of Part 1, not a new vocabulary model. The focused element
of the editor is always at the centre of the view, by construction. Selecting a
ghost, a chip or a rule scrolls the desk so that element sits at the centre; the
bloom opens around the centre and is therefore always centred too. The bloom
becomes an action LENS: while it is open the user drags the brain canvas
underneath it, and the lens re-targets to whatever element comes under it, its
petals changing with the target.

### What the user sees

- The desk is padded by half a viewport on every side so any element can reach
  the centre.
- A quiet ring marks the centre when no bloom is open: the lens at rest.
- Tapping any element glides it to the centre and blooms it there.
- The rules around the focus stay visible beyond the petals.

### Moving the view

Dragging anywhere that is not a petal pans the canvas (mouse drag, one-finger
drag, wheel, trackpad). As a new element passes under the centre the lens
re-targets live:

| Under the lens | Petals |
| --- | --- |
| a ghost | the tiles that fit there |
| a placed chip | its actions (the action bloom) |
| a rule's gutter | the rule's actions: move up, move down, indent, outdent, add a rule after, change the trigger, remove |
| empty desk | none; the lens reads "drag a tile or rule under the lens" |

When the drag ends the nearest element snaps to the centre, so the lens never
rests on nothing. A tap on empty desk closes the bloom; Escape closes it.

### Choosing

Unchanged from Part 1: tap a petal, or press the centre and slide.

The lens is the cursor, so it never closes on its own. After a choice the next
place glides to the centre and the bloom reopens on it at once, whatever it is:
a blank, the end of the side, the DO side's ghost once a trigger is placed, or
the rule itself. Only Escape, a tap on empty desk, or opening the menu closes
it, and the next tap, arrow or selection reopens it. Decision D-13 is therefore
moot under the lens.

### Keyboard inside the lens

| Key | Effect |
| --- | --- |
| Left, Right | walk the petals |
| Up, Down | move the lens to the previous or next element |
| Enter | choose |
| Tab | open the full offering |
| Escape | close |

Bindings outside the lens are unchanged. Every selection move re-centres the
view, so a keyboard user's focus is also always at the centre.

### Tile and rule drag

A plain drag pans, so lifting a chip or a rule for a move is press-and-hold
(about 300ms) on mouse and touch alike. The lifted element then follows the
pointer and the places it can land light up as in Part 1.

### Screen reader

Unchanged. Position on screen is not information.

### Why it helps

- The eye and the pointer never travel.
- The narrowest host (the MakeCode frame) shows one focus at full size.
- The bloom never has to flatten against a frame edge, because the centre
  always has room.
- Touch gets a map-like pan it already knows.

### What to watch

1. MOTION: every selection moves the whole page, so the glide must be short
   and must become an instant jump under reduced motion, and the snap on drag
   end must not fight the user's pan.
2. ORIENTATION: the overview of a page is harder to keep while the lens is on,
   so closing the bloom must give the page back cleanly.
3. WIDE CHAINS: a chain wider than the frame pans sideways to centre its tail,
   which may feel odd beside a vertically stacked list.
4. HOLD TO LIFT: press-and-hold costs a beat on mouse.
5. RE-TARGET COST: the live re-target during a pan must be cheap (one hit test
   per frame) and must not flicker between two elements near the centre (a
   dead zone around the current target).

## Part 3. Ordering the offering

The oracle decides what is LEGAL at a position. Ordering decides only the
order among legal tiles, and never adds or removes one. Today's ranker
(`categoryPriorityCandidateRanker`) orders by category tier, then provenance,
then the order the oracle found the tiles in; it does not look at the slot
being filled, the rest of the rule, or the brain. A ring of eight needs an
ordering that reflects the rule being written.

### Pipeline

1. ORACLE: `suggestTiles` returns the legal tiles, each tagged with its ROLE
   at the position (see Role).
2. FEATURES: each candidate gets a small set of numbers between 0 and 1,
   computed from the rule and the brain.
3. SCORE: tiles that fill a required slot lead; every other tile follows in
   one pool. Inside each of the two groups, order is by a weighted sum of the
   features. Each score keeps its per-feature contributions beside the total.
4. SELECTION: the ring takes its petals from the ordered list. The "more"
   panel and search use the same scores.

### Role

The role says why the grammar accepts the tile here. The oracle already takes
a separate path for each of these; the role records which path offered the
tile.

| Role | Meaning |
| --- | --- |
| required slot | fills a slot the open call cannot do without |
| continues the expression | makes an incomplete expression complete, or extends a complete one with an operator |
| optional slot | fills a slot the open call may leave empty |
| starts something new | opens a new expression or a new call |

REQUIRED SLOT IS STRICT. A tile that fills a required slot stands before every
tile that does not, whatever the other features say: the rule cannot stand
without it, so no preference outranks it.

THE OTHER THREE ROLES SHARE ONE POOL. They have no fixed order among
themselves -- whether an optional modifier or an operator is the better next
tile depends on the tiles -- so role is a weighted feature there, beside the
others.

When the focus is on a blank, every candidate fills that blank's slot and the
strict rule has nothing to separate; the features alone order the ring. The
strict rule does its work where roles mix: at the end of a side, and at a
required choice between named tiles that no single blank stands for.

### Features

| Feature | What it measures | Source |
| --- | --- | --- |
| Role | among the three pooled roles, a weight for which one the tile has | the oracle |
| Type fit | exact match 1; a conversion less, falling with its cost; an unchecked tile in between | the oracle's `compatibility` and `conversionCost` |
| Completion | whether placing the tile moves the side toward valid, such as a comparison when the WHEN side currently yields a number | the tile's result type against what the side needs |
| Echo | the tile is already used nearby: same rule 1.0, ancestor rules 0.7, same page 0.4, elsewhere in the brain 0.2 | a walk of the brain model |
| Slot memory | the tile already fills this same slot of this same action elsewhere in the brain; nearer uses count for more, on echo's distances | a walk of the brain model |
| Repeat penalty | the tile already stands across the operator at the position: the other operand of a comparison, or the variable being assigned | the expression at the position |
| Follow prior | how often this kind of tile follows the tile before the position | a static table (see Follow priors) |
| Author hint | an optional weight the tile's definition carries | the tile definition |
| Provenance | application over library over core, as a small weight | the tile's defining layer |
| Structure penalty | bare structure reads as nothing until an operand joins it: grouping parentheses, prefix and postfix operators | the tile's kind and fixity |
| Factory penalty | a create-variable factory falls back when a variable that fits the position already exists | the position's other candidates |

The distances and weights above are starting values, to be tuned against real
brains.

Ties break by provenance, then by the oracle's order, so one position always
orders the same way.

### Prior tiles inside a group

The strict rule fixes only which group a tile is in. Order inside the
required group, as inside the pool, comes from the features, and five of
them read the tiles already placed:

- ECHO orders values by nearness. With `move` `toward` placed and the focus on
  the required target, a variable or literal used on the WHEN side of the same
  rule leads one used in the parent rule, which leads one used elsewhere on
  the page.
- FOLLOW PRIOR orders by the tile just before the position: after a
  comparison a number literal leads, after `switch page` a page leads.
- TYPE FIT changes with the operand already placed: after `health` and a
  comparison, tiles of health's type lead.

- SLOT MEMORY is narrower and stronger evidence than echo, which only knows
  the tile was used somewhere. If the brain already holds `move` `toward`
  `apple`, then `apple` leads the next time `move` `toward` awaits its target,
  ahead of a value that is merely used nearby. It carries more weight than
  echo for that reason.
- REPEAT PENALTY is where nearness counts against a tile. The other operand of
  a comparison is rarely the same tile again, and the value assigned to a
  variable is rarely the variable alone, so the tile already standing across
  the operator falls back. The penalty applies to the bare repeat only: the
  variable still leads as the start of a longer value, such as a counter
  assigned itself plus one.

### Worked example

The rule so far is WHEN `see` `apple` DO `move`, and the focus is on the end
of the DO side. Tile names and values are illustrative.

| Candidate | Role | Type fit | Echo | Follow prior | Place |
| --- | --- | --- | --- | --- | --- |
| `toward` | required slot | 1.0 | 0 | high | 1 |
| `away from` | required slot | 1.0 | 0 | medium | 2 |
| `apple` | starts something new | 1.0 | 1.0 (the WHEN side) | medium | 3 |
| `quickly` | optional slot | 1.0 | 0 | medium | 4 |
| open parenthesis | starts something new | unchecked | 0 | low | last |

`toward` and `away from` lead because they are required; the follow prior
orders the two. The rest are one pool, where `apple` leads `quickly` on its
echo and the open parenthesis falls to the structure penalty.

Once `toward` is placed the focus is on its target, and every candidate fills
that required slot. With example weights of 0.3 for type fit, 0.3 for echo and
0.2 for the follow prior:

| Candidate | Type fit | Echo | Follow prior | Score |
| --- | --- | --- | --- | --- |
| `apple` | 1.0 | 1.0 (same rule) | 0.5 | 0.70 |
| `rock`, used on this page | 1.0 | 0.4 | 0.5 | 0.52 |
| `tree`, never used | 1.0 | 0 | 0.5 | 0.40 |
| a struct variable that needs an accessor | 0.5 | 0 | 0.5 | 0.25 |

### Follow priors

The table starts hand-authored and at the level of tile KINDS, not single
tiles: after a sensor, a comparison; after a comparison, a value; after an
actuator, its modifiers. It ships with the language, so ordering needs no
usage data and is the same for every user. Priors per tile, derived from the
sample brains by a build step, are a later refinement if the kind level proves
too coarse.

### Ownership

- `packages/core/src/brain/language-service` owns the role tag on
  `TileSuggestion` and the scorer. Every feature is a fact about the grammar
  or the brain model, so every host orders the same way.
- `packages/ui/src/brain-editor` owns layout only. Its `CandidateRanker` seam
  calls the core scorer; the bloom decides which ordered tiles become petals
  and where they sit.

### Selection for the ring

- DIVERSITY: the eight petals are never all of one kind.
- STABLE PLACES: a kind keeps its arc of the ring from one bloom to the next,
  so the pie slide can become habit; ordering then picks the tiles inside
  each arc.
- SEARCH: results order by match quality first, and by this score among
  equal matches.

### Testing

Tests assert relative order in a named situation ("after an actuator, a
required modifier stands before any operator"), never a whole ordered list.
The per-feature contributions make an ordering explainable, both in a test
failure and in a developer overlay.

### Build order

Role, type fit, echo and slot memory come first: the oracle already computes
the first two, and echo and slot memory come from the same walk over the rule,
its ancestors and the brain. The repeat penalty is a small addition beside
them. Completion and follow priors follow once those can be judged in use.

## Where each piece of today's candidate strip goes

| Today | Lens picker |
| --- | --- |
| The side's `+` add button | the end "+" ghost, and the blanks before it |
| Tap a tile to arm "replace" | tap a chip: its action bloom; "replace" rings it with the tiles that fit |
| The before / replace / after pivot | the action bloom's "insert before" (left), "replace" (above), "insert after" (right) petals; no hover gaps |
| The panel laid across the rules below | the ring around the point; "more" as a panel anchored to the point |
| The position row's place name | the centre disc's text |
| The delete button in the position row | the "remove" petal; Delete on a selected chip |
| The tile menu button | the "more" petal; long-press; right-click |
| The search toggle and the hidden filter box | type-to-search while the bloom is open |
| Best-next band (6) | the ring's eight petals |
| Command chips edit / duplicate | leading petals of a literal's replace bloom |
| Accordion sections, provenance clusters, counts | the "more" panel |
| Chip drag to the armed card | the pie slide (press ghost, slide to petal, release); drag of placed chips between slots stays |
| Append re-arms, insert and replace close | free canvas: every placement closes, the next ghost is selected, a blank reopens at once; lens: the bloom always reopens on the next place |
| Unknown text state | gone with type-to-place |
| Minting numbers, texts, `$` variables by typing | gone with type-to-place; factory petals mint through a field in the centre disc |
| Factory chips opening create dialogs | a name or value field in the centre disc; dialogs only for host literal types with fields |
| Text-literal mode (quotes) | gone with type-to-place |
| The composer's inline caret and sentence input | gone with the sentence builder |
| Offering closes where nothing fits | no ghost and no bloom there |
| Live region counts and placement announcements | the same lines, from the bloom |
| Keyboard browsing (rows, headings, Up back to the box) | Left and Right around the ring, Down into "more", Up back to the ring, Escape closes |

## Rulings

- 2026-10-14: the bloom is liked as an idea; its exact shape (ring size, petal
  placement) is not settled. Page tabs are liked.
- 2026-10-14 (D-15, gap discovery): no pucks and no hover gaps. Bubble
  controls on a tapped tile were too small to hit on touch, and a
  hover-revealed insertion point does not exist on touch and shifted the rule
  sideways. A placed chip's tap opens its action bloom; gaps show only as drop
  targets while a chip is carried, without shifting the chain.
- 2026-10-21: under the lens the bloom never closes on its own. After a choice
  it reopens on the next place.
- 2026-12-02 (ordering): a tile that fills a required slot always leads. The
  other roles are weighed with the other features in one pool.

## Open decisions

- D-13 BLOOM REOPEN (free canvas only): after placing an action that still
  expects a value, the bloom reopens at its first blank at once -- on, off, or
  only for required slots.
- D-14 RING SIZE: eight petals on a 96px radius (the numbers this spec uses), or
  fewer, larger petals with "more" carrying the rest.
- D-16 NAVIGATION: the lens (focus always centred, canvas pans under the open
  bloom, snap on release); the free canvas (the bloom opens where the element
  is); or the lens only in the MakeCode frame.
- SEARCH RESULTS: how type-to-search shows its results -- a flat list in
  place of the ring (the candidate described under Searching), petals
  re-arranged within the ring, or the "more" panel opened and filtered. Also
  where the typed text is shown, and how search starts on touch without
  raising a soft keyboard unasked.
- ORDERING WEIGHTS: the feature weights and echo distances, and whether
  completion and follow priors earn their cost after role, type fit and echo.
- RING PLACES: which kind owns which arc of the ring, and how many petals each
  arc may take.
