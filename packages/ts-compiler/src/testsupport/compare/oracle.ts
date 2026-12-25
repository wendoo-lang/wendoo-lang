import { posix } from "node:path";
import { createContext, runInContext } from "node:vm";
import ts from "typescript";
import { checkerOptions } from "../../compiler/project.js";
import {
  CHANGED,
  HOST_ENUMS,
  type HostCall,
  type HostStruct,
  hostStandIn,
  hostState,
  hostStruct,
  paramType,
  seenByUserCode,
} from "./host.js";
import type { OracleOutcome } from "./outcome.js";
import { filesOf, type Row } from "./row.js";
import { valueText } from "./value-text.js";

/** Milliseconds a row may run in JavaScript. */
const TIME_LIMIT = 1000;

/** Evaluated in the realm of a row before its code. The ambient declaration gives `keys` and `values` of a map as lists. */
const PRELUDE = `
globalThis.Map = class Map extends globalThis.Map {
  keys() { return Array.from(super.keys()); }
  values() { return Array.from(super.values()); }
};
`;

/** Runs the entry in the realm of the row, so that its promises settle there, and reports how it ends. */
const DRIVER = `
{
  const done = (value) => { report({ value }); };
  const threw = (error) => { report({ error }); };
  try {
    const given = callEntry();
    if (given instanceof Promise) given.then(done, threw); else done(given);
  } catch (error) { threw(error); }
}
`;

/** An `error` a row threw, as text. It may be any value, of another realm. */
function errorText(error: unknown): string {
  const { name, message } = Object(error) as { name?: unknown; message?: unknown };
  return message === undefined ? String(error) : `${String(name)}: ${String(message)}`;
}

/** The object TypeScript's code has for an enum of `members`: each key to its value, and each number value back to its key. */
function enumObject(members: readonly (readonly [string, string | number])[]): Record<string, string | number> {
  const object: Record<string, string | number> = {};
  for (const [key, value] of members) {
    object[key] = value;
    if (typeof value === "number") object[value] = key;
  }
  return object;
}

/** The first of the host struct types `names` all of whose fields `value` has, or the first of all. */
function memberOf(names: readonly string[], value: unknown): HostStruct {
  const structs = names.map((name) => hostStruct(name)!);
  return structs.find(({ fields }) => fields.every(({ name }) => name in Object(value))) ?? structs[0];
}

/** What the host method of `call` gives, with every field of the values it is given found by name. */
function resultOf({ method, struct, receiver, args }: HostCall): unknown {
  const { uses } = method;
  switch (uses?.does) {
    case undefined:
      return seenByUserCode(method.returns, method.result);
    case "read": {
      if (uses.receiver) return valueText(hostState(struct, receiver));
      const parts = method.params.map(({ type }, i) => {
        const { names, isList } = paramType(type);
        const read = (value: unknown): unknown => hostState(memberOf(names, value), value);
        return isList ? (args[i] as unknown[]).map(read) : read(args[i]);
      });
      return parts.map(valueText).join(" ");
    }
    case "change":
      (args[0] as Record<string, unknown>)[uses.field] = CHANGED;
      return undefined;
    case "same":
      return args[0] === args[1] ? 1 : 0;
  }
}

/** What a source gives the `System` of the module `wendoo`. */
interface SystemConfig {
  readonly name: string;
  readonly state: object;
  readonly init?: (ctx: unknown) => void;
  readonly think?: (ctx: unknown) => void;
}

/** The value of a System declared with `config`: its `state`, with each method of `config` defined on it as a property. */
function systemStandIn(config: SystemConfig): object {
  const { name, state, init, think, ...methods } = Object.getOwnPropertyDescriptors(config);
  return Object.defineProperties(config.state, methods);
}

/**
 * What TypeScript's own output of `row` gives in Node: `transpileModule` of
 * each file under the options the compiler type-checks with, as CommonJS
 * modules, with stand-ins for the module `wendoo`, the context and the host
 * values. The `init` of each System runs before the tile, and no `think` does.
 * `none` when the row uses what has no stand-in, runs in a brain, or does not
 * end. Throws nothing a row throws.
 */
