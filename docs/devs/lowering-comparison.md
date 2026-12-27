# Comparing Two Builds of the TypeScript Compiler

`packages/ts-compiler/src/compiler/lowering.ts` turns user-authored TypeScript
into bytecode. Its test suite pins the idioms someone thought of. This document
describes the tool that checks a change to it against many more: it runs a set
of generated sources on two builds of the compiler, asks TypeScript's own
emitted JavaScript what each source gives, and reports every source that is
worse on the second build and every source that compiles to other bytecode
there. The second part of the document holds the briefs for the readers of such
a change.

The tool is `packages/ts-compiler/src/testsupport/compare/`. `cli.ts` there is
the command, and its pieces are functions a spec can import: `runRow`
(`run-row.ts`) runs one row on the compiler beside it, `runSetOnSide`
(`sides.ts`) a set on a build, `askOracle` (`oracle.ts`) asks TypeScript,
`classOf` and `isWorse` (`classes.ts`) judge, and `programIdentity`
(`program-identity.ts`) and `programDifferences` (`program-difference.ts`)
compare the programs.

## Running a Comparison

From `packages/ts-compiler`:

```sh
npm run compare -- <set> [--first <side>] [--second <side>] [--name <run>]
                         [--limit <seconds>] [--fresh] [--jobs <n>]
npm run compare:list -- <run> <selector>
```

`<set>` is the path of a set (see "Writing a Set"). A side is one of:

| Side              | The build                                                    |
| ----------------- | ------------------------------------------------------------ |
| a commit          | the compiler of that commit, by any name git knows it by     |
| `tree`            | the working tree as it stands                                |
| `lowering:<file>` | the working tree with `<file>` in place of its `lowering.ts` |

The first side is `HEAD` and the second is `tree` unless the options say
otherwise. `--name` is the name the results are kept under, by default the file
name of the set; a run replaces the results kept under its name. Relative paths
are taken from the folder the command is called in.

Three options say how the rows run ("The Two Sides" has the details):

| Option              | What it sets                                 | Default                                   |
| ------------------- | -------------------------------------------- | ----------------------------------------- |
| `--limit <seconds>` | how long a row may take before it is stopped | 30                                        |
| `--fresh`           | each row runs in a process of its own        | a process runs many rows                  |
| `--jobs <n>`        | how many processes run at a time             | 1; with `--fresh`, all processors but two |

For example, the change in the working tree against the last commit, then the
rows that are refused on the second side:

```sh
npm run compare -- src/testsupport/compare/sets/class-members.ts --name members
npm run compare:list -- members refused
```

The command prints a report and ends with exit code 1 when a row is worse, and
with 2 when it cannot run. The report has:

- how the rows were run: in shared processes or one each, how many at a time,
  and the limit of a row;
- the two sides, each with the build of `@wendoo/core` it loaded, whether the
  stack verifier checks it, and, where its results are kept ones, that they are
  from an earlier run;
- the number of rows of each class on each side, and the transitions of the rows
  whose outcomes differ;
- how many programs differ (see "The Bytecode");
- how many rows the stack verifier reports on the second side, and how many of
  them on the first too;
- every row that is worse;
- every row that differs and that TypeScript cannot be asked about;
- the slow rows: those that take 2 seconds or more on the second side, or are
  stopped there, with their time on each side.

The console shows the first rows of the last three lists, and `report.txt` has
them all.

`compare:list` answers a further question from the kept results, with the
source, both outcomes and TypeScript's for each row. Its selector is one of:

| Selector             | The rows                                                             |
| -------------------- | -------------------------------------------------------------------- |
| `worse`              | worse on the second side                                             |
| `changed`            | whose outcomes differ in any way                                     |
| `<class>`            | of that class on the second side; `unjudged` counts as a class       |
| `first:<class>`      | of that class on the first side                                      |
| `"<class>-><class>"` | of that transition whose outcomes differ                             |
| `bytecode`           | that compile to other bytecode                                       |
| `bytecode-only`      | that compile to other bytecode and have the same outcome             |
| `surface`            | whose programs differ in the surface alone                           |
| `stack`              | that the stack verifier reports on the second side                   |
| `slow`               | that take 2 seconds or more on the second side, or are stopped there |

