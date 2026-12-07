# Call Spec Matching

This document describes how the brain parser matches the argument tiles of a
sensor or actuator call against the action's call spec
(`packages/core/src/brain/compiler/parser.ts`). The call spec grammar is built
from `seq`, `choice`, `optional`, `repeat`, `bag`, `conditional` and argument
leaves (`packages/core/src/runtime/call-spec.ts`).

## The Combinators

`seq`, `choice`, `optional` and `repeat` keep their plain meaning: all items in
order, exactly one option, zero or one occurrence, and repetitions of the item
within `min` and `max`, each repetition consuming at least one tile. Outside a
bag a `repeat` has no continuation, and its `min` applies where it stands.

## The Bag Rules

- **B1.** A bag's items match in any order. Each item has one first match: a
  contiguous run of tiles that parses as the item parses on its own.
- **B2. Continuation.** After an item's first match, a `repeat` inside it may
  take further repetitions later in the call. A continuation is a contiguous
  run of one or more repetitions of that repeat's item, and it directly follows
  a tile matched by a different item of the same bag: an item does not continue
  right after its own first match or its own continuation. Nothing else of the
  item matches again: an argument outside a repeat is filled once; a `choice`
  outside the continuing repeat keeps the option its first match took; an
  `optional` the first match skipped stays skipped; a `seq` does not start over.
- **B3.** A repeat can continue when the first match went through it (inside
  the options taken and the optionals entered), whether it took repetitions
  there or none, and when it is not inside another repeat's item: inside a
  repetition everything belongs to that one repetition.
- **B4.** A repeat's `min` and `max` bound its total repetitions in the call. A
  tile beyond `max` is not consumed. A total below `min` when the call ends
  makes the call incomplete, unless it has no repetition and lies in an
  untaken option or in an optional whose match consumed no tile.
- **B5.** A `choice` inside a repeat chooses anew at every repetition.
- **B6.** A bag nested in an item obeys these rules itself and keeps its state
  across the outer bag's continuations. One continuation of an outer item that
  is or holds a nested bag is a contiguous run in which the nested bag's items
  continue under B2 among themselves: a nested item continues directly after a
  different nested item or after another outer item.
- **B7.** A tile these rules turn away is not consumed by the call and is
  reported as an argument word no open call accepts.
- **B8.** An item that can match with no tile (an `optional`, a `conditional`,
  whichever branch its condition picks, an argument declared `required: false`,
  a repeat whose `min` is 0, a choice with such an option, a `seq` or bag of
  such items) is satisfied without one.
- **B9.** A named spec counts as matched, for a `conditional` that names it,
  only when it consumed a tile.

## How the Parser Carries Them Out

### The per-occurrence record

Each call keeps one match record (`SpecMatchState`), shared by every
temporary context of that call. A nested or inline call keeps its own. A spec
node occurrence is named by its preorder index in the call spec tree, the root
being 0, so one spec object placed twice in a tree has two records. Per
occurrence the record holds:

| Node          | Recorded value                                      |
| ------------- | --------------------------------------------------- |
| `repeat`      | its total repetitions                               |
| `choice`      | the index of the option taken                       |
| `optional`    | 1 when entered, 0 when skipped                      |
| `conditional` | 1 when its `then` branch was parsed, 0 for `else`   |
| argument      | 1 when filled                                       |
| bag item      | whether its first match is done, and the tile index where its last match ended |

The record also holds, per occurrence of a named spec that consumed a tile,
its name; clearing an occurrence's record clears its name. An occurrence the
match has not gone through has no record.

### Attempts and what they undo

Every alternative is parsed as an attempt (`tryParseWithBacktrack`). An
attempt that counts commits the arguments it parsed to the call. An attempt
that fails or does not count restores the parser position, drops the
diagnostics it reported, and undoes every write it made to the record, the
names it recorded included: the record journals each write, and an attempt
reverts the journal to its starting mark.

An attempt runs in one of these kinds:

- `match` counts when it parsed and consumed a tile.
- `bounded` counts as `match` does and also needs every repeat it went through
  to have reached its `min`.
- `matchOrEmpty` counts any successful parse; an `optional` enters its item
  this way, and a `choice` falls back to it when no option consumes a tile.
- `repetition` parses one repetition of a repeat's item afresh: it clears the
  record of the item's subtree first, names included, and needs the bounds
  inside the repetition to hold when it ends.
- `continuation` follows the path the first match recorded and counts when it
  consumed a tile.

### First match

A bag repeats steps until no item consumes a tile. Each step takes the first
item, in declaration order, that either makes its first match as a `bounded`
attempt or continues. When no item does, and the bag holds a repeat with a
`min` above 0, the step retries first matches as `match` attempts: a first
match that leaves a `min` pending is taken only when no item makes one that
satisfies its bounds. A `choice` prefers its options the same way: a `bounded`
attempt over its options first, a `match` attempt next, and an empty match
last. Repeats are greedy: a repeat takes every repetition it can, up to `max`,
and the parser does not backtrack into a match that counted.

Inside a bag item, outside every repetition, a repeat does not check its
`min`; inside a repetition and outside every bag it does.

After its loop the bag fails when an item without a first match cannot match
empty.

### Continuation

A continuation of a bag item walks the path its first match recorded: a `seq`
continues one of its items, a `choice` its taken option, an `optional` its item
only when entered, a `conditional` the branch it parsed, and a `repeat` takes
further repetitions up to its `max`. A nested bag continues its items that had
their first match, one after another, until none continues: each step takes
the first such item, in declaration order, that continues. An argument does
not continue. A continuation of a bag item, outer or nested, is not tried when
the item's last match ended at the current tile. A nested bag keeps its record
across the outer bag's continuations.

### Names

A named spec's name is recorded at its occurrence when the spec, parsed or
continued, consumed a tile. A `conditional` parses its `then` branch when its
condition names a recorded name, its `else` branch otherwise, and matches
empty when the condition is unmet and it has no `else`.

A name recorded outside every repeat is seen across the whole call. A name
recorded inside a repeat's item is seen within its own repetition only: each
repetition clears the item's record, its names included, and the names
recorded inside the item are dropped when the repeat stops.

### When bounds are checked

`min` is checked at three points: by a repeat outside every bag item when it
stops, at the end of each repetition over the repeats inside it, and at the
end of the call over every repeat the match went through. An `optional`
entered with no tile counts as skipped for this check. A call whose repeats
fall short reports `ActionCallParseFailure`. `max` is checked as repetitions
are taken: no repetition past it is consumed.

### Incomplete calls

An incomplete call consumes the arguments it holds along its spine: the root,
and the items of the `seq`s and the branch of a `conditional` reached from it.
Through a `seq` that is the items before the first one that does not match,
the repetitions a repeat at the gap took, and the tiles a bag there matched; an
incomplete bag is such a gap, so nothing after it is consumed. Anywhere else a
spec that
does not match consumes nothing: an incomplete bag inside an `optional`, a
`choice`, a repeat or a bag item does not match.

## Conformance

`packages/core/src/brain/compiler/call-spec-grammar.spec.ts` checks the parser
against a reference matcher written from these rules, over every short tile
sequence and a seeded sample of longer ones for a table of call specs. The
parser accepts only what the rules allow; the cases where it refuses a legal
sequence, or stops before a tile the rules would consume, are listed there,
grouped by cause.
