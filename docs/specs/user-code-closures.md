---
title: user-code closures (variables a nested function shares with its enclosing function)
status: Accepted
# Active status:   Draft -> Review -> Accepted -> Committed -> In-Progress -> Shipped
# Terminal status: Rejected | Withdrawn | Superseded (set superseded-by)
created: 2026-12-04
updated: 2026-12-24
---

# Spec: user-code closures

What a variable of an enclosing function is to a nested function that uses it, in a
TypeScript-authored action: one shared binding, as in TypeScript. The rule covers reads
and writes from either side, nested functions that outlive their enclosing function,
nested functions made in loops, nested function declarations, and what `this` means in a
nested function.

## The rule

- A variable of an enclosing function that a nested function reads or assigns is one
  binding. The enclosing function and every nested function that uses the variable read
  and write that binding, at any depth of nesting; a write from any of them is seen by
  all of them.
- The binding lives as long as any function that uses it can run. A nested function
  returned from its enclosing function, or stored in a variable, list, map, or field, or
  in a module-level variable across runs of the action, reads and writes the same binding
  each time it runs.
- A name in a nested function resolves to the binding TypeScript resolves it to. A
  variable of an enclosing function shadows a module-level variable of the same name, in
  reads and in writes, wherever in its scope the variable is declared, after the nested
  function included.
- Changing a value a binding holds -- `out.push(x)`, `m.set(k, v)`, `o.n += x` -- is not
  an assignment to the binding: every holder of that value sees the change, as in
  TypeScript.

### Variables

The rule covers every binding a function declares: a parameter, a destructured parameter
included; a `let` or `const`, each name of a destructuring declaration included; a loop
variable; the name of a nested function declaration; and the name of a named function
expression, inside its own body. An argument slot `args.<name>` of an action's
`onExecute` is a binding of `onExecute` and follows the rule as a parameter does. It is
assignable in `onExecute` and in a nested function alike: `args.<name> = v`, its compound
forms, and `++` and `--` write the argument's binding. Module-level variables and static
class fields belong to no function; every function reads and writes them directly, and
this spec does not change them. The validator rejects `var`, so no function-scoped
binding exists.

### Nested functions

The rule covers every function written inside another function's body -- an arrow
function, a function expression, a nested function declaration, and a method of an
object literal -- in any position: an argument to a list or map member such as
`forEach`, `map`, `filter`, `reduce`, `sort`, or `Map.forEach`; an argument to a user
function; an initializer; a returned value; a field value. An `async` nested function is
not supported; Not supported covers it.

## `this` in a nested function

- In an arrow function, `this` is the enclosing function's `this`, at any depth of arrow
  nesting: the instance in a class constructor, method, or accessor; the System's state in
  a System's `init`, `think`, or method; the class in a static method, so `this.count`
  names the static member. Every use of `this` that the enclosing function allows -- a
  field read, a field store and its compound forms, `++` and `--`, a method call -- works
  the same in the arrow function.
- In any other nested function, `this` is the receiver the call supplies. TypeScript
  rejects a use of it in a function expression or nested function declaration that
  declares no `this` parameter; Not supported covers the rest.
- A `this` parameter is a type annotation only, as in the JavaScript TypeScript emits: it
  takes no argument position, so `function (this: void, x: number)` takes one argument.

## Loop bindings

Each iteration of a loop has its own bindings, as in TypeScript.

- A `let` or `const` declared in a loop body is a fresh binding on each iteration. A
  declaration with no initializer starts its iteration holding nothing.
- The variable of a `for...of` or `for...in` loop is a fresh binding on each iteration.
- The variables declared in a `for` header are copied into fresh bindings before each
  iteration's condition, and the header's update writes the new iteration's bindings. A
  nested function made in an iteration keeps that iteration's bindings: it sees every
  write made to them in that iteration, by the body or by itself, and none made in a
  later iteration.

## Nested function declarations

A nested function declaration is hoisted with its binding, as in TypeScript. Its function
exists from the start of the enclosing block, so a call that precedes the declaration
runs it, a declaration calls itself by its name, and two declarations in one block call
each other. A call that runs a nested function before a `let` or `const` it reads is
initialized reads nothing from that binding, where TypeScript throws; this is a stated
departure.

## Representation

The compiler gives each binding the cheapest storage that keeps the rule.

- A binding that no nested function uses is a local of its function.
- A binding that nested functions use is copied into each of them as that function is
  made, if the binding cannot change after any of them is made: it is assigned only by
  its declaration, and no nested function that uses it is made before it is initialized.
  The per-iteration store of a loop variable, and a `for` header's update, initialize the
  next iteration's binding and are not assignments to the current one.
- Every other binding a nested function uses is held in a cell: a one-element list, made
  with the existing list operations each time the binding's scope is entered (on every
  iteration, for a loop body), read and written at index 0 by the enclosing function and
  by every nested function, and carried into a nested function as an ordinary capture. A
  parameter held in a cell moves into its cell when the function is entered.

No source construct observes a cell; a read through one yields the binding's value. A
cell costs one list allocation; a read through it costs two instructions more than a
plain read, and a write about three more than a plain write. The debug metadata marks a
local held in a cell with a storage kind of its own, so an inspector reads the binding's
value and not the cell.