Everything the tool writes is under `packages/ts-compiler/tmp/compare/`, which
git ignores: `runs/<run>/` for the results of a comparison, `sides/` for the
builds and `results/` for the kept results of commit sides. A built commit is
kept and used again, and so are its results; delete `results/` to make a commit
side run again. The whole folder can be deleted at any time.

## The Two Sides

A commit side is the compiler source of the commit, read with `git archive`. The
tool runs no git command that writes. A compiler is only meaningful with the
core of its own commit, so where `packages/core` or `packages/service-api` of
the commit differs from the working tree's, the side has its own build of that
package.

The harness, which is everything under `src/testsupport/`, is the working tree's
on every side. Each side first runs a few rows that every build gives the same
result for; a compiler that does not fit the harness ends the command with an
error that names the side.

The sides run one after the other, each in worker processes of its own
(`run-set.ts`). A worker runs its rows in order and writes down each row it
starts and each outcome. `--jobs` is how many workers run at a time, each with a
share of the rows. Each row compiles and runs on fresh services; the rows of one
worker share its process and nothing else.

- A row that takes longer than the limit has its process killed and is
  `stopped`.
- A row whose process ends by itself, by an exit or a signal, has `died`.
- Either way a new process runs the rows after it, so one such row costs no
  other row its result.
- A process that fails before it starts a row ends the command with an error.

The results of a set on a commit side are kept, and a comparison that would
compute the same ones uses them and starts no process for that side. They are
the same when the build, the harness, the content of the rows, `--limit` and
`--fresh` are; `--jobs` makes no difference. The build is the commit with the
packages the side builds for itself, and the harness is every file under
`src/testsupport/` but the spec files and the sets, with the version of the
installed TypeScript and the version of Node. `tree` and `lowering:<file>` run
every time, and so does a set in which a row is `stopped` or `died`. A kept file
that cannot be read counts as not there.

With `--fresh` every row runs in a process of its own. Use it for a row whose
outcome depends on a cold process, such as how deep a type nests before the
stack overflows: a process that has run other rows can go to another depth. A
process for each row costs about a second a row for each side on each processor.

## Rows

A row (`Row` in `row.ts`) is one source and how it is run. It is written in one
of two forms:

- `body`: the statements of a sensor's `onExecute(ctx, args)`. `returns` is its
  return type, `number` by default; `async` makes it asynchronous; `above` is
  module-level text; `files` holds modules it imports. `Sensor`, `StructType`,
  `System`, `param`, `Context`, `StructOf` and every type of the host are
  imported, an enum of the host as a value. A slot of `args` can hold nothing, so
  a `body` reads a host value as `args.<name>!`.
- `files` without `body`: whole source files by path, whose `entry.ts` is the
  tile.

Every row has a `title`. `run` says how the program is run:

- Without `run` the entry is called once. The `init` of each System of the program
  runs before it, also of a System no reachable code names, which a brain leaves out,
  and no `think` runs. The Systems of one file start in the order they are declared.
- `{ thinks: 3 }` puts the tile in a brain that thinks three times and gives
  what the tile gave in each think. It is the form for the `think` of a System, for
  a System's state over several thinks and for module-level state.
- `{ rules: ["$v = tile", "$n = $v .x + 7"] }` writes one tile rule for each
  line and gives the variables of the rules after each think. The words of a
  line are described at `RowRun`. The rules are not checked as the brain editor
  checks them.

A run has a fixed budget of instructions, so a row keeps its loops short: a
program that uses the budget up is a fault.

## The Host

`host.ts` describes one host as data, and both the registration the compiler
sees and the JavaScript objects TypeScript's code runs on are built from it:

- `HostVec` and `HostFrame`, plain struct types; `HostPin`, a nominal one;
  `HostRO`, one with read-only fields.
