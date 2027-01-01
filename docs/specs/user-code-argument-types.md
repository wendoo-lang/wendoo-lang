---
title: user-code argument types (the type of args in a TypeScript-authored action)
status: Accepted
# Active status:   Draft -> Review -> Accepted -> Committed -> In-Progress -> Shipped
# Terminal status: Rejected | Withdrawn | Superseded (set superseded-by)
created: 2026-12-04
updated: 2026-12-31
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

- A parameter and a bare value take the last dot-separated segment of the parameter's
  name: `param("parameter.count")` is `args.count`.
- A modifier takes the last dot-separated segment of its id: `modifier("ns.fast")` is
  `args.fast`.
- `optional`, `repeated`, `choice`, `seq`, and `conditional` add no name of their own:
  every slot inside them is a property of `args`. Each alternative's slots in a `choice`
  and both branches' slots in a `conditional` are independent properties; the type does
  not say that at most one alternative is placed.
- The presence slot of a parameter `<name>` that declares `optionalValue` is
  `<name>Placed`.

The optional `label` and `icon` of a parameter or a modifier set what its tile shows, and
change neither the property name nor the tile id. A parameter that declares
`anonymous: true` has no tile of its own and takes neither.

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
`UnknownOutputType`. The type map lists the types the host registers; a type that a
project's own source declares is not in it, and a parameter names a `StructType` or an
enum of a project by its binding. The type name `any` is the one exception: a parameter
of that type takes a value of every type, its property is `unknown`, and the action
narrows it with `typeof`. No other slot is typed `unknown`.

## Negation

`!x` compiles on a value of every type but a promise, or a union with one, whether or not
the type admits `undefined`, and, unless a host overloads `!` for the type, has
TypeScript's truthiness: it is `true` when the value is nothing, and otherwise what `!`
gives for the present value. `!args.flag` and `!args.fast` compile, and so does `!n` with
`n: number`.

For a value whose type is a list, a map, a buffer, a struct or class instance, or a
function, `!x` is `true` exactly when `x` is nothing, by the nothing test of
`docs/specs/absent-values.md`, and `false` otherwise, as TypeScript gives for an object.
For a list, a map, and a buffer this is not the VM contract's truthiness: an empty list,
an empty map, and an empty buffer are present values, and `!xs` is `false` for them, as in
TypeScript. For an enum, `!e` is `true` when `e` is nothing and otherwise what `!` gives
for the member's value, as in TypeScript: a member whose value is `0`, not-a-number, or
`""` gives `true`.

| `x` | `!x` |
| --- | --- |
| nothing | `true` |
| `false`; `true` | `true`; `false` |
| `0`; not-a-number; any other number | `true`; `true`; `false` |
| `""`; any other string | `true`; `false` |
| a present list, map, buffer, struct or class instance, or function, an empty one included | `false` |
| an enum member whose value is `0`, not-a-number, or `""`; any other member | `true`; `false` |

The compiler chooses the test by the static type of the operand. For a boolean, a number,
a string, a struct or class instance, or a function, it is one test of the value's
truthiness as the VM contract defines it, so no host function is called with a value that
is nothing. That truthiness counts not-a-number as falsy, as `docs/specs/absent-values.md`
says, so `!x` is `true` for a not-a-number `x`, as in TypeScript; and it counts a struct
whose type's existence hook reports it gone as falsy, under the struct's own type and
under a type that admits `undefined` alike. For a list, a map, or a buffer, or a union of
them alone, the compiler lowers `!x` to a test for nil, which is what nothing is for a
value of those types in a TypeScript-authored action. For an enum, it compares the value
with each member of the enum whose value is `0`, not-a-number, or `""`, for which `!e` is
`true`, and tests any other value by the VM contract's truthiness, under which nothing is
falsy and every member is truthy. For a type that admits a list, a map, a buffer, or an
enum with such a member, beside a present value of another kind, it tests the value for
each kind the type admits in which the VM contract's truthiness differs from TypeScript's:
a list, a map, a buffer, and the enum members whose value is `0`, not-a-number, or `""`.
For a value of type `unknown`, whose static type names no kind, and for a value of a type
the compiler registers no type for, it tests for a list, a map, and a buffer, and gives a
member of any enum the truthiness of the member's value, which the core conversion of an
enum member to its value gives.

`!` on a value whose type is a promise, or a union with one, is a compile error with a
stable code: a promise is always truthy, and what an action tests is the awaited result. A
`not` overload that a host registers for a type of its own is the operator `!` on a value
of that type, as every operator a host overloads is: `!x` is then what the overload gives.
Under a type that admits `undefined` the overload is not called, and `!x` has the
truthiness of the table.

## Tests of a value

Every test of a value has the truthiness of the negation table, and passes where the table
gives `false` for `!x`: the condition of `if`, `while`, `do`, `for`, and `?:`; the left
operand of `&&` and `||`, and the target of `&&=` and `||=`; and the result of the
callback of `filter`, `some`, `every`, `find`, and `findIndex`
(`docs/specs/user-code-builtins.md`). An empty list, an empty map, and an empty buffer
pass each of them, and an enum member whose value is `0`, not-a-number, or `""` fails
each. The compiler chooses each test by the static type of the tested value, as it does
for `!`. A `not` overload of a host has no part in a test: a value of such a type is
tested by the table. A value whose type is a promise, or a union with one, where
TypeScript accepts it in a test, is tested as a value of type `unknown` is. The result of
an asynchronous API is tested only through `await`: a test of the call itself is a compile
error.