export function askOracle(row: Row): OracleOutcome {
  if (row.run) return { kind: "none", reason: "it runs in a brain" };

  let missing: string | undefined;
  /** An object of `known` members; a read of any other notes that the row cannot be judged. */
  const standIn = (name: string, known: Record<string, unknown>): Record<string, unknown> =>
    new Proxy(known, {
      get(target, key) {
        if (typeof key === "string" && !Object.hasOwn(target, key)) missing ??= `${name}.${key}`;
        return Reflect.get(target, key);
      },
    });

  const context = createContext({}, { microtaskMode: "afterEvaluate" });
  runInContext(PRELUDE, context);
  const realm = context as {
    Promise: PromiseConstructor;
    Math: Math;
    callEntry: () => unknown;
    report: (end: { value: unknown } | { error: unknown }) => void;
  };
  realm.Promise = runInContext("Promise", context) as PromiseConstructor;
  realm.Math = runInContext("Math", context) as Math;
  realm.Math.random = () => {
    missing ??= "Math.random";
    return 0;
  };
  Object.defineProperty(context, "Buffer", {
    get() {
      missing ??= "Buffer";
      return undefined;
    },
  });

  /** The `init` of each System of the row, in the order the modules run: those of an imported module first. */
  const systemInits: ((ctx: unknown) => void)[] = [];

  const spec = (): object => ({});
  const wendoo = standIn("wendoo", {
    __esModule: true,
    Sensor: (config: unknown) => config,
    Actuator: (config: unknown) => config,
    StructType: () => (value: unknown) => value,
    System: (config: SystemConfig) => {
      const system = systemStandIn(config);
      systemInits.push((ctx) => config.init?.call(system, ctx));
      return system;
    },
    modifier: spec,
    param: spec,
    choice: spec,
    optional: spec,
    repeated: spec,
    conditional: spec,
    seq: spec,
    NumberType: {},
    StringType: {},
    BooleanType: {},
    BufferType: {},
    ...Object.fromEntries(HOST_ENUMS.map(({ name, members }) => [name, enumObject(members)] as const)),
  });

  const files = filesOf(row);
  const compilerOptions = { ...checkerOptions, module: ts.ModuleKind.CommonJS };
  const emitted = new Map(
    Object.entries(files).map(
      ([path, source]) => [path, ts.transpileModule(source, { fileName: path, compilerOptions }).outputText] as const
    )
  );
  const loaded = new Map<string, { exports: Record<string, unknown> }>();
  const load = (path: string): Record<string, unknown> => {
    const known = loaded.get(path);
    if (known) return known.exports;
    const module = { exports: {} };
    loaded.set(path, module);
    const evaluate = runInContext(`(function (exports, require, module) {${emitted.get(path)}\n})`, context, {
      filename: path,
    }) as (exports: object, require: (name: string) => unknown, module: object) => void;
    evaluate(module.exports, (name) => (name === "wendoo" ? wendoo : load(resolve(path, name))), module);
    return module.exports;
  };
  const resolve = (from: string, name: string): string => {
    const path = posix.join(posix.dirname(from), name);
    const found = [path, `${path}.ts`, path.replace(/\.js$/, ".ts"), `${path}/index.ts`].find((p) =>
      Object.hasOwn(files, p)
    );
    if (found === undefined || name[0] !== ".") {
      missing ??= `the module ${name}`;
      throw new Error(`no module ${name}`);
    }
    return found;
  };

  const answer = (call: HostCall): unknown => {
    const result = resultOf(call);
    return call.method.async ? new realm.Promise((settle) => settle(result)) : result;
  };
  const given = Object.entries(row.hostValues ?? {}).map(([name, type]) => {
    const struct = hostStruct(type)!;
    return { name, struct, value: hostStandIn(struct, answer) };
  });

  let end: { value: unknown } | { error: unknown } | undefined;
  realm.report = (reported) => {
    end = reported;
  };
  realm.callEntry = () => {
    const tile = load("entry.ts").default as {
      onPageEntered?: (ctx: unknown) => void;
      onExecute: (ctx: unknown, args: unknown) => unknown;
    };
    const ctx = standIn("ctx", { time: 0, dt: 0, tick: 0 });
    for (const init of systemInits) init(ctx);
    tile.onPageEntered?.(ctx);
    return tile.onExecute(ctx, Object.fromEntries(given.map(({ name, value }) => [name, value])));
  };
  try {
    runInContext(DRIVER, context, { timeout: TIME_LIMIT });
  } catch (e) {
    if ((e as { code?: string }).code !== "ERR_SCRIPT_EXECUTION_TIMEOUT") throw e;
    return { kind: "none", reason: "it does not end in JavaScript" };
  }

  if (missing !== undefined) return { kind: "none", reason: `there is no stand-in for ${missing}` };
  if (end === undefined) return { kind: "none", reason: "the promise it gives does not settle" };
  if ("error" in end) return { kind: "throws", message: errorText(end.error) };
  return {
    kind: "value",
    text: valueText(end.value),
    hostState: Object.fromEntries(
      given.map(({ name, struct, value }) => [name, valueText(hostState(struct, value))] as const)
    ),
  };
}