- `HostMover` and `HostTwin`, whose fields are hooked: a read gives a copy, and
  a store goes through a field setter to the host object. `HostMover` has a
  number `id`, a struct `pos`, a read-only `facing`, a nested `frame`, a `twin`,
  which is a host object of its own, and a `mode` of the enum `HX`.
- `HostCarrier`, whose fields are hooked too, with a number `id` and a read-only
  field `body` that holds a `HostTwin`, a host object of its own.
- `Widget`, a plain struct type with a number `id`, a `mode` of the enum `HX`
  and a `level` of the enum `HN`. It has the methods `getValue`, `reset` and
  `getMode`, which gives a member of `HX`, and the asynchronous `fetchData`.
- `HostSpot`, a plain struct type with the fields of `HostVec`, whose methods
  `readSelfSlots` and `readSelf` give a text of their receiver.
- `HostReader`, a plain struct type whose methods show what a host gets of a
  struct it is given:
  - `readSlots` (of a `HostVec`) and `readFrameSlots` (of a `HostFrame`) give the
    text of the slots, read by the field ids of the type the parameter names.
  - `read`, `readTwo`, the asynchronous `readAsync`, `readFrame`, `readList` (a list
    of `HostVec`), `readEither` (`HostVec | HostFrame`) and `readWidget` test the
    type first, and give `invalid` for a struct of another type, also for one held
    in a field or a list. `readSelf` of `HostSpot` does the same.
  - `change` stores 99 into the field `y` of its argument.
  - `same` gives 1 when its two arguments are one object, and 0 otherwise.

  The oracle's stand-in finds each field by its name, so it reads every struct
  that has the fields.
- The enums `HK`, whose values are its keys, `HX`, whose values are other keys,
  and `HN`, whose values are numbers. User code sees each as a TypeScript `enum`
  of its keys and values. A field or method of an enum type hands out an enum
  member; the oracle's is the member's value, and its module `wendoo` has the
  object of each enum.

`hostValues: { m: "HostMover" }` gives a row a host value: `args.m` when the
entry is called once, and in a brain the brain variable `m`. The slot `args.m` is
typed `HostMover | undefined`, so a `body` reads the value as `args.m!`. The state
each host value is left in is part of what is judged. The calls of setters and
host methods are recorded too, and are compared between the two sides only.

`host: ["equality"]` registers an equality overload on `HostVec`, and
`host: ["text"]` a conversion of it to a text. A row asks for them because each
changes what other rows do.

## The Oracle

The oracle is TypeScript's output for the row's own files, emitted for the target
the compiler type-checks with (`checkerOptions` in `project.ts`) and run in Node
with stand-ins for the module `wendoo`, the context and the host values. A hooked
host struct is a plain object there. The compiler stores a link of a nested
store back into the host object, and reads it again where the right side or a
key can run code, to give TypeScript's reference behavior at a hooked field. A
System is its `state` object with each method of its config defined on it as a
property; its `init` is called with it as `this` before the entry. A System
whose state is nothing throws there. The Systems of an imported module start
before those of the entry file, where the compiler starts those of the entry
file first.

A row is UNJUDGED when it runs in a brain, does not end in JavaScript, or uses
something that has no stand-in: a conversion or another declaration that is not a
sensor, an actuator, a struct type or a System, `setOutput`, a member of the context
other than `time`, `dt` and `tick`, `Buffer`, or `Math.random`. It has no class,
unless it is stopped or its process dies. It is reported whenever its outcomes
differ.

Three things to know when reading a class:

- Wendoo departs from TypeScript where a value is nothing
  (`docs/specs/absent-values.md`), and in other stated places. The oracle does
  not know the departures: `5 / 0` is nothing in Wendoo and an infinity in
  JavaScript, so its row is `wrong` on every build. A row the report lists as
  worse is read against the specs: where it gives the value a spec states, it is
  right. The equality overload and the text conversion of `HostVec` are such
  departures.
- A hooked field gives a copy, so a store to a copy held in a variable does not
  reach the host object, as it does in JavaScript.
- The oracle also runs what TypeScript emits for a source TypeScript rejects.

