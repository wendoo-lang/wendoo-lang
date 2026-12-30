import { Error } from "../platform/error";
import type { ReadonlyList } from "../platform/list";
import { TARGET_FUNC_ID_BASE } from "../runtime/abi-ids";
import { type Instr, Op } from "../runtime/bytecode";
import { bag } from "../runtime/call-spec";
import type { ExecutionContext } from "../runtime/context";
import {
  type BrainActionCallSpec,
  mkShaperActionDescriptor,
  mkShaperCallDef,
  type ShaperSignature,
} from "../runtime/function-defs";
import type { IBrain } from "../runtime/host-bindings";
import type { ProfileNumerics } from "../runtime/profile-numerics";
import type { IRngServices } from "../runtime/services";
import type { Value } from "../runtime/value";
import { installCoreBrainComponents } from ".";
import { Brain } from "./brain";
import type { IBrainTileDef, IBrainTileSet } from "./interfaces";
import type { BrainServices } from "./services";
import { createAppServices, createBrainServices } from "./services-factory";
import { BrainTileShaperDef } from "./tiles/shapers";

/** TEST-ONLY. The append spine and its helpers from the language service, reachable from specs. */
export {
  buildAppendSpine as __test__buildAppendSpine,
  enclosingLevel as __test__enclosingLevel,
  infixBinding as __test__infixBinding,
  segmentCalls as __test__segmentCalls,
} from "./language-service/append-spine";

/**
 * TEST-ONLY. Creates a fresh BrainServices with all core components registered.
 *
 * Production code must use createWendooEnvironment() instead.
 * This exists solely so spec files can get a lightweight BrainServices
 * without standing up a full WendooEnvironment.
 *
 * @param options - Optional app-tier overrides; `numerics` selects the
 *   profile numerics captured by the registered core components (defaults
 *   to f64), and `rng` supplies the random stream document ids are minted
 *   from (defaults to an unseeded one).
 */
export function __test__createBrainServices(options?: {
  numerics?: ProfileNumerics;
  rng?: IRngServices;
}): BrainServices {
  return installCoreBrainComponents(createBrainServices(createAppServices(options?.rng, options?.numerics)));
}

/**
 * TEST-ONLY. Deletes from the tile catalog of `services` the shapers core
 * registers that produce a value, and returns `services`. Every other tile
 * stays: core's bit shapers, and any shaper a spec registers. A spec whose
 * subject is not shapers applies it where it makes its environment, and so
 * states its offers over a catalog that holds none of core's value shapers.
 */
export function __test__removeCoreValueShapers(services: BrainServices): BrainServices {
  const tiles = services.edit.tiles;
  for (const tile of tiles.getAll().toArray()) {
    if (!(tile instanceof BrainTileShaperDef) || tile.signature.produces !== "value") continue;
    const fnEntry = services.runtime.functions.get(tile.action.key);
    if (fnEntry !== undefined && fnEntry.id < TARGET_FUNC_ID_BASE) tiles.delete(tile.tileId);
  }
  return services;
}

/**
 * TEST-ONLY. A shaper tile `shaperId` with `signature`, taking the arguments
 * `callSpec` declares (none by default). Its host function returns the signal
 * it reads; no function registry holds it.
 */
export function __test__mkShaperTileDef(
  shaperId: string,
  signature: ShaperSignature,
  callSpec: BrainActionCallSpec = bag()
): BrainTileShaperDef {
  const callDef = mkShaperCallDef(callSpec);
  const fnEntry = { id: 0, name: shaperId, callDef, isAsync: false as const, fn: { exec: signalOf } };
  return new BrainTileShaperDef(shaperId, mkShaperActionDescriptor(fnEntry, signature));
}

function signalOf(_ctx: ExecutionContext, args: ReadonlyList<Value>): Value {
  return args.get(0);
}

/**
 * TEST-ONLY. Registers `tileDef` in the catalog of the brain holding `tileSet`
 * when the tile is document-scoped, then appends it to `tileSet`.
 */
export function __test__appendTile(tileSet: IBrainTileSet, tileDef: IBrainTileDef): void {
  if (tileDef.persist) {
    tileSet.rule()?.page()?.brain()?.catalog().registerTileDef(tileDef);
  }
  tileSet.appendTile(tileDef);
}

/**
 * TEST-ONLY. How many handles of asynchronous calls `brain` holds that count
 * against its `maxHandles`, pending or settled and not yet reclaimed. Throws
 * when `brain` is not initialized.
 */
export function __test__liveHandleCount(brain: IBrain): number {
  const runtime = brain instanceof Brain ? brain["runtime"] : undefined;
  if (runtime === undefined) throw new Error("__test__liveHandleCount: the brain is not initialized");
  return runtime["vm"].handles.cappedSize();
}

/**
 * TEST-ONLY. The `[op, a, b]` triple of each instruction of `code` from its
 * first `DO_START` through the `DO_END` after it: the shape of a rule
 * function's DO section, without call-site ids. Empty when `code` holds no
 * `DO_START`.
 */
export function __test__doSectionShape(code: ReadonlyList<Instr>): [number, number | undefined, number | undefined][] {
  const shape: [number, number | undefined, number | undefined][] = [];
  let inSection = false;
  for (let i = 0; i < code.size(); i++) {
    const ins = code.get(i);
    inSection = inSection || ins.op === Op.DO_START;
    if (!inSection) {
      continue;
    }
    shape.push([ins.op, ins.a, ins.b]);
    if (ins.op === Op.DO_END) {
      break;
    }
  }
  return shape;
}
