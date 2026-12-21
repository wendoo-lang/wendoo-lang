---
applyTo: "packages/ts-compiler/**"
---

# TS-Compiler Operating Principles

The ts-compiler turns user-authored TypeScript into Wendoo programs, tiles,
and type-registry entries. Its users are people writing what they believe is
ordinary TypeScript; the product's credibility rests on that belief holding.
These principles bind every change in the package. They complement the global
instructions; where the global rules say how to write code, this file says what
a compiler feature must satisfy before it is done.

## The Trust Contract

The compiler behaves like the regular TypeScript compiler in the general case,
and it never fails silently.

- Every construct on a shipped surface either WORKS with TypeScript semantics
  or fails with a precise, deterministic diagnostic. "Neither supported nor
  blocked" may not survive a change; blocking precisely is always an
  acceptable interim.
- Compile outcomes are order-independent. Reordering declarations, moving them
  between modules, or changing import order never changes the result. A shape
  TypeScript itself rejects (for example a use-before-declaration reference)
  fails with TypeScript's own error; matching tsc is the contract, not a
  loophole.
- Outcomes do not depend on compile history. The registry persists across
  programs in a session (register-if-absent); a program must compile
  identically against a fresh registry and a warm one.
- A misleading diagnostic is a failure. Messages describe the user's actual
  situation, never the resolver's internal state. "Unknown type" is only
  correct when the type is genuinely unknown.

### Stated Exception: `undefined` Propagates

In a TypeScript-authored action `undefined` is nothing, the nil value, and so
is `null`. It is written, typed, and tested as TypeScript's `undefined` is.
What differs is what computing with it gives: it propagates, as `?.`
propagates it through a property read. Where nothing comes from, and what an
operator, an implicit conversion, or a built-in makes of it, are defined by
`docs/specs/absent-values.md`, `docs/specs/user-code-conversions.md`, and
`docs/specs/user-code-builtins.md`. Among the differences from TypeScript:

- Arithmetic gives nothing where TypeScript gives not-a-number or, dividing
  by zero, an infinity: `5 / 0` is nothing, and so is arithmetic on an
  operand that is nothing. A value can therefore be nothing at run time
  behind a static type that says it is present.
- Text built from a part that is nothing is nothing, where TypeScript's text
  contains `undefined` or `null`.
- A built-in that computes with a value that is nothing gives nothing, where
  TypeScript throws or coerces the value; a predicate such as `Boolean(x)`
  answers.

Each is a stated departure, not a silent failure.

The exception is narrow: it covers only what those specs define about nothing,
and it licenses no other departure. Where nothing arises or meets an operator,
a conversion, or a built-in, a result that matches neither TypeScript nor those
specs is a defect under the contract above. Each departure must be pinned by a
test and named in the docs for TypeScript authors.

## Pin or Block

Accidental success is a defect, not a feature. Any construct the compiler
accepts must be pinned by a test -- at the compile level (registered shape,
diagnostics, emitted structure) and at runtime where the construct produces
values a brain can observe. If a construct cannot be supported yet, it must be
rejected deterministically with its own diagnostic. Code that happens to
compile in one arrangement, with no test holding it in place, is where later
breakage comes from.

Every new or changed failure branch in lowering, descriptor extraction, or
emission pushes its own precise diagnostic and has a test asserting that
emission. The suite-level ratchet in `src/testsupport/` enforces that every
`LoweringDiagCode` is asserted-emitted or allowlisted, and the allowlist only
shrinks. Diagnostic ids are stable: a new code takes the lowest free `UnusedN`
slot of its enum, and the enum grows past its last id only when no slot is
free; a retired code becomes an `UnusedN` free slot, and ids are never
renumbered.

A member the ambient declaration offers on a number, boolean, string, enum,
list, map or buffer (or on a type parameter constrained to one) works only
through a lowerer that takes it, so a member added to the declaration lands
with its lowering and a test. A call or read of a member of such a receiver
that no lowerer takes, whether written as a property, with `?.()`, through
`[...]` or by destructuring, is refused with `BuiltinMethodCallNotSupported` or
`BuiltinMemberReadNotSupported`, never left to the generic call path or field
read; so is a member of a value typed by the ambient `ConcatArray`, `Iterator`
or `IterableIterator`. A member's lowerer evaluates the receiver and each
argument once, in source order, before the member changes the receiver.
Adding or removing a member of the declaration, or a parameter a call of
one can leave out, changes its entry in the member manifest
(`src/testsupport/builtin-member-manifest.ts`) in the same change.