Values are compared by one text (`valueText` in `value-text.ts`). The text of
`undefined` and of `null` is `nothing`, and that of not-a-number is `NaN`; a list
is its elements; a struct, a record and a map are their fields or entries sorted
by name, without the ones that hold nothing. It cannot tell apart:

- a struct, a record and a map with the same fields, two classes with the same
  fields, or the number key `1` and the text key `"1"` of a map;
- a field that holds nothing and a field that is not there;
- two functions, or two promises;
- one struct held in two places and two equal structs;
- the order of the entries of a map.

A row that is about one of these returns something that shows it, such as a
number computed from it.

## Classes and the Bar

| Class                | The outcome                                                        |
| -------------------- | ------------------------------------------------------------------ |
| `typescript-error`   | TypeScript rejects the source                                      |
| `refused`            | the compiler gives no program and says why                         |
| `right`              | the oracle's value, and the oracle's state of every host value     |
| `wrong`              | another value or another state                                     |
| `throws`             | a fault where the oracle throws                                    |
| `fault`              | a fault where the oracle does not throw, or a compiler that throws |
| `value-where-throws` | a value where the oracle throws                                    |
| `stopped`            | the row did not end within the limit                               |
| `died`               | the process that ran the row ended before the row did              |

The last two do not depend on the oracle: a row it does not judge has them too.

A program that compiles with a warning is run, and the warning is part of its
outcome. Diagnostics are compared by code. Every TypeScript error has one code
here, so two different ones are the same outcome. The time a row takes is
recorded with it (`ms`) and is no part of its outcome.

`isWorse` is the bar for classes, stated for readers under "The Bar" below. A row
is worse on the second side when it goes:

| From                                              | To                                       |
| ------------------------------------------------- | ---------------------------------------- |
| `right`                                           | any other class                          |
| `refused`                                         | `wrong`, `fault` or `value-where-throws` |
| `throws`                                          | any class but `throws` and `refused`     |
| `fault`, `stopped` or `died`                      | `wrong` or `value-where-throws`          |
| `unjudged`, or any class but `stopped` and `died` | `stopped` or `died`                      |

Here `typescript-error` counts as `refused`, as the first class and as the
second.

A row is also worse, whatever its classes, when the stack verifier reports a
function of it on the second side and none on the first. This holds also where
the build of the first side has no slot for the verifier and is not checked.

Every other difference is a change to be read, listed by `changed`.

## The Bytecode

A row can give the same value on both sides and compile to other bytecode. For
every row that compiles to a program on both sides, with warnings or without,
the tool says whether the two programs are the same. This is no part of the
outcome: `changed`, `worse` and the transitions do not count it, and it does not
change the exit code. A row with a program on one side only is a difference of
the outcome and is not counted here.

- THE CODE is the functions, each with its name, its counts and its
  instructions; the constants; the type table; and the frame, which is the entry
  points, the number of state slots, the Systems and every other field of the
  code.
- THE SURFACE is what a brain, the linker or the registration reads beside the
  code: the kind, name and ids of the tile, its arguments, outputs and types.
- NEITHER are the revision id, the debug information, and what is for display:
  labels, icons, docs and tags.

`PART_OF_FIELD` in `program-identity.ts` puts every field of a program in one of
these, and a field without an entry there does not pass the type check. A field
only the compiler of a commit side has counts as surface. The harness gives a
tile whose source declares no id the same one on every side.

Two programs are the same bytecode when one digest of the whole code is equal.
The three selectors list the rows, first grouped by the parts that differ, each
group with the number of its first row, then one by one. For a function that
differs, a row shows the instructions of each side between the common start and
the common end, each with its index. The constants, the type table, the frame and
the surface are shown the same way, by entry or field.

The digest is exact, and the breakdown is for reading. Two things move in it
without a change of what a function does:

- An operand that is an index into the constants, the type table or the functions
  moves when an earlier entry is added, so one added constant can show as a
  difference in several functions.
- A function that has a number in its name, such as `<closure#13>`, shows as one
  removed and one added when the number moves.

## Writing a Set

