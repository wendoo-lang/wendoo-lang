/**
 * Observable trace: a deterministic, line-oriented ASCII rendering of one VM
 * run's externally observable effects under a scripted input schedule. Two VM
 * implementations fed the same program and schedule produce byte-identical
 * traces. This module renders the core line kinds: the ones any VM emits from
 * the shared `VmEvents` seam and the replayed schedule.
 *
 * The grammar is `docs/specs/contracts/observable-trace.md`. It is LOCKED: any
 * change bumps {@link OBSERVABLE_TRACE_FORMAT_VERSION} and regenerates every
 * committed trace.
 */

import { type ListValue, NativeType, type ReadonlyList, type StructValue, type Value } from "@wendoo/core/app";
import { bufferToHex, type NumberPrecision, type VmEvents } from "@wendoo/core/runtime";

/** Current observable trace format version. */
export const OBSERVABLE_TRACE_FORMAT_VERSION = 3;

/** Construction options for {@link ObservableTraceWriter}. */
export interface ObservableTraceOptions {
  /** Numeric device-profile id of the traced program's binary envelope. */
  readonly profileId: number;

  /** Profile numeric precision; selects the numeric bit-pattern width. */
  readonly precision: NumberPrecision;
}

/** Value token standing in for a value kind the trace format does not render. */
const OPAQUE_VALUE_TOKEN = "opaque";

function hexU32(value: number): string {
  return (value >>> 0).toString(16);
}

function hexPadded(value: number, width: number): string {
  return (value >>> 0).toString(16).padStart(width, "0");
}

function numberBits(value: number, precision: NumberPrecision): string {
  if (precision === "f32") {
    const view = new DataView(new ArrayBuffer(4));
    view.setFloat32(0, value);
    return hexPadded(view.getUint32(0), 8);
  }
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  return hexPadded(view.getUint32(0), 8) + hexPadded(view.getUint32(4), 8);
}

function quoted(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let out = '"';
  for (const byte of bytes) {
    if (byte === 0x22) {
      out += '\\"';
    } else if (byte === 0x5c) {
      out += "\\\\";
    } else if (byte >= 0x20 && byte <= 0x7e) {
      out += String.fromCharCode(byte);
    } else {
      out += `\\x${hexPadded(byte, 2)}`;
    }
  }
  return `${out}"`;
}

/** The ` added <count>` part of a struct's token, or nothing for a value with no added field. */
function addedCountPart(value: StructValue): string {
  return value.added === undefined ? "" : ` added ${hexU32(value.added.size())}`;
}

/** The ` "<name>" <value>` part of each added field of `value`, in order. */
function addedFieldsPart(value: StructValue, precision: NumberPrecision, numbers: Map<Value, number>): string {
  let text = "";
  value.added?.forEach((field) => {
    text += ` ${quoted(field.name)} ${valueToken(field.value, precision, numbers)}`;
  });
  return text;
}

/**
 * The value token of `value`. `numbers` holds the number of each struct and list
 * printed so far within one top-level value, in print order, and gains the ones
 * this token prints; omit it for the top-level value.
 */
function valueToken(value: Value, precision: NumberPrecision, numbers = new Map<Value, number>()): string {
  switch (value.t) {
    case NativeType.Void:
      return "void";
    case NativeType.Nil:
      return "nil";
    case NativeType.Boolean:
      return `bool ${value.v ? "1" : "0"}`;
    case NativeType.Number:
      return `number ${numberBits(value.v, precision)}`;
    case NativeType.String:
      return `string ${quoted(value.v)}`;
    case NativeType.Enum:
      return `enum ${quoted(value.v)}`;
    case NativeType.Buffer:
      return `buffer ${bufferToHex(value)}`;
    case NativeType.Struct:
    case NativeType.List: {
      const printed = numbers.get(value);
      if (printed !== undefined) {
        return `ref ${hexU32(printed)}`;
      }
      numbers.set(value, numbers.size);
      return containerToken(value, precision, numbers);
    }
    default:
      return OPAQUE_VALUE_TOKEN;
  }
}

/** The token of a struct or list printed for the first time: its head, its slots or elements, its added fields. */
function containerToken(
  value: StructValue | ListValue,
  precision: NumberPrecision,
  numbers: Map<Value, number>
): string {
  const items = value.t === NativeType.Struct && value.native !== undefined ? undefined : value.v;
  let text = OPAQUE_VALUE_TOKEN;
  if (items !== undefined) {
    text = `${value.t === NativeType.List ? "list" : "struct"} ${hexU32(items.size())}`;
  }
  if (value.t === NativeType.Struct) {
    text += addedCountPart(value);
  }
  items?.forEach((item) => {
    text += ` ${valueToken(item, precision, numbers)}`;
  });
  return value.t === NativeType.Struct ? text + addedFieldsPart(value, precision, numbers) : text;
}

/**
 * Accumulates observable-trace events and renders the canonical trace text.
 * The rendering is deterministic: equal event sequences produce byte-identical
 * traces. Construction emits the three-line header; each event method appends
 * one line.
 */