## Root Cause Before a Fix in Lowering

A defect in `src/compiler/lowering.ts` is fixed only once its root cause is
understood and stated: why the defect exists, not where it shows. This is
required for every change to that file.

- A fix is written against the cause. A guard, a check, a special case or a
  diagnostic added where the symptom appears, without that understanding,
  does not count as a fix.
- When a fix would add a guard to protect a decision the same change made,
  the decision is examined first. A second guard for one decision means the
  decision is wrong.
- The work summary states the root cause of each defect the change fixes.

## Silent-Failure Audit of Lowering Changes

A change to `src/compiler/lowering.ts` is not done until its final diff has
been audited for silent failure paths: a path that returns without emitting
the code the construct needs and without pushing a diagnostic, so the program
compiles clean and then faults, gives another value, or drops what the author
wrote. The audit runs after the last edit, by a reader who did not write the
change, and covers every control-flow exit the change adds or alters:

- every `return`, `continue` and `break`, and every `default` or `else` that
  does nothing;
- every helper that reports failure by its return value, with every caller
  checked, callers outside the diff included;
- every condition that is narrowed or widened: the cases that leave a branch
  are followed to where they go;
- every diagnostic that is removed, moved, or put behind a condition;
- every optional chain or default that can stand in for a missing value;
- IR emitted on one branch and not on its sibling.

Each exit is read and, where user source can reach it, run through the
project harness. A silent path is fixed, or refused with its own diagnostic,
before the change is done. The work summary states the audit's result.

## Definition of Done: the Interaction Sweep

A type-system construct is not done when its own happy path works; it is done
when its boundary with the rest of the type system is accounted for. Before
declaring a construct complete, sweep its interactions with the existing
kinds:

- user classes, interfaces, type aliases, enums, and `StructType({...})`
  declarations
- System state shapes
- conversions and the name surfaces that accept type references
- optional/nullable and union spellings of the construct's types
- same-module and cross-module layouts, declared above and below the
  reference, in both import directions

Each combination ends in exactly one of three states: tested working, tested
blocked with a precise diagnostic, or explicitly named out of scope in the
work summary. An unnamed combination is an unnoticed gap by definition.

## Parallel Paths Propagate

The named-type registration paths -- classes, interfaces, type aliases, and
`StructType` declarations -- are structural siblings. A defect found and fixed
in one is presumed present in the others until checked; auditing the siblings
is part of the same change, not a follow-up. The same applies to any family of
parallel lowering paths (argument kinds, literal forms, accessor read and
write).

## Member-Chain Stores

A field store through a member chain (`a.b.x = v` and its compound forms)
follows generic TypeScript wherever a link is a TypeScript construct, and
adds write-back only where a link is a Wendoo hooked field.

- A link through a field of a struct type with field hooks reads a copy, so
  the store writes each such intermediate back through the field setter,
  innermost first. A read-only hooked link refuses the store with
  `ReadOnlyFieldAssignment`.
- A link through a TS-authored class accessor keeps generic TypeScript
  semantics: the getter is called, its result is mutated, and the setter is
  not called. The compiler neither refuses the store nor writes back through
  the setter.
- A read-only PLAIN link (a `readonly` field of a struct type without field
  hooks) stays assignable-through: `readonly` is shallow, so `a.ro.x = v`
  stores into the value `a.ro` holds.

## Call Argument Counts

The compiler emits every strict `CALL` with the callee's own parameter count.

- A direct call is made only to the declaration its callee resolves to by
  symbol: a function declaration (module-level, imported, carried or nested),
  a method, a static method, a constructor, a System method, or a wrapper
  calling a user `init` or `think`. A name that resolves to anything else (a
  parameter, a local, a loop variable, a destructured name) is called as a
  function value, whatever function shares its name.