A set is a module that exports `rows`, or a JSON file that holds the list. A
reader's set lives outside the repository, as an `.mjs` file. It generates its
rows from fixed lists, typically values by receivers by operations. A set stays
inside the subset, as "What Every Reader Is Given" says.

```js
const values = { small: "1", nothing: "(undefined as number | undefined) as number" };
const operations = { add: "return v + 1;", text: "return `${v}`.length;" };

export const rows = Object.entries(values).flatMap(([value, make]) =>
  Object.entries(operations).map(([operation, use]) => ({
    title: `${value} ${operation}`,
    body: `const v: number = ${make}; ${use}`,
  }))
);
```

The sets in the repository are in `src/testsupport/compare/sets/`.
`every-kind.ts` has a row or a few for each kind of row, each part of the host
and each class, with the class written beside it; `every-kind.spec.ts` checks it
on the working tree. The others are the corpus of the agreement test, below.

## The Agreement Test

`agreement.spec.ts` runs a fixed corpus of sets on the working tree with every
run of the test suite, and asks the oracle about each row. Every row agrees with
TypeScript or is covered by the register of known differences,
`known-differences.ts`, and ends as the register says.

A row AGREES when its class is `right`, or `throws`: it faults where TypeScript's
code throws. Agreement is with TypeScript, not with the specs: a row on which a
spec departs from TypeScript and the compiler does not yet, agrees until the
compiler follows the spec, and then needs a departure.

The corpus is seventeen sets:

| Set                 | The rows                                                                    |
| ------------------- | --------------------------------------------------------------------------- |
| `boolean-negation`  | `!` on an operand typed `boolean`, by the value there and the use of `!x`   |
| `class-members`     | an accessor and a method of a class, through every type a value is held by  |
| `computed-keys`     | a member under a computed key, whose type may name another member           |
| `constructors`      | a parameter property, and the order in which a constructor runs its parts   |
| `early-returns`     | a `return;` with no expression, by function kind and place, taken or not    |
| `enum-as-primitive` | a member of an enum at a place typed `number` or `string`, by way and use   |
| `enums`             | an enum member by source and use, casts to and from an enum, static setters |
| `handed-to-host`    | a struct given to a host function, by what it is and the way it is given    |
| `hooked-chains`     | a nested store into a host or plain object, by type, site, value and way    |
| `method-values`     | a method read as a value, and the object each call passes as `this`         |
| `module-level`      | a statement at the module level of a tile, by kind, order, place and use    |
| `module-names`      | one name in two files, by layout, kind, export and the place it is read     |
| `nothing`           | values that are nothing under each operation, and division by zero          |
| `self-containing`   | a type that contains itself, and types nested deep inside one another       |
| `stated-limits`     | stated limits, a method under a key of several names, and enum members      |
| `systems`           | a System by each way its value is reached, declared, started and copied     |
| `truthiness`        | a test of a value, by its kind and static type and by the place of the test |

### The Register

The register keeps two kinds of entry apart, each in a list of its own:

- A DEPARTURE is the correct behavior for Wendoo. It gives the architectural
  reason, the accepted spec or instruction that defines the behavior, and one
  sentence an author of TypeScript tiles must know. It stays.
- A LIMIT is a place where Wendoo does not do what it should. It says what an
  author sees, what is right, and the work that closes it. The change that
  closes it removes it.

A difference is a departure only where an accepted spec or
`.github/instructions/ts-compiler.instructions.md` states the behavior. Any
other is a limit. A difference that only a false assertion reaches is one departure,
defined by "Assertions Are Trusted" of that file.

An entry names its rows by the list items they are generated from, which a row
carries in `items`. A selection names a set and, for some of its lists, the items
covered: `{ receiver: ["both"], value: ["K", "RO"] }` covers every row of either
value on that receiver, in every operation. Beside it stands how all of those
rows end: the class; for a refusal the diagnostic codes, never their text; and
the value given, which a departure always states and a limit states where
TypeScript's value is not the right one. A family whose rows end in several ways
is one entry with several selections.

A row is judged by the first selection that covers it, departures before limits,
each in the order written. A broad selection therefore stands before a narrower
one it overlaps.

