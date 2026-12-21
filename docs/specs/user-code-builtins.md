---
title: user-code built-ins (the TypeScript built-ins a TypeScript-authored action can use)
status: Accepted
# Active status:   Draft -> Review -> Accepted -> Committed -> In-Progress -> Shipped
# Terminal status: Rejected | Withdrawn | Superseded (set superseded-by)
created: 2026-12-04
updated: 2026-12-04
---

# Spec: user-code built-ins

What the built-ins the ambient declarations offer a TypeScript author do in a
TypeScript-authored action: the globals, the constructors and their statics, and the
members of strings, numbers, booleans, lists, maps, and buffers. Its prerequisites are
`docs/specs/absent-values.md`, which defines nothing, makes not-a-number a falsy value,
and makes arithmetic on not-a-number nothing, and `docs/specs/user-code-conversions.md`,
which owns `String(x)`, `x.toString()` with no argument, and every conversion to a
string; this spec does not restate them.

## The rule

- A built-in the ambient declarations offer works with TypeScript's semantics, except
  where this spec states a departure for nothing or for a TypeScript exception.
- A built-in that is not supported is not declared, so TypeScript itself rejects it.
- No built-in compiles and then faults at run time, and none reports a diagnostic that
  misdescribes the author's situation, such as an undefined variable for a declared
  global.
- The declarations and the compiler agree member for member, and a test pins the
  agreement (see Enforcement and testing).

A declaration that TypeScript requires in order to type supported syntax stays declared
even where its direct use is not supported, and that direct use fails with its own
precise diagnostic: the global types `Object`, `Function`, `CallableFunction`,
`NewableFunction`, `IArguments`, and `RegExp`; `Symbol.iterator` and the iterator
interfaces, which type `for...of`; `Promise` and its `then` and `catch`, which type
`async` and `await`; and `TemplateStringsArray`.

## Built-ins this spec adds or fixes

Every other declared member works as TypeScript defines it. Results below are
TypeScript's except for these departures: a result that is nothing where TypeScript
throws, a list where TypeScript returns an iterator, and a compile error where
TypeScript gives NaN or throws. TypeScript does not define `Buffer`; its rows are this
spec's own.

