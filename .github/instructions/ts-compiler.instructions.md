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
  between modules, or changing import order never changes whether a file
  compiles or what its declarations are. Module-level code runs in source order
  ("Module-Level Code"), as in TypeScript, so the order of statements and
  initializers decides their values. A shape TypeScript itself rejects (for
  example a use-before-declaration reference) fails with TypeScript's own
  error; matching tsc is the contract, not a loophole. Limit: declaration order
  can decide whether a type compiles when it ends but nests past a bound of
  "Type Registration Pipeline". It is refused when it is derived as a whole,
  and compiles when enough of it was derived before.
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

### Module-Level Code

The statements at the top level of a tile's own file run, in source order, in the one
generated function `<module-init>` (`generateModuleInitWithImports`): a variable's
initializer (but that of a `System` or a `StructType` binding, which is registered
elsewhere), the static fields of a class at the class's declaration
(`lowerStaticFieldInitializers`), and every other statement that is code
(`isModuleLevelCode`), lowered as in a function body. A later declaration therefore sees
what an earlier statement stored, and a statement below the tile's default export runs
too. The variables of each imported module, exported or not, and the static fields of its
classes are set before the file's own statements: module by module, in the order the
modules are initialized, and inside a module in its source order.

- The function runs once for each call site of the tile, when that call site's state is
  built: module-level code is per call site, as a module-level `let` is. TypeScript runs
  a module once for the program. A System is shared by the brain, so a statement that
  changes one runs against it once for each call site.
- A static field with no initializer starts as nothing, as in TypeScript. It computes as
  nothing does, as an instance field declared without an initializer: arithmetic and `+`
  of texts give nothing, a comparison with a number or a text is false (`!==` too), and
  it faults as the key of a `Map` or a record.