### When the Test Fails

- A ROW DOES NOT AGREE WITH TYPESCRIPT, and no entry covers it. The change under
  test broke it: correct the change. An entry is added only for a difference
  that is meant to be there, with its justification written in it, never to make
  the test pass.
- A ROW AN ENTRY COVERS ENDS ANOTHER WAY. Read the row. Where the new end is the
  right one by a spec, the entry moves to the departures; where it is another
  wrong one, the change made a limit worse or different, and that is decided
  before the entry is changed.
- A ROW AN ENTRY COVERS AGREES. The limit is closed for it: remove the entry, or
  narrow its selection to the rows that still differ.
- AN ENTRY JUDGES NO ROW, or names an item none of its rows has. An earlier entry
  covers its rows, or a list of the set changed: remove the entry or the item, or
  move the entry before or after the one it overlaps.
- A ROW IS A TYPESCRIPT ERROR, or the oracle does not judge it. The corpus has no
  such row: leave the combination out where the set is generated, by a rule the
  set states.

The message of a failed row has its source, its outcome and TypeScript's.
`npm run compare` on the same set compares it with a base build.

### Adding a Set

Write the module in `sets/`, as "Writing a Set" says, with fixed lists, `items`
on every row, no row that needs `run`, and no combination TypeScript rejects. Add
its name to `CorpusSet` in `known-differences.ts` and its rows to `CORPUS` in
`agreement.spec.ts`. A new list item or operation is added to a set in the same
way, and its rows agree or get an entry.

## The Stack Verifier

`src/testsupport/stack-verifier.ts` checks the IR that `lowering.ts` builds for a
function before it is emitted as bytecode. It follows every jump from the first
node, starting with an empty stack, and holds the function to six rules, each
with the problem kind it reports:

| Rule                                                      | Problem kind            |
| --------------------------------------------------------- | ----------------------- |
| no node takes a value the stack does not hold             | `underflow`             |
| every path into a node arrives with the same stack height | `join`                  |
| a `StackSetRel` writes inside the stack                   | `set-out-of-reach`      |
| a `Return` leaves nothing below the value it returns      | `return-leaves-values`  |
| a statement starts with an empty stack                    | `statement-not-at-zero` |
| no path runs off the end of the function                  | `runs-off-end`          |

An `Await` is exempt from the statement rule: the debugger can stop at it as at
a statement, and it stands inside an expression. A node no path reaches is not
checked.

`npm test` checks every function of every project compile a spec makes. Its
script loads `src/testsupport/install-stack-verifier.ts` into each spec process,
which installs the verifier with `setLoweredFunctionCheck` of `emit.ts`. An
author's compile has no check installed. To run one spec file with the verifier,
from `packages/ts-compiler`:

```sh
npx tsx --tsconfig tsconfig.spec.json --import ./src/testsupport/install-stack-verifier.ts --test <file>
```

In a spec process a function with a problem makes its compile throw, and the
process exits with a failure even where the test catches the error and passes.
The report has the function's name and, for each problem, its kind, the index and
kind of the node, the source line where the node has one, and the stack height
before the node; a `join` also has the height of the other path:

```text
Stack verifier: function "pick" is inconsistent:
  join at node 7 (Label), line 4: stack height 2, another path has 1
```

A comparison checks every side whose build has the slot
`setLoweredFunctionCheck`; the build of a commit without it is reported as not
checked. Here the verifier records and does not throw: the program is emitted and
run, the row keeps its class, and each problem is kept with the row's outcome. A
row that is stopped or whose process dies keeps none. `compare:list` shows a
problem under the outcome of its side, and the selector `stack` lists the rows
that have one on the second side:

```text
stack verifier: pick: join at node 7 (Label), line 4: stack height 2, another path has 1
```

The index counts the nodes as they are emitted, with the argument buffers of
host calls built, so it can be higher than the node's index in the lowered IR.

A report is a defect in the lowering of that function and is corrected in
`lowering.ts`, never in the verifier or in the test.

