import {
  type BrainActionCallChoiceSpec,
  type BrainActionCallDef,
  type BrainActionCallSpec,
  bag,
  mkCallDef,
  mkShaperCallDef,
  mod,
  param,
  conditional as specConditional,
  optional as specOptional,
  repeated as specRepeated,
  seq as specSeq,
  type UserActionKind,
} from "@wendoo/core/runtime";
import { privateArgTileId } from "./symbol-keys.js";
import type { ExtractedArgSpec } from "./types.js";

/** The core flattener of an action of `kind`'s call spec: a shaper's leads with its signal slot. */
function flattenerFor(kind: UserActionKind): (callSpec: BrainActionCallSpec) => BrainActionCallDef {
  return kind === "shaper" ? mkShaperCallDef : mkCallDef;
}

/**
 * Build the runtime {@link BrainActionCallDef} for a user tile of `kind` from
 * the descriptor's extracted arg specs. `actionId` is the tile's stable id;
 * private (bare) arg ids are scoped by it under `projectNamespace`, matching
 * the ids registration mints for the same tile.
 */
export function buildCallDef(
  projectNamespace: string,
  actionId: string,
  args: readonly ExtractedArgSpec[],
  kind: UserActionKind
): BrainActionCallDef {
  const items = args.map((spec) => lowerArgSpec(projectNamespace, actionId, spec));
  return flattenerFor(kind)(bag(...items));
}

/**
 * The slot id of the first declared argument in the call definition
 * {@link buildCallDef} gives an action of `kind`: the number of slots ahead of
 * the declared ones.
 */
export function firstDeclaredSlotId(kind: UserActionKind): number {
  return flattenerFor(kind)(bag()).argSlots.size();
}

function lowerArgSpec(projectNamespace: string, actionId: string, spec: ExtractedArgSpec): BrainActionCallSpec {
  switch (spec.kind) {
    case "modifier":
      return mod(spec.id.startsWith("modifier.") ? spec.id : privateArgTileId(projectNamespace, actionId, spec.id));
    case "param": {
      const tileId = spec.anonymous
        ? `anon.${spec.type}`
        : spec.name.startsWith("parameter.")
          ? spec.name
          : privateArgTileId(projectNamespace, actionId, spec.name);
      return param(tileId, { anonymous: spec.anonymous || undefined });
    }
    case "choice": {
      const items = spec.items.map((item) => lowerArgSpec(projectNamespace, actionId, item));
      const result: BrainActionCallChoiceSpec = { type: "choice", name: spec.name, options: items };
      return result;
    }
    case "optional":
      return specOptional(lowerArgSpec(projectNamespace, actionId, spec.item));
    case "repeated":
      return specRepeated(lowerArgSpec(projectNamespace, actionId, spec.item), { min: spec.min, max: spec.max });
    case "conditional":
      return specConditional(
        spec.condition,
        lowerArgSpec(projectNamespace, actionId, spec.thenItem),
        spec.elseItem ? lowerArgSpec(projectNamespace, actionId, spec.elseItem) : undefined
      );
    case "seq":
      return specSeq(...spec.items.map((item) => lowerArgSpec(projectNamespace, actionId, item)));
  }
}
