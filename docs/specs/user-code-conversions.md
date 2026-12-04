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
action: which conversions take part, the guard against nothing, which types convert to a
string, the explicit conversions `String(x)` and `x.toString()`, what string `+`
concatenates, what that guard means for strings, the one check it adds to `??`, and when
a union-typed value converts to a string. Its prerequisites are
`docs/specs/absent-values.md`, which defines nothing, the nothing test, and the rule that
a conversion of nothing is nothing, and `docs/specs/user-code-argument-types.md`, which
types an argument whose slot can arrive as nothing as possibly undefined.

## Conversions that take part

An implicit conversion uses a conversion the host registers and a conversion declared in
TypeScript with `Conversion({...})` alike. A TypeScript-authored conversion takes part in
every implicit conversion the user-code compiler emits, at every site The conversion
guard lists, exactly as a host conversion does: it is found by the same `(from, to)` pair
and the same path search, and the compiled action calls its `convert` function on the
value. A conversion declared in the action's own project or in a library in the project's
dependency closure, as `docs/specs/libraries.md` defines dependencies, takes part. Whether
a declared conversion takes part depends only on the sources compiled, never on what an
earlier compile registered.

## The conversion guard

The user-code compiler applies the nothing test to the value of every implicit
conversion it emits in a TypeScript-authored action: of an operator operand, a
template-literal part, a struct's dynamic field key, a list element joined into a
string, and a value assigned, initialized, returned, passed as a function argument, or
passed to an output.

- When the value is nothing, the conversion is not called, and nil stands where the
  converted value would, never a void, unknown, error, or gone-struct value. This holds
  for a host conversion, a TypeScript-authored conversion, a class's `toString()`, and
  the conversion of a list to a string alike.
- A value that is never nothing is not guarded: a literal other than nil, and a loop
  index the compiler counts. No conversion is emitted for the nil literal or for a value
  whose static type is `null` or `undefined`, which stands as nothing.
- The guard behaves as the brain compiler's guard does in a tile rule. Each compiler
  reaches that behavior by its own means, within the opcodes and host functions the VM
  contract requires of every VM.

## Types that convert to a string

A string site -- a template-literal part, a string `+` operand, a struct's dynamic field
key, and a `.join()` element -- converts its value to a string by the value's static type;
a `.join()` element's static type is the list's element type. These types convert:

- a string, which is kept as it is; a number; a boolean; and an enum, to its member's
  value, so a member whose value is `"n"` converts to `n`;
- a struct that has a conversion to a string, registered by the host or declared with
  `Conversion({...})`;
- a class that declares an instance method `toString()` callable with no arguments and
  returning `string`: the compiled action calls that method on the value;
- a list whose element type converts or is `null` or `undefined`, as `.join(",")`
  converts it: `[1, 2]` converts to `1,2`, an empty list to empty text, and a nested list
  flattens with commas, so `[[1, 2], [3]]` converts to `1,2,3`;
- a union, as Converting a union to a string says.

The nil literal (`null`, `undefined`), like any value whose static type is `null` or
`undefined`, needs no conversion at a string site: it stands as nothing there, so the
string it is part of is nothing, as Strings with a part that is nothing says. It does not
fail with `NoConversionToString`: `` `${null}` ``, `"x" + undefined`, and `String(null)`
are nothing.

No other type converts: not a struct or class with no conversion to a string, an object
literal, a map, a function, a buffer, or a list whose element type neither converts nor
is `null` or `undefined`. A string site whose static type does not convert fails to
compile with `NoConversionToString`.

A class's own `toString()` is its conversion to a string for its instances; no
registered or declared conversion of the same type takes part for them. A class whose
`toString` takes a required parameter or returns a type other than `string` does not
convert: a string site or a `String(x)` of that type fails to compile with
`ToStringSignatureMismatch`, whose message names the method, and a call of the method by
name is an ordinary method call.