The verifier and the emitter share one table of stack effects, `stackEffect` in
`emit.ts`. A new kind of IR node gets its effect there.

## Readers of a Lowering Change

A change to `packages/ts-compiler/src/compiler/lowering.ts` is read by people
who did not write it, each with a brief of their own: a silent-failure audit of
the final diff, an audit of every fix made after it, and one independent review.
Each reader runs sources on the base build and on the change, and reports rows,
not opinions. The sections below are those briefs. A brief is self-contained:
its reader has seen nothing else.

### What Every Reader Is Given

- THE CHANGE: how to see it (`git diff` and the untracked files, each named),
  and that the base build is the state before it.
- THE DEFECT IT FIXES, in one paragraph: what an author wrote, what happened,
  and why the lowering did that.
- THE RULE IT BUILDS, stated as what the base build does with the defect taken
  out. Each clause says what a site reaches or evaluates. A clause that gives a
  name or a path to something the base build treated otherwise is marked as
  such.
- WHAT THE CHANGE LEAVES as it is on the base build, by name.
- THE KNOWN LIMITS, one sentence each, with: "do not report these again, and do
  report a source they do not describe".
- THE SUBSET: rows are written inside the subset of
  `.github/instructions/ts-compiler.instructions.md`, "Constructs Outside the Subset": no
  `any`, no cast TypeScript cannot check, no `declare` of a value, no comment that
  silences TypeScript. A row whose assertion is false (a cast, a type predicate or `!`
  that is not true of the value) is a finding only where it does something other than
  give nothing or fault, such as a program that does not end or a host object that is
  changed ("Assertions Are Trusted" there).
- THE BAR (below).
- THE READER'S RULES: edit nothing in the repository and write no probe file
  into its tracked folders; no git write; sets, notes and result files go
  outside the repository or under `packages/ts-compiler/tmp/compare/`, each
  named with the reader's own prefix `<prefix>`; one report file, named in the
  brief.
- HOW TO RUN A SET ON BOTH BUILDS, from `packages/ts-compiler`:

  ```sh
  npm run compare -- <set.mjs> --first <base> --name <prefix>-<set>
  npm run compare:list -- <prefix>-<set> <selector>
  ```

  `<base>` is the commit of the base build, `HEAD` for a change that is not
  committed. What a row is, where the results go and how to list the rows of one
  class are in the first part of this document. Hundreds of rows run in seconds:
  generate them from lists with a small script. `--limit <seconds>` sets how long
  a row may take before it is stopped, 30 by default. `--fresh` runs each row in
  a process of its own, for rows whose outcome depends on a cold process.

### The Bar

No source is worse after the change than on the base build. Worse means: a value
that was right and is not; a source the base build refused, by a diagnostic of
the compiler or by an error of TypeScript, that compiles and then gives a wrong
value or faults; a fault where TypeScript throws that becomes a value; a fault
that becomes a wrong value; a source that ended and does not end, or ends the
compiler's process; a source with a function the stack verifier reports on the
change and not on the base build. A fault where TypeScript throws is not worse
than a wrong value. "Right" is the value TypeScript's own emitted code gives for the
same source, or the value an accepted spec states where the language departs
from TypeScript.

### Brief: Silent-Failure Audit of the Final Diff

The audit "Silent-Failure Audit of Lowering Changes" of
`.github/instructions/ts-compiler.instructions.md` requires, run after the last
edit.

1. LIST every control-flow exit the diff adds or alters: every `return`,
   `continue` and `break`; every `default` or `else` that does nothing; every
   helper that reports failure by its return value, with every caller checked,
   callers outside the diff included; every condition narrowed or widened, the
   cases that leave a branch followed to where they go; every diagnostic
   removed, moved or put behind a condition; every optional chain or default
   that can stand in for a missing value; IR emitted on one branch and not on
   its sibling (the stack holds the same thing at the join of every branch). The
   implementer's own list is verified, never trusted, and what it leaves out is
   found.
