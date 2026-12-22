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
- A construct the compiler supports behaves as generic TypeScript and differs
  only where Wendoo's architecture requires it (a module-level `let` is per call
  site). Each difference must be stated in the docs for TypeScript authors.
  Whether a construct is supported is decided separately; a supported construct
  is given no behavior of its own.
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
project harness. A silent path the change adds, or makes reachable from a
construct that was refused, is fixed or refused with its own diagnostic before
the change is done. A silent path older than the change, in code it touches, is
reported with a proposed time and left to its own change. The work summary
states the audit's result.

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

- A link is hooked when every struct type the static type of its object admits,
  nothing aside, has field hooks (`fieldGetter` or `fieldSetter`): every member
  of a union, or any member of an intersection, nested either way, a generic
  type being read by its constraint. A union that also holds a plain struct type
  admits a plain value, whose link must not be written back, so its links are
  not hooked. `hookedStructTypes` answers it for every link.
- A hooked link reads a copy, so the store writes its intermediate back through
  the field setter, innermost first.
- A hooked link whose name is known when the program is compiled, and the field a
  store names as its target on an object of hooked struct types, refuse the
  store with `ReadOnlyFieldAssignment` when one of those types declares the
  field read-only.
- The intermediate of any other link is dropped after the store. Its parent
  holds it by reference, and the right side may have put another struct in the
  field, which a write-back would undo. The walk down the chain passes through
  such a link, so a hooked link nearer the root is written back
  (`args.m.pos.inner.y = v`, with `pos` hooked and `inner` plain).
- Where the static type shows no hook and the value's own type has one, the
  link is treated as TypeScript treats an accessor: the getter's result is
  changed, nothing is written back, and nothing is refused.
- A link is written `o.k`, or `o[key]`. A key whose name is not known when the
  program is compiled is a link on an object whose static type admits struct
  values alone (`isAlwaysStruct`). On a record or a list the access is the
  chain's root, and on an object that has no elements it is refused as a read of
  it is, with `ElementAccessOnNonListType`.
- The receiver, each computed key and the right side are evaluated once each, in
  source order. In a `?.` chain a key runs only when the link's object is
  present, as in a read. A hooked link with a computed key is written back under
  the name its key gave. A key that is not certain, and whose type is not the one
  name of a read-only field, can hold such a name when the program runs: the
  host's field setter then rejects the write-back and the program faults there.
- A link through a TS-authored class accessor keeps generic TypeScript
  semantics: the getter is called, its result is mutated, and the setter is
  not called. The compiler neither refuses the store nor writes back through
  the setter.
- A read-only PLAIN link (a `readonly` field of a struct type without field
  hooks) stays assignable-through: `readonly` is shallow, so `a.ro.x = v`
  stores into the value `a.ro` holds.

## Struct Fields Resolve on the Value

Struct types in user code are structural, as TypeScript's object types are: a
value of one struct type stands wherever a type it is assignable to is written,
so a value's own struct type can differ from its static type anywhere.

- A field read or store finds the field by name in the value's own type. The IR
  nodes `GetField` and `SetField` carry the field's name, and `emit.ts` turns
  them into `GET_FIELD` and `SET_FIELD`; `GetFieldDynamic` and `SetFieldDynamic`
  are the read and the store whose name is on the stack, a `GET_FIELD` and a
  `SET_FIELD` too. Every read of a single field, and every store but the one the
  next bullet names, goes through these nodes. That covers a receiver typed by a
  host struct, a `nominal` one included, `this` in a class, and `this` in a
  System: each can hold a value of another struct type.
- The id-keyed store is the IR node `StructSet`, emitted only for the struct the
  same code has just built with `StructNew`, whose own type is the one the slot
  belongs to: an object literal, a constructor's field initializers, the copy an
  object rest of a struct builds when every name beside it is written. No read
  is id-keyed.
- A store copies nothing, as TypeScript's does not: a field held in the struct's
  own storage and every other holder of the stored struct see the same struct. A
  field with a field setter hands the value to the setter.
- A field's id is not its position in `StructTypeDef.fields`: ids may leave gaps
  and stand in any order. `findStructField` finds a field's definition by name.
- A member whose name is known when the program is compiled is one member
  however it is written: `o.k`, `o["k"]`, or `o[key]` with a certain key, when
  the object's type declares it.
- A key's static type is not its value: a call can change a narrowed variable,
  a cast asserts a type, and a function can return another value than its type
  says. `keyName` alone decides whether a computed key has a name when the
  program is compiled; the read, the store, the link and the object pattern all
  take its answer:
  - A string literal, also behind `( )`, `!` or `as`, has its own text.
  - A key whose static type is not one string literal has none, a `const` of a
    wide type (`const k: string = "b"`) included.
  - A key whose static type is one string literal is certain, and has that name,
    when it is a `const`, of any module, whose initializer is a string literal of
    the same text. The key may stand behind `( )` or `!`, the initializer also
    behind `as`.
  - Any other key of one string literal type has the name of its type unless the
    name it holds gives the same access (`isSameAccessUnderKey`). That is asked
    for every name the key's declaration allows (`declaredNamesOfKey`), or for
    any name when it does not say, as for a cast or a call.