| Member | Result | Edge cases that bind |
| --- | --- | --- |
| `NaN`, `Number.NaN` | not-a-number | -- |
| `Number.POSITIVE_INFINITY`, `Number.NEGATIVE_INFINITY` | `Infinity`, `-Infinity` | -- |
| `Number.MAX_VALUE`, `Number.MIN_VALUE` | the profile's largest finite and smallest positive number | Number profiles |
| `Number(x)`, `Number()` | a number kept; a boolean `1` or `0`; a string by TypeScript's string-to-number grammar; an enum member by its value, a string value parsed; a list by its conversion to a string, parsed; no argument `0`; a type with no conversion to a string (a struct, map, function, or buffer) fails to compile with `NoConversionToString`, where TypeScript gives NaN | `""` and `"  "` 0, `" 12 "` 12, `"12abc"` NaN, `"0x10"` 16, `"0b11"` 3, `"1e3"` 1000, `"-Infinity"` -Infinity, `"abc"` NaN, `true` 1, `[]` 0, `[7]` 7, `[1, 2]` NaN |
| `Boolean(x)`, `Boolean()` | the truthiness `docs/specs/absent-values.md` defines; no argument `false` | `""` false, `"0"` true, `0` and not-a-number false, `[]` true |
| `parseInt(s, radix?)` | the integer of the longest digit prefix after leading whitespace and a sign | `"12abc"` 12, `"ff", 16` 255, `"0x1f"` 31, `"0x1f", 16` 31, `""` NaN, `" -7"` -7, `"1e3"` 1, `"3.9"` 3; radix `0` or absent is 10 unless the text starts `0x`; a radix outside 2 to 36 is NaN |
| `parseFloat(s)` | the longest decimal-literal prefix after leading whitespace | `"1.5e3x"` 1500, `".5"` 0.5, `"-Infinityx"` -Infinity, `"0x10"` 0, `"abc"` NaN, `""` NaN |
| `isNaN(x)`, `isFinite(x)` | `isNaN` is `true` exactly for not-a-number and nothing; `isFinite` is `false` exactly for not-a-number, either infinity, and nothing | the argument is declared a number |
| `String.fromCharCode(...codes)` | one code unit per code, each code truncated and taken modulo 65536 | `65.9` "A", `65601` "A", no argument empty text |
| `String()` | empty text | -- |
| `n.toFixed(digits?)` | the held value with exactly `digits` fraction digits, default 0; of two nearest candidates the larger in magnitude | `(1.005).toFixed(2)` "1.00", `(2.5).toFixed(0)` "3", `(-2.5).toFixed(0)` "-3", `(1e21).toFixed(2)` "1e+21", NaN "NaN"; `digits` 0 to 100, outside is nothing at run time, and a literal outside fails to compile with a stable diagnostic of its own |
| `n.toString(radix)` | lowercase digits in radix 2 to 36; radix 10 as `String(n)` | `(255).toString(16)` "ff", `(-255).toString(2)` "-11111111", `(0.5).toString(2)` "0.1"; a radix outside 2 to 36 is nothing at run time, and a literal outside fails to compile with the same diagnostic as `toFixed` |
| `n.valueOf()`, `b.valueOf()` | the receiver | -- |
| `Math.max(...v)`, `Math.min(...v)` | any argument count, spread included | no argument `-Infinity` and `Infinity`; a not-a-number argument gives NaN |
| `for...of` over a string, `Array.from(s)` | each code unit as a one-character string | -- |
| `xs.length = k` | truncates, or extends with elements that are nothing | -- |
| `xs.push(...v)`, `xs.unshift(...v)` | any argument count; the new length | -- |
| `xs.concat(...items)` | a list item spreads its elements; any other item is one element | `xs.concat([4], 5)` |
| `xs.reverse()` | reverses the receiver in place and returns it | -- |
| `xs.slice(start?, end?)` | a negative index counts from the end; indexes clamp | `slice(-2)` the last two |
| `xs.sort(compare?)` | without `compare`, elements order by their conversion to a string, by code unit, elements that are nothing last; stable | `[10, 9, 1]` reads `1,10,9`; a `compare` result that is nothing or NaN counts as 0 |
| `xs.indexOf(v, from?)`, `xs.lastIndexOf(v, from?)`, `xs.includes(v, from?)` | `from` honored, a negative `from` counting from the end | `includes` finds not-a-number; `indexOf` does not |
| callbacks of `map`, `filter`, `forEach`, `every`, `some`, `find`, `findIndex`, `reduce` | the third parameter is the receiver list | -- |
| `xs.reduce(f)` on an empty list | nothing, where TypeScript throws | -- |
| `m.delete(k)` | `true` when the map holds the key before the call, else `false` | -- |
| `m.keys()`, `m.values()` | a list of the keys, a list of the values | -- |
| `String.prototype`, `Number.prototype`, `Boolean.prototype`, `Array.prototype` | not declared | -- |
| `Buffer.from(values)` | one byte per value, each value truncated and taken modulo 256 | `[65, 256, 257.9]` bytes 65, 0, 1; a list with an element that is nothing gives nothing |
| `Buffer.fromString(s)` | the UTF-8 encoding of the text | `"hi"` 2 bytes, `""` no bytes |
| `Buffer.fromHex(h)` | the bytes of an even-length hex text; any other text is nothing | `"0aff"` 2 bytes, `"zz"` and `"abc"` nothing |
| `b.get(i)` | the byte at index `i` | an index that is out of range, not an integer, or nothing gives nothing |

## Receivers and arguments that are nothing

In a TypeScript-authored action `undefined` and `null` denote nothing
(`docs/specs/absent-values.md`); these rules say what a built-in makes of a receiver or
an argument that is nothing, and each one that differs from TypeScript is a stated
departure.

- **Receiver.** A member call or property read whose receiver is nothing does not run
  and its result is nothing; a mutating member changes nothing. `sv.length`,
  `sv.trim()`, `vl.push(1)`, and `vl.map(f)` are nothing, and `for...of` over a list
  that is nothing runs no iteration. TypeScript throws.
- **Optional argument.** An argument that is nothing in an optional parameter acts as
  the omitted argument, as `undefined` does in TypeScript: `xs.join(sep)` with `sep`
  nothing reads `1,2`, and `xs.slice(start)` with `start` nothing is a copy. The delete
  count of `xs.splice(start, count)` follows this rule and removes to the end of the
  list, where a count of `undefined` removes nothing in TypeScript.
- **Required operand.** An argument that is nothing in a required parameter the built-in
  computes with -- a position, a count, a code, a search text, a text to parse, a `Math`
  argument -- makes the result nothing, and a mutating member changes nothing:
  `s.charAt(v)`, `s.concat(sv)`, `s.indexOf(sv)`, `Math.abs(v)`, `parseInt(sv)`, and
  `Buffer.from(vl)` are nothing, and so is `Buffer.from(values)` with an element that is
  nothing, since each element is a value it computes a byte from. TypeScript coerces
  `undefined` instead.
- **Predicate.** A predicate that asks about its argument answers; a built-in that
  computes with its argument gives nothing. The argument of a yes-or-no question is
  therefore not a required operand: `Boolean(x)` of nothing is `false`, its truthiness,
  and `isNaN(x)` is `true` and `isFinite(x)` is `false`, as in TypeScript, so a guard
  `if (isNaN(x))` catches a missing value.