A list with an element that is nothing converts to nothing, as a `.join()` with such an
element is nothing; in TypeScript the element would be empty text.

## Explicit conversions to a string

`String(x)` and `x.toString()` convert `x` as a string site converts a value of `x`'s
static type, for every type Types that convert to a string lists: `String(n)` and
`n.toString()` read `5` for `n` a present 5, `d.toString()` reads the member's value, and
`String(xs)` reads `1,2,3` for `xs` the nested list `[[1, 2], [3]]`. `toString()` with no
argument is declared on a number, a boolean, a string, an enum member, and a list, and on
a class that declares it; a struct declares none, and `String(p)` converts a struct that
has a conversion to a string. `String(null)`, `String(undefined)`, and `String(x)` with
`x` of static type `null` or `undefined` need no conversion and are nothing; they do not
fail with `NoConversionToString`. A `String(x)` whose argument's static type does not
convert fails to compile with `NoConversionToString`.

Both forms are guarded like every conversion: on a value that is nothing the result is
nothing, where TypeScript gives the text `undefined` for `String(x)` and throws for
`x.toString()`. They compose with the nil operators: `x?.toString()` is nothing when `x`
is nothing, and `String(x ?? "--")` reads `--`.

## String `+`

`+` concatenates when TypeScript types it as a string: when either operand is a string or
a string-valued enum, in either operand order, as in `"v=" + n`, `xs + "!"`, and `d + d`
for `d` of a string-valued enum. Each operand that is not a string converts to a string
by its static type, as Types that convert to a string says, and `+=` on a string target
concatenates the same way. An operand whose static type does not convert fails to compile
with `NoConversionToString`; a nil literal or an operand whose static type is `null` or
`undefined` needs no conversion and is nothing. `+` whose operands are number-valued
enums, or a number-valued enum and a number, adds, as TypeScript types it as a number:
each enum operand converts to its member's value, so `e + f` is 3 for members valued 1
and 2. A part that is nothing makes the result nothing, as the next section says. The
rule binds `+` and `+=` alone; no other operator converts an operand to a string under
it.

## Strings with a part that is nothing

The conversion to a string of a part that is nothing is skipped, so the part stays
nothing, and a template literal or a string `+` with a part that is nothing is nothing.
In TypeScript the text would contain `undefined`. The nil literal, like any part whose
static type is `null` or `undefined`, is such a part: `` `v=${null}` `` and
`"v=" + undefined` are nothing, where the TypeScript text would contain `null` or
`undefined`. A part typed as possibly undefined needs no placeholder to compile; an
author who keeps the string when the part is nothing supplies a placeholder with `??`,
which replaces nil and no other value:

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

A value whose static type is a union converts to a string when every member other than a
nil member is a string or converts to one. After the nothing test, the member present at
run time converts, and a string member is kept as it is.

- The present member is told apart with the VM contract's type tests, `TYPE_CHECK`
  among them, which rest on the native-type numbers `docs/specs/absent-values.md` says
  the contract owes.