`a && b` and `a || b` give the operand that decides. It is given as it is, but for a
member of an enum that TypeScript takes for a number or a string: where `&&`, `||`, `??`,
or `?:` gives a member as a value whose type is `number` or `string` and names no enum, in
a place that expects no enum, or `&&=`, `||=`, or `??=` stores it in a variable of such a
type, the value is the member's number or string.

With a literal as the other operand, TypeScript types the result as the enum together with
the literal: `e || 1` is of type `Mode | 1` for `e` of a number-valued enum `Mode`. A
value of such a type is the member's number or string where it is given under a type that
names `number` or `string` and none of the value's enums: at an annotated declaration, an
assignment to a variable, an argument, a `return`, the default of a parameter, and a
static field. That holds for the operator's result and for a variable or a call that
gives a value of that type. A value that is no member, the literal and nothing among them,
is given as it is. A place that names the value's own enum holds the member.

A member is its number or string also where it is computed with: as an operand of an
arithmetic operator, of string `+`, of a comparison, and of `-` and `~`; as the value or a
case of a `switch`; and as a part of a template literal. That holds for a value of an enum,
of several enums of one kind, and of an enum together with a literal. `typeof` of a member
is `"number"` or `"string"`, as its value is.

A member is its number or string also under a cast to that type: `e as number` gives the
number of a member of a number-valued enum, and `s as string` the string of a member of a
string-valued enum, for a cast of any expression whose type admits the enum. A cast to a
type that names an enum, that names both `number` and `string`, or that names neither,
gives the member as it is; `E | number`, for a number-valued enum `E`, is `number`.

A member is its number or string also where it is stored: as an element of a list (a list
literal, `push`, `unshift`, `splice`, `concat`, a store to an element), as an entry of a
map or a record (`set`, the entries of `new Map`, a record literal, a store to an entry),
as a property of an object literal, in a field (a store to it, also through a setter of an
instance or a static one, and the initializer of a class field), and as the default of a
destructuring pattern, where the place is of type `number` or `string` and names none of
the enums the stored value's type admits. A place that names the member's own enum holds
the member. Where such a store is used as an expression, its value is the member. A number
or a string that such a place holds, taken again for a value of the enum, is the member it
is the value of: a comparison with a member, a `switch`, a search of the list by the
member, its conversion to a string, and its use as the key of an object keyed by the enum
give what they give for the member (`docs/specs/contracts/vm-contract.md` defines the enum
operators and conversions).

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
  through an argument, and `!!x` reading the truthiness of `x`. They pin each row for a
  list, a map, a buffer, a struct, a class instance, and a function, each both plain and
  possibly undefined, with `!x` reading `false` for an empty list, an empty map, and an
  empty buffer and `true` for a struct whose type's existence hook reports it gone; and
  for a number-valued and a string-valued enum, each both plain and possibly undefined,
  with `!e` reading `true` for a member whose value is `0` or `""`. They pin, for the
  condition of `if`, of each loop, and of `?:`, for `&&`, `||`, `&&=`, and `||=`, and for
  the callback of each of `filter`, `some`, `every`, `find`, and `findIndex`, that an
  empty list and an empty map pass and that an enum member whose value is `0` or `""`
  fails, for a value of type `unknown` too; that `!` on a promise fails with its code; and
  that a member of a number-valued and of a string-valued enum that `&&`, `||`, `??`, or
  `?:` gives under the type `number` or `string` computes as its number or string. They
  pin that a value of an enum together with a literal, given at a declaration, an
  assignment, an argument, a `return`, the default of a parameter, and a static field of
  type `number` or `string`, is the member's number or string or the literal, for a
  number-valued and a string-valued enum. They pin that a member, alone and together with a
  literal, computes as its number or string under an arithmetic operator, a comparison, a
  `switch`, `-`, `~`, and a template literal, and that `typeof` of it is that of its
  value. They pin that a member cast to `number` or `string` is its number or string, for
  a cast of a variable, a field, a call, an element, and a value of an enum together with
  a literal, and that a cast to a type that names an enum, or both `number` and `string`,
  gives the member. They pin that a member stored into a list, a map, a record, a field,
  through a setter of an instance and a static one, and the default of a pattern of type
  `number` or `string` is its number or string, for a number-valued and a string-valued
  enum, and that a member stored where its own enum is named stays a member. They pin that
  the stored value compared with a member, searched for by the member, cast back to the
  enum, and used as the key of an object keyed by the enum gives TypeScript's result.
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
does not know; and in the user-code compiler's lowering of `!` and of every test of a
value, chosen by the static type of the value: the VM contract's truthiness for a boolean,
number, string, struct or class instance, or function, a test for nil for a list, map, or
buffer, a comparison with the members whose value is `0`, not-a-number, or `""` for an
enum, and for a type that admits one of those beside a present value of another kind a
test of the value among the kinds the type admits, which for `unknown` is every kind. It
is also in the compiler's conversion of a member of an enum to its number or string where
`&&`, `||`, `??`, or `?:` gives it, a store puts it, or a value of the enum together with a
literal is given, in a place of type `number` or `string`, and where it is an operand of
an operator, of a `switch`, of a template literal, or of `typeof`, and where it is cast to
`number` or `string`. The `Shaper({...})` surface (`docs/specs/shapers.md`) declares
`onSignal` under the same rule, and the annotation tests cover it with the sensor and
actuator configs. The falsiness of not-a-number is VM behavior, specified and carried out
under `docs/specs/absent-values.md`.