- The access is the same where the name and the key both give a struct field, or
  both a record entry; where no name the key can hold may be an accessor or a
  method of the object; and, in an access `o[key]`, where the name is of no
  read-only hooked field, whose store is refused. It is not the same for an
  accessor, a method, a static member, the length of a list and the like, nor on
  an object on which one of `classifyMember` and `classifyElementAccess` finds a
  field and the other an entry, such as an intersection of a struct type and a
  type with a string index signature. There a key that holds another name than
  its type reaches the wrong member, except in a read or a link of a struct
  field and in an access to an entry or an element, which take the key's value.
- A compound store to a struct field under a key `keyName` gives no name is its
  written-out form when the key holds a string: `o[key] += v` reads and stores
  the field the key holds, as `o[key] = o[key] + v` does, with the key evaluated
  once. Limit: the operator is chosen from the type of the field the key's type
  names. Where the field the key holds is of another type, the operator gives
  what it gives for any value whose kind differs from its static type: number
  arithmetic on text gives nothing, and the field then holds nothing in place of
  its text. No diagnostic reports it.
- Limit: an accessor or a method is found by the object's static type and the
  names the key's declaration allows. It goes unseen when the object's type does
  not declare it, as for a class instance held under an interface that leaves the
  accessor out, and when the key's declared names leave it out. `keyName` then
  gives no name to a key that holds the accessor's: a store adds a field of that
  name to the value and the setter is not called, and a read or a pattern gives
  nothing. The names of a key of several names are those of its static type at the
  use, a narrowed one included: a variable narrowed away from an accessor's name
  that then holds it is found by the name it holds, with the same results. No
  diagnostic reports it.
- A plain or compound store straight to a field, under a key that is not certain,
  is not refused when the key holds the name of a read-only hooked field and its
  type names another: where `keyName` gives the key no name, the host's field
  setter rejects the store and the program faults there, as for a link.
- A key of one string literal type can hold a value that is no string: an enum
  member behind a cast, or, with no cast, a number or nothing that the declared
  type of the variable or the property allows and narrowing left out
  (`let mk: "a" | 0`, an optional property `k?: "a" | "b"`). As the key of a
  store's target that is a struct field, plain or compound, and as the key of a
  pattern, and so in the names a rest leaves out, such a value stands for the
  name of the key's type (`lowerKeyAsName`). A read, a link, an access to a
  record entry and a store under a key typed as an index take the key's value: in
  a read or a link of a struct field, and in such a store to one, a value that is
  no string faults.
- A key that names no declared member, an index such as `"0"`, an enum member
  and a key of several names are an entry, an element or a computed field. A key
  that is no literal is evaluated once.
- `classifyMemberAccess` decides what an access reads (a struct field, an
  accessor, a System method, a static member, the length of a list, an entry of
  a record and so on). The read, a store's target, a link of a store's chain and
  the chain's root act on that one answer: a store goes into a struct field, a
  static field, an entry or an element, or through a setter, and refuses any
  other kind; a link is a struct field; any other access is the root. A new kind
  of member is added there, never as a test at one of the sites.
- A property an object pattern binds under a name known when the program is
  compiled (`{ g }`, `{ "g": z }`, or `{ [key]: z }` with a key `keyName` gives
  a name for) is the member read `source.name`, decided by the same classifier
  (`classifyMember`): a getter is called, an entry of a record is read, a method
  is refused.
- A key whose name is not known when the program is compiled reads and stores the
  field of the name it holds when the static type of the object admits struct
  values alone: a struct type, an object type written in place, a union of such
  types or an intersection holding one, a generic type being read by its
  constraint. `isAlwaysStruct` answers it for `classifyElementAccess`, and so
  for the read, the store and the link. An object that can be another kind of
  value, such as a union of a struct and a record, is refused under a key, a
  literal one included: `ElementAccessOnNonListType` for the read and the link,
  `ElementAccessAssignOnNonListType` for the store.
- An accessor or a method of a class is no field of the value. On an object whose
  type is not one struct type, `o[key]` under a key that names one, or may, is
  refused with `ElementAccessOnNonListType` (the read and the link) or
  `ElementAccessAssignOnNonListType` (the store). On an object of one struct type
  the store under a key of several names is refused so.
- A property bound under any other key, a numeric literal (`{ 0: z }`) included,
  is the element read `source[key]` where `classifyElementAccess` finds a read the
  compiler lowers. Where it finds a refusal, and on an `any`, the property is the
  field the key names in the value. The key is evaluated once, in the order of
  the pattern.
- The object rest of a record, or of a union of records, is a new record of every
  entry but the ones the pattern names. Any other object rest is a struct.
- The ambient `Map` and a type with a string index signature share a registered
  type. Only the ambient `Map` has members (`size`); any name on a record is an
  entry.
- An ambient interface that no struct value stands for, such as `Promise`, has
  its members refused as those of a built-in are.
- The object of an access is typed by `presentType`: nothing aside, a type
  parameter, an indexed access `T["k"]` and any other generic type is read by
  its constraint.
- A property store on a receiver that is never a struct (a function or a
  built-in value), or through a member whose value never is one (a length, a
  static method), and a property read or destructuring of a function, is refused
  with `PropertyOfNonStructNotSupported`. A store to a method of a System is
  refused with `SystemMethodNotAssignable`.
- Nothing is checked, refused or reshaped where a value enters a type in order
  to make its fields readable.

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
  with `StructTypeRecursiveField` (a declaration registers after every
  declaration its fields name, and a cycle has no such order).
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