- Members those tests cannot tell apart must convert by the same conversion. List
  members convert as one list whose element type is the union of their element types,
  so `number[] | string[]` converts.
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
  `NoConversionToString` for a struct with no conversion to string and for a list of
  such structs, each in both operand orders; and `n - "3"`, `n * s`, `n < s`, and
  `n == s` failing with TypeScript's own error. They pin `d + d` reading `nn` and
  `d + e` reading `n2` for `d` a string-valued member `"n"` and `e` a number-valued
  member 2, and `e + f` reading 3 for number-valued members 1 and 2. They pin a list
  converting at a template-literal part, as a string `+` operand in each order, and in
  `s += xs`: lists of numbers, strings, and booleans reading `v=1,2`, `v=a,b`, and
  `v=true,false` in `"v=" + xs`, a list of enum members reading the members' values, an
  empty list reading `v=`, a nested list reading `v=1,2,3`, `.join("-")` of a nested list
  reading `1,2-3`, and a list with an element that is nothing converting to nothing.
  They pin a struct whose conversion to string is declared with `Conversion({...})`, in
  the action's own project and in a library the project depends on, converting at a
  template-literal part, as a string `+` operand in each order, in `s += p`, and as a
  `.join()` element; compiling identically against a fresh registry and one that holds
  the conversion; and not called when the value is nothing. They pin a declared
  conversion converting a `setOutput` value. They pin `String(x)` and `x.toString()`
  reading what a template-literal part reads for a number, a boolean, a string, a
  string-valued and a number-valued enum member, a list, and a nested list, and
  `String(x)` for a struct with a host conversion and for one with a declared
  conversion; both forms being nothing on a value that is nothing, `x?.toString()` being
  nothing, and `String(x ?? "--")` reading `--`; `` `v=${null}` ``, `"v=" + undefined`,
  and `String(null)` each compiling and being nothing; and `NoConversionToString` for
  `String(x)` of a struct with no conversion, an object literal, a map, a function, and
  a buffer. They pin a class declaring `toString(): string` converting at a
  template-literal part, as a string `+` operand in each order, in `s += k`, as a
  `.join()` element, in `String(k)`, and in `k.toString()`, its `toString()` not called
  when the value is nothing, and `ToStringSignatureMismatch` for a class whose
  `toString` takes a required parameter and for one whose `toString` returns a number,
  each at a template-literal part and in `String(k)`, with the first's `k.toString(2)`
  compiling as a method call. They pin a union converting at each of the four sites, a
  `.join()` of a list of strings and of a list of numbers each converting its elements
  by their type, a `.join()` over `number[] | string[]` converting each element by the
  member present, and `NoConversionToString` for a member with no conversion to string
  and for members told apart by no test that convert differently.
  They pin a read through a struct's dynamic field key that is nothing reading nothing,
  and a read through a present key reading the field.
- **Cross-compiler test.** One test compiles the same core host conversion in a tile
  rule and in a TypeScript-authored action and pins the same behavior from both: a
  value that is nothing is not converted and nothing stands as the result, and a
  present falsy value is converted. A second test does the same for one
  TypeScript-authored conversion.
- **User docs.** The docs for TypeScript authors state that a template literal or
  string `+` with a part that is nothing yields nothing, unlike TypeScript, where the
  text would contain `undefined`, and show a text placeholder with `??`. They state that
  the nil literal at a string site and in `String(x)` is nothing, unlike TypeScript,
  where the text would contain `null` or `undefined`. They state that a list with an
  element that is nothing converts to nothing, unlike TypeScript, where the element is
  empty text, and that `String(x)` and `x.toString()` on a value that is nothing are
  nothing, unlike TypeScript, which gives the text `undefined` for the first and throws
  for the second.

## Scope

The work is in the user-code compiler's lowering: the conversion guard at every
implicit conversion of a value that is not a literal or a loop index, the call of a
TypeScript-authored conversion at every implicit conversion, the conversion of a list,
of a class that declares `toString()`, and of a union-typed or possibly undefined value
to a string, the nil literal and a value whose static type is `null` or `undefined`
standing as nothing at a string site and in `String(x)`, `String(x)` and `x.toString()`,
the concatenation of string `+` and `+=`, `+` on enum operands, the read through a
struct's dynamic field key that is nothing, and the check of a `??` whose left operand
TypeScript types as never nullish. The ambient
declarations for TypeScript authors declare `toString()` on a boolean, and the work adds
one lowering diagnostic, `ToStringSignatureMismatch`.
It asks nothing of a VM beyond the opcodes and host functions the VM contract requires
of every VM, `TYPE_CHECK` included.
A nothing test that makes a host call takes a call-site id, and one that makes none
takes none; where the test takes one, a TypeScript-authored action converting a value
that is not a literal compiles to different call-site ids for every later call, and an
action with no such conversion and no read through a dynamic field key compiles
unchanged. No conformance corpus program holds a compiled action, so none changes.
