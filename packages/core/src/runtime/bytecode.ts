import type { List, ReadonlyList } from "../platform/list";
import type { Value } from "./value";

///////////////////////////
// Opcodes
///////////////////////////

/** Brain VM bytecode opcodes. */
export enum Op {
  // Stack manipulation
  /** Pushes `Program.constantPools.values[a]` (residual / non-numeric / non-string pool). */
  PUSH_CONST_VAL = 0,
  POP,
  DUP,
  SWAP,
  /** Pushes `Program.constantPools.numbers[a]` as a NumberValue. */
  PUSH_CONST_NUM = 4,
  /** Pushes `Program.constantPools.strings[a]` as a StringValue. */
  PUSH_CONST_STR = 5,
  /**
   * Pops one value off the operand stack, then writes it to
   * `vstack[top - a]` where `top` is the index of the topmost element
   * AFTER the pop. `STACK_SET_REL 0` writes the popped value to the
   * new topmost slot. Faults `ScriptError` if `a` exceeds the
   * post-pop top index.
   */
  STACK_SET_REL = 6,

  // Variables (stored in the brain by slot index from the program's variableNames pool)
  LOAD_VAR_SLOT = 10,
  STORE_VAR_SLOT,

  // System variables: a brain-global, internal store separate from the
  // variableNames pool. One value slot per registered System; shared across all
  // callsites and not reachable from brain code. STORE_SYSTEM_VAR writes by
  // reference (no deep copy), so a System's state struct mutates in place.
  LOAD_SYSTEM_VAR = 12,
  STORE_SYSTEM_VAR,

  // Control flow
  JMP = 20,
  JMP_IF_FALSE,
  JMP_IF_TRUE,

  // Function calls
  CALL = 30,
  RET,
  /** Spawns a fire-and-forget child-rule fiber for `funcId` (operand `a`). */
  SPAWN_RULE = 32,

  // Host calls (positional arg buffer on stack: vstack[top-argc+1 .. top])
  HOST_CALL = 40,
  HOST_CALL_ASYNC,

  // Action calls (positional arg buffer on stack: vstack[top-argc+1 .. top])
  ACTION_CALL = 42,
  ACTION_CALL_ASYNC,

  // Host action calls by stable registry id (positional arg buffer on stack: vstack[top-argc+1 .. top])
  HOST_ACTION_CALL = 44,
  HOST_ACTION_CALL_ASYNC,

  /**
   * Starts the async host function `a` with the `b` arguments on the stack and
   * keeps no handle: `[arg0 .. arg(b-1)] -> []`. The function is given an
   * `AsyncHandle` of id `NO_HANDLE_ID`, which settles nothing. Legal in every
   * frame, one that may not suspend included.
   */
  HOST_CALL_DETACHED = 46,

  // Async operations and cooperative scheduling
  AWAIT = 50,
  YIELD,

  // Exception handling
  TRY = 60,
  END_TRY,
  THROW,

  // Boundaries
  WHEN_START = 70,
  WHEN_END,
  DO_START,
  DO_END,
  /**
   * Presence-gated WHEN boundary. Captures `__whenResult` exactly as `WHEN_END`
   * does, then gates the DO section on the WHEN-result being present (non-nil):
   * a delivered falsy value (0, "", false, empty collection) runs DO; only nil
   * (absent) skips by the signed `a` offset. Same operand schema as `WHEN_END`
   * (one signed skip offset). The compiler emits this when the WHEN root's
   * bit is its presence: a sensor whose tile carries `PresenceGated`, alone or
   * read by shapers that read a value and produce one other than a Boolean.
   */
  WHEN_END_PRESENT = 74,

  // List operations
  LIST_NEW = 90,
  LIST_PUSH,
  LIST_GET,
  LIST_SET,
  LIST_LEN,
  LIST_POP,
  LIST_SHIFT,
  LIST_REMOVE,
  LIST_INSERT,
  LIST_SWAP,

  // Map operations
  MAP_NEW = 100,
  MAP_SET,
  MAP_GET,
  MAP_HAS,
  MAP_DELETE,

  // Struct operations
  STRUCT_NEW = 110,
  // Reserved opcode slots with no VM handler. Keep these members; removing them renumbers 113+.
  RESERVED_111,
  RESERVED_112,
  STRUCT_COPY_EXCEPT,
  // Reserved opcode slot with no VM handler. Keep this member; removing it renumbers 115+.
  RESERVED_114,
  STRUCT_SET_FIELD,
  STRUCT_DEEP_COPY, // pop value -> push a deep copy (copies structs; no-op otherwise)