export class ObservableTraceWriter {
  private readonly precision: NumberPrecision;
  private out: string;

  constructor(options: ObservableTraceOptions) {
    this.precision = options.precision;
    this.out =
      `mctrace ${hexU32(OBSERVABLE_TRACE_FORMAT_VERSION)}\n` +
      `profile ${hexU32(options.profileId)}\n` +
      `precision ${options.precision}\n`;
  }

  /**
   * Records one scheduled think boundary.
   *
   * @param ordinal - 1-based tick ordinal within the schedule.
   * @param time - Cumulative scheduled time stamped on the execution context.
   * @param dt - Time delta stamped on the execution context.
   */
  tick(ordinal: number, time: number, dt: number): void {
    this.line(`tick ${hexU32(ordinal)} time ${numberBits(time, this.precision)} dt ${numberBits(dt, this.precision)}`);
  }

  /**
   * Records one completed synchronous host-bound action dispatch.
   *
   * @param actionId - Stable registry id of the dispatched action.
   * @param callSiteId - Call-site id the dispatch was bound to.
   * @param args - Positional arg buffer as received by the binding.
   * @param result - Value the call returned.
   */
  hostActionCall(actionId: number, callSiteId: number, args: ReadonlyList<Value>, result: Value): void {
    this.line(`${this.callPrefix("action", actionId, callSiteId, args)} result ${valueToken(result, this.precision)}`);
  }

  /**
   * Records one asynchronous host-bound action dispatch.
   *
   * @param actionId - Stable registry id of the dispatched action.
   * @param callSiteId - Call-site id the dispatch was bound to.
   * @param args - Positional arg buffer as received by the binding.
   */
  hostActionCallAsync(actionId: number, callSiteId: number, args: ReadonlyList<Value>): void {
    this.line(`${this.callPrefix("action", actionId, callSiteId, args)} async`);
  }

  /**
   * Records one completed synchronous bytecode-bound action dispatch.
   *
   * @param actionSlot - Index of the action in the program's action table.
   * @param callSiteId - Call-site id the dispatch was bound to.
   * @param args - The body's parameter slots as it left them.
   * @param result - Value the body returned.
   */
  bytecodeActionCall(actionSlot: number, callSiteId: number, args: ReadonlyList<Value>, result: Value): void {
    this.line(`${this.callPrefix("tile", actionSlot, callSiteId, args)} result ${valueToken(result, this.precision)}`);
  }

  /**
   * Records one asynchronous bytecode-bound action dispatch.
   *
   * @param actionSlot - Index of the action in the program's action table.
   * @param callSiteId - Call-site id the dispatch was bound to.
   * @param args - Positional arg buffer the dispatch passed.
   */
  bytecodeActionCallAsync(actionSlot: number, callSiteId: number, args: ReadonlyList<Value>): void {
    this.line(`${this.callPrefix("tile", actionSlot, callSiteId, args)} async`);
  }

  /**
   * Records one fiber fault.
   *
   * @param fiberId - Id of the faulted fiber.
   * @param code - Numeric wire-stable `ErrorCode` of the fault.
   */
  fiberFault(fiberId: number, code: number): void {
    this.line(`fault ${hexU32(fiberId)} ${hexU32(code)}`);
  }

  /** Returns the accumulated canonical trace text. */
  render(): string {
    return this.out;
  }

  private callPrefix(verb: string, id: number, callSiteId: number, args: ReadonlyList<Value>): string {
    let text = `${verb} ${hexU32(id)} site ${hexU32(callSiteId)} args ${hexU32(args.size())}`;
    for (let i = 0; i < args.size(); i++) {
      text += ` ${valueToken(args.get(i), this.precision)}`;
    }
    return text;
  }

  private line(text: string): void {
    this.out += `${text}\n`;
  }
}

/**
 * Builds the runtime event hooks that record a run's action dispatches and
 * fiber faults into `writer`. Pass the result as the `vmEvents` of the
 * `BrainRuntime` under trace.
 *
 * @param writer - Trace writer the observed events are appended to.
 */
export function observableTraceVmEvents(writer: ObservableTraceWriter): VmEvents {
  return {
    onFiberFault: (payload) => {
      writer.fiberFault(payload.fiberId, payload.err.code);
    },
    onHostActionReturn: (payload) => {
      if (payload.binding === "bytecode") {
        if (payload.result === undefined) {
          writer.bytecodeActionCallAsync(payload.actionId, payload.callSiteId, payload.args);
          return;
        }
        writer.bytecodeActionCall(payload.actionId, payload.callSiteId, payload.args, payload.result);
        return;
      }
      if (payload.result === undefined) {
        writer.hostActionCallAsync(payload.actionId, payload.callSiteId, payload.args);
        return;
      }
      writer.hostActionCall(payload.actionId, payload.callSiteId, payload.args, payload.result);
    },
  };
}
