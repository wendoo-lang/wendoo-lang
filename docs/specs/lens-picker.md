---
title: Lens picker (ghost, bloom and lens)
status: Superseded
superseded-by: docs/specs/dial-picker.md
# Active status:   Draft -> Review -> Accepted -> Committed -> In-Progress -> Shipped
# Terminal status: Rejected | Withdrawn | Superseded (set superseded-by)
created: 2026-10-14
updated: 2026-12-28
---

# Spec: Lens picker (ghost, bloom and lens)

Superseded by the dial picker: `docs/specs/dial-picker.md`.

The tile picker of the redesigned brain editor. Instead of a candidate strip
laid across the rules, the rule itself shows a GHOST of the next tile; tapping
it opens the offering IN PLACE as a BLOOM around the insertion point: a ring of
the tiles that suit the work in progress, or the full offering in a fixed shape
the hand can learn. The LENS is the navigation model on top of that: the
focused element is always at the centre of the view, the bloom is always open
there, and the user drags the brain underneath it.

This spec covers the picker -- where tiles are offered, how one is chosen,
and how the focus moves -- and the brain editor changes that follow from it:
every tile's FUNCTION CATEGORY and its theme, shown on the desk as in the
picker, and help on every element (Part 5). The language model is fixed;
the picker renders and edits it.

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
how the offering is ARRANGED carries far more weight than it does today. Part
3 designs it: the oracle tags each suggestion with its role and its
attachment, a replaceable offering provider arranges the candidates, and the
bloom shows them in one of two organisations, smart or stable. Part 4
describes the provider that ships with the language.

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

This spec adds two things to the desk (Part 5): a placed tile shows its
function category, as it does in the picker, and every element on the desk
gives help when the pointer rests on it.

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

Tapping a ghost opens the offering around that point, in one of two
ORGANISATIONS of the same offering (see Part 3):

- SMART: a ring of up to eight PETALS, the offering provider's leading tiles
  for that slot, drawn as chips that each show their function category
  (Part 5), on a 96px radius. Smart reads the rule and the brain, and is
  free to differ from one position to the next. A ninth petal, "more", opens
  stable at the same point.
- STABLE: the full offering in a fixed shape -- sections in a fixed order,
  by function category unless the user picks another arrangement, each
  section's tiles in a fixed order -- so a tile stands where it stood last
  time and the hand can learn it. Stable is sized to the room around the
  point, scrolls inside itself, and carries a control back to smart.

Both show a CENTRE disc that reads the place ("after move", "speed"). A
setting chooses which organisation a bloom opens in; the other is always one
step away.

Near a frame edge the ring flattens into an arc on the open side. Tapping
outside, or Escape, closes the bloom. Nothing changes until a tile is chosen.

### Choosing

- A tap on a petal places it.
- A press on the ghost, a slide toward a petal and a release also places it:
  the pie-menu gesture, one motion, no second tap, no distance to cross. The
  nearest petal by angle highlights as the finger moves.
- In stable, a tap on a tile places it.

### Searching

While a bloom is open, typing filters whichever organisation is showing, by
tile name and alias. Filtering only narrows: a result is placed by choosing
it, and typed text never mints a literal or a variable.

- Filtered smart gives way to a flat list of the matches anchored at the same
  point, most relevant first; clearing the filter brings the ring back.
- Filtered stable keeps its sections in their places and shows only the
  matches.

Part 3 (Filter) gives the order of each.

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
  number", "a text value") turns the centre disc into a field for the name or
  the value; Enter mints and places. A host literal type with fields opens
  its dialog from the bloom.
- WHEN NOTHING FITS: a slot the oracle offers nothing at never shows a ghost.

### Keyboard

- One roving selection over gutters, trigger words, chips, gaps and ghosts.
- Enter or Space on a ghost opens its bloom; Enter on a chip opens its replace
  bloom.
- Inside smart: Left and Right walk the petals around the ring; Down opens
  stable.
- Inside stable: the arrows walk the sections and their tiles, always in the
  same order; Up from the first section returns to smart.
- In either: typing filters; Enter places; Escape clears a filter, then
  closes.
- A key shows the help of the focused element (Part 5).
- Space on a chip or gutter lifts it; arrows walk the lit places; Enter drops;
  Escape returns it.