  // Generic field access (works with Struct, extensible for custom types)
  GET_FIELD = 120,
  SET_FIELD,

  // Frame-local variables (indexed slots on the current call frame)
  LOAD_LOCAL = 130,
  STORE_LOCAL,

  // Read and store state slot `a` of the current action call site, the storage of an action's top-level variables.
  LOAD_CALLSITE_VAR = 140,
  STORE_CALLSITE_VAR,

  // Type introspection
  TYPE_CHECK = 150,
  INSTANCE_OF,

  // Indirect function calls
  CALL_INDIRECT = 160,
  CALL_INDIRECT_ARGS,
  /**
   * Calls a function value read from an object: `[func, receiver, ...args]` with
   * `a` arguments. A callee that takes a receiver
   * ({@link FunctionBytecode.takesReceiver}) gets the receiver as parameter 0 and
   * the arguments after it; any other callee gets the arguments alone. Surplus
   * arguments are dropped and missing ones are nil.
   */
  CALL_MEMBER_ARGS,

  // Closure operations
  MAKE_CLOSURE = 170,
  LOAD_CAPTURE,

  /**
   * Ends a WHEN boundary: captures the WHEN result into the rule's
   * `__whenResult`, fires when that result is truthy, and on a skip advances the
   * PC by the signed `a` offset past the DO section. Records `DidFire` when it
   * fired, and on a rule that did not fire the firing record of the rule
   * directly above it at its own nesting level.
   */
  WHEN_END_CHAIN = 172,
  /**
   * Ends a WHEN boundary: captures the WHEN result into the rule's
   * `__whenResult`, fires when that result is present (non-nil), and on a skip
   * advances the PC by the signed `a` offset past the DO section. Records
   * `DidFire` when it fired, and on a rule that did not fire the firing record
   * of the rule directly above it at its own nesting level.
   */
  WHEN_END_PRESENT_CHAIN = 173,
}

/** Current bytecode format version. */
export const BYTECODE_VERSION = 1;

///////////////////////////
// Operand schema
///////////////////////////

/**
 * Var-int encoding of a single instruction operand: `uvar` is an unsigned
 * ULEB128 var-int; `svar` is a zigzag + ULEB128 signed var-int.
 */
export type OperandEncoding = "uvar" | "svar";

/** One operand slot in an opcode's {@link OPERAND_SCHEMA} entry. */
export interface OperandSpec {
  /** Var-int encoding used for this operand. */
  readonly encoding: OperandEncoding;
  /**
   * When true, the operand may be absent. Allowed only on the trailing slot.
   * Absence is sentinel-biased on the wire (`0` = absent, `value + 1` =
   * present), so an optional operand always occupies exactly one var-uint.
   */
  readonly optional?: boolean;
}

const UVAR: OperandSpec = { encoding: "uvar" };
const SVAR: OperandSpec = { encoding: "svar" };
const UVAR_OPT: OperandSpec = { encoding: "uvar", optional: true };

/**
 * Per-opcode operand layout for binary instruction serialization, transcribed
 * from the operand columns of `docs/specs/contracts/vm-contract.md`. Each opcode
 * maps to its operands as a contiguous prefix of `a, b, c`, in order. `svar`
 * marks the eight signed rel-offset opcodes (`JMP`, `JMP_IF_FALSE`,
 * `JMP_IF_TRUE`, `WHEN_END`, `WHEN_END_PRESENT`, `WHEN_END_CHAIN`,
 * `WHEN_END_PRESENT_CHAIN`, `TRY`); the optional trailing `b` marks the four
 * typeId-carrying constructors (`LIST_NEW`, `MAP_NEW`, `STRUCT_NEW`,
 * `STRUCT_COPY_EXCEPT`); every other operand is `uvar`.
 */
