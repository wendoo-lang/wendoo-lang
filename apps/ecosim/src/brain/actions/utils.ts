import type { ExecutionContext, StructValue } from "@wendoo/core/app";
import {
  getRuleVariable,
  isNilValue,
  List,
  mkListValue,
  mkNumberValue,
  NIL_VALUE,
  type ReadonlyList,
  setRuleVariable,
  type Value,
  type Vector2,
} from "@wendoo/core/app";
import { aimPoint, Barrier, type Referent, referentId } from "@/brain/barrier";
import { getRuleTarget, getSelf } from "@/brain/execution-context-types";
import { EcosimTypeIds, extractVector2, mkVector2Value, resolveReferent } from "@/brain/type-system";

/** Steering weight contributed by a call that names no priority. */
export const DEFAULT_STEERING_PRIORITY = 0.5;

/** Seconds a speech bubble stands for when the call names no duration. */
export const SAY_DEFAULT_DURATION_SECONDS = 5;

/** True when a positional action arg slot contains a non-nil value. */
export function hasArg(args: ReadonlyList<Value>, slotId: number): boolean {
  const value = args.at(slotId);
  return value !== undefined && !isNilValue(value);
}

/**
 * The position of the rule's target: the rule's `targetPos` variable when it
 * holds one, else the point to aim at of what its `targetActor` variable names.
 */
export function getRuleTargetPosition(ctx: ExecutionContext): Vector2 | undefined {
  const targetPosVar = getRuleVariable<StructValue>(ctx, "targetPos");
  if (targetPosVar && targetPosVar.typeId === EcosimTypeIds.Vector2) {
    const pos = extractVector2(ctx, targetPosVar);
    if (pos) return pos;
  }

  const self = getSelf(ctx);
  const target = getRuleTarget(ctx);
  return self && target ? aimPoint(self, target) : undefined;
}

/**
 * Resolve a target position from (in order of precedence):
 *  1. Explicit anonymous actor-ref argument (looked up via `actorRefSlotId`)
 *  2. The rule's target, as {@link getRuleTargetPosition} reads it
 *
 * Useful for any actuator that needs to determine a target location from
 * call arguments or the current rule context.
 */
export function resolveTargetPosition(
  ctx: ExecutionContext,
  args: ReadonlyList<Value>,
  actorRefSlotId?: number
): Vector2 | undefined {
  if (actorRefSlotId !== undefined && hasArg(args, actorRefSlotId)) {
    const self = getSelf(ctx);
    const target = resolveReferent(args.at(actorRefSlotId) as StructValue, ctx);
    if (self && target) return aimPoint(self, target);
  }

  return getRuleTargetPosition(ctx);
}

/**
 * Resolve the target actor or barrier from (in order of precedence):
 *  1. Explicit anonymous actor-ref argument (looked up via `actorRefSlotId`)
 *  2. Rule `targetActor` variable
 *
 * Useful for any actuator that needs to determine a target from call arguments
 * or the current rule context.
 */
export function resolveTarget(
  ctx: ExecutionContext,
  args: ReadonlyList<Value>,
  actorRefSlotId?: number
): Referent | undefined {
  if (actorRefSlotId !== undefined && hasArg(args, actorRefSlotId)) {
    return resolveReferent(args.at(actorRefSlotId) as StructValue, ctx);
  }

  return getRuleTarget(ctx);
}

/** The rule variables a sensor's target lives in, which `it` and an action's default target read. */
const RULE_TARGET_VARIABLES = ["targetActor", "targetPos", "targetActors", "targetPositions"] as const;

/**
 * Store `target` as the rule's target, and `found` (which holds `target`) as
 * everything the sensor found. A sensor calls this when it returns true and
 * {@link clearRuleTarget} on every path that returns false.
 *
 * No position is stored for a barrier, since the point to act on moves with the
 * acting creature. When `found` holds one, only the ids of `found` are stored.
 *
 * @param ctx - The execution context of the sensor's call.
 * @param target - What `it` names and actions aim at by default.
 * @param found - Everything the sensor found, read by `move away from`.
 */
export function setRuleTarget(ctx: ExecutionContext, target: Referent, found: readonly Referent[]): void {
  const self = getSelf(ctx);
  if (!self) return;
  const targetPos = aimPoint(self, target);
  const live = found.filter((referent) => referent instanceof Barrier || !!referent.sprite.body);
  setRuleVariable(
    ctx,
    "targetActors",
    mkListValue("", List.from(live.map((referent) => mkNumberValue(referentId(referent)))))
  );
  setRuleVariable(
    ctx,
    "targetPositions",
    live.some((referent) => referent instanceof Barrier)
      ? NIL_VALUE
      : mkListValue("", List.from(live.map((referent) => mkVector2Value(ctx, aimPoint(self, referent)))))
  );
  setRuleVariable(ctx, "targetActor", mkNumberValue(referentId(target)));
  setRuleVariable(ctx, "targetPos", target instanceof Barrier ? NIL_VALUE : mkVector2Value(ctx, targetPos));
  self.debugTargetPositions.set(referentId(target), targetPos);
}

/**
 * Store nothing as the rule's target, so that `it` is nothing and an action
 * with no actor placed has no target. See {@link setRuleTarget}.
 *
 * @param ctx - The execution context of the sensor's call.
 */
export function clearRuleTarget(ctx: ExecutionContext): void {
  for (const name of RULE_TARGET_VARIABLES) {
    setRuleVariable(ctx, name, NIL_VALUE);
  }
}