2. CLASS each exit: EMITS, DIAGNOSES, DELEGATES (name the callee and what it
   does), UNREACHABLE (say why), or SILENT. For every exit user source can
   reach, run a source on the base build and on the change, and class each
   SILENT row ADDED BY THE CHANGE (it adds the path or makes it reachable) or
   SAME ON THE BASE BUILD.
3. FOR EVERY PLACE THE CHANGE READS A STATIC TYPE TO CHOOSE CODE, ask what
   happens when the value's own kind differs from that type with no assertion
   in the source, and run it: a value under a type parameter, a union, an
   intersection or an interface its own type is assignable to; a value a host
   handed out; a member of an enum, of user code or of the host, whose value is
   not its key. A value that only a false assertion puts there is no row.
4. HUNT with generated rows, by family: for each construct the change touches
   (`<families>`), vary the value, the static type of the receiver and the way
   the value enters it, in each spelling of the site, and list every row worse
   than on the base build.

REPORT, in the final message and in the one report file: the table of exits with
their classes; every SILENT row with its source, the base build's result, the
change's result and TypeScript's value, ADDED BY THE CHANGE or SAME ON THE BASE
BUILD; every row worse than the base build; how many sources ran. Facts and
classes, no fixes.

### Brief: Audit of a Fix

A fix made after an audit changes the file again. Its reader audits ONLY what
the fix changed: the diff between the copy of `lowering.ts` kept before the fix
and the file as it stands.

1. List and class every exit that diff adds or alters, as in the audit above,
   with every CALLER of each function the fix changed or replaced, callers
   outside the diff included. Is any site left on the code the fix replaced?
2. A diagnostic the replaced code pushed and the fix does not, or pushes behind
   a condition: find a source that compiled with it on the base build and
   compiles clean after, or the reverse.
3. A fix that puts code on every site of a kind, also where the defect never
   showed: show that no result changes there.
4. Hunt with generated rows on the family the fix touches only, on the three
   builds: the base, the change before the fix, the change as it stands. Two
   runs of one set cover them, with `<kept>` the copy of `lowering.ts` kept
   before the fix:

   ```sh
   npm run compare -- <set.mjs> --first <base> --name <prefix>-<set>-base
   npm run compare -- <set.mjs> --first lowering:<kept> --name <prefix>-<set>-fix
   ```

REPORT as the audit does, with each row also classed against the change before
the fix.

### Brief: Independent Review

Short. A separate audit lists the exits; the review does not repeat it. Probes
that run decide; reading only proposes.

A. FIND A SOURCE THAT IS WORSE AFTER THE CHANGE THAN ON THE BASE BUILD. `<where
   to aim: the places the rule's clauses meet each other and the rest of the
   type system>`.
B. DO THE SITES AGREE? Under one object and one member or key, the read, the
   plain store, the compound store, `++`, a link of a store's chain, an object
   pattern, `?.` and every spelling of a call (`o.m()`, `o.m?.()`, `o["m"]()`,
   `(o.m)()`, `o.m!()`) reach the same thing. Find a spelling that decides
   otherwise.
C. THE INTERACTION SWEEP of the instruction file's "Definition of Done":
   classes, interfaces, type aliases, enums, `StructType` declarations, System
   state, conversions, optional, nullable and union spellings, declared above
   and below, across modules in both directions. Each combination is tested
   working, tested refused, or named.
D. A PROGRAM THE CHANGE IS NOT ABOUT compiles to what the base build compiles.
   Find one that does not: `npm run compare:list -- <prefix>-<set> bytecode`
   lists every row of a set that compiles to other bytecode, with what differs
   ("The Bytecode" says how to read it).
E. WHERE THE CHANGE READS A STATIC TYPE TO CHOOSE CODE: what happens when the
   value's own kind differs (item 3 of the audit).
F. DO THE TESTS PIN THE RULE? Name a behavior of the rule no test catches if it
   breaks.
G. Anything else that is wrong.

Each finding is classed BLOCKS (a source worse than on the base build, or the
rule broken), SHOULD FIX or NOTE; and ADDED BY THE CHANGE or SAME ON THE BASE
BUILD, by a run of the base build. Each gives the source, the base build's
result, the change's, and TypeScript's.