export const OPERAND_SCHEMA: Readonly<Record<Op, readonly OperandSpec[]>> = {
  [Op.PUSH_CONST_VAL]: [UVAR],
  [Op.POP]: [],
  [Op.DUP]: [],
  [Op.SWAP]: [],
  [Op.PUSH_CONST_NUM]: [UVAR],
  [Op.PUSH_CONST_STR]: [UVAR],
  [Op.STACK_SET_REL]: [UVAR],
  [Op.LOAD_VAR_SLOT]: [UVAR],
  [Op.STORE_VAR_SLOT]: [UVAR],
  [Op.LOAD_SYSTEM_VAR]: [UVAR],
  [Op.STORE_SYSTEM_VAR]: [UVAR],
  [Op.JMP]: [SVAR],
  [Op.JMP_IF_FALSE]: [SVAR],
  [Op.JMP_IF_TRUE]: [SVAR],
  [Op.CALL]: [UVAR, UVAR],
  [Op.RET]: [],
  [Op.SPAWN_RULE]: [UVAR],
  [Op.HOST_CALL]: [UVAR, UVAR, UVAR],
  [Op.HOST_CALL_ASYNC]: [UVAR, UVAR, UVAR],
  [Op.ACTION_CALL]: [UVAR, UVAR, UVAR],
  [Op.ACTION_CALL_ASYNC]: [UVAR, UVAR, UVAR],
  [Op.HOST_ACTION_CALL]: [UVAR, UVAR, UVAR],
  [Op.HOST_ACTION_CALL_ASYNC]: [UVAR, UVAR, UVAR],
  [Op.HOST_CALL_DETACHED]: [UVAR, UVAR, UVAR],
  [Op.AWAIT]: [],
  [Op.YIELD]: [],
  [Op.TRY]: [SVAR],
  [Op.END_TRY]: [],
  [Op.THROW]: [],
  [Op.WHEN_START]: [],
  [Op.WHEN_END]: [SVAR],
  [Op.DO_START]: [],
  [Op.DO_END]: [],
  [Op.WHEN_END_PRESENT]: [SVAR],
  [Op.WHEN_END_CHAIN]: [SVAR],
  [Op.WHEN_END_PRESENT_CHAIN]: [SVAR],
  [Op.LIST_NEW]: [UVAR, UVAR_OPT],
  [Op.LIST_PUSH]: [],
  [Op.LIST_GET]: [],
  [Op.LIST_SET]: [],
  [Op.LIST_LEN]: [],
  [Op.LIST_POP]: [],
  [Op.LIST_SHIFT]: [],
  [Op.LIST_REMOVE]: [],
  [Op.LIST_INSERT]: [],
  [Op.LIST_SWAP]: [],
  [Op.MAP_NEW]: [UVAR, UVAR_OPT],
  [Op.MAP_SET]: [],
  [Op.MAP_GET]: [],
  [Op.MAP_HAS]: [],
  [Op.MAP_DELETE]: [],
  [Op.STRUCT_NEW]: [UVAR, UVAR_OPT],
  // Reserved (see Op enum).
  [Op.RESERVED_111]: [],
  [Op.RESERVED_112]: [],
  [Op.RESERVED_114]: [],
  [Op.STRUCT_COPY_EXCEPT]: [UVAR, UVAR_OPT],
  [Op.STRUCT_SET_FIELD]: [UVAR],
  [Op.STRUCT_DEEP_COPY]: [],
  [Op.GET_FIELD]: [],
  [Op.SET_FIELD]: [],
  [Op.LOAD_LOCAL]: [UVAR],
  [Op.STORE_LOCAL]: [UVAR],
  [Op.LOAD_CALLSITE_VAR]: [UVAR],
  [Op.STORE_CALLSITE_VAR]: [UVAR],
  [Op.TYPE_CHECK]: [UVAR],
  [Op.INSTANCE_OF]: [UVAR],
  [Op.CALL_INDIRECT]: [UVAR],
  [Op.CALL_INDIRECT_ARGS]: [UVAR],
  [Op.CALL_MEMBER_ARGS]: [UVAR],
  [Op.MAKE_CLOSURE]: [UVAR, UVAR],
  [Op.LOAD_CAPTURE]: [UVAR],
};

///////////////////////////
// Bytecode Structures
///////////////////////////

/** Single VM instruction: opcode plus up to three operands. */
export interface Instr {
  op: Op;
  a?: number;
  b?: number;
  c?: number;
}

/**
 * Checks an {@link Instr}'s operands against its opcode's {@link OPERAND_SCHEMA}
 * entry. Returns a human-readable reason when the opcode has no schema entry, the
 * operands are not a contiguous `a, b, c` prefix, or the operand count falls
 * outside the schema's required..total range; returns `undefined` when the
 * operand shape is valid. Validates operand shape (arity, contiguity) only, not
 * operand values.
 *
 * @param instr - Instruction to check.
 */