- A statement that a function body refuses is refused at module level with the same code
  (`try`, a comma expression, `void 0`, `typeof a;`, a label), also where it has no
  effect. `this` is refused with `ThisOutsideClassContext`, and `await` with TypeScript's
  own error. A call of an async host function as a statement starts it ("Async Host
  Calls"). A file has no
  `<module-init>` when it has no module-level code, and neither it nor a module it
  imports has a variable with an initializer, or a static field.
- `onPageEntered` runs after the function, and a System's `init` before it, by the start
  order of `docs/specs/contracts/vm-contract.md`.
- Limit: a statement at the top level of an IMPORTED module that is no declaration does
  not run. No diagnostic reports it. A program whose imported module changes one of its
  variables by such a statement reads the variable's initial value.
- Limit: a module reached only by an import TypeScript erases (`import type`,
  `import { type T }`, or `import { T }` where `T` is used as a type alone) is initialized
  all the same: the initializers of its variables run. No diagnostic reports it.
- Limit: `import "./h";`, with no names, in the tile's own file does not reach the module:
  none of it is compiled or initialized. No diagnostic reports it.
- Limit: a fault in the function stops the page from starting, and no rule of the page
  runs: a statement or an initializer that faults, that passes the start-up budget of
  instructions (a loop of 2,000 `push` calls does), or that calls an `async` function of
  the file which awaits a host function. TypeScript runs the last two. No diagnostic
  reports it.
- Limit: a read of a variable or a static field before its declaration ran gives
  nothing, where TypeScript throws. A private `const` with a fixed value ("Module-Level
  Names") that an exported function of its module reads gives its value there.
- Limit: these are dropped with no diagnostic: a destructuring declaration at module
  level that nothing reads, with its initializer (one that is read is refused with
  `UndefinedVariable`); a class `static { }` block; the body of a `namespace`; the
  static fields of a class declared inside a block (a use of the class is refused with
  `UndefinedVariable` or `NewExpressionUnknownClass`).
- Limit: a closure made at module level that reads a module-level variable, stored into
  a System and called from the System's `think`, faults: no call site's state is bound
  there.

### Module-Level Names

A module-level variable and a top-level function are found by their declaration, never by
their bare name: two files of a program can each declare a variable or a function of one
name, and each file's code uses its own.

- A variable's call-site slot is kept under its declaration, the first one of its symbol
  (`variableKey`), and a function's id under a key of its declaration
  (`moduleFunctionKey`). An identifier finds either through the checker's symbol, through
  an import under another name, a re-export and a shorthand property (`valueSymbolAt`,
  `moduleVariableSlot`, `functionDeclarationKey`).
- `lowerIdentifier` and `resolveVarTarget` look a module-level variable up by its
  declaration before they look a parameter, a local or a capture up by name. Where an
  identifier's symbol is a module-level variable, no local of that name is in scope at the
  place it is written.
- Every top-level variable declared by a name, and every top-level function, of every
  module the tile's imports reach is registered, exported or not. All of it is compiled,
  also what nothing reaches: a construct the compiler refuses in a private function refuses
  the tile, and so does a private variable's initializer.
- Two modules can each export a function or a variable of one name. Two that each export a
  class, an interface or a type alias of one name are refused with
  `DuplicateImportedSymbol`.
- The import of `export default n;` holds a copy of the value in TypeScript. For a `const`
  it is the variable; for a variable that can be stored to it is refused with
  `UndefinedVariable`. `export { n as default }` is the variable.
- A System runs with no call site, so no module-level variable is bound in its fiber. Its
  code uses a module-level `const` of a number, text, boolean or enum value by having the
  initializer lowered again at each read (`inlineConsts`, `lowerInlinedConstReference`,
  under the declared type of the `const`), and a `let` or any other `const` is refused with
  `SystemModuleReferenceNotCarryable`. Those consts are found by a walk from the Systems,
  each through the functions the System calls (`walkSystemBindingClosure`):
  `collectSystemModuleBindings` starts at the exported Systems of the imported modules, and
  `collectCoLocatedSystemConsts` at the Systems of the tile's own file.
- An exported function can run in a System's fiber too, called from a class method or a
  stored function that the walk from a System does not follow. So a `const` an imported
  module does not export (no `export` on its statement) and that an exported function of
  the module reads is also lowered at the read where its initializer is a FIXED VALUE
  (`isFixedValueExpression`: literals, operators on them, `?:`, a template literal, a cast,
  a member of an enum, and other such top-level consts), which gives the same value lowered
  at the read or set once. Any other `const` such a function reads, and every exported one,
  is a variable set once.
- Limit: a `const` lowered at the read is lowered again at every read, also inside the
  initializer of another such `const`. In a chain of them, each the sum of the one before
  with itself, each link doubles the instructions of a read: within a budget of 10,000
  instructions a chain of 12 links completes and one of 13 does not. The compile time grows
  the same way. No diagnostic reports it.
- Limit: code that runs in a System's fiber and reads a module-level variable from its slot
  faults: in `init`, when the brain starts, so the page does not run; in `think`, or in code
  it calls, in the think that reaches the read. No diagnostic reports it. The walk from a
  System follows functions, and not the methods of a class or a stored function. The fault
  is reached by:
  - a method of a class that reads a module-level variable, called from a System;
  - an exported function, called from such a method or from a stored function, that reads an
    exported `const` or a `const` that is no fixed value (a call, `Math.abs(-5)`,
    `-Infinity`, the `length` of a text);
  - an exported function, called in the same way, that reads a private `const` of a fixed
    value where the read does not lower it: inside a closure (`closureCtx` has no
    `inlineConsts`), as a shorthand property, in a function exported by a clause
    (`export { f }`; the walk starts at declarations with an `export` modifier), or where
    the initializer has a union type (`5 as 5 | 6`; `isPrimitiveValuedConst`).
- Limit: the initializer of a `const` that is no fixed value and that a System reads
  directly runs once when a call site starts and again at each read, in the System and in
  any top-level function that reads the same `const`: an effect in it happens each time,
  and a value it computes from state that changed is the new one. No diagnostic reports
  it.
- Limit: a class, an enum and a System that an imported module does not export are not
  registered: code of the module that uses one is refused (`NewExpressionUnknownClass`,
  `UndefinedVariable`; in a System's code, a class or an enum with
  `SystemModuleReferenceNotCarryable`). The static fields of such a class are never set, so
  an effect of their initializers does not happen, and no diagnostic reports that.
- Limit: `import * as h` gives no value: `h.n` and `h.f()` are refused with
  `UndefinedVariable`.
- Limit: a function with overload signatures is refused where TypeScript accepts it: with
  `FunctionHasNoBody` in the tile's file and where an imported module exports it, also where
  nothing uses it, and with `UndefinedVariable` at each use of one an imported module does
  not export. A private one of an imported module that nothing uses compiles.
- Limit: a file with no `import` and no `export` is not registered. A read that lowers the
  initializer of a `const` gives its value: a `const` of a fixed value read from an exported
  function of an imported module, or from a System's code. Any other use of a function or a
  variable of the file, from any file, is refused with `UndefinedVariable`.
- Limit: importing a file whose top level builds an argument (`const p = param(...)`), as
  another tile's file does, is refused.

### Async Host Calls

A call of an async host function is lowered by the place that takes its value, past any
`( )`, `!` or `as` around it (`emitAsyncHostCall`):

| The place | In an `async` function | In any other body |
| --- | --- | --- |
| one that drops the value | `HostCallDetached` and nothing as its value, with the warning `UnawaitedAsyncCall` | `HostCallDetached` and nothing as its value |
| the operand of `await` | `HostCallAsync` and `Await` | TypeScript's own error |
| any other | refused with `AsyncResultUsedWithoutAwait` | the same |

- These places drop the value (`isValueDropped`): a whole statement; the initializer and
  the incrementor of a `for`; the body of an arrow without braces whose contextual type
  returns `void`, as in `xs.forEach((x) => ctx.f(x))`; and the right operand of `&&`, `||`
  or `??`, and each branch of `?:`, where the value of that whole expression is dropped.
  The body of an arrow that is assigned (`h = () => ctx.f()`) counts only where the value
  of the assignment is dropped too.
  The left operand and the condition are uses.
- `onPageEntered`, `onPageExited` and the `init`, the `think` and the methods of a System
  never wait (`nonSuspendableContext`). Declared `async`, they refuse the `await` of an
  async host call with `AwaitInBodyThatCannotWait`, and a dropped one has no warning.
  A `convert` declared `async` is refused.
- An async host call leaves one value, as every expression does. `HostCallDetached` keeps
  no handle. `emit.ts` leaves out a nothing that is pushed and dropped at once, where
  neither node has a source span (`isDroppedNil`).
- `emitAsyncHostCall` emits the suspension of an `await` with the call it waits for. An
  `await` for which it emitted none is refused with `AwaitOnNonAsyncHostCall`
  (`servedAwait`).
- At the end of a `?.` chain (`a?.f()`), the call is started or awaited where the receiver
  is present. Where the receiver is nothing, the call and its arguments are skipped, and
  the value is nothing, of an `await` too. A `!` between two links, as in `a?.b!.f()`, is
  part of the chain, for a call of any kind.
- `.then()` and `.catch()` on the result are refused with `UnsupportedAsyncResultMethod`.
- Limit: an `async` helper function, closure or class method that awaits an async host
  function compiles, and faults at the `await` when a body that cannot wait calls it: an
  `onExecute` or `onSignal` that is not `async`, a page handler, a function of a System, a
  `convert` or module-level code. The warning `UnawaitedAsyncCall` in such a function
  advises that `await`. No diagnostic reports the fault.
- Limit: an arrow without braces that TypeScript types as returning `void` gives nothing
  when its body starts an async host call. Code that reads its result under another type
  reads nothing, where TypeScript has a promise: through a wider type (a `() => void`
  function passed where `() => unknown` is taken, or `h() as unknown`), or where the arrow
  reaches an assignment whose value is used through `? :`, `??`, `||` or `&&`
  (`const q = (h = c ? () => ctx.f() : () => ctx.g())`). No diagnostic reports it.
- Limit: a result that is stored, returned or passed on without `await` is refused, where
  TypeScript accepts it. The body of an arrow without braces returns it where the
  contextual type returns another type than `void`: `const g = () => ctx.f()`, and an
  actuator's `onExecute: (ctx) => ctx.f()`. `xs.map((x) => ctx.f(x))` is refused with
  `CannotDetermineMapResultListType`, because no list type holds a promise.

### Truthiness

Every place that tests a value gives TypeScript's truthiness, chosen by the static type of
the tested expression. The VM's own test (`JMP_IF_FALSE` and its reverse) counts an empty
list, map or buffer as falsy, and every member of an enum as truthy. TypeScript counts every
object as truthy, and a member by its value. `truthinessKindsOf` reads the registered type, a
nullable type and a union taken apart, and `emitJumpOnTruthiness` emits the test:

| The type admits | The test |
| --- | --- |
| no list, map or buffer, and no enum with a member whose value is `0`, not-a-number or `""` | the VM's own test |
| a list, a map or a buffer, and nothing else but `undefined` | a test for nil, and the reverse jump |
| any other mix | a test for each kind of list, map and buffer it admits, which are truthy, and for each such member, which is falsy; then the VM's own test |
| a value of any kind, because the registry does not describe the type (`unknown`, `{}`, `object`, a type parameter without a constraint, a promise) | a test for a list, a map and a buffer; a member of any enum is converted to its value; then the VM's own test |

- The sites, all on that one emitter: the condition of `if`, `while`, `do`, `for` and `?:`;
  the left operand of `&&` and `||`; the target of `&&=` and `||=`; the result of the
  callback of `filter`, `some`, `every`, `find` and `findIndex`, by the callback's return
  type; and `!`, which as a value of a list, a map or a buffer is the test for nil alone. A
  new site that tests a value of user code uses the emitter, never a jump of its own. `??`,
  `??=` and `?.` test for nil.
- `lowerConditionJump` turns the jump around for each `!` in front of a condition, so
  `if (!x)` emits the test of `if (x)` with the reverse jump.
- `&&` and `||` give the operand that decides, as it is, but for a member of an enum
  (below).
- A `not` overload a host registers for a type of its own is the operator `!` on a value of
  that type (`hostNotOverload`), also in front of a condition. A boolean and a type
  `T | undefined` do not go to an overload.
- `!` on a promise, or on a union with one, is refused with `NotOnPromise`.
- A host object whose type's existence hook reports it gone is falsy under every type,
  because the VM's own test decides for every struct.
- TypeScript takes a member of an enum for a value of type `number` or `string`. An operand
  of `&&`, `||`, `??` or `?:`, or the right side of `&&=`, `||=` or `??=`, that is a member
  is converted to its number or its text (`enumResultConversion`) where the type of the
  whole expression, or of the assignment's target, names a number or a text and no enum. An
  operand can admit several enums: their members are converted by the one function they
  share, or else by core's conversion of any member to its value.
- The member stays a member where the type of the whole names the enum, as in `e1 || e2`,
  and where the place of the whole expects an enum (its contextual type, `admitsEnum`).
  TypeScript also lets a number stand for a numeric enum, so `[n || E.O]` under `E[]` has a
  `number` in a place of type `E`, and the list holds the member.
- A member stored into a place that names a number or a text, and none of the enums the
  stored value's type admits, is converted to its number or its text
  (`storedEnumConversion`). A site that stores a value of user code lowers it with
  `lowerStoredValue`, never with `lowerExpression` alone; a store that is an expression
  converts its stored copy itself. The sites:
  - each element of a list literal; the argument of `push` and `unshift`; each item of
    `splice`; an argument of `concat` that is no list, and each element of a list literal
    given to it;
  - a store to an element of a list or to an entry of a map or a record; the value of `set`
    and of each entry of `new Map([...])`;
  - a property of an object literal, shorthand included, as a struct and as a record; a store
    to a field (`o.v = e`, `o["v"] = e`, `o[key] = e`), also through a setter, of an instance
    or a static one (`emitStaticSetterCall`), and through `this`; the initializer of an
    instance field of a class; the default of a pattern.
- The place is the type TypeScript expects of the stored expression (its contextual type).
  One that names an enum the value's type admits keeps the member: `E[]`, and `string | E`
  for an enum `E` of numbers. An enum, or a member of one, in the place does not count as a
  number or a text, and another enum there changes nothing: a member of `E` is converted
  under `number | S`, with an enum `S` of texts, and under `number | S.A`. TypeScript takes
  `number | E` for `number`, so the member is converted there. A place that names no number
  or text keeps the member too (a type parameter), and so does one that names an enum the
  registry does not hold. An element of a list literal with no contextual type (`[k, e]`)
  goes by the element type the list is registered with. The emitted code tests the value, so
  one that is no member, nothing included, is stored as it is.
- Where a store is an expression, only the stored copy is converted: in `r = (o.v = e)` and
  `r = (xs[0] = e)`, `r` is the member, as its TypeScript type says.
- The stored number or text taken back as the enum gives TypeScript's results: a search of
  the list for the member (`xs.includes(e)`, `xs.indexOf(e)`), a cast of the stored value to
  the enum (`xs[0] as E`), a store of it into a list, a map or a field of the enum
  (`const es: E[] = [xs[0]]`), and its use as a key of an object keyed by the enum
  (`r[xs[0] as E]` is the entry `r[e]`; "Struct Fields Resolve on the Value"). Core's `==`
  and `!=` of an enum and its conversions of a member take a number or a text for the member
  it is the value of. A declaration, an assignment to a variable, an argument and a `return`
  typed as the enum refuse a number that has no cast, with `NoConversionToTargetType`.
- These are no such sites: a key (of a `Map`, a record or a struct); a compound store, which
  is refused with a member on the right; a spread (`[...es]`, `{ ...o }`); and the argument
  of any other built-in. A store to a static field and an annotated declaration convert by
  `lowerExpressionWithExpectedType`.
- A value whose type admits an enum beside other types is converted where a type is
  expected of it and it is a member (`enumMembersConversion`). Any other value stays as it
  is. Such a type is that of `e || 1`, which TypeScript types as the literal with the
  members of the enum the result can be; that of an enum beside `undefined` alone, as under
  `number | undefined`; and one of several enums and nothing else (`c ? e : f` under
  `number`). The sites are those of `lowerExpressionWithExpectedType`: an annotated
  declaration, an assignment to a variable, an argument of a function, a method or a
  constructor of user code, a `return`, the default of a parameter, the initializer of a
  static field and a store to one. Where the expected type is the value's own type, as
  `E | string` is for `e || "x"`, or is `unknown`, the member stays a member. Under any
  other type it is converted where all three of these hold, and the value is refused with
  `NoConversionToTargetType` where one does not:
  - the expected type admits none of the enums of the value's type;
  - every other type of the value, `undefined` aside, stands under the expected type as it
    is;
  - each of the enums converts to a number or a text the expected type admits.

  The conversion is 4 instructions in the program, and 4 in a run on a member or 3 on any
  other value.
- A member is computed with as its number or its text, by a test of the value as at a store.
  A type has a VIEW (`enumOperandView`) where it admits one or more enums whose members all
  have numbers, and beside them at most `number`: the view is `number`. In the same way the
  view is `string` for enums of texts and `string`. Any other type has none: one that also
  admits nothing, a boolean, a struct or a value of the other kind. The conversion takes a
  member of any enum, whatever enum the static type names. At a binary operator and in a
  template literal (`emitMemberForView`) it gives the text of the member's value where the
  view is `string`, and the member's own value where the view is `number`. Under unary `-`,
  `~` and `typeof` it gives the own value (`emitMemberToOwnValue`). The sites:
  - A binary operator, and the equality a `switch` makes with each case
    (`emitBinaryOperatorForTypes`): where no overload takes the operands, also with one of
    them converted, a member in each operand that has a view is converted and the operator is
    that of the viewed types. So `(e || 1) + 1`, `(c ? e : f) > 2` and `e1 < e2` compute as in
    TypeScript.
  - Unary `-` and `~`: a member is converted where the type of the operand admits an enum,
    with or without a view.
  - A part of a template literal whose type has a view and is no enum alone: a member is
    converted, and the number or text is then written as one of its type is.
  - `typeof x === "number"` and `typeof x === "string"`, also with `!==`, `==`, `!=` and the
    literal on the left: a member is converted before the test where the static type of `x`
    admits an enum, beside whatever else.
- A cast converts a member where it takes a value of an enum to a number or to a text
  (`castMemberView`): the type of the operand admits an enum, and the type of the cast names
  no enum and exactly one of a number and a text. Under a number the member becomes its own
  value, and under a text the text of its value (`emitMemberForView`), by a test of the value,
  so a value that is no member stays as it is. The operand is any expression: a field
  (`o.m as number`), a call, an element, a member by its name, a `?:`, a value of an enum with
  a literal (`(e || 1) as number`), a field of a host. So `(o.m as number) + 1`,
  `Math.floor(f() as number)`, `xs[es[0] as number]` and `(o.s as string).length` compute as
  in TypeScript, and a declaration, an argument, a `return` and a store hold the number or the
  text.
  - A cast converts nothing where its type names an enum (`e as E`, `e as E.O`,
    `E.O as const`, and `e as E | string` for an enum `E` of numbers), both a number and a
    text (`e as number | string`), or neither (`e as unknown`), and where the type of its
    operand admits no enum. TypeScript takes `E | number` for `number`, for an enum `E` of
    numbers, so a cast to it converts.
  - The cast of a variable or a parameter typed as the enum keeps the enum's type for the code
    that computes with it (`resolveDeclaredEnumTypeId` reads the declared type through the
    cast). An operator on it converts a second time, which changes no value.
  - The cast taken back as the enum (`(e as number) as E`) is the number or the text under the
    enum's type, with the results the bullet on a stored number or text states (above).
  - The conversion is 4 instructions in the program, and 4 in a run on a member or 3 on any
    other value.
- The conversion at an operand is 4 instructions in the program, and 4 in a run on a member or
  3 on any other value. The left operand of a binary operator takes 2 more, in the program and
  in a run. A `switch` on a value that is converted converts it again for each case it
  compares: 6 in the program for each case, and 6 or 5 in a run for each case up to the one
  taken. A case that is a member is converted there too, for 4 more. A `switch` on an enum
  alone with cases that are members converts nothing. A loop of several hundred such
  operations spends a run's instruction budget sooner than the same loop on a number.
- The cost of a test, in instructions beyond the VM's own jump:

  | The type | In the program | Run |
  | --- | --- | --- |
  | a list | 1 | 1 |
  | an enum with one falsy member | 7 | 5 |
  | `number \| number[]` | 6 | 4 |
  | `unknown` | 16 | 4 on a list, 7 on a map, 10 on a buffer, 13 on another value, 14 on a member |

  On the last three, a value the VM's own test decides runs 1 fewer where that test takes the
  jump: a falsy value in `if`, a truthy one in `||`. Each further falsy member of an enum
  adds 4 to the program, and 4 to a run that tests for it: the members are tested in order,
  up to the one the value is. `!` as a value is 1 instruction on a list, a map or a buffer.
  On any other type without a `not` overload it is the test and its jump, 3 more in the
  program, and 2 more in a run on a truthy value or 1 on a falsy one.
- The conversion at a store, where the place asks for one, is 4 instructions in the program,
  and 4 in a run on a member or 3 on a value that is no member. Any other store has none. A
  loop of several hundred such stores spends a run's instruction budget sooner than the same
  loop on a number.
- A loop of several hundred tests of a list, of an enum with a falsy member or of `unknown`
  spends a run's instruction budget sooner than the same loop on a boolean.
- Limit: a call of an `async` function of user code that is not awaited gives the function's
  value. `!` on it is refused, and a test of a parameter typed `Promise<T> | undefined` that
  is given it reads the function's own value. Held under `unknown`, a type parameter or an
  intersection, `!` on it compiles and tests that value too. No diagnostic reports the test.
- Limit: `if (s)`, on a host type with a `not` overload, does not call the overload: it
  tests whether the value is there. No diagnostic reports it.
- Limit: `!` calls no overload, and tests the truthiness, on a union of two host types that
  each have a `not` overload of their own, and on a type parameter constrained to
  `Flag | undefined` after a test for `undefined`. No diagnostic reports it.
- Limit: a value that is no list can stand under a type that admits only lists, maps or
  buffers. TypeScript takes an index read for present, so it types `rows[3] || 0`,
  `rows[3] ?? false` and `rec.k || ""` as the list alone. The test there is the test for nil,
  so the `0`, the `false` or the `""` is truthy, where TypeScript has it falsy. No diagnostic
  reports it.
- Limit: a list or a map held under an interface of user code
  (`interface HasLen { length: number }`), through a type parameter, an optional field or an
  element of a list, is tested as a struct is, by the VM's own test. An empty one is falsy
  there, where TypeScript has it truthy. No diagnostic reports it.
- Limit: a member of an enum stays a member under `number` or `string` by these ways: a type
  parameter (`T extends number`) given one; a list or a `Map` of the enum held as one of
  numbers; a function that gives the enum held as one that gives a number; an object literal
  in a variable of its own type, held under an interface with a `number` field; a spread of a
  list or an object of the enum (`const xs: number[] = [...es]`); a list of the enum given to
  `concat` of a list of numbers (`ks.concat(es)`); a rest argument (`sum(e, e)` with
  `...ns: number[]`); a store under a key of two names whose fields are a number and the enum
  (`o[key] = e`); and the result of `reduce<number>` and `map<number>`. Arithmetic, text `+`,
  unary `-` and `~` on it give nothing, a comparison with a number or a text is false, a
  `switch` finds no case of its value, `typeof` of it is not `"number"` or `"string"`, a
  template literal of it does not have its value, and `!` and every test take it for truthy
  whatever its value is. A member in a value of an enum with a literal (`sum(e || 1)`) stays
  one by each of these ways. A cast of a member held in one of these ways to `number` or
  `string` converts nothing, because the type of its operand admits no enum: with `t` of a
  type parameter `T extends number`, `(t as number) + 1` gives nothing. No diagnostic reports
  it.
- Limit: `typeof` of a member held under a type that admits no enum, such as `unknown` or a
  type parameter without a constraint, is not `"number"` or `"string"`. A `typeof` can narrow
  a type to such a one: with a member of an enum of texts under `string | E`, by the ways
  above, `typeof y === "number" ? 1 : typeof y === "string" ? 2 : 3` gives 3, where TypeScript
  gives 2, because the first test leaves `y` typed `string` and the second converts nothing.
  No diagnostic reports it.
- Limit: a value whose type admits two enums, stored where the place names one of them and a
  number or a text, keeps a member of the other enum too: with `x` of type `E | S`, a member
  of `E` in a list of `number | S` stays a member. The ways above bring one there as well
  (`const ys: (number | S)[] = [...es]`). `typeof` of it is that of its value, and the branch
  it chooses computes with the member under `number` or `string`: after
  `typeof y === "number"`, arithmetic and unary `-` give nothing, and after
  `typeof y === "string"`, with a member of an enum of texts under `string | E`, text `+`
  gives nothing. A comparison is false and a template literal does not have its value in
  both. So `if (typeof y === "number") return y > 2 ? 1 : 0; return 1;` gives 0 for a member
  whose value is 3, where TypeScript gives 1. No diagnostic reports it.
- Limit: a value whose type admits two enums, given where the expected type names one of
  them and a text or a number (`c ? e : (s || "x")` under `E | string`), is refused with
  `NoConversionToTargetType`, where TypeScript accepts it.
- Limit: a value whose type admits an enum beside other types, given where the expected type
  is wider than its own and names the enum, is refused with `NoConversionToTargetType`,
  where TypeScript accepts it: `e || "x"` under `E | string | undefined` or
  `E | string | boolean`, and a value of type `E | undefined` under
  `E | string | undefined`.
- Limit: a value of an enum of numbers alone, given where `number | string` is expected
  (`const h: number | string = e`), is refused with `NoConversionToTargetType`, where
  TypeScript accepts it. A value of an enum of texts is converted there, and so is
  `e || 1`.
- Limit: a member of another enum can stand under an enum's type, by the ways a member stays
  a member under `number` or `string` (above): in `const xs: E[] = [wide(f)]`, with
  `wide<T extends number>(v: T): number`, and for an enum of texts where a list of it is
  written through a list of texts (`const ps: string[] = ts; ps[0] = wide(s)`, with a `wide`
  over `string`). An operator, a template literal and `typeof` compute with its own value.
  `||`, `&&` and every test compare it with the falsy members of the static enum alone, so a
  member of the other enum whose value is `0` or `""` is taken for truthy: `xs[0] || 1` gives
  its number 0, where TypeScript gives 1, and an operator computes with it, so
  `(xs[0] || 1) + 1` gives 1, where TypeScript gives 2. No diagnostic reports it.
- Limit: TypeScript takes an index read for present, so it types `es[0] ?? x`, with a list
  `es` of an enum, as the enum alone where `x` is a literal or a member of another enum. Past
  the end of the list the value is `x` under the enum's type. No diagnostic reports what
  follows:
  - Under an enum of numbers, with `q` a text (`es[0] ?? "b"`), a member of an enum of texts
    (`es[0] ?? s`) or a boolean (`es[0] ?? true`): unary `-` and `~` of `q`, and arithmetic on
    `q || 5`, give nothing; `q < e`, the other orders with a member, and `(q || 5) === 5` are
    false, and so is `(q || 5) !== 5`. TypeScript computes with the value, reading the text
    `"5"` or `true` as a number, and joins a text and a number under `+`. A template literal
    of `q || 5` has the value. A cast of such a `q` to `number` changes no text and gives the
    text of a member of an enum of texts, so `((q as number) || 5) + 1` gives nothing.
  - A conversion of such a `q` to a number faults, where TypeScript goes on with the value:
    `const h: number = q`, `q + 1`, and `q < 9` with a literal.
  - Under an enum of texts, with `t` a member of an enum of numbers (`ss[0] ?? e`): text `+`,
    a template literal, and `===`, `!==` and a `switch` of `t || "d"` compute with the text of
    its number, as TypeScript's template literal does, and its `+` with a text. Four results
    differ:
    - The member equals the text that spells its number: for a member whose value is 3,
      `(t || "3") === "3"` is true, `(t || "3") !== "3"` is false and a `switch` takes
      `case "3"`, where TypeScript has the 3 and the text unequal.
    - `+` of two such members joins the texts of their numbers, where TypeScript adds the
      numbers: `t + t` gives `"33"` for a value of 3, where TypeScript gives 6. The same holds
      for members held under two enums of texts, and for `(t || "d") + (t || "d")`.
    - `||` takes a member whose value is 0 for truthy (the limit above): `(t || "d") + "!"`
      gives `"0!"`, where TypeScript gives `"d!"`, a template literal and `===` see the text
      `"0"` too, and a `switch` does not take `case "d"`.
    - A cast `t as string` is the text of its number: `typeof (t as string)` is `"string"`,
      `["3"].includes(t as string)` finds it for a value of 3, and `(t as string).length` is
      1, where TypeScript has the number.
  - Under an enum of texts, with `t` a number (`ss[0] ?? 5`) or a boolean (`ss[0] ?? true`):
    text `+` of `t` with a member, and text `+` and a template literal of `t || "d"`, give
    nothing, and `(t || "d") !== "d"` is false. Text `+` with a literal and a template literal
    of a number `t` alone have its value. With `t` the number 0, `t || "d"` is `"d"`, as in
    TypeScript.
  - `q !== E.O`, with a member of the enum, is false where `q` is a member of an enum of the
    other kind or a boolean, and right where it is a text or a number. A template literal of
    a boolean under either enum alone, and text `+` with one under an enum of texts, fault.
- Limit: these uses of a member, or of a value of an enum with a literal, are refused where
  TypeScript accepts them:
  - a compound assignment (`n += e`, `n += e || 1`, `w += s || "d"`), with
    `NoOperatorOverload`;
  - a value whose type admits an enum and has no view, as an enum of numbers with one of texts
    (`c ? e : s`), with a text (`c ? e : "x"`), with a boolean or with `undefined`: an
    equality with a literal, a `switch` with a case that is a literal, and text `+`, with
    `NoOperatorOverload`, and a template literal with `NoConversionToString`. An equality with
    a member and a `switch` with cases that are members are refused in the same way, but for
    an enum with `undefined` alone: with `eu: E | undefined`, `eu === E.O` and
    `switch (eu) { case E.O: ... }` compile. After a `typeof` that leaves one kind, the value
    computes;
  - text `+` of a text and a number, where one is a member of an enum of texts (`s + 1`,
    `s + e`) or is in a value of an enum with a literal (`(s || "d") + 1`, `"v" + (e || 1)`),
    with `AmbiguousImplicitBinaryConversion`, as with any text and number. A text with a
    member of an enum of numbers alone (`"v" + e`) compiles;
  - an order (`<`, `<=`, `>`, `>=`) of two members of an enum of texts, with
    `NoOperatorOverload`, as of any two texts;
  - a value of an enum with a literal as a key of an object with declared fields
    (`o[s || "d"]`), with `NoConversionToString`;
  - a method of a number or a text on such a value (`(e || 1).toString()`), with
    `BuiltinMethodCallNotSupported`; its `length`, with `BuiltinMemberReadNotSupported`; and
    a search of a list of numbers or texts for it (`xs.includes(e || 1)`), with
    `CannotResolveOperatorForArrayMethod`;
  - unary `+`, with `UnsupportedPrefixOperator`, as on any value.
- Limit: unary `-` and `~` of a value that is no number and no member with a number give
  nothing: `-(c ? e : s)`, `-(c ? e : "x")` and `-(c ? e : false)` give the number of `e` with
  the sign turned where `c` is true, and nothing where it is false. TypeScript gives
  not-a-number for `"x"`, -5 for `"5"` and 0 for `false`. No diagnostic reports it.
- Limit: a member given to a built-in that is no site of a store stays a member there:
  `Math.floor` and `Math.max` of it give not-a-number, and the `indexOf` of a text does not
  find its text, also where it is in a value of an enum with a literal
  (`Math.floor(e || 1)`). As a key of a `Map`, also of one keyed by the enum, it faults,
  where the stored number or text of the member works as the key: after
  `m.set(xs[0] as E, 5)`, `m.get(xs[0] as E)` gives 5 and `m.get(E.O)` faults. No diagnostic
  reports it.
- Limit: a number or a text stored into a host's enum field, or given to a host function under
  an enum type (`args.m!.mode = xs[0] as HX`), reaches the host as it is, and a host that
  takes only a member rejects it. It gets there with no cast where a list of the enum is
  written through a list of texts (`const ps: string[] = es; ps[0] = HX.b`, then
  `args.m!.mode = es[0]`). A member that a cast or a store converted gets there cast back to
  the enum: `args.m!.mode = (x as string) as HX`, and `args.m!.mode = W.held as HX` after a
  store of the member through a setter of type `string`, of an instance or a static one, into
  `W.held`. In the same way a tile whose result is of the enum's type and that returns
  `(x as string) as HX` gives the brain the text. No diagnostic reports it.
- Limit: where a whole `||` or `??` has no contextual type of its own, that of its right
  operand is the type of the left one. With an enum on the left, an operator on the right
  keeps its member, and the outer operator sees a `number`. With `e` of value 0 and `n` 0,
  `(e || (n || E.O)) + 1` gives nothing, where TypeScript gives 2. `e || n || E.O` without
  the parentheses, and the same expression under a declared `number`, are converted. No
  diagnostic reports it.
- Limit: a member kept for a place that expects the enum is a member also where the same
  expression is used as a number: the value of an assignment expression
  (`const r = (q[0] = n || E.O)`, `const r = (q ||= n || E.O)`), and a default in a list
  pattern over a list of the enum (`const [r = n || E.O] = es`). No diagnostic reports it.
- Limit: a cast keeps the member where its type names both a number and a text
  (`o.m as number | string`) or neither, as `unknown`, `{}`, a type parameter that is not
  constrained to the enum and an intersection with a number
  (`number & { readonly brand?: 1 }`). `typeof` of it is not `"number"` or `"string"`. A
  further cast to one kind converts nothing, because the type of its operand names no enum:
  `((o.s as number | string) as string) + "!"` gives nothing, where TypeScript gives the text.
  With a variable typed as the enum in place of `o.s`, the second cast converts. A key and the
  separator of a `join` take the member's text all the same. No diagnostic reports it.
- Limit: a number put where an enum is declared stays a number. It gets there in a list, a
  field or a map, also as a member an operator or a call has turned into a number
  (`[id<number>(n || E.O)]` under `E[]`), where TypeScript infers the number type of a
  generic step (`[id(n || E.O)]` under `E[]`, the callback of a `map` whose result is held
  as `E[]`), as the argument of a type parameter constrained to the enum, and by `||=`,
  `&&=` or `??=` of a number on a variable of the enum type. `===`, `!==` and its conversion
  to a text take it for the member it is the value of. No diagnostic reports it.
- Limit: TypeScript can drop the left operand of `x && y` from the type, as for an `x` of
  type `{}` or of a type parameter. A falsy member of an enum, or a `0`, that the `&&` keeps
  is then tested as the type of `y` says: the member is truthy where `y` is a boolean, and
  the `0` where `y` is a list. No diagnostic reports it.
- A cast can put a value of another kind under `boolean`, such as the count a modifier's slot
  holds: `(args.red as number | boolean | undefined) as boolean`. `!` and every test go by
  the count's value. Core's comparisons of booleans give false for an operand that is no
  boolean, so `x === true`, `x !== true` and `x !== false` are all false, where TypeScript
  gives true for the last two, and a tile that returns `x` gives the number. "Assertions Are
  Trusted" covers it.

### The Type of `args`

The ambient declaration (`ambient.ts`) derives the type of `args` from the config's
declared `args: [...]`: each builder carries the properties it declares as a type.
`onExecute` and `onSignal` are properties of function type, so TypeScript checks the
annotation of every parameter of them strictly. An annotation of `args` that is narrower
than the derived type is a TypeScript error, and so are one of `ctx` that is narrower
than `Context` and one of a shaper's `signal` that is narrower than its input type.

- Every property is `T | undefined`, because every slot can arrive as nothing, and an
  annotation has to admit `undefined` for each. A modifier's `T` is `number`.
- The lowering binds `args.<name>` to its slot by name (`argPropertyName`) and reads no
  type. A test pins that the declaration gives the same names.
- A string as a param's `type` is accepted when the declaration's type map lists the name
  (`isListedInTypeMap`), or when it is `any`, whose slot is `unknown`. Any other string is
  refused with `ParameterUnresolvedType` (`SharedParameterUnresolvedType` for a shared
  `parameter.` id) at the place of the string, by `checkParamsTypedByString`, when the
  config is read: before the lowering, and also in a file with TypeScript errors.
- A string always names the host's type, also where the file declares the name itself. A
  param names an enum or a `StructType` of a project by its binding; an interface or a
  class cannot type a param.
- Limit: a use of `args` as a whole value (`const a = args`, `const { x } = args`,
  `f(args)`, a spread) is refused with `UnsupportedPropertyAccess`, and a pattern in place
  of the `args` parameter with `DestructuringInOnExecuteNotSupported`, where TypeScript
  accepts both.
- Limit: `Shaper<I, O>` with its type arguments written by hand does not infer its argument
  list, so a declared argument is a TypeScript error.
- Limit: where an enum is merged with a namespace, the namespace's exported values count as
  members in the slot's type.
- Type arguments written by hand on a builder (`param<"n" | "m", "string">(...)`) are
  refused with `ArgSpecTypeArguments`: they can give `args` a property no slot has, or
  another type than the slot's value.

### Constructs Outside the Subset

The compiler chooses code by a value's static type, so it refuses the constructs with
which an author can make that type say anything. It also refuses the spelling `<T>x` of a
cast: `x as T` is the one spelling. Each has its own code:

- `AnyNotSupported`: the type `any`, wherever it is written.
- `UncheckedCastNotSupported`: a cast TypeScript cannot check, whose operand is of type
  `unknown` or `any`, or whose target is `never`. `x as unknown as T` is one. A cast
  written `<T>x` that is one has this code. A cast to `any` has `AnyNotSupported` alone.
- `AngleBracketCastNotSupported`: any other cast written `<T>x`, `<const>x` included.
- `DeclareNotSupported`: `declare` on a variable, a function, a class, an enum or a
  namespace, and a `declare module` or `declare global` block. In a declaration file these
  are refused without the word `declare` too.
- `SilencingCommentNotSupported`: a comment that silences TypeScript, whether or not it
  hides anything. `// @ts-ignore` and `// @ts-expect-error` hide what TypeScript reports
  for the line after them, and `// @ts-nocheck` keeps it from checking the file.
- `ArgSpecTypeArguments`: type arguments on an argument builder ("The Type of `args`").

These stay legal:

- a variable named `any`, and the string `"any"` as a param's `type`, whose slot is
  `unknown`;
- a cast to `unknown`, whose value is then narrowed; a cast TypeScript checks, also where
  it is false, as `v as number` on a `number | string`; `as const`; a cast of a `never`;
- `declare` on a type alias, on an interface and on a field of a class;
- `// @ts-check`, and a comment TypeScript does not read as one of the three:
  `// see @ts-ignore`, `// @TS-IGNORE`, `/* @ts-nocheck */`, a `// @ts-nocheck` after the
  first statement or before a `// @ts-check` at the top of the file.

`checkSubset` (`subset.ts`) finds all but the last code in one walk of each file of the
program, before any entry is extracted or lowered. A file that holds one is a failed
file, as a file with a TypeScript error is: it compiles no program, and an entry that
reaches it gets `ImportedFileHasErrors` unless it is a failed file itself. The validator
and the lowering do not run on a failed file, so their diagnostics for it show once it is
corrected. The ambient declaration files, the host's and those a mounted library lists as
`ambient`, are not walked. A declaration file of the project is, so it can hold types only.
TypeScript checks it as it checks every file of the project (`checkerOptions` in
`project.ts`), and an error in it makes it a failed file. A declaration file of a mounted
library that the library does not list as `ambient` is checked the same way.

The `tsconfig.json` the compiler generates for the editor (`TSCONFIG_CONTENT` in
`workspace-compiler.ts`) keeps `skipLibCheck` on, and the compiler's own program has it
off. The two settings are separate on purpose. The ambient declarations restate parts of
TypeScript's own lib. The compiler's program holds in-memory files only, so that lib is
never in it. In the editor it can be, as through a package of Node's types, and a checked
declaration file is then reported as duplicating it.

The silencing comments are the ones TypeScript's parser lists for the file:
`commentDirectives` holds each `@ts-ignore` and `@ts-expect-error`, and `checkJsDirective`
the `@ts-nocheck` or `@ts-check` that decides for the file. Both fields are outside its
public declarations. `subset.spec.ts` holds the forms of such a comment and asserts that
none lets a line TypeScript refuses compile, so a TypeScript version that lists them
otherwise fails it.

An entry reaches a file, at any depth (`collectFailedImports` in `project.ts`):

- by an `import` statement, `import type x = require("./helper")` included, or an
  `export ... from` statement;
- by a type written `import("./helper").A`, or a call `import("./helper")`;
- by a `/// <reference path="./helper.d.ts" />` line;
- because every file of the project sees its declarations: a file with no top-level
  `import` or `export` statement, which is no module, and a module with a `declare global`
  block, a `declare module "..."` block or `export as namespace`. Every entry reaches such
  a file and each file it names.

A module's `.ts` file is taken before its `.d.ts` file, by TypeScript and by the compiler
alike (`moduleCandidatePaths` in `virtual-host.ts`).

The declarations the compiler builds (`ambient.ts`), the built-in ones and those of a
host's types, write no `any`, and a test holds it. Write `unknown` for a parameter that
takes a value of any kind, `string | number | symbol` for a key, and
`(...args: never) => unknown` for the constraint of a function type. An `any` in any place
is in an author's reach: `Parameters<typeof f>[0]` reads the type of a parameter, and
`T extends ReturnType<infer U> ? U : never` that of a constraint.

- Limit: because the ambient declaration files are not walked, the host's or a mounted
  library's can declare a value of type `any`, which is assignable to every type but
  `never` with no cast. No diagnostic reports it. A TypeScript error in an ambient
  declaration file is reported by nothing either: with `type T = Missing;` in one, `T` is
  assignable to and from every type but `never`.
- Limit: a declaration file of the project is in the program only when a file names it.
  One that no file names is not walked and reports nothing.
- Limit: a generator function with a declared iterator return type, as
  `function* g(): IterableIterator<number> { yield 1; }`, reports TypeScript's error on the
  missing return value in place of `GeneratorsNotSupported`, because the validator does not
  run on a file with a TypeScript error.

### Assertions Are Trusted

TypeScript checks the form of an assertion and not its truth: a cast it accepts (`v as
number` on a `number | string`, `i as K` on an interface, `k as "a"`, also through a union
of both types, `(x as X | T) as T`), a type predicate, an assertion function, `x!` and
`let x!: T`. The compiler takes each at its word. The code it chooses is the code for the
asserted type, and an assertion emits no test of whether it is true. A cast of a value of
an enum to a number or a text converts a member ("Truthiness").

- Where the assertion is true, the program behaves as TypeScript's does, but for the
  limits this file states, such as the one on a member cast to a type that names both a
  number and a text.
- Where it is false, the program computes with a value of another kind than the code was
  chosen for, and what an operation gives is whatever that code gives for such a value:
  most often nothing or a fault, and in places another value. What the program computes
  from it follows: a comparison is false, a text can hold `undefined`. It is not
  TypeScript's value, the compiler does not try to make it so, and no diagnostic reports
  it. This is a stated departure, and the register of known differences holds its rows
  as departures.
- A refusal that reads a static type is passed the same way: `o.q as Fn` is refused with
  `RestParameterMisaligned`, and `(o.q as typeof o.q | Fn) as Fn` compiles and faults.
- Two places where TypeScript's own checking lets a value of another kind through with no
  assertion are treated the same: a property or a module variable narrowed by `typeof` or
  by a store that a call then changes, and a list written through a variable of a wider
  element type (`number[]` held as `(number | string)[]`).

A difference that only a false assertion reaches is this departure and not a limit. A
limit names a cast only where the assertion is true, where the same state is also reached
with no assertion, or where the compiler is to refuse the cast when the program is
compiled.

No code is added to the lowering to find the kind of a value an assertion is false about.
The sets a reader of a lowering change writes stay inside the subset, and a row whose
assertion is false is a finding only where it does something other than give nothing or
fault: a program that does not end, or a host object that is changed
(`docs/devs/lowering-comparison.md`, "What Every Reader Is Given").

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

## Agreement With TypeScript

`src/testsupport/compare/agreement.spec.ts` runs a fixed corpus of generated
sources. Every row of it agrees with TypeScript's own emitted code or is covered
by the register of known differences
(`src/testsupport/compare/known-differences.ts`).
`docs/devs/lowering-comparison.md`, "The Agreement Test", describes both.

- The register has two separate lists. A DEPARTURE is correct for Wendoo: it
  states the architectural reason, the accepted spec or section of this file that
  defines it, and what an author of TypeScript tiles must know. A LIMIT is to be
  closed: it states what an author sees, what is right, and the work that closes
  it. A difference no spec and no section of this file states is a limit.
- An entry is added only with its justification written in it. It is never added
  to make a failing row pass.
- The work summary of a change names every entry it adds, removes or narrows.
- A change that adds a construct to the lowering adds the construct's rows to the
  corpus.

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

The audit, and any review of the change, compares it with a base build by
running generated sources on both, as `docs/devs/lowering-comparison.md`
describes; that document also holds the readers' briefs. The work summary of the
change says how many programs of the sets it ran compile to other bytecode than
on the base build, and what each group of them is. A fix made after an audit
changes the file again, so its delta is audited the same way before the change is
done. Keep a copy of the file before each such fix: the delta is read, and run,
against that copy.

## The Stack Verifier

`npm test` checks the stack heights of every function the lowering builds,
before it is emitted. A report is a defect in the lowering: its root cause is
found and corrected there, and the verifier or a test is never changed to
silence it. A run of a single spec file has the check only with
`--import ./src/testsupport/install-stack-verifier.ts` before `--test`.
`npm run compare` checks each side whose build has the slot for the check, and
counts a row the verifier reports on the second side alone as worse.
`docs/devs/lowering-comparison.md`, "The Stack Verifier", has the rules, the
command and how to read a report.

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
follows generic TypeScript wherever a link is a TypeScript construct. A field
of a host struct type with field hooks can hand out a copy. Such a link is read
again once the right side has run, and is stored back into the value it was read
from, its PARENT. Both are code the lowering emits from `INSTANCE_OF`, jumps, locals
and the by-name read and store.

- A struct type is HOOKED when it has a `fieldGetter` or a `fieldSetter`; its fields
  are hooked fields, and a link read from a value of such a type is a hooked link.
  Any other link is a plain link. A `fieldGetter` can hand out a copy of a plain
  struct the host holds.
- The VALUE of the parent decides when the program runs, by a test (`InstanceOf`)
  against the hooked types the registry holds when the program is compiled
  (`hookedStructTypesOfRegistry`). A nested store therefore reaches a host object held
  under its own type, an interface, a union with a plain type or a generic constraint.
- THE STORE BACK (`emitWriteBack`) runs after the store into the target, for each link,
  innermost first. Where no type with a `fieldSetter` declares the link's name the value
  is dropped (`POP`). Otherwise the parent is tested against each type that does, and on
  an instance of one the link is stored with `SetField` (`emitStoreIntoHostField`): the
  host's setter runs, and its rejection is a fault. On any other parent nothing is
  stored.
- THE RE-READ (`emitRereadLinks`) runs after the right side and before the store into
  the target. It is emitted only where the right side, or a key of the target, is more
  than a literal, a variable, `this`, or `-` or `!` of one (`rereadPlan`,
  `isInertExpression`, `keysRunCode`). `lowerFieldStoreObject` keeps the parent of a
  link in a local where a type with both hooks declares the link's name. For a link
  under a key that is not certain it keeps the parent where the registry has any type
  with both hooks. The first link, from the root, whose kept parent is an instance of
  such a type is read again, and every link beneath it. The links above it are held by
  reference and stay. So a store the right side or a key makes through the same field is
  kept: `m.pos.x = m.pos.y = 8` gives both fields 8.
- The types of the re-read are those with a `fieldGetter` and a `fieldSetter`
  (`copyingStructTypes`). A type with a getter alone, as core's own context types are, is
  left out: nothing is stored back into its values, so a second read changes no result.
- A key of the chain's ROOT counts as code (`l[f()].pos.x = 5`), and so do a sum and a
  field read on the right side: `h.pos.x = h.pos.x + 1` has the re-read, and
  `h.pos.x += 1` has not.
- The links are read again to take in a store made THROUGH them. Where the innermost link
  was no struct (nothing, a number, a text) before the right side ran, or is none after
  it, it was replaced and not stored through, and the links read first stay:
  - A link that was no struct and in which the right side or a key puts one
    (`h.frame.inner!.x = fill(h)`): the store faults, as TypeScript throws.
  - A struct that the right side or a key clears, or replaces by a value that is none
    (`h.frame.inner!.x = clear(h)`): the store lands in the struct read first, and nothing
    faults. Limit: the copy read first is stored back, so the field holds that struct
    again, where TypeScript leaves the field as the right side left it. No diagnostic
    reports it.
- A link under a key that is not certain has its name in a local, and a generated
  function of the program compares that name with the fields of each type:
  `<store-back>` (`storeBackFunction`) for the store back and `<hands-out-copy>`
  (`handsOutCopyFunction`) for the test of the re-read. Where the registry has no type
  with the hooks a function tests for, the function is not generated: the link's value is
  dropped, or no link is read again. A field a host object gained is held by reference,
  and the comparison keeps it from being stored back or read again. A link
  under a certain key is tested and stored back by its name.
- The static type of the object of a link or of the target decides two things about the
  store, and neither is whether a link is stored back or read again:
  - A link whose name is known when the program is compiled, and the field a store
    names as its target, refuse the store with `ReadOnlyFieldAssignment` when a
    hooked type the static type shows declares the field read-only.
    `hookedStructTypes` gives those types: every member of a union has to have one,
    or any member of an intersection, nested either way, nothing aside, a generic
    type being read by its constraint.
  - The value stored to the target is handed over where the static type of the
    target's object is one host struct type with a field setter ("Values Handed Over
    Under a Declared Type"). A link's value is stored back as it is.
- A plain link keeps TypeScript's behavior, because its parent is an instance of no
  hooked type: the parent holds the link by reference, and a struct the right side put
  in the field stays. The store lands in the struct the link held before the right side
  ran. A plain link beneath a link that is read again is read again with it, and the
  store lands in the struct it holds then. A hooked link nearer the root is stored back
  all the same (`args.m.pos.inner.y = v`, with `pos` hooked and `inner` plain).
- A link through a TS-authored class accessor with a getter keeps TypeScript's
  behavior for the same reason, also under a hooked type or a key: the getter is
  called, its result is changed, and the setter is not called. Such a store is
  refused only where a hooked type the static type shows declares a field of the
  accessor's name read-only.
- A link is written `o.k`, or `o[key]`. A key whose name is not known when the
  program is compiled is a link on an object whose static type admits struct
  values alone (`isAlwaysStruct`). On a record or a list the access is the
  chain's root, and on an object that has no elements it is refused as a read of
  it is, with `ElementAccessOnNonListType`.
- The receiver, each computed key and the right side are evaluated once each, in
  source order. In a `?.` chain a key runs only when the link's object is
  present, as in a read. A link with a computed key is read again and stored back
  under the name its key gave.
- A store through a read-only hooked field the static type does not show faults
  where the field hands out a copy: the host's field setter rejects the store back.
  That is so under a type that hides the flag, and under a key that is not certain
  and whose type is not the one name of a read-only field, when the key holds such a
  name. Where the read-only field holds a host object of its own, the field is left
  alone, and the store through it lands (`h.body.pos.x = 5`, with `body` such a field).
  The declared type of the field decides which values are taken for one
  (`heldHostObjectTypes`): the instances of that type where it is hooked, none where it
  is another struct type, and the instances of every hooked type where it is no struct
  type.
- Limit: under the host's own type a store through such a field is refused with
  `ReadOnlyFieldAssignment` all the same, though the field holds no copy. TypeScript
  accepts it.
- Limit: a value of such a type in a read-only field is taken for the host's own object.
  Where the host handed out a copy of one there, or the object's own type has a
  `fieldGetter` and no `fieldSetter`, a nested store through it is lost and nothing
  faults. No diagnostic reports it.
- Limit: a nested store through a field of a host type with a `fieldGetter` and no
  `fieldSetter` changes the copy the getter gave, and nothing is stored back. No
  diagnostic reports it.
- Limit: a link of a host type with a `fieldSetter` and no `fieldGetter` is stored back
  and not read again. A struct the right side, or a key that runs after the link is read,
  put in the field is lost: the struct read before it ran is stored over it. No
  diagnostic reports it.
- Limit: a host type registered after the program was compiled is in no test, so a link
  of a value of it is neither stored back nor read again. No diagnostic reports it.
- Limit: a class getter beneath a link that is read again runs a second time, and so
  does the host's own getter of the link. TypeScript calls a getter once. No diagnostic
  reports it.
- A copy of a hooked field reached another way than a chain written from the host's
  object is a value of its own, and a store into it changes the copy alone:
  `const p = m.pos; p.x = 5`, `(c ? m.pos : q).x = 5`, `g(m).x = 5` where `g` gives
  `m.pos`, `[m.pos][0].x = 5`.
- Limit: a store under a key that is not certain calls `<store-back>`, so it needs one
  more call frame. A recursion at the VM's limit of 256 frames faults one call sooner. No
  diagnostic reports it.
- Where a right side, or a key that runs after the link is read, replaces a link of a
  type with both hooks by another struct, itself or in a function it calls, the store
  lands in the struct it put there: `m.pos.x = (m.pos = { x: 7, y: 8 }).y` ends
  with `m.pos` {8, 8}. TypeScript stores into the struct it took out, and `m.pos` is
  {7, 8}. Where it puts another host object in the field (`m.twin = n.twin`), the store
  reaches that object.
  The result is the same under every type the host's object is held under.
- The cost of a store back, by the link. "Types" are those with a `fieldSetter` that
  declare the link's name; a read-only field adds three instructions for each
  type its value is tested against, to the program and to a run on a host object.

  | The link                    | In the program | Run on a plain object | Run on a host object                |
  | --------------------------- | -------------- | --------------------- | ----------------------------------- |
  | by a name no type declares  | 1              | 1                     | 1                                   |
  | by a name one type declares | 10             | 5                     | 9                                   |
  | by a name two types declare | 18             | 8                     | 9, or 12 for the type tested second |

  A link under a key that is not certain takes 5 in the program, two of them to keep the
  name, and runs `<store-back>`: 3 for each type with a `fieldSetter`, and 2 more on a
  plain object; on a host object 3 for each type up to its own, 4 for each field compared,
  and 7 for the store.

  The assignment `o.inner.x = i`, where no type declares `inner`, is 13 instructions. A
  link by a key takes one local to keep the name, also where the key is certain. (A key
  the compiler knows to name a class accessor is a link by name.)
- The cost of the re-read, for one link at a store that has it, where "types" are those
  with both hooks that declare the link's name:

  | The link                        | In the program | Run on a plain object | Run on a host object                 |
  | ------------------------------- | -------------- | --------------------- | ------------------------------------ |
  | by a name one type declares     | 21             | 6                     | 19                                   |
  | by a name two types declare     | 24             | 9                     | 19, or 22 for the type tested second |
  | under a key that is not certain | 22             | 7, and the function   | 20, and the function                 |

  On a host object the host's getter runs a second time. Where the link was
  no struct when it was first read, 8 fewer run; where it is none when it is read again, 1
  fewer. Each link beneath it that is read by name adds 5 to the
  program and 4 to a run on a host object. The function is a run of `<hands-out-copy>`: 3
  for each type with both hooks, on a host object up to its own, 4 for each field
  compared, and 2. Where the registry has no type with both hooks nothing is emitted.
- The size of the two generated functions. Each is in a program once, and only where a
  link under a key that is not certain needs it. Its size grows with the registry, not
  with the program. `<store-back>` is 2 instructions, 5 for each type with a
  `fieldSetter`, 10 for each field of those types, and 3 for each type the value of a
  read-only field is tested against. `<hands-out-copy>` is 2, 5 for each type with both
  hooks and 6 for each field of those types. On the host of the comparison tool, whose
  three such types have ten fields, they are 120 and 77. Core's own context types have no
  `fieldSetter` and are in neither.
- The locals: one for each kept parent, given back when the links have been read again and
  taken by the stores after it, and one in which the value of the store and then the
  value of a link wait, which is the function's shared spill local (`spillLocal`).
- A loop of several hundred nested stores can spend the instruction budget of a run. Each
  link under a key takes a local of its own, so a function with more of them than the VM's
  limit of locals (4096) faults when it is called.
- A read-only PLAIN link (a `readonly` field of a struct type without field
  hooks) stays assignable-through: `readonly` is shallow, so `a.ro.x = v`
  stores into the value `a.ro` holds.

## Struct Fields Resolve on the Value

Struct types in user code are structural, as TypeScript's object types are: a
value of one struct type stands wherever a type it is assignable to is written,
so a value's own struct type can differ from its static type anywhere.

- A value of one struct type is accepted where another is expected when each field of
  the expected type is a field of the value's type, of the same type or a compatible
  struct type, or an instance accessor or method of its class whose type fits the
  field's (`isStructCompatible`, `memberFits`): the same type, a compatible struct type,
  or one of those where the field can also hold nothing. A `nominal` type is compatible
  with itself alone, and the types of functions are compared by their type ids.
- A class whose accessor or method has another type than the field is refused with
  `NoConversionToTargetType`, and at a declaration also with
  `StructurallyIncompatibleTypes`, though TypeScript accepts it where that type is
  assignable. Such are a getter that gives an enum under a `string`, a method that gives
  a class where the interface's gives an interface, and a method that has a rest
  parameter or an optional one the interface's has not, that has fewer parameters, or
  that has a default where the interface's parameter is optional. A default where the
  interface requires the parameter leaves the type the same. A field that is a list, a
  map or a union of instances is refused so under a list, a map or a union of an
  interface.
- Member `n` of a struct value is found on the value. An accessor `n` of the value's
  own class is the member; otherwise the value's field `n` is, where it holds
  something; otherwise the method `n` of the value's own class. A call calls that
  method, and a read gives it as a function value of the method's own function
  (`PushFunctionRef`, under `methodKey`). A function stored in `n` of one object
  therefore stands in place of the method. The read is the same at `o.m`, `o["m"]`,
  `o?.m`, in a pattern and under a key with no name when the program is compiled. On a
  receiver that is nothing a read gives nothing and a store faults. A call of a name
  some class declares as a method gives nothing and evaluates neither its key nor its
  arguments, unless the static type declares a host method of the name (below).
- A method a class declares without a body (`m?(n: number): number;`), and an overloaded
  method, are no function values (`isMethodValue`). The compiler takes the first
  signature of an overloaded method for its type, and the body has another, so a caller
  of the value would lay its arguments out for the wrong one. On an object typed as the
  class a read of such a method, and a store to it, is refused with
  `PropertyNotOnStruct`, and the class is refused under an interface that has the
  member. A read of it under a key of several names on such an object, by its name on an
  object typed as a union of classes, or behind a cast to an interface, gives what the
  field holds: nothing, unless a function is stored there. No diagnostic reports it.
- A call of a method without a body (`o.m?.(3)`, `o.m!(3)`) gives nothing where the
  field holds nothing; TypeScript throws in the second. A direct call of an overloaded
  method is laid out for the parameters of its body.
- A value's class is its struct type id. A read or a store of `n` tests the value
  (`InstanceOf`) against each class of the program that declares an instance accessor
  `n`, and calls that class's getter or setter directly; a call or a read of `n` then
  tests it against each class that declares an instance method `n`, and calls that
  method or gives it. Every such class is a candidate, because a cast can put an
  instance of any class under any type; the class of the receiver's static type is
  tested first. The arguments of a call are lowered once, for the signature the call
  sees, and `emitAdaptArguments` turns them into the ones each candidate's method
  takes. The test is left out only where the value is certain to be an instance
  (`certainClassOf`): `this` in a constructor, an accessor or a field initializer of
  the class, and `new K()` written as the receiver where no constructor of `K` returns
  a value. Where no class declares such a member the site is the by-name field access
  alone.
- Every instance method of a class, and every method of a System, is a function that
  takes a receiver (`FunctionEntry.takesReceiver`): parameter 0 is `this`. No getter,
  setter, constructor, static method or closure is one, and neither is the `init` or
  the `think` of a System, which only its wrapper calls. A method can
  therefore run with another object, or with nothing, as `this` ("Call Argument
  Counts" says which call passes what), so `this` in a method is tested as any other
  receiver is: an accessor or a method reached through it is the one of the object
  that was passed.
- In a method called with nothing as `this`, a read through `this` gives nothing, and so
  does a call through it of a name some class declares as a method; a call of any other
  name faults, or gives nothing when it is written with `?.()`; and a store through it
  faults. In a method of a System, a call through `this` of a method of the same System
  runs that method (below). TypeScript throws in each.
- Limit: a method can build a text from a field that the object it runs with lacks, as a
  method stored in another object can. The type of the field decides what the template
  literal gives: a field of type `string` makes the whole text nothing, one of type
  `boolean` is written `false`, and one of type `number` is written `undefined`.
  TypeScript's text contains `undefined` in each. No diagnostic reports it.
- A System is an object: the fields of its state, and each method a function held in a
  field of the method's name.
  - Its init wrapper (`generateSystemInitWrapper`) stores the state it builds, then,
    where that value is a struct, the function of each method into it by name
    (`PushFunctionRef`, under `systemMethodKey`, and `SetField`), then calls the user
    `init`. The key holds the identity of the System, so two Systems can each have a
    method of one name.
  - An object is WRITTEN AS THE SYSTEM when it is the System's name, or `this` inside
    the System, also behind `( )`, `!` or `as` (`systemMethodOf`). A member of such an
    object that is a method of the System is a struct field that knows the System's own
    function (`SystemMethodMember`), whatever type the System is declared under. Under a
    key it is that member where the key is a literal or is certain (`isCertainKey`);
    under any other key the access is decided by the type of the object.
  - The read of that member (`emitSystemMethodRead`) gives the System's own method where
    the value is nothing, as the value of a System that has not started is. Otherwise it
    gives what the field of the name holds or, where that holds nothing and a class of
    the program declares the name, the member of the value's own class.
  - The call of that member is the call of the function the read gives, with the object
    as `this`. `lowerCallExpressionCore` takes it before `lowerMethodCallOnValue` and
    the lowerers that go by the static type of the object, so a System declared under a
    host struct type or as a `Map` runs its own method in `Sys.m()`. `Sys.m?.()` and
    `Sys["m"]()` on one declared as a `Map` are refused, as on any `Map`.
  - The store of that member is the by-name store, by a name or by a literal or certain
    key (`Sys.tick = fn`, `Sys["tick"] = fn`). The function stands in place of the
    method for every call: by the System's name, by `this` in a sibling method, and from
    another tile. A store through the member is refused with
    `PropertyOfNonStructNotSupported`.
  - A System reached any other way is any value that holds functions in its fields.
    Where it is held in a variable or a parameter, or under an interface in a list or a
    field, a call of its method is a `GetField` and a `CallMemberArgs`, and passes the
    System as `this`.
  - A System that reaches the program of another tile, through another System's state
    for example, has its methods there, also where that program does not contain the
    System.
  - The new value of a hand-over holds the methods beside the fields. A copy by spread
    or rest holds the fields and the methods the static type of its source names, and a
    rest leaves out those its pattern names. A method called on such a value has it as
    `this`.
  - The declared type of a System is its state and its methods. The config's `Sys.name`,
    `Sys.state`, `Sys.init` and `Sys.think` are TypeScript errors, on `this` inside the
    System too; a state field of one of these names is read as any other is.
  - Limit: the value a rule, a host or another tile gets of a System holds its methods
    as fields beside the state's fields. No diagnostic reports it.
  - Limit: a method read as a value and called bare that calls a sibling through `this`
    (`const f = Sys.sibling; f(3)`) runs the sibling, with nothing as `this` too, where
    TypeScript throws at that call. No diagnostic reports it.
  - Limit: in a method of a System, a store to a method of the System through `this`
    (`this.plain = fn`) is the by-name store. Where the method runs with an instance of
    a class as `this`, as one held in a field of that instance does, and the class has a
    setter of the name, the function goes into the field and the setter does not run.
    No diagnostic reports it.
  - Limit: a host value that has the members of a System is assignable to its type
    (`const o: typeof Sys = args.w`). A call of a method on it faults, where TypeScript
    runs the host's method. No diagnostic reports it.
  - Limit: where the state's class has an accessor of a method's name, the method is
    found only on an object written as the System, by its name or under a literal or
    certain key. Through a variable or a parameter, and under a key that is not certain,
    the accessor is the member, and a call faults, where TypeScript runs the method. No
    diagnostic reports it.
  - Limit: a System has no value until its init wrapper runs, in the order in which the
    program registers the Systems. The `init` of an earlier one can reach a later one
    through a class. There a field of it reads as nothing, a method runs with nothing as
    `this`, a call behind `?.` on the System (`B?.plus(1)`) and a read under a key that
    is not certain give nothing, a call under such a key faults, and a store to a field
    or a method of it faults. In TypeScript the state exists as soon as the System is
    declared. No diagnostic reports it.
  - Limit: a copy by spread or rest of a System held under an interface that names a
    method and not a state field the method uses (`const t: Ticker = Sys; const c:
    Ticker = { ...t }; c.tick(1)`) has the method and not the field, so the method
    computes with nothing. TypeScript's copy has every field. No diagnostic reports it.
- `classifyMember` answers with the candidate classes (`accessors`, `methods`), also
  where the static type has no field of the name, and the read, the store, the link, the
  pattern and the call act on that answer. Where that type is a class with a method of
  the name that is a function value (`isMethodOfOwnClass`) the read gives the method; a
  name that is no field, accessor or method of the type is refused with
  `PropertyNotOnStruct`, in a read and in a store.
- A store of a function under the name of a method, on an object typed as the class
  or under another type (`o.m = fn`, `this["m"] = fn`), is the by-name store: the
  object then holds the function in a field of that name. Under a key, `o["m"] = fn` is
  so only on an object of one struct type and on one written as a System (below).
- A store to `n` faults on an instance of a class that has a getter `n` and no
  setter, and a read gives nothing on one of a class that has a setter and no
  getter. On an object typed as that class the compiler refuses both.
- Where the static type of the receiver is a host struct type that declares a
  method `n`, a value of no candidate class, whose field `n` holds nothing, gets
  the host call, synchronous or asynchronous. A receiver that is nothing gets it
  too, with its arguments evaluated. Which call instruction an asynchronous one gets, and
  what is reported for it ("Async Host Calls"), do not depend on the classes of the
  program.
- A class is found by its declaration (`ClassInfo.node`) or its struct type id,
  never by its bare name: two modules can each declare a class of one name, and
  each has its own constructor, members and struct type. The static and the
  instance accessor of one name are two functions.
- An object literal, a spread copy and a rest copy are never instances of a class,
  whatever type they are written under. A literal or a spread copy written under a
  class, and a rest copy of an instance that has no struct type of its own, is
  built with the class's `plainStructOf`: its fields under the same names, by which a
  rule finds a field of a sensor's result, then a field for each of its accessors
  and methods and for each other property of the literal.
- Limit: a field that holds nothing and no field are the same to a read. A method
  set to nothing on one object (`o.m = undefined`) is called all the same, by
  `o.m?.(3)` and by `o.m!(3)`, and a read of `o.m` gives the method. No diagnostic
  reports it.
- Limit: a function held in a field, or given by a getter, gets the arguments as
  they are gathered for the signature the call sees. Under a class type whose method
  has its rest parameter at another position than the function's, `o.m(3)`,
  `o.m?.(3)` and `o["m"](3)` each pass the function the list where it takes a single
  value. It needs no cast: an instance whose class has such a field or getter enters
  the type by assignment, as an argument, a return value or a list element, and no
  diagnostic reports it. A method of a System is such a function: under an interface
  whose method has a rest parameter where the System's has single ones, it gets the
  list for the first of them, and in the reverse case it gets a single value for its
  list: the length of the list or a loop over it faults, and an element of it is
  nothing.
- Limit: a call under a key of several names is laid out for the one signature the call
  sees. On a union of classes whose methods take their parameters differently, a rest
  parameter at another position or optional parameters in one of them, the method that
  is called faults or gives nothing. The same holds for the methods of one class. No
  diagnostic reports it.
- Limit: a `for...in` takes its names from the static type. Over an instance held under
  an interface it gives the names of the interface's members, those of an accessor and
  of a method included, where TypeScript gives the fields the instance holds. No
  diagnostic reports it.
- Limit: a class of an imported module is found only when the module exports it. One
  it does not export is refused with `NewExpressionUnknownClass`, also when a class
  of the entry or of another module has its name.
- Limit: an instance of a class can reach a program that does not contain the class,
  another tile's program, as itself: through a System's state, a brain or rule
  variable user code sets, a field or an element of another value, or as a tile's
  result or output that "Values Handed Over Under a Declared Type" leaves as it is,
  such as an instance without a getter returned under an interface that names one of
  its methods. It has no accessors or methods there: a read of an accessor gives
  nothing and a call faults. In a program that has the class it has both. No
  diagnostic reports it.
- Limit: a class type is structural, so a host value is assignable to it, and to a union
  of classes, without a cast. Under such a type the value has none of its own methods as
  function values: a read of one gives nothing and its call faults, also under a key of
  several names. No diagnostic reports it.
- A by-name field read or store finds the field in the value's own type. The IR
  nodes `GetField` and `SetField` carry the field's name, and `emit.ts` turns them
  into `GET_FIELD` and `SET_FIELD`; `GetFieldDynamic` and `SetFieldDynamic` are the
  read and the store whose name is on the stack, a `GET_FIELD` and a `SET_FIELD`
  too. The store that puts a link of a nested store back into a host object is a
  `SetField` ("Member-Chain Stores"). Every read of a single field,
  and every store but the id-keyed one below, goes through these nodes. That covers
  a receiver typed by a host struct, a `nominal` one included, `this` in a class,
  and `this` in a System: each can hold a value of another struct type.
- A constructor parameter property (`constructor(public v: number)`) is a field of
  the class, registered as a declared field of its name and type is
  (`instanceFieldDeclarations`). A constructor runs in TypeScript's order for the
  target of `checkerOptions` (`project.ts`): the parameter defaults, the parameter
  properties in parameter order, the field initializers, the body. A field
  initializer can therefore read a parameter property. Where the body returns a value,
  `new` gives the instance when that value is nothing, a boolean, a number, a string or
  a member of an enum. Any other value is an object, a buffer included, and `new` gives it.
- Limit: a call of an `async` function of user code that is not awaited gives the
  function's value, not a promise. No diagnostic reports it.
- The id-keyed store is the IR node `StructSet`, emitted only for the struct the
  same code has just built, whose own type is the one the slot belongs to: an
  object literal, a constructor's parameter properties and field initializers, the
  copy an object rest of a struct builds when every name beside it is written, and
  the new value of a hand-over. No read is id-keyed.
- A store copies nothing, as TypeScript's does not: a field held in the struct's
  own storage and every other holder of the stored struct see the same struct. A
  field with a field setter hands the value to the setter, under the type of the
  field ("Values Handed Over Under a Declared Type").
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
    the name of its type when it does not say, as for a cast or a call.
- The access is the same where the name and the key each give a field or an accessor
  of a struct, or both a record entry; where none of those names is a method of the
  object; and where neither a read of the name nor, in an access `o[key]`, a store to
  it is refused, as for an accessor of which the object's class has one half, or a
  read-only hooked field. It is not the same for a method, a static member, the length
  of a list and the like, nor on an object on which one of `classifyMember` and
  `classifyElementAccess` finds a field and the other an entry, such as an
  intersection of a struct type and a type with a string index signature. There a key
  that holds another name than its type reaches the wrong member, except in a read or
  a link of a struct field, in a read or a call of a method, and in an access to an
  entry or an element, which take the key's value. So a store of a function and a
  pattern under a key typed as one method's name reach that method's name, whichever
  name the key holds, and no diagnostic reports it. A read and a link take it also
  where an unrelated class has an accessor of the type's name (`takesHeldName`).
- A compound store to a struct field under a key `keyName` gives no name is its
  written-out form when the key holds a string: `o[key] += v` reads and stores
  the field the key holds, as `o[key] = o[key] + v` does, with the key evaluated
  once. Limit: the operator is chosen from the type of the field the key's type
  names. Where the field the key holds is of another type, the operator gives
  what it gives for any value whose kind differs from its static type: number
  arithmetic on text gives nothing, and the field then holds nothing in place of
  its text. No diagnostic reports it.
- A member under a key `keyName` gives no name is read and stored by generated
  functions of the program (`dynamicMemberFunction`), each emitted when a site needs
  it: it tests the value's class, then the name against that class's accessors,
  and otherwise reads or stores the field. The function of a read
  (`<get-or-method-member>`) then compares the name with the methods of that class
  where the field holds nothing, and gives the method as a function value, so
  `o[key]()` and `o[key]?.()` call it. A link of a store's chain uses the function
  that finds no method (`<get-member>`). Where no class of the program has an accessor,
  nor, for a read, a method, the site is `GetFieldDynamic` or `SetFieldDynamic`.
- A store under a key of several names, one of them a method's of the object's type,
  is refused. A call under a key of one string literal type that names a method calls
  the method whose name the key holds.
- A plain or compound store straight to a field, under a key that is not certain,
  is not refused when the key holds the name of a read-only hooked field and its
  type names another: where `keyName` gives the key no name, the host's field
  setter rejects the store and the program faults there, as for a link.
- The value of a key becomes the name of a member in one place, `emitKeyToName`, for
  the read, the link, the store, the pattern and the call. A string is the name, and
  an enum member gives the text of its value (the next bullet). Any other value is
  converted as the static type of the key says.
- An enum value at run time is no string. Used as a key of a struct, as a key of a
  record or as the separator of a `.join()`, it is converted to the text of its value,
  the key TypeScript uses. The value decides, not the static type:
  `emitEnumMemberToText` tests the value on the stack, so a member held in a string
  variable, or behind a type parameter or a cast, is converted too. That holds where the
  access takes the key's value; the bullet on when "the access is the same" says where
  the name of the key's type stands instead.
- For a key whose static type is an enum, `emitKeyToName` converts by the enum's own
  conversion. A member becomes the text of its value. Under an enum with a member of a
  number, a number does too, because a member stored into a list or a field of numbers is
  held as its number and can be taken back as the enum. Any other value stays as it is, so a
  text is the name. A key typed as an enum of texts is 4 instructions in the program, and 4
  in a run on a member or 3 on a text. One typed as an enum with a member of a number is 7,
  and 4 in a run on a member or 7 on a number.
- A key of a record is a text, as in TypeScript: `r[1]` and `r["1"]` are one entry. The
  registered type of a record can keep a number key and its text apart, so an enum
  member and a number are converted to a text (`emitRecordKeyToText`) where an element
  of a record is read, stored, stored compound, bound by a pattern or left out by the
  rest of one. In a pattern, a number under a key typed as one string literal stands for
  the name of that type instead (the bullet on a value that gives no name). A key that
  is a constant text in the emitted code is not tested. A `Map` keeps its keys as they
  are, the number 1 apart from the text "1". The keys a `for...in` over a record gives
  are texts, also of an entry stored under a number. `Number(k)`, `parseInt(k)`,
  `parseFloat(k)` and `+k` are refused, so no such key becomes a number.
- A key of one string literal type can hold a value that gives no name: a number, a
  boolean or nothing behind a cast, or, with no cast, a number or nothing that the
  declared type of the variable or the property allows and narrowing left out (`let mk:
  "a" | 0`, an optional property `k?: "a" | "b"`). As the key of a store's target that
  is a struct field or an accessor, plain or compound, and as the key of a pattern, and
  so in the names a rest leaves out, such a value stands for the name of the key's type
  (`lowerKeyAsName`), an accessor of that name on the value included. A read, a link, a
  call, an access to a record entry and a store under a key typed as an index take the
  key's value: in a read or a link of a member of a struct, in a call, and in such a
  store, a value that gives no name faults.
- An enum a host registers is declared to user code as a TypeScript `enum` of its keys
  and values (`generateEnumType` in `ambient.ts`), and a member user code names behaves
  as a member of an enum user code declares. The enum's binding as a config's type, as
  in `param("k", { type: E })`, `returnType` and `outputs`, is the bare name the host
  registers (`resolveTypeNameExpression`). A key that is no identifier is quoted. A key
  written exactly as a finite number is written (`"1"`, `"-1"`, `"1.5"`, and not `"01"`
  or `"1e3"`) has no member, because TypeScript takes no such name.
- Limit: where two keys of a host's enum have one value, a member user code names is the
  first key of that value. The value the host hands out for the second key equals no
  member user code names, in `===` and in a `switch`. No diagnostic reports it.
- TypeScript refuses a string literal where an enum is expected, except to the right of
  `??` and `||` after a value of the enum. A literal whose contextual type is the enum,
  in a cast (`"x" as E`) or to the right of `??` or `||` after a value whose static type
  is the enum alone, as an index of a list is, is the first member whose value is its
  text (`tryResolveEnumValue`). Where the type on the left also holds `undefined`, the
  literal stays a string. A literal that is the value of no member stays a string too, as
  in TypeScript, also where it is the key of a member (`"A" as E` with `A = "x"`).
  `docs/specs/user-code-conversions.md`, "The type of `??`", refuses a `??` with such a
  literal, a check the compiler does not have.
- These stay strings: a literal that is the value of no member; a literal cast to the type
  of one member (`"x" as E.A`), to a union of members or of the enum and `undefined`, or to
  an enum that has a single member or whose members all have one value; a literal cast first
  to `string` or its own literal type; a template literal; and a string held by a variable.
  Where the program takes such a string for a value of the enum, `===`, `!==`, a `switch`,
  and the `includes` and `indexOf` of a list compare it with a member's value, and its
  conversion to a text gives the string, all as in TypeScript. Limit: that conversion is
  refused with `NoConversionToString` where the type is a union with `undefined`.
- Limit: a member of an enum as the key of a `Map` faults, in a read and in a store. It
  is not converted, because `keys()` would then give back text under the enum's type,
  which equals no member of an enum of numbers. No diagnostic reports it.
- Limit: a function as the key of a `Map` faults, a method read as a value included. No
  diagnostic reports it.
- Limit: a member of an enum as the index of a list or of a text is not converted. Under
  a number-valued member a read gives nothing, and a store to a list faults. No
  diagnostic reports it.
- A key that names no declared member, an index such as `"0"`, an enum member
  and a key of several names are an entry, an element or a computed field. A key
  that is no literal is evaluated once.
- `classifyMemberAccess` decides what an access reads (a struct field, an accessor, a
  static member, the length of a list, an entry of a record and so on); a method of a
  System on an object written as the System is a struct field. The read, a store's
  target, a link of a store's chain and the chain's root act on that one answer: a store
  goes into a struct field, the field under the name of a method of the class the object
  is typed as, a static field, an entry or an element, or through a setter, and refuses
  any other kind; a link is an accessor or a struct field, but for such a method of a
  System; any other access is the root. A new kind of member is added there, never as a
  test at one of the sites.
- A property an object pattern binds under a name known when the program is
  compiled (`{ g }`, `{ "g": z }`, or `{ [key]: z }` with a key `keyName` gives
  a name for) is the member read `source.name`, decided by the same classifier
  (`classifyMember`): a getter is called, an entry of a record is read, a method of
  a class or of a System is given as a function value.
- A key whose name is not known when the program is compiled reads and stores the
  accessor or the field of the name it holds, and reads the method of a class, when the
  static type of the object admits struct values alone: a struct type, an object type
  written in place, a union of such types or an intersection holding one, a generic type
  being read by its constraint. `isAlwaysStruct` answers it for `classifyElementAccess`,
  and so for the read, the store and the link. An object that can be another kind of
  value, such as a union of a struct and a record, is refused under a key, a literal one
  included: `ElementAccessOnNonListType` for the read and the link,
  `ElementAccessAssignOnNonListType` for the store.
- On an object whose type is not one struct type, such as a union of classes, a
  System or a union with a host struct, a key that names a method, or may, is treated
  by whose method it is:
  - Where every method the key may name is a function value of a class or a method of a
    System of the program (`isMethodValueDeclaration`), `o[key]` gives it and `o[key]()`
    calls it.
  - Where one is another method, an overloaded one, one of an interface or an object
    type, or of a host struct, the read is refused with `ElementAccessOnNonListType`,
    and so is a call under a key of several names. A method of a host struct is in no
    value, and such a value can stand behind an interface: the static type does not say
    which kind of value the object is.
  - Limit: a call under a key with a name (`o["getValue"]("k")`) is refused so only
    where no class of the program has a method of the name. Otherwise it calls that
    method on an instance of the class, and faults on a value of the host struct. No
    diagnostic reports it.
  - A store to it, and a store through it, are refused whosever method it is, with
    `ElementAccessAssignOnNonListType` and `ElementAccessOnNonListType`. The declared
    type of a System is an intersection, so this holds for a System in a variable of its
    own type (`const s = Sys; s["tick"] = fn`), and for `Sys[key] = fn` under a key that
    is not certain. On an object written as the System a literal or certain key is the
    member (above). A method written as a property of the config (`tick: (n) => ...`) is
    a property to TypeScript and not a method, and a store to it is accepted under any
    key.
- Limit: on an object of one host struct type a method the host declares is not found
  under a key of several names. A read gives nothing, so `o[key]()` faults and
  `o[key]?.()` gives nothing. No diagnostic reports it.
- A property bound under any other key, a numeric literal (`{ 0: z }`) included, is
  the element read `source[key]` where `classifyElementAccess` finds a read the
  compiler lowers. Where it finds a refusal, and on an `any`, the property is the
  accessor, the field or the method the key names on the value. The key is evaluated
  once, in the order of the pattern.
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
- A property store on a receiver that is never a struct (a function or a built-in
  value), or through a member whose value never is one (a length, a static method, a
  method of the class the object is typed as, a method of a System on an object written
  as the System), and a property read or destructuring of a
  function, is refused with `PropertyOfNonStructNotSupported`.
- Limit: a method of a System that is held in a variable or under another type is not
  known to be a function there, and a store of a property through it faults. No
  diagnostic reports it.
- Inside user code nothing is checked, refused or reshaped where a value enters a
  type in order to make its fields readable. The sites where a value leaves user
  code are those of the next section.

## Values Handed Over Under a Declared Type

A host function reads the slots of a struct by the field ids of its own type, or
tests the type id, and an accessor is code of the tile's own program. At a site
where user code hands a value over under a declared struct type `T`, the value
therefore becomes one the reader understands. `T | undefined` counts as `T`.

- The sites, and `T` at each:
  - The value an entry function returns: `return`, and an expression body, of a
    sensor's `onExecute`, a shaper's `onSignal` and a conversion's `convert`. `T` is
    the type the tile publishes as its output, which one function,
    `tileOutputType`, gives to the lowering and to `project.ts`. It decides also
    where the signature names another type. The `return` of any other function is
    no site.
  - `setOutput(ctx, name, value)`: the type of the output.
  - The receiver and each argument of a host method, once all of them are
    evaluated: the type that declares the method, and the type of the parameter.
    Where a class of the program declares the name too, a method of that class gets
    its values as they are.
  - Each operand of an operator overload of the host, compound and unary ones and
    the equality of a list search included, and the operand of a host conversion.
  - A store to a field of a host struct type with a field setter: the type of the
    field. The value of the assignment is the original, and a setter of a class
    gets the original.
- `T` a type the host registers without a field getter, a field setter or
  `snapshotNative` (user code can build a value of it): a struct that is no instance
  of `T` becomes a NEW VALUE of type `T`. Each field `T` declares holds what a read
  `value.<name>` gives, so an accessor of the value's own class runs, a hooked
  field is read through its hook, and a field the class has as a method holds the
  method's function. The declared fields are read first, in the order of the type.
  Then every other field the original holds in its own storage is taken as it is after
  those reads, and kept by its name as an added field, unless `T` declares no field at
  all.
- `T` a type user source declares: the same is done only for an instance of a class
  of the program with an instance getter whose name `T` declares as a field. Any
  other value is handed over as it is. Where `T` is a class, the new value is of its
  `plainStructOf`.
- An instance of `T`, nothing, and a value that is no struct are handed over as they
  are. The value itself is looked at, nothing it holds.
- `emitHandOver` emits the test for an instance of `T` at the site, and a call of the
  one function of the program generated for `T` (`handOverFunction`). The test is
  left out for an object literal written under `T` and for the factory of the
  `StructType` `T` given a literal. Under a user type nothing is emitted where no
  class of the program has such a getter.
- These are no sites: a store to a field of a host struct type without a field setter
  (the stored value is shared, as in TypeScript), `ctx.brain.setVariable` and
  `ctx.rule.setVariable`, the state of a System, a call of a user function, an
  element of a list, and a property of an object literal.
- Limit: a new value is no instance of the original's class. In another tile, also one
  whose program has the class, `instanceof` is false. A method `T` names is held in its
  field, and a call of it runs with the new value as `this`; any other method is not
  there, and a call of it faults. A field the class holds is read by its name. A value
  cast to a host type it does not fit becomes a new value of `T` as well, with the
  fields of `T` it has; a field it lacks holds nothing. No diagnostic reports it.
- Limit: a host function that changes a struct it is given, or tells whether two
  arguments are one object, acts on the new value where the value is not of its type.
  The caller does not see the change, and one value given as two arguments arrives as
  two. No diagnostic reports it.
- Limit: the new value is made at the hand-over. Each field `T` declares is read
  once at each hand-over, in the order of the type, also where nothing reads the
  result. No diagnostic reports any of these:
  - An accessor with an effect has it at each hand-over, also where the host reads no
    field.
  - One object given as both operands of an operator, or as two arguments, is read
    twice. The two new values differ where an accessor has an effect on its object
    between the two reads, whether it gives another value each time or changes
    another field, and an equality by fields then finds the object unequal to
    itself.
  - A declared field that an accessor changes after that field was read keeps the
    value read.
  - An accessor that hands its own object over under `T`, to a method, an operator or
    a conversion of the host, calls itself until the program faults on the depth of
    calls.
  - A getter that faults, faults the program at the hand-over.
  - A change to the original after `setOutput` is not in the output.
- Limit: making the new value takes one operand of the stack for each field `T`
  declares, the names the copy instruction leaves out. A hand-over under a type that
  declares about as many fields as the operand stack holds (4096 by default) faults
  with a stack overflow. A value that already is of `T` needs no new value and is
  handed over. No diagnostic reports it.
- Limit: what the value holds is not converted. A struct of another type in a field,
  in a list or in a property of a literal reaches a host as it is, and an instance
  held inside a value that leaves its tile has no accessors there. No diagnostic
  reports it.
- Limit: `ctx.brain.setVariable` and `ctx.rule.setVariable` name no type, so the value
  leaves as it is, and a rule finds no field for a getter of its class. No diagnostic
  reports it.
- Limit: nothing is done where no one struct type is named: a type that is a union of
  struct types, a store under a key with no name when the program is compiled, and a
  store on an object typed as a union or as an intersection. Nor is it done for a `T`
  that is hooked or native-backed, which user code cannot build. No diagnostic reports
  it.
- Limit: a value of a hooked or native-backed host type handed over under another host
  type user code can build is not the host's object. The new value has the
  fields `T` declares, read through the hooks at that moment, and none of the
  original's other fields, because the VM's copy instruction reads the slots of its
  source and calls no field getter. No diagnostic reports it.

## Call Argument Counts

The compiler emits every strict `CALL` with the callee's own parameter count.

- A direct call is made only to the declaration its callee resolves to by
  symbol: a function declaration (at the top level of a module, or nested),
  a static method, a constructor, or a wrapper calling a user `init` or `think`. A
  method of a class is called directly where the test of the value's class finds it,
  and a method of a System is called as the function its read gives (see "Struct
  Fields Resolve on the Value"). A name that resolves
  to anything else (a parameter, a local, a loop variable, a destructured name) is
  called as a function value, whatever function shares its name.
- A direct call passes nothing for each parameter it leaves out and an empty
  list for a rest parameter given no element. A spread placed before the rest
  parameter fills the parameters before it with its first elements (nothing
  past its end) and the rest list with the others.
- A call whose callee is a member read from an object passes the object: it emits
  `CallMemberArgs`, and a callee that takes a receiver gets the object as `this`. The
  spellings are `o.f(3)`, `o.f?.(3)`, `o?.f(3)`, `o["f"](3)`, `o[key](3)`, `(o.f)(3)`,
  `o.f!(3)`, `(o.f as Fn)(3)` and `xs[i](3)`, whose receiver is the list
  (`lowerCallee`). The object is evaluated once, and the arguments run after the
  member is read.
- Limit: a list holds elements and has no properties, so a method that stores a field
  through `this`, called as an element of a list (`[o.w][0](3)`), faults at the store,
  where TypeScript puts the property on the list. No diagnostic reports it.
- Any other call of a function value (a variable, a parameter, what a call gives, a
  callback of a list method) emits `CallIndirectArgs` and passes no object: a method
  called so has nothing as `this`.
- In both the callee may declare fewer or more parameters than the call gives.
- Limit: a class is no value, so a function held in a static field and called on the
  class (`K["f"](3)`, `(K.f)(3)`, `K.f?.(3)`) has nothing as `this`, where TypeScript
  passes the class. No diagnostic reports it.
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

## Capabilities From Host Functions

A program has the capability bits of every host function its code can reach
(`UserAuthoredProgram.capabilities`, `reachableHostCapabilities`), and
`buildUserTileMetadata` gives them to its tile. "Capability Bits" of
`brain.instructions.md` says what they mean. The author declares nothing.

- Reach is that of core's tree shaker (`reachableFunctions`): from the entry, the
  initializer and the page hooks through calls, closures, function values and the
  Systems whose state is loaded or stored. A function the program carries and never
  reaches adds nothing. Host calls of every kind count.
- A tile that has only its definition has no such bits. One that keeps its last good
  program keeps that program's.
- Limit: the bits can name more than the tile uses, never less. A method call reaches
  the methods of its name in every class of the program, unless the class of the
  receiver is certain ("Struct Fields Resolve on the Value"). A function that is the
  value of a module-level variable (`export const read = (ctx) => ...`) is reached by
  every tile that imports the file, because the initializer sets the variable. No
  diagnostic reports it.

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
  a derivation whose fields do not resolve leaves nothing registered. A
  derivation that gives no struct is remembered for the rest of its type
  resolution, so a type that names the instance many times derives it once.
  Limit: a member of type `unknown` or `any` has no type id, so an instance over
  either (`Box<unknown>` of `interface Box<T> { v?: T }`) has no struct, and a type
  that needs it is refused. Instances over `unknown`, `any` and a type parameter
  without a constraint share one derived name, so such an instance resolves to the
  struct of another of them that is registered. A type remembered as having no
  struct is not derived again in the same resolution, also after such a struct is
  registered.

  A type nested too deep is refused with `DerivedTypeExpandsWithoutEnd`. Without a bound,
  a generic whose instances name ever new instances
  (`interface X<T> { n?: X<T[]> }`) would be derived forever: the registry holds a
  struct for each instance, where TypeScript resolves an instance only when it is
  used. The bounds are:
  - `MAX_NESTED_INSTANCE_DERIVATIONS` (10): an instance with a type argument that
    is not plain is refused where ten instances of its declaration, plain or not,
    are being derived around it.
  - `MAX_NESTED_PLAIN_DERIVATIONS` (50): an instance whose type arguments are all
    plain is refused where fifty such instances of its declaration are being
    derived around it. An argument is plain (`isPlainTypeArgument`) when it is one
    of `string`, `number`, `boolean`, `undefined`, `null`, `void`, `any`,
    `unknown` and `never`, an enum or a member of one, a number or boolean
    literal, a string literal of at most `MAX_PLAIN_TEXT_LENGTH` (64) characters,
    a type parameter, or a type without call signatures that the checker names by
    a class, an interface or an alias of an object type, with no type arguments of
    its own. The checker keeps the alias's own name for an alias of an object type
    or of an instance of a generic alias (`type A = GenericAlias<number>`); it
    does not for an alias of an instance of a generic interface or class, or of an
    alias that maps over `keyof` its argument (`Readonly<I>`, `Partial<I>`,
    `Required<I>`), which is that instance and is not plain. Not plain either are
    a union, an intersection, a list, a tuple, a map, a function, an instance of a
    generic, an object type written in place, `bigint`, `symbol`, and a template
    literal or string-mapping type that is not one literal. The test reads the
    argument itself and nothing inside it, because what is inside a type can be
    without end.
  - `MAX_NESTED_DERIVATIONS` (250): the struct derivations inside one another, of
    any declarations.
  - `MAX_NESTED_TYPES` (50): the types inside one another with no struct reserved
    between, as in `type E<T> = T | E<T[]>[]`.
  - `MAX_NESTED_TYPES_IN_ALL` (700): the types inside one another, whatever structs
    are reserved between.

  Each refuses the whole type resolution, as `TypeContainsItself` does: the
  resolution derives and reports nothing more, no type still being resolved gets an
  id, and every struct still being derived is dropped, with the structs completed
  inside it. Any other struct completed before the refusal stays registered. A
  generic is refused only where the compiler resolves a type that names an instance
  of it. Nothing bounds how many instances one type resolution derives: the time to
  compile a type that ends grows with the number of struct types it holds (a
  generic of five type parameters, each counting down a table of ten, has 100,000).
  An instance's name keys each type argument: a literal type, or a union holding
  literal types, by its literal text (a union in sorted order), any other type
  by its type id; an argument with neither, such as an anonymous object type,
  is refused with `DerivedTypeArgumentNotNamed`. A type that contains itself
  with no struct reserved between, as in `type J = number | J[]` or as its own
  type argument, has no finite id and is refused with `TypeContainsItself`,
  and a type that holds it, a struct included, has no id either. One derived
  from a declaration in user source is keyed under its declaring module, as a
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
