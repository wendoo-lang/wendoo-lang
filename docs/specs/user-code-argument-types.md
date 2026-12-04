---
title: user-code argument types (the type of args in a TypeScript-authored action)
status: Accepted
# Active status:   Draft -> Review -> Accepted -> Committed -> In-Progress -> Shipped
# Terminal status: Rejected | Withdrawn | Superseded (set superseded-by)
created: 2026-12-04
updated: 2026-12-04
---

# Spec: user-code argument types

The type of `args` in a TypeScript-authored action: derived from the action's declared
argument list, so that TypeScript's own typing tells the author which slots can arrive as
nothing, and the compiler keeps no type the editor cannot see. Its prerequisites are
`docs/specs/absent-values.md`, which says why a slot can arrive as nothing, and
`docs/specs/inline-action-arguments.md`, which defines the argument grammar,
`optionalValue`, and the presence slot.

## The rule

Every config callback that receives `args` -- `onExecute` of a sensor or an actuator, and
`onSignal` of a `Shaper({...})` (`docs/specs/shapers.md`) -- receives it with a type
derived from the config's declared `args: [...]`. The author writes no annotation. Each
slot of the declared list is one property of `args`. The derived type declares every
property as always present, with the type `T | undefined`, where `T` is the slot's value
type; it declares no property optional.

## Which slots can be nothing

Every slot can arrive as nothing, so every property admits `undefined`:

| Slot | Arrives as nothing when | Property type |
| --- | --- | --- |
| Parameter | unplaced, a lone word, or a placed nil literal | `T \| undefined` |
| Bare value | unplaced, or a placed nil literal | `T \| undefined` |
| Modifier | unplaced | `number \| undefined` |
| Repeated modifier | none placed | `number \| undefined` |
| Repeated value | no values placed | `(T \| undefined)[] \| undefined` |
| Presence slot | the word unplaced | `true \| undefined` |

A placed modifier, repeated or not, arrives as the count of its occurrences. User code's
`repeated` takes a parameter or a bare value as well as a modifier. A repeated parameter
or bare value arrives as a list of its values: the list is `undefined` when no value is
placed, and an element is `undefined` when a placed nil literal arrives among the
values, since a literal is not tested. The presence slot of a parameter that declares
`optionalValue` holds `true` when the word is placed. A declared `default` is a
description only: the platform applies none, the slot stays possibly undefined, and the
action supplies its own default, as in `args.dist ?? 5`.

## Property names

The property names are the slot names the compiler binds `args.<name>` to, slot by slot
in declaration order:

- A parameter and a bare value take the parameter's name.
- A modifier takes the last dot-separated segment of its id: `modifier("ns.fast")` is
  `args.fast`.
- `optional`, `repeated`, `choice`, `seq`, and `conditional` add no name of their own:
  every slot inside them is a property of `args`. Each alternative's slots in a `choice`
  and both branches' slots in a `conditional` are independent properties; the type does
  not say that at most one alternative is placed.
- The presence slot of a parameter `<name>` that declares `optionalValue` is
  `<name>Placed`.

Two slots with one property name, such as a parameter `fast` and a modifier whose id
ends in `.fast`, are a descriptor diagnostic with a stable code, beside the descriptor
diagnostic for a slot whose property name equals `<name>Placed` for a parameter `<name>`
that declares `optionalValue`.

The derived type and the compiler's slot naming agree property for property, and a test
pins the agreement.

## Value types

A slot's declared type maps to a TypeScript type:

- a type reference (`NumberType`, a struct type's token) to the type it references;
- a type name the ambient type map knows (`"number"`, `"string"`, a registered type's
  name) to the map's type for that name;
- an enum reference to the enum's member type.

A parameter whose type name the type map does not know is rejected with
`ParameterUnresolvedType` (`SharedParameterUnresolvedType` for a shared `parameter.`
id), as a sensor whose output type does not resolve is rejected with
`UnknownOutputType`. No slot is typed `unknown`.

## Negation

`!x` on a value whose type is a boolean, a number, or a string, whether or not the type
admits `undefined`, compiles and has TypeScript's truthiness: it is `true` when the value
is nothing, and otherwise what `!` gives for the present value. `!args.flag` and
`!args.fast` compile, and so does `!n` with `n: number`.

| `x` | `!x` |
| --- | --- |
| nothing | `true` |
| `false`; `true` | `true`; `false` |
| `0`; not-a-number; any other number | `true`; `true`; `false` |
| `""`; any other string | `true`; `false` |

The compiler lowers every such `!x` to one test of the value's truthiness as the VM
contract defines it, so no host function is called with a value that is nothing.
Truthiness is the VM contract's, and it counts not-a-number as falsy, as
`docs/specs/absent-values.md` says, so `!x` is `true` for a not-a-number `x`, as in
TypeScript.

## A hand-written annotation

An annotation on `args` is unnecessary. One that is written must admit `undefined` for
every slot, and may spell a slot either way: `{ speed: number | undefined }` and
`{ speed?: number }` both compile. One that does not admit `undefined`, such as
`{ speed: number }`, is a TypeScript error. The ambient declarations make it so by
declaring every config callback that receives `args` -- `onExecute` on `SensorConfig`
and `ActuatorConfig`, and `onSignal` on the shaper config -- as a property of function
type, not as a method: TypeScript checks a method's parameters bivariantly and would
accept the narrower annotation, while it checks a function-typed property's parameters
strictly. An author writes `onExecute(ctx, args) { ... }` and
`async onExecute(ctx, args) { ... }` as methods in the config object.

## What does not change

Lowering finds `args.<name>` by property name and loads the slot's local. No VM,
bytecode, call-definition, or argument-buffer change: the derivation lives in the ambient
declarations alone.

## Enforcement and testing

- **Compiler tests** compile user-code sources through the project harness. For each slot
  kind -- parameter, bare value, modifier, repeated modifier, repeated parameter,
  repeated bare value, a slot inside each of `optional`, `choice`, `seq`, and
  `conditional`, and a presence slot -- they pin the derived type by an assignment that
  compiles, `const s: number | undefined = args.speed`, and by one that fails with
  `TypeScriptError`, `const s: number = args.speed`; for a repeated parameter the pair is
  `(number | undefined)[] | undefined` and `number[]`. They pin, for a sensor and an
  actuator, that `{ speed: number }` fails with `TypeScriptError` and that
  `{ speed: number | undefined }`, `{ speed?: number }`, and no annotation compile. They
  pin `const y = args.hp ?? "--"` compiling with `y` a number or a string, `y * 2`
  failing with TypeScript's own error, a property name with no slot failing with
  TypeScript's own error, a parameter whose type name the type map does not know
  failing with `ParameterUnresolvedType`, and two slots with one property name -- a
  parameter `fast` beside a modifier `ns.fast` -- failing with the collision's
  diagnostic. They pin each row of the negation table for a boolean, a number, and a
  string, each both plain and possibly undefined, `!args.flag`, `!args.fast`, and `!n`
  with `n: number` among them, `!x` reading `true` for a not-a-number `x` arriving
  through an argument, and `!!x` reading the truthiness of `x`.
- **Name agreement.** One test declares an argument list holding every slot kind and pins
  that the derived type's property names are the compiler's slot names, in slot order.
- **User docs.** The docs for TypeScript authors state that `args` is typed from the
  declared arguments, that every slot can be `undefined`, and that an action supplies its
  own default with `??`.

## Scope

A breaking change to the user-code surface. Every existing `onExecute` annotation that
types a slot without `undefined` is removed or widened: about 150 annotations in 33
files in this repository (30 in `packages/ts-compiler`, 2 in `packages/bridge-app`, 1 in
`apps/ecosim`), and every repository that holds TypeScript-authored actions changes with
it. The work is in the ambient declarations the user-code compiler builds -- the
argument builders, `repeated` among them taking a parameter or a bare value,
`SensorConfig`, `ActuatorConfig`, `Sensor`, and `Actuator` -- and in the generated
declaration files, regenerated with `npm run generate:ambient`; in the descriptor check
for two slots with one property name and for a parameter whose type name the type map
does not know; and in the user-code compiler's lowering of `!` on a boolean, number, or
string, plain or possibly undefined. The `Shaper({...})` surface, deferred in
`docs/specs/shapers.md`, declares `onSignal` under the same rule when it is built, and
the annotation tests run for it then. The falsiness of not-a-number is VM behavior,
specified and carried out under `docs/specs/absent-values.md`.
