---
title: user-code conversions (implicit conversions in TypeScript-authored actions)
status: Accepted
# Active status:   Draft -> Review -> Accepted -> Committed -> In-Progress -> Shipped
# Terminal status: Rejected | Withdrawn | Superseded (set superseded-by)
created: 2026-12-03
updated: 2026-12-04
---

# Spec: user-code conversions

What the user-code compiler does at an implicit conversion in a TypeScript-authored
action: the guard against nothing, what that guard means for strings, the one check it
adds to `??`, and when a union-typed value converts to a string. Its prerequisites are
`docs/specs/absent-values.md`, which defines nothing, the nothing test, and the rule that
a conversion of nothing is nothing, and `docs/specs/user-code-argument-types.md`, which
types an argument whose slot can arrive as nothing as possibly undefined.

## The conversion guard

The user-code compiler applies the nothing test to the value of every implicit
conversion it emits in a TypeScript-authored action: of an operator operand, a
template-literal part, a struct's dynamic field key, a list element joined into a
string, and a value assigned, initialized, returned, passed as a function argument, or
passed to an output.

- When the value is nothing, the conversion is not called, and nil stands where the
  converted value would, never a void, unknown, error, or gone-struct value.
- A value that is never nothing is not guarded: a literal other than nil, and a loop
  index the compiler counts. No conversion is emitted for the nil literal, which stands
  as nothing.
- The guard behaves as the brain compiler's guard does in a tile rule. Each compiler
  reaches that behavior by its own means, within the opcodes and host functions the VM
  contract requires of every VM.

## String `+`

`+` with one string operand concatenates, as in TypeScript: the other operand converts to
a string by its static type, in either operand order, and `+=` on a string target
concatenates the same way. An operand whose static type has no conversion to a string
fails to compile with `NoConversionToString`. A part that is nothing makes the result
nothing, as the next section says. The rule binds `+` and `+=` alone; no other operator
converts an operand to a string under it.

## Strings with a part that is nothing

The conversion to a string of a part that is nothing is skipped, so the part stays
nothing, and a template literal or a string `+` with a part that is nothing is nothing.
In TypeScript the text would contain `undefined`. A part typed as possibly undefined
needs no placeholder to compile; an author who keeps the string when the part is nothing
supplies a placeholder with `??`, which replaces nil and no other value:

```ts
`hp: ${args.hp}`           // "hp: 5" when the hp slot is 5, nothing when it is nothing
`hp: ${args.hp ?? "--"}`   // "hp: --" when the hp slot is nothing, "hp: 5" when it is 5
`${a ?? b}`                // nothing when a and b are both nothing
```

## The type of `??`

`a ?? b` has the type TypeScript gives it; the compiler adds no typing of its own. An
argument is typed as possibly undefined, so `args.hp ?? "--"` is a number or a string by
TypeScript's own typing, and it converts to a string as Converting a union to a string
says.

One check remains. A left operand whose type, as TypeScript gives it, admits neither
`undefined` nor `null` can be nothing at run time all the same: a division by zero, a
not-a-number result, a host or sensor result. When the right operand's type is not
assignable to the left operand's type, that right operand is reachable, and the
expression fails to compile with `NullishCoalescingTypeMismatch`, at every site alike.
Its message tells the author to declare the left operand's source as possibly undefined,
as in `const q: number | undefined = a / b`, or to give the right operand the left
operand's type. TypeScript's own error for a left operand it finds never nullish by its
syntax, such as `a / b ?? "--"`, stands as it is.

## Converting a union to a string

A template-literal part, a string `+` operand, a struct's dynamic field key, and a
`.join()` element each convert to a string by their static type; a `.join()` element
converts by the list's element type. A value whose static type is a union converts to
a string when every member other than a nil member is a string or converts to one. After
the nothing test, the member present at run time converts, and a string member is kept
as it is.

- The present member is told apart with the VM contract's type tests, `TYPE_CHECK`
  among them, which rest on the native-type numbers `docs/specs/absent-values.md` says
  the contract owes.