export function instrOperandMismatch(instr: Instr): string | undefined {
  const schema = OPERAND_SCHEMA[instr.op as keyof typeof OPERAND_SCHEMA] as readonly OperandSpec[] | undefined;
  if (schema === undefined) {
    return `unknown opcode ${instr.op}`;
  }

  let defined: number;
  if (instr.a === undefined) {
    if (instr.b !== undefined || instr.c !== undefined) {
      return `opcode ${instr.op} operands are not a contiguous a,b,c prefix`;
    }
    defined = 0;
  } else if (instr.b === undefined) {
    if (instr.c !== undefined) {
      return `opcode ${instr.op} operands are not a contiguous a,b,c prefix`;
    }
    defined = 1;
  } else {
    defined = instr.c === undefined ? 2 : 3;
  }

  let total = 0;
  let required = 0;
  for (const spec of schema) {
    total += 1;
    if (!spec.optional) {
      required += 1;
    }
  }
  if (defined < required || defined > total) {
    return `opcode ${instr.op} expects ${required}..${total} operands, got ${defined}`;
  }
  return undefined;
}

/** Compiled function body: instruction list plus param/local counts and optional metadata. */
export interface FunctionBytecode {
  code: List<Instr>;
  numParams: number;
  /** Total number of local variable slots (includes params). Defaults to numParams. */
  numLocals?: number;
  name?: string;
  maxStackDepth?: number;
  /**
   * Type-table index of the context struct type injected as the function's
   * implicit first argument. Absent when the function takes no injected
   * context.
   */
  injectCtxTypeIdx?: number;
  /**
   * Whether parameter 0 is a receiver: the object a call of the function is
   * written on. The receiver is counted in `numParams`, so a function that takes
   * one has `numParams` of at least 1. `CALL_MEMBER_ARGS` passes it from the
   * stack, `CALL_INDIRECT` and `CALL_INDIRECT_ARGS` pass nil for it, and `CALL`
   * passes it as its first argument. Absent means false.
   */
  takesReceiver?: boolean;
}

/**
 * Whether `op` is a call instruction: `HOST_CALL`, `HOST_CALL_ASYNC`,
 * `HOST_CALL_DETACHED`, `ACTION_CALL`, `ACTION_CALL_ASYNC`,
 * `HOST_ACTION_CALL` or `HOST_ACTION_CALL_ASYNC`. Operand `c` of a call
 * instruction is its call-site operand.
 */
export function isCallInstruction(op: Op): boolean {
  return (
    op === Op.HOST_CALL ||
    op === Op.HOST_CALL_ASYNC ||
    op === Op.HOST_CALL_DETACHED ||
    op === Op.ACTION_CALL ||
    op === Op.ACTION_CALL_ASYNC ||
    op === Op.HOST_ACTION_CALL ||
    op === Op.HOST_ACTION_CALL_ASYNC
  );
}

/**
 * The call-site count of `functions`: one more than the largest call-site
 * operand of any call instruction ({@link isCallInstruction}) they hold, and 0
 * when they hold none.
 */
export function callSiteCount(functions: ReadonlyList<FunctionBytecode>): number {
  let count = 0;
  for (let i = 0; i < functions.size(); i++) {
    const code = functions.get(i)!.code;
    for (let j = 0; j < code.size(); j++) {
      const instr = code.get(j)!;
      if (isCallInstruction(instr.op)) {
        const instrCount = (instr.c ?? 0) + 1;
        if (instrCount > count) {
          count = instrCount;
        }
      }
    }
  }
  return count;
}

/**
 * Three parallel typed constant pools carried by every {@link Program}.
 * Pool indices are independent: the same numeric `idx` in `numbers`,
 * `strings`, and `values` references unrelated entries.
 */
export interface ConstantPools {
  /** Raw `number` values pushed by `PUSH_CONST_NUM` (wrapped into `NumberValue` at runtime). */
  numbers: List<number>;
  /** Raw `string` values pushed by `PUSH_CONST_STR`. */
  strings: List<string>;
  /**
   * Residual heterogeneous pool addressed by `PUSH_CONST_VAL`. Carries every
   * `Value` shape that is not a plain number or string: `Nil`, `Boolean`,
   * `Enum`, `List`, `Map`, `Struct`, `Function`, etc.
   */
  values: List<Value>;
}

/**
 * Per-pool offsets used by the linker when concatenating constant pools
 * across artifacts.
 */
export interface ConstantOffsets {
  numbers: number;
  strings: number;
  values: number;
}