## Not supported

- **A receiver `this` in a nested function that is not an arrow function.** A use of
  `this` in a method of an object literal, or in a function expression or nested function
  declaration whose `this` parameter has a type other than `void`, fails with
  `NestedFunctionReceiverThis`. Such a `this` is the receiver its call supplies. A
  call supplies a receiver only to a method of a class read as a value, and only when the
  call is written on an object (`o.f(...)`); an arrow function, or an ordinary parameter,
  expresses the same code.
- **An `async` nested function.** Declaring an `async` arrow function, function
  expression, nested function declaration, or method of an object literal inside another
  function's body fails with `AsyncNestedFunctionNotSupported`. A call to an `async`
  function in a TypeScript-authored action completes inside its caller, where TypeScript
  returns at the first `await`, so the binding rule alone would give results that differ
  from TypeScript.

## What does not change

No VM, opcode, bytecode-format, or VM-contract change, and no new host function. A cell
is an ordinary list value and a capture is an ordinary capture: making a nested
function, calling it, and reading its captures use the existing operations as the VM
contract defines them, so every VM that runs compiled actions runs this spec's output
unchanged. Module-level variables, static class fields, and System state keep their
storage, and the list and map members that take a callback call it with the existing
indirect-call operations.

## Enforcement and testing

- **Compiler tests** compile user-code sources through the project harness, run them, and
  pin each result to the value TypeScript computes for the same source. They cover:
  - a read of an enclosing `const`, `let`, parameter, destructured name, `this`, and
    `args.<name>`, and of a module-level variable;
  - a read after the enclosing function reassigns the variable, after the nested function
    has run once, and of a variable declared after the nested function, among them a
    local that shadows a module-level variable;
  - `=`, a compound assignment, `??=`, and prefix and postfix `++` on an enclosing `let`,
    a parameter, and a destructured name, from an arrow function and from a function
    expression, in the callbacks of `forEach`, `map`, `filter`, `reduce`, `sort`, and
    `Map.forEach`, and in a callback passed to a user function;
  - `=`, a compound assignment, and `++` on `args.<name>` in `onExecute` and from a
    callback, and a later read in `onExecute` that sees each write;
  - a callback that changes a list, a map, a struct, and a class instance held in a
    `const`;
  - a write two nested functions deep to a variable two scopes out, and a nested function
    that assigns a variable of the nested function enclosing it;
  - a returned nested function, one stored in a variable and in a list, and one kept in
    a module-level variable across two runs, each reading and assigning its captured
    variable; two nested functions sharing one binding;
  - nested functions made in a `for (let ...)`, `for...of`, `for...in`, and `while` loop,
    one that assigns the `for` header variable, one that reads a body variable written
    after the nested function is made, and a body `let` with no initializer;
  - a nested function declaration that assigns an enclosing variable, is called before
    its position, calls itself, and calls a sibling declaration that calls it back, and
    a read before initialization giving nothing;
  - a module-level `let` and a static class field assigned from a callback, and a local
    that shadows a module-level variable assigned from a callback, the module-level
    variable keeping its value;
  - `this` in an arrow function inside a class constructor, method, and static method and
    inside a System method, for a field read, a field store, a compound store, and `++`;
  - a `this: void` parameter;
  - a binding holding a struct-type value, reassigned in a nested function.
- **The callback that assigns.** `let total = 0; xs.forEach(x => { total = total + x; });`
  compiles and leaves `total` holding the sum. No test source that TypeScript accepts
  reports `UndefinedVariable` for a name TypeScript resolves.
- **Diagnostic tests** match `NestedFunctionReceiverThis` for `this` in a method of an
  object literal and in a function expression with a `this: Acc` parameter, and
  `AsyncNestedFunctionNotSupported` for an `async` arrow function, function expression,
  nested function declaration, and object-literal method.
- **Representation tests** pin the emitted structure: no cell for a binding no nested
  function uses, nor for one that qualifies for copying; one cell per scope entry for a
  binding a nested function assigns, one per iteration in a loop body, and a fresh one
  per iteration for a `for` header variable held in a cell; and the cell storage kind in
  the debug metadata for a local held in a cell.
- **User docs** for TypeScript authors state the departure for a read before
  initialization, the `this` that is not supported, and the `async` nested function that
  is not supported.

## Scope

The work is in the user-code compiler's lowering: a binding analysis over each function
body, keyed by the TypeScript checker's symbols rather than by names; cell creation,
reads, and writes on every path that reads or stores a variable (plain, compound, and
logical assignment, `++` and `--`, declarations, destructuring, parameters, and loop
variables); captures of cells, of `this`, and of argument slots; writes to argument
slots; per-iteration bindings in loops; hoisting of nested function declarations; the
debug-metadata storage kind for a local held in a cell; and two new diagnostics. Outside
this spec: what a call to an `async` function does -- when it suspends, and what a call
that is not awaited does; destructuring assignment such as `[a, b] = [b, a]`, whose
targets follow this spec's bindings; and a class declared inside a function body.