- Members those tests cannot tell apart must convert by the same conversion.
- A member other than a nil member that neither is a string nor converts to one, or two
  members told apart by no test that convert by different conversions, fail to compile
  with `NoConversionToString`.
- A nil member needs no conversion: a value that is nothing fails the nothing test, which
  comes first, so it is not converted, and the string it is part of is nothing. A
  nullable type such as `number | undefined` and a union with a nil member such as
  `number | string | undefined` both convert, by the conversion of the member present.

The rule holds at all four sites alike: a template-literal part, a string `+` operand
such as `"x" + args.hp`, a struct's dynamic field key, and a `.join()` element. A
template literal or a string `+` with a part that is nothing is nothing, as Strings with
a part that is nothing says; a `.join()` with an element that is nothing is nothing; and
a dynamic field key that is nothing stands as nil, as The conversion guard says. The
key's conversion is skipped, and a read through a key that is nothing, whatever its
static type, is nothing; it does not fault.

## Enforcement and testing

- **Compiler tests** compile user-code sources through the project harness and run
  them. They pin, for each kind of guarded site, that a core host conversion of a value
  that is nothing is not called and nothing stands as the result, that a present falsy
  value is converted, and that a literal is not guarded. They pin
  `const y = args.hp ?? "--"` compiling and `` `hp: ${y}` `` reading `hp: --` when the
  `hp` slot is nothing and `hp: 5` when it is 5, `"hp: " + (args.hp ?? "--")` reading the
  same, `` `${a ?? b}` `` being nothing when both are nothing, and string `+` with a part
  that is nothing being nothing. They pin `` `hp: ${args.hp}` `` and `"hp: " + args.hp`
  reading `hp: 5` when the slot is 5 and nothing when it is nothing, and a `.join()` over
  a list with an element that is nothing being nothing. They pin
  `NullishCoalescingTypeMismatch` for `q ?? "--"` with `q` typed `number`, as a
  declaration's initializer, a template-literal part, and a function argument, and
  `q ?? 0` compiling and reading 0 when `q` is nothing. They pin `"v=" + n` reading
  `v=5` and `n + "!"` reading `5!` with `n` a present 5; a boolean, an enum, and a struct
  with a host conversion to string concatenating in each operand order; `s += n`
  concatenating; `1 + 2 + "x"` reading `3x`;
  `NoConversionToString` for a struct with no conversion to string and for a list, each
  in both operand orders; and `n - "3"`, `n * s`, `n < s`, and `n == s` failing with
  TypeScript's own error. They pin a union converting at each of the four sites, a
  `.join()` of a list of strings and of a list of numbers each converting its elements
  by their type, and `NoConversionToString` for a member with no conversion to string
  and for members told apart by no test that convert differently. They pin a read
  through a struct's dynamic field key that is nothing reading nothing, and a read
  through a present key reading the field.
- **Cross-compiler test.** One test compiles the same core host conversion in a tile
  rule and in a TypeScript-authored action and pins the same behavior from both: a
  value that is nothing is not converted and nothing stands as the result, and a
  present falsy value is converted.
- **User docs.** The docs for TypeScript authors state that a template literal or
  string `+` with a part that is nothing yields nothing, unlike TypeScript, where the
  text would contain `undefined`, and show a text placeholder with `??`.

## Scope

The work is in the user-code compiler's lowering: the conversion guard at every
implicit conversion of a value that is not a literal or a loop index, the conversion of
a union-typed or possibly undefined value to a string, the concatenation of string `+`
and `+=`, the read through a struct's dynamic field key that is nothing, and the check
of a `??` whose left operand TypeScript types as never nullish.
It asks nothing of a VM beyond the opcodes and host functions the VM contract requires
of every VM, `TYPE_CHECK` included.
A nothing test that makes a host call takes a call-site id, and one that makes none
takes none; where the test takes one, a TypeScript-authored action converting a value
that is not a literal compiles to different call-site ids for every later call, and an
action with no such conversion and no read through a dynamic field key compiles
unchanged. No conformance corpus program holds a compiled action, so none changes.