- A direct call passes nothing for each parameter it leaves out and an empty
  list for a rest parameter given no element. A spread placed before the rest
  parameter fills the parameters before it with its first elements (nothing
  past its end) and the rest list with the others.
- A call of a function value emits `CallIndirectArgs`: the callee may declare
  fewer or more parameters than the call gives.
- A parameter's default runs in the function's own prologue whenever the
  parameter holds nothing. Every function kind the lowering builds lowers its
  parameters through that one prologue; a new kind does too. An entry
  function's own parameter after those the runtime passes holds nothing, its
  default, or for a rest parameter an empty list.
- An explicit `this` parameter of a function with a body, in any module, is
  refused by the parameter prologue with `ThisParameterNotSupported`, so a
  function's parameters are the ones a call passes.
- The caller builds a rest list from the function type it sees. A function
  value that takes a rest parameter at another position than that type, or a
  single value at or after the type's rest position, is refused with
  `RestParameterMisaligned`.

## Probe Before Believing

Claims about current behavior come from compiled probes, not from reading the
code. Before building on or reporting what the compiler does today, write the
test that compiles real user-code sources through the project harness
(`UserTileProject`) and observe the outcome -- red first when the work is a
fix, so the change is demonstrated red-to-green. Code reading proposes;
probes decide. This applies to one's own predictions as much as to anchors
inherited from a plan or kickoff.

## Type Registration Pipeline

The registration sequence inside `lowerProgram` is load-bearing. Field and
reference resolution reads the live registry, so a consumer sequenced before
its dependencies register is an order bug waiting for a layout that exposes
it.

Current sequence: collection of module-level declarations across the entry and
every imported module; `StructType` registration; enum registration;
reservation of ALL classes, interfaces, and type aliases; finalization of all
three kinds; then System binding and state processing (a resolution consumer:
state field types resolve against the completed registry); then body lowering.

Three registration mechanisms exist, and every named-type kind uses one of the
first two:

- `StructType({...})` declarations: gather every declaration first, then
  resolve and register in dependency order; containment cycles are rejected
  with `StructTypeRecursiveField` (struct fields hold values by copy, so a
  struct cannot contain its own type).
- Classes, interfaces, and type aliases: reserve-all-then-finalize-all;
  recursion is legal (a nullable self-reference is the linked-node pattern),
  and every reservation precedes any finalization so cross-kind fields
  resolve in any order.
- Checker-derived structural types (object literals, intersections, instances
  of generic declarations, aliases that are not type literals): registered on
  demand during lowering as auto-instantiated structs
  (`getOrCreateStructType`), deduplicated by name, and never declared in the
  ambient declaration or taken for a host type. The name comes first: the
  struct is reserved under it while its fields resolve, so a field naming the
  type being derived resolves to the reservation, as with the declared kinds;
  a derivation whose fields do not resolve leaves nothing registered, and a
  generic whose instances name ever new instances fails with
  `DerivedTypeExpandsWithoutEnd`. An instance's name keys each type argument:
  a literal type, or a union holding literal types, by its literal text (a
  union in sorted order), any other type by its type id; an argument with
  neither, such as an anonymous object type, is refused with
  `DerivedTypeArgumentNotNamed`. One derived from a
  declaration in user source is keyed under its declaring module, as a
  declared type is, so a recompile derives it again from the current source.
  Instance types of `StructType` declarations resolve to the declared struct,
  never to a parallel structural registration.

A project compile pass removes the project's types before it lowers any
entry. An entry that compiles no program in the pass (a TypeScript error
blocks it, or its lowering fails) keeps its last good program, with the
definitions of the types it references snapshotted when it compiled. A type
of the snapshot that this pass's own removal dropped and the pass left
absent is registered again from the snapshot, after every registration of
the pass (entry lowering and the entry module's publication), so no
registration step sees a kept type; a type absent for any other reason is
not, and the program is then not kept. Nor is it kept when an enum it was
compiled with is registered without one of its members or with another
value for one.

A new named-type kind joins reserve/finalize or gather-then-register; a
single-pass resolve-at-extraction scheme is not an option, because it leaks
visit order into compile outcomes. A new resolution consumer is sequenced
after the reservations it depends on. Changing this sequence or adding a kind
updates this section in the same change.