- Delete removes. Cmd+C, Cmd+X, Cmd+V and Cmd+Enter stay.

### Screen reader

- The bloom is a dialog-less listbox named by its place and organisation
  ("smart tiles for speed in rule 2: 8 shown of 23", "all tiles for speed in
  rule 2, by category").
- Petals and stable tiles are options read with category, kind and
  provenance ("move, moving, actuator, from Arcade"). Each option's help,
  the provider's reason included in smart, is its description ("used in a
  rule like this one"). In stable each section is read with its label and
  count, and a hinted tile is read as likely.
- Placed chips are read with their category, and every element on the desk
  carries its help as its description.
- The status region reads counts, placements, and the reopened place ("now:
  speed").

### Touch

Ghosts are 44px. Petals are 44px on a 96px radius, which keeps 44px of clear
space between them. The pie gesture suits a thumb. Stable scrolls within
itself. A long-press on a chip opens its menu. Touch has no hover, so help
has a gesture of its own (Part 5).

### Fit

With no bottom bar the whole frame is rules: in the MakeCode tab (1014x620)
about 572px of rules under a 48px toolbar. The bloom needs 96px of radius
around a point, which the ring's edge arc and the desk's padding provide.
Stable anchors to the point and flips above or below.

### Costs

- Smart shows eight tiles, so the provider's arrangement carries more weight
  than in a strip of twenty.
- Smart's petals move between positions, so a habit of place belongs to
  stable; from smart, the full catalog is one step away.
- Two organisations are two shapes to learn.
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

Unchanged from Part 1: tap a petal or a stable tile, or press the centre and
slide.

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
| Tab | switch between smart and stable |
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

## Part 3. Arranging the offering

The oracle decides what is LEGAL at a position. Everything after it decides
only where legal tiles stand, and never adds or removes one. Today's ranker
(`categoryPriorityCandidateRanker`) orders by a fixed priority of tile kinds,
then provenance, then the order the oracle found the tiles in; it does not
look at the slot being filled, the rest of the rule, or the brain.

The picker splits that work in two. An OFFERING PROVIDER reads the brain and
the position and arranges the candidates around the work in progress, as a
language model reading the whole brain would; every host still works when no
model is available. Two ORGANISATIONS show the result: SMART, a ring tailored
to the position and free to change from one position to the next, and
STABLE, the full offering in a fixed shape that muscle memory can learn. One
ring cannot be both adaptive and habit-forming, so each organisation does one
of the two, and the other is always one step away.

### Pipeline

1. ORACLE: `suggestTiles` returns the legal tiles, each tagged with its ROLE
   at the position and its ATTACHMENT, what the tile attaches to there (Part
   4: Role, and Clusters).
2. PROVIDER: the active offering provider arranges the candidates into an
   OFFERING PLAN. The built-in provider of Part 4 scores and clusters them.
3. GUARD: the plan is laid over the oracle's candidates, so what is shown is
   exactly what the oracle offered, and every tile that fills a required
   slot is lifted to the front.
4. ORGANISATION: smart shows the plan's leading clusters as petals; stable
   shows the full offering in its fixed shape, with the plan's likely tiles
   marked.
5. FILTER: typing narrows whichever organisation is showing.

### The offering provider

A provider takes the brain, the position, and the oracle's legal candidates
with their role and attachment. It returns an OFFERING PLAN: ordered,
labelled CLUSTERS of those candidates, each tile carrying a short REASON it
can show the user ("used in this rule", "finishes `move`").

- CLUSTERS BY ANY MEASURE: a provider chooses what makes a cluster. The
  built-in provider clusters by attachment; another may cluster by purpose,
  such as "finish this move" or "things this rule already sees". A cluster's
  label is what the user reads.
- THE GUARD: a provider only arranges. The plan is laid over the oracle's
  candidates: a tile the plan names that the oracle did not offer is
  ignored, and a candidate the plan leaves out stands in a closing cluster.
  No provider can drop a tile or produce an invalid rule. The guard also
  applies the strict rule.
- THE STRICT RULE: every tile that fills a required slot stands before every
  tile that does not, whatever the provider. The guard lifts each such tile
  out of the cluster the provider put it in and stands the lifted tiles
  first, so the user has one predictable place for what the rule still
  needs. The lifted tiles keep the provider's order and its cluster
  boundaries among themselves: tiles lifted from one cluster stay together
  under that cluster's label. The rest of the plan follows unchanged, minus
  the lifted tiles. The cost: a provider's purpose cluster that mixes
  required and other tiles, such as "finish this move", is split in two. In
  the built-in provider nothing moves, because its required-tier clusters
  already lead (Part 4).
- RUNS: a plan's candidate may be a short RUN of tiles, such as `move`
  `toward` `rock`, so an offering can propose where the rule is going. The
  run's first tile is a candidate at the position; each later step is placed
  only if the oracle offers it where the step before leaves the focus, and
  the run stops at the first step it does not.

### What a provider can draw on

Five levels, cheapest first. Each degrades to the one before it, so a host
without the later levels still opens a full, well-arranged bloom.

1. FEATURES: the built-in provider's scores of the rule and the brain (Part
   4).
2. ANALOGY within the brain: a sibling rule of the same shape predicts this
   one by substitution. Beside WHEN `see` `apple` DO `move` `toward` `apple`,
   the rule WHEN `see` `rock` DO is offered `move`, then `toward`, then
   `rock`, one tile at a time or as a run.
3. CATALOG AFFINITY: which tiles go together, computed once when a catalog
   or library is built and shipped with it as data. Runtime stays
   deterministic and offline, and a pack author's library gets affinity
   without the author writing anything.
4. INTENT SUMMARY: computed away from the bloom when editing pauses -- the
   brain's themes, its salient tiles with weights, its likely next rules --
   and consumed as one more feature. The bloom never waits for it: it uses
   the latest summary, or none.
5. LIVE MODEL: a language model as the provider itself, with the same
   inputs, the same plan and the same guard. When the model has not answered
   by the time a bloom opens, the bloom opens on the plan of the level below.

Levels 2 to 4 enter the built-in provider as further features, and analogy
may also name a purpose cluster.

### Smart

The ring of Part 1. Smart shows the plan's leading clusters as petals and is
free to differ from one position to the next; it has no fixed arcs.

- SIDE BY SIDE: each cluster's petals stand together, in plan order, with
  its tiles in their plan order. Which tiles make the eight follows the
  guarded plan, so the tiles that fill a required slot come first.
- DIVERSITY: while a position has more than one cluster, the eight petals
  never all come from one; what a cluster cannot show is in stable.
- FIXED WHILE OPEN: an open bloom never rearranges itself, whatever arrives
  while it is open -- a newer intent summary, a late model answer. Smart is
  fluid between positions and fixed while the user is looking; only the
  user's own typing changes it.
- RUNS: a run stands on one petal with its tiles in sequence; choosing it
  places the steps in order, each only if the oracle offers it (see The
  offering provider).
- REASONS: a petal's help carries the provider's reason for offering it
  (Part 5).
- CATEGORIES: clusters may cut across function categories; each petal still
  shows its own category inside any cluster.

### Stable

The full offering in a fixed shape, on two levels: SECTIONS, then each
section's tiles, both in the order of Part 5's rule, never from a score.
Both levels are ordered sequences in reading order that scroll. Which of two
sections or tiles comes first is the same wherever they are offered and in
every brain with the same sources, and installing, updating or removing a
library leaves every other pair in its order (Part 5: What stable promises).

- ARRANGEMENTS: by default the sections are the FUNCTION CATEGORIES of Part
  5, each showing its category. Stable may offer other fixed arrangements:
  - BY ACTUATOR OR SENSOR: the category arrangement with each actuator or
    sensor broken out into a section of its own, holding it and its
    parameters; the category's other tiles keep a section at the category's
    place.
  - BY LIBRARY: core, then the app, then the project's own user
    TypeScript, then each other source in order of its id; each source's
    tiles in Part 5's order.

  The user picks one and it stays. In every arrangement a tile still shows
  its category.
- REACHED THROUGH "MORE": the "more" petal of the smart ring opens stable at
  the same point, and stable carries a control back to smart. A setting
  chooses which organisation a bloom opens in.
- SMART HINTS: the plan marks its likely tiles in stable without moving
  anything. The strict rule orders in smart and marks in stable: every tile
  the guard lifts is marked as needed, in its usual place.
- TILES THAT DO NOT FIT the position are hidden, or shown dimmed in their
  usual place (see Open decisions).

### Filter

Filtering is an axis of its own: typing narrows whichever organisation is
showing, by tile name and alias.

- FILTERED SMART is a flat list of the matches anchored at the same point,
  most relevant first: match quality, then plan order. It reads top to
  bottom, holds more than eight results, and keeps petals from jumping
  around the ring with every keystroke. Clearing the filter brings the ring
  back.
- FILTERED STABLE keeps its sections in their places and shows only the
  matches, in their fixed order.

A result shows its category in either view, so the flat list still tells
where each match lives in stable.

### Ownership

- `packages/core/src/brain/language-service` owns the role and attachment
  tags on `TileSuggestion`, the provider contract, the guard, and the
  built-in provider with its scorer and clustering, and the shape of the
  intent summary it reads. Catalog affinity comes from core's catalog build.
  Features, analogy and affinity are facts about the grammar, the brain
  model or the catalog, so every host arranges the same way at those levels.
- A host may compute the intent summary, or plug in a live model as the
  provider, through the same contract; whatever model it uses lives with the
  host.
- `packages/ui/src/brain-editor` owns layout only: the smart ring, the
  stable layout with its hints, the filtered views and the setting. Its
  `CandidateRanker` seam becomes the provider seam: it receives the guarded
  plan from core, and the bloom decides which tiles become petals and where
  they sit.

### Testing

- THE BUILT-IN PROVIDER: tests assert relative order in a named situation
  ("after an actuator, a required modifier stands before any operator") or
  that two tiles are neighbours or share a cluster ("the modifiers of `move`
  stand together"), never a whole ordered list. The per-feature
  contributions make an order explainable, both in a test failure and in a
  developer overlay.
- ANY PROVIDER: a test checks the guarded plan against the contract -- only
  offered tiles, none dropped, the tiles that fill a required slot ahead of
  every other tile -- never the provider's own order.

## Part 4. The built-in provider

The provider that ships with the language, and the first level of Part 3's
list. It scores each candidate on features of the rule and the brain,
clusters the candidates by attachment, and orders the clusters by score. A
tile's reason is its largest feature contribution, put in words. Given the
same inputs it returns the same plan, so every other level can degrade to
it.

### Steps

1. FEATURES: each candidate gets a small set of numbers between 0 and 1,
   computed from the rule and the brain.
2. SCORE: each candidate's score is a weighted sum of its features, and keeps
   its per-feature contributions beside the total.
3. CLUSTERING: candidates with the same attachment form a cluster. Clusters
   that fill a required slot (the REQUIRED TIER, see Role) lead all others;
   inside each tier clusters order by their best member's score, and the
   tiles inside a cluster by their own score.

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
without it, so no preference outranks it. The strict rule splits the
candidates into two TIERS: the REQUIRED TIER and the POOL. Part 3's guard
holds the same rule for every provider; the built-in provider meets it by
construction, so the guard moves nothing here.

THE OTHER THREE ROLES SHARE ONE POOL. They have no fixed order among
themselves -- whether an optional modifier or an operator is the better next
tile depends on the tiles -- so role is a weighted feature there, beside the
others.

When the focus is on a blank, every candidate fills that blank's slot: the
strict rule has nothing to separate and the candidates form one cluster, so
the features alone order the ring. The strict rule does its work where roles
mix: at the end of a side, and at a required choice between named tiles that
no single blank stands for.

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

### Prior tiles inside a tier

The strict rule fixes only which tier a tile is in. Order inside the
required tier, as inside the pool, comes from the features, and five of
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

### Clusters

Beside its role, the oracle tags each suggestion with its ATTACHMENT: what
the tile attaches to at the position. The call spec names each call's choice
sets and bags, and the oracle already walks the open call and the expression
at the position, so every path it takes knows the answer.

| Attachment | Gathers | Example |
| --- | --- | --- |
| a choice set of the open call | the options of one choice | `toward`, `away from` |
| a bag of the open call | the modifiers of one call | `quickly`, `slowly` |
| a value slot of the open call | the values that fit one slot | `apple`, `rock` as the target of `toward` |
| the expression at the position | the operators that continue it | `+`, `<` after `health` |
| nothing | the tiles that start something new | `apple`, `rock`, `jump`, open parenthesis at the end of a side |

Candidates with the same attachment form a CLUSTER: the tiles that relate to
the same part of the rule. Tiles that attach to nothing split by what they
start -- a value, a call, or bare structure (the tiles the structure penalty
names) -- so a new value and an open parenthesis never share a cluster.

Clusters and the tiles in them order in three steps:

1. The strict rule holds: clusters that fill a required slot form the
   required tier and lead every cluster of the pool. Every attachment lies
   wholly in one tier, so each cluster does too, and the guard's lift finds
   the required tiles already in front, in their own clusters.
2. Inside each tier, clusters order by their best member's score. Clusters
   whose best members tie order as those members do.
3. Inside a cluster, tiles order by their own score.

Scores alone sort one tile at a time, so related tiles sit together only when
their scores happen to. At the end of WHEN `see` `apple` DO `move`, say the
brain already holds `move` `quickly` elsewhere, so slot memory lifts
`quickly` above `rock`, a value used on this page. Places count within the
pool:

| Candidate | Cluster | Score | By score alone | Clustered |
| --- | --- | --- | --- | --- |
| `apple` | new values | 0.70 | 1 | 1 |
| `quickly` | `move`'s modifiers | 0.60 | 2 | 3 |
| `rock` | new values | 0.52 | 3 | 2 |
| `slowly` | `move`'s modifiers | 0.45 | 4 | 4 |

By score alone, `rock` splits the two modifiers of `move`. Clustered, the
values lead on `apple`'s score and the modifiers follow together, each
cluster still in its own score order.

### Worked example

The rule so far is WHEN `see` `apple` DO `move`, the brain holds `move`
`quickly` in another rule, and the focus is on the end of the DO side. Tile
names and values are illustrative.

| Candidate | Role | Attachment | Type fit | Echo | Follow prior | Place |
| --- | --- | --- | --- | --- | --- | --- |
| `toward` | required slot | `move`'s direction choice | 1.0 | 0 | high | 1 |
| `away from` | required slot | `move`'s direction choice | 1.0 | 0 | medium | 2 |
| `apple` | starts something new | nothing (a value) | 1.0 | 1.0 (the WHEN side) | medium | 3 |
| `rock` | starts something new | nothing (a value) | 1.0 | 0.4 (this page) | medium | 4 |
| `quickly` | optional slot | `move`'s modifiers | 1.0 | 0.2 (elsewhere) | medium | 5 |
| `slowly` | optional slot | `move`'s modifiers | 1.0 | 0 | medium | 6 |
| open parenthesis | starts something new | nothing (structure) | unchecked | 0 | low | last |

`toward` and `away from` are the one cluster of the required tier, the options
of `move`'s direction choice, and lead; the follow prior orders the two. The
rest are the pool, in three clusters. The new values lead on `apple`'s echo,
with `rock` beside it; `move`'s modifiers follow together, although
`quickly` alone outscores `rock` on slot memory; the open parenthesis is a
cluster of its own and falls last to the structure penalty.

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

### Build order

The provider contract, the guard and both organisations come with the
built-in provider, so it is one provider among many from the start. Inside
it, role, type fit, echo and slot memory come first: the oracle already
computes the first two, and echo and slot memory come from the same walk
over the rule, its ancestors and the brain. The attachment tag and the
clustering come with the role, from the same oracle paths. The repeat
penalty is a small addition beside them. Completion and follow priors follow
once those can be judged in use. The further levels of Part 3 follow as
their open decision settles them.

## Part 5. Categories and help in the brain editor

The picker's stable sections, smart's petals, filtered results and the rules
on the desk share one answer to "where does this tile live": its FUNCTION
CATEGORY. This part defines categories and their theme, and the help every
element gives. Both reach past the picker into the brain editor.

### Function categories

A tile's CATEGORY says what the tile is for -- moving, sensing, logic,
numbers, memory, pages and flow -- not what KIND of tile it is (actuator,
sensor, operator, literal). The category names here are illustrative.

Core, the app and each library are SOURCES, each with an id unique among
installed sources; the user TypeScript of a project is a source like a
library. Any source may define categories, so the set of categories is open:
it is whatever the installed sources define. Every authoring surface -- host
code, user TypeScript, and pack code in the arcade target -- expresses the
same few fields below.

A CATEGORY DEFINITION gives:

| Field | Meaning |
| --- | --- |
| id | unique within its source; the source's id and this id together are the category's IDENTITY |
| name | what the user reads; display only, so it can be translated |
| weight | optional; where the category stands (see Order) |
| theme | optional, supplied by the definer; how any theme is realised is deferred (see Deferred) |

A TILE gives at most two fields: the identity of its category, and an
optional weight inside that category.

- JOINING: a tile names its own source's category, or one defined by a
  source it depends on -- core, the host it is written for, or a library it
  depends on. A library tile joins a core category as readily as its own.
- HOME: a tile that names no category, or one that is not installed, stands
  in core's HOME category. Every tile therefore has exactly one category.
- PARAMETERS AND OPTIONS of an actuator or sensor -- its modifiers, its
  choice options, its value slots' named tiles -- name no category. Each
  takes its owner's category at the point of use and stands right after its
  owner, in the order the call spec lists them, so `quickly` and `toward`
  stand with `move`. Some parameters are shared by calls in different
  categories. Such a parameter shows the category of the call it is
  attached to, and in stable it stands after each call that uses it.
- SAME NAME, TWO CATEGORIES: identity is source and id, never the name. Two
  libraries that each bring "Sound" bring two categories. Where two visible
  categories share a name, each shows its source beside its name.
- GUIDANCE, binding nobody: join a category that fits before defining a new
  one, and give a category a weight when it belongs among core's.
- STABLE AND SMART: stable's default arrangement is by category (Part 3).
  Smart's clusters may cut across categories; a petal shows its own category
  inside any cluster.

### Order

One rule orders the categories, and the tiles inside each category:

1. EFFECTIVE WEIGHT, lowest first. The app's configuration sets it when it
   names the category or tile; otherwise the definer's declared weight
   applies; otherwise core's published DEFAULT WEIGHT.
2. Ties break by source -- core, then the app, then the project's own user
   TypeScript, then every other source in order of its id -- and then by
   the order in which that source declares its categories or tiles. The
   project is the user's own work, so in a tie it stands with the nearest
   layers.

Parameters and options are not ordered by this rule; they follow their
owner, as above.

Core publishes the weights of its own categories and tiles, spaced with
room before the first and between each. Core also publishes the default
weight, which is higher than every core category's weight but HOME's. HOME
has the highest published weight, so it stands after every category that
uses the default. A library category that gives no weight therefore stands
after core's; one that should stand between two of core's gives a weight
between theirs; and a tile that joins a core category without a weight
stands after core's tiles there. A change to a published weight is a
breaking change in core.

The APP CONFIGURATION is the integrator's last word, keyed by identity:

- WEIGHT: it sets the weight of any category or tile, without editing its
  source.
- MERGE: it merges one category into another. The merged category's tiles
  join the target, which keeps its own name, weight and theme. A merge into
  a merged category follows to the final target; a merge that would close a
  cycle has no effect, nor does an entry that names something not installed.

The design holds these properties:

- PURE FUNCTION: order depends only on the installed sources and the app's
  configuration, never on install or load order. The same sources give the
  same order in every brain, project and machine.
- NOTHING REORDERS OTHERS: installing, updating or removing a source inserts
  or removes its own categories and tiles; every other pair keeps its
  relative order. Only a source's change to its own weights or declarations,
  or a change to the app's configuration, reorders anything.
- NO VISIBLE TIES: weight, source and declaration order together tell any
  two apart, and none of the three depends on load order.
- EMPTY CATEGORIES HIDE: a category with no installed tiles has no section.
  When a source is removed, a tile of another source that joined one of its
  categories stands in HOME, by the rule above.

### What stable promises

- RELATIVE ORDER is what muscle memory relies on everywhere: which of two
  categories comes first, or which of two tiles in a category, is the same
  in every brain with those sources and stays so as other sources come and
  go.
- ABSOLUTE PLACE is the same for the same installed sources and
  configuration, and the weights keep it as steady as an open set allows:
  core's categories lead, a library's unweighted categories fall after them,
  HOME stands last, and a joining tile falls after the tiles already in its
  category. A later library moves core's sections only by choosing weights
  among them.
- FORM: an open, weighted set has no fixed count at either level, so
  stable's sections, and each section's tiles, are ordered sequences in
  reading order that scroll. Neither level is a ring. Their visual form
  belongs to the brain editor's visual design.

### Category theme

Each category has a THEME, of which a colour and an icon are parts. A tile
shows its category everywhere it appears: as a petal, in stable, in filtered
results, and as a placed tile in a rule. A rule on the desk therefore shows
where each of its tiles lives in the picker, and the same theme ties smart,
stable and the rule together.

Colour is never the only carrier: the icon and the category's name carry the
category too, and the screen reader reads the name. How the theme is
realised in the picker and on the desk is deferred (see Deferred).

### Help on everything

Every element of the picker, and every element of the editor it touches,
gives HELP when the pointer rests on it:

- petals, stable's sections and tiles, and filtered results;
- ghosts and blanks;
- placed tiles and the action bloom's petals;
- the editor's controls: page tabs, undo, redo, docs, menu and gutters.

For a tile, help says what the tile does and, in the picker, the provider's
reason for offering it. For any other element, help says what the element
does.

- INFORMATION ONLY: help holds no control, so nothing is reachable by hover
  alone, in line with the D-15 ruling.
- WITHOUT HOVER: touch has no hover and the keyboard has focus instead, so
  each has its own path to the same help: a touch gesture, and a key on the
  focused element. The screen reader gets the same text as the element's
  description.

### Ownership

- `packages/core` owns the category concept and the definition mechanism:
  the category and weight fields on a tile definition, the category
  definition, the ordering rule, the app configuration's weights and
  merges, HOME, and the published weights of core's categories and tiles
  with the default weight. Each authoring surface's declarations feed those
  same fields.
- Each definer -- core, an app, a library -- owns the categories it defines:
  their id, name, weight, theme and declaration order.
- The app owns its configuration.
- Where a category theme's values live is part of the deferred theming
  design (see Deferred).
- `packages/ui/src/brain-editor` shows each tile's category in the picker and
  on the desk, and shows help.

### Testing

A tile's category and the order the rule gives are identity, and tests may
assert them, as relative order and never a whole list: `quickly` is in the
category of `move`; a tile that names no category is in HOME; a library
category weighted between two of core's stands between them; installing
two libraries in either order gives the same order; an app weight overrides
a declared one. A category's colour and icon, and any help text, are
display, and no test asserts them.

## Where each piece of today's candidate strip goes

| Today | Lens picker |
| --- | --- |
| The side's `+` add button | the end "+" ghost, and the blanks before it |
| Tap a tile to arm "replace" | tap a chip: its action bloom; "replace" rings it with the tiles that fit |
| The before / replace / after pivot | the action bloom's "insert before" (left), "replace" (above), "insert after" (right) petals; no hover gaps |
| The panel laid across the rules below | smart's ring around the point; stable, anchored to the same point |
| The position row's place name | the centre disc's text |
| The delete button in the position row | the "remove" petal; Delete on a selected chip |
| The tile menu button | the action bloom's "more" petal; long-press; right-click |
| The search toggle and the hidden filter box | typing filters smart or stable while the bloom is open |
| Best-next band (6) | smart's eight petals, arranged by the offering provider |
| Command chips edit / duplicate | leading petals of a literal's replace bloom |
| Accordion sections split by provenance, counts | stable's fixed sections with counts: by function category by default, or by the actuator or sensor a tile belongs to, or by library |
| Chip drag to the armed card | the pie slide (press ghost, slide to petal, release); drag of placed chips between slots stays |
| Append re-arms, insert and replace close | free canvas: every placement closes, the next ghost is selected, a blank reopens at once; lens: the bloom always reopens on the next place |
| Unknown text state | gone with type-to-place |
| Minting numbers, texts, `$` variables by typing | gone with type-to-place; factory petals mint through a field in the centre disc |
| Factory chips opening create dialogs | a name or value field in the centre disc; dialogs only for host literal types with fields |
| Text-literal mode (quotes) | gone with type-to-place |
| The composer's inline caret and sentence input | gone with the sentence builder |
| Offering closes where nothing fits | no ghost and no bloom there |
| Live region counts and placement announcements | the same lines, from the bloom |
| Keyboard browsing (rows, headings, Up back to the box) | Left and Right around the ring, Down into stable, Up back to the ring, Escape closes |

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
- 2026-12-18 (organisations): smart and stable are two organisations of one
  offering. Smart is contextual and free to change between positions; stable
  is a fixed shape that muscle memory can learn. Filtering is a separate
  axis that applies to either. The smart ring's "more" petal opens stable,
  and a setting chooses which organisation a bloom opens in.
- 2026-12-18 (strict rule for every provider): the guard lifts every tile
  that fills a required slot to the front of the offering, ahead of every
  other tile, whatever the provider. The 2026-12-02 ruling holds exactly at
  the tile level; a provider's cluster that mixes required and other tiles
  is split.
- 2026-12-18 (function categories): tiles are organised into categories by
  function or area -- what a tile is for -- not by tile kind.
- 2026-12-18 (category definers): apps and libraries define their own
  categories, as core does. The set is open; what stable fixes is the order
  and place of categories for a given set of installed sources.
- 2026-12-18 (category theme): each category has a theme, a colour and an
  icon among its parts, and a tile shows its category everywhere it appears,
  placed tiles in a rule included. Colour is never the only carrier. How the
  theme is realised is deferred to the brain editor redesign.
- 2026-12-18 (category weights): a category, and a tile inside a category,
  may carry a weight, and display order comes from weights, never from load
  or install order. The app's configuration can override any weight.
- 2026-12-18 (help): every element of the picker and of the editor it
  touches gives help when the pointer rests on it; for a tile, what it does
  and, in the picker, the provider's reason for offering it.

## Open decisions

- D-13 BLOOM REOPEN (free canvas only): after placing an action that still
  expects a value, the bloom reopens at its first blank at once -- on, off, or
  only for required slots.
- D-14 RING SIZE: eight petals on a 96px radius (the numbers this spec uses), or
  fewer, larger petals with "more" carrying the rest.
- D-16 NAVIGATION: the lens (focus always centred, canvas pans under the open
  bloom, snap on release); the free canvas (the bloom opens where the element
  is); or the lens only in the MakeCode frame.
- FILTER ENTRY: where the typed text is shown, and how filtering starts on
  touch without raising a soft keyboard unasked.
- ORDERING WEIGHTS: the feature weights and echo distances, and whether
  completion and follow priors earn their cost after role, type fit and echo.
- ARRANGEMENT BY KIND: does stable also offer an arrangement by tile kind
  (actuator, sensor, operator, literal) as an alternative, or only by
  category, by actuator or sensor, and by library?
- CORE CATEGORIES: which categories does core itself define, with what
  published weights?
- HELP WITHOUT HOVER: which touch gesture shows help, given that a
  long-press already opens a chip's menu and press-and-hold lifts under the
  lens -- a long-press on a petal only, a help petal, or a help mode? Which
  key shows help for the focused element? How long does the pointer rest
  before help shows?
- HELP CONTENT: one line, or the tile's full docs page behind a "more" link?
  Where does the provider's reason sit -- first, or after what the tile
  does?
- TILES THAT DO NOT FIT, in stable: hidden, or shown dimmed in their usual
  place? Dimmed keeps the shape constant and shows what exists; hidden is
  quieter.
- DEFAULT ORGANISATION: does a new user's bloom open in smart or in stable?
- PETAL SHARE, in smart: how many petals may one cluster take, so a large
  cluster cannot crowd the others off the ring -- for example, each cluster a
  minimum share before any takes its surplus, or a fixed cap per cluster?
- SEARCH BY FIT: does a filter also find tiles that are not legal at the
  position and say where they would fit, or only the position's offering?
- PROVIDER LEVELS: which of the levels in Part 3 (analogy, catalog affinity,
  intent summary, live model) are built, and in what order?
- MEASURING A PROVIDER: keep a measure of provider quality -- hide a tile in
  a real brain and see whether the provider puts it in the first eight -- as
  a tool apart from the test suite, or judge providers in use only?

## Deferred

- CATEGORY THEMING: how category theming is realised in the picker and on
  the desk is designed with the brain editor redesign, a more fundamental
  change than recolouring tiles. This spec fixes only what must be true of
  the result: each function category has a theme, a colour and an icon among
  its parts; a tile shows its category wherever it appears, so a rule on the
  desk shows where its tiles live in the picker; colour is never the only
  carrier of a category; a category whose definer supplies no theme, HOME
  included, still has one; and categories shown together can be told apart
  even when their definers chose alike themes, so telling them apart never
  rests on definers coordinating with each other.