- **Element.** An argument that is a value a list or map holds or is searched for --
  pushed, inserted, spliced, the value of a `set`, an initial `reduce` value, a searched
  element -- is carried as nothing, as any value is: `xs.push(v)` appends an element
  that is nothing, and `xs.includes(v)` is `true` exactly when the list holds an element
  that is nothing.
- **Map key.** A map holds no key that is nothing: for a key that is nothing, `m.get(k)`
  is nothing, `m.has(k)` and `m.delete(k)` are `false`, and `m.set(k, v)` leaves the
  map unchanged and returns it.
- **Conversions.** `Number(x)`, `parseInt`, and `parseFloat` of nothing are nothing, as
  every conversion of nothing is. The nil literal stands as nothing, so `Number(null)`
  is nothing where TypeScript gives `0`.
- **Callback result.** A callback result that is nothing is falsy for `filter`, `every`,
  `some`, `find`, and `findIndex`, as `undefined` is in TypeScript.

## Not-a-number

A failed parse is not-a-number, a value: `Number("abc")`, `parseInt("")`, and
`parseFloat("x")` are not-a-number, as in TypeScript. As `docs/specs/absent-values.md`
defines it, not-a-number is falsy, an arithmetic operator given it yields nothing, and a
comparison given it is `false`; `isNaN` is `true` for it and for nothing. The core
implicit conversion from a string to a number, which tile rules use and which gives 0
for text that does not parse, is a separate conversion and is not this spec's.

## Number profiles

The results hold on every number profile. A built-in computes TypeScript's result for
the number the profile holds and rounds a numeric result to the profile's precision.

- **Parsing** reads the decimal value of the text and rounds it once to the nearest
  number of the profile's precision.
- **Exact formatting.** `toFixed` and the integer digits of `toString(radix)` are the
  exact expansion of the held value, so the profiles agree wherever the held values
  agree. A literal can hold different values on different profiles: `(0.1).toFixed(20)`
  reads `0.10000000000000000555` on the f64 profile and `0.10000000149011611938` on the
  f32 profile, each the exact value held.
- **Shortest formatting.** The fraction digits of `toString(radix)` are the fewest that
  read back as the held value at the profile's precision, as `String(n)` is.
- **Limits.** `Number.MAX_VALUE` and `Number.MIN_VALUE` are the profile's own largest
  finite and smallest positive numbers.

## Enforcement and testing

- **Agreement test.** A test reads from the declaration source every member the
  ambient declarations offer and every parameter a call of a member can leave out,
  and requires each to have an entry in the member manifest. An entry holds uses
  that compile through the project harness. A use either runs and returns the value
  TypeScript computes for the same source (this spec's value where it states a
  departure), or, for a declaration The rule keeps for TypeScript's typing, is
  refused with its diagnostic. A use that does neither is recorded in the manifest
  with its right outcome, and the test fails when the use reaches that outcome
  until its entry says so. A declared member or parameter with no entry, and an
  entry naming one that is not declared, fail the test.
- **Compiler tests** pin every edge case in the table on the f64 and the f32 profile,
  each rule of Receivers and arguments that are nothing for a string, list, map, buffer,
  number, and boolean receiver, and every departure. They include `get`, `has`,
  `delete`, and `set` with a map key that is nothing; each `Buffer` member in the
  table; and `isNaN` and `isFinite` of nothing.
- **Diagnostic tests** match stable codes: `NoConversionToString` for `Number(x)` of a
  struct, and the out-of-range diagnostic for a literal `digits` of `toFixed` and a
  literal `radix` of `toString`.
- **No-fault sweep.** For every declared member, a use with a receiver that is nothing
  and with each argument nothing runs to completion.
- **User docs.** The docs for TypeScript authors list each departure: nothing where
  TypeScript throws or coerces `undefined`, `Number(null)`, the lists `m.keys()` and
  `m.values()`, and each compile error where TypeScript gives NaN or throws.

## Scope

The work is in the user-code compiler's lowering, in the ambient declarations, and in
the declaration file generated from them for authors' editors. It adds core host
functions for what bytecode cannot compute exactly: `String.fromCharCode`, `toFixed`,
`toString(radix)`, and the three parsers. `Number(s)`, `parseInt`, and `parseFloat` are
each computed by a core host function of its own, not by the core implicit
string-to-number conversion and not by a compiler-emitted helper. Each host function is
an addition to the core function ids, and every VM that runs compiled actions
implements it on every number profile it offers. Two core host functions the spec does
not add carry its `Buffer` semantics: the one behind `Buffer.fromHex` gives nothing for
text that is not an even-length hex text, and the one behind `Buffer.fromString` gives
the UTF-8 encoding of its text. Every VM that runs compiled actions implements both so.
The default ordering of `sort()` is computed by the compiler from existing string
operations and asks no new host function of a VM.
