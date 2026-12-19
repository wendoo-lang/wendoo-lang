import type { ExecutionContext, NumberValue, StructValue } from "@wendoo/core/app";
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
  Vector2,
} from "@wendoo/core/app";
import type { Actor } from "../actor";
import { getActor, getSelf } from "../execution-context-types";
import { EcosimTypeIds, extractVector2, mkVector2Value, resolveActor } from "../type-system";

/** Steering weight contributed by a call that names no priority. */
export const DEFAULT_STEERING_PRIORITY = 0.5;

/** Seconds a speech bubble stands for when the call names no duration. */
export const SAY_DEFAULT_DURATION_SECONDS = 5;

/**
 * True when a positional action arg slot contains a non-nil value.
 *
 * @param args - The action's argument list.
 * @param slotId - Slot index resolved with `getSlotId`.
 */
export function hasArg(args: ReadonlyList<Value>, slotId: number): boolean {
  const value = args.at(slotId);
  return value !== undefined && !isNilValue(value);
}

/**
 * Resolve a target position from (in order of precedence):
 *  1. Explicit anonymous actor-ref argument (looked up via `actorRefSlotId`)
 *  2. Rule `targetPos` variable
 *  3. Rule `targetActor` variable
 *
 * Useful for any actuator that needs to determine a target location from
 * call arguments or the current rule context.
 *
 * @param ctx - The execution context.
 * @param args - The action's argument list.
 * @param actorRefSlotId - Slot holding an optional explicit actor ref.
 * @returns The target position in simulation pixels, or undefined.
 */
export function resolveTargetPosition(
  ctx: ExecutionContext,
  args: ReadonlyList<Value>,
  actorRefSlotId?: number
): Vector2 | undefined {
  // 1. Explicit anonymous actor-ref argument
  if (actorRefSlotId !== undefined) {
    const targetActorValue = args.at(actorRefSlotId);
    if (targetActorValue && !isNilValue(targetActorValue)) {
      const targetActor = resolveActor(targetActorValue as StructValue, ctx);
      if (targetActor) {
        return new Vector2(targetActor.sprite.x, targetActor.sprite.y);
      }
    }
  }

  // 2. Rule's targetPos variable
  const targetPosVar = getRuleVariable<StructValue>(ctx, "targetPos");
  if (targetPosVar && targetPosVar.typeId === EcosimTypeIds.Vector2) {
    const pos = extractVector2(targetPosVar);
    if (pos) return pos;
  }

  // 3. Rule's targetActor variable
  const targetActorVar = getRuleVariable<NumberValue>(ctx, "targetActor");
  const targetId = targetActorVar?.v;
  const target = targetId !== undefined ? getActor(ctx, targetId) : undefined;
  return target ? new Vector2(target.sprite.x, target.sprite.y) : undefined;
}

/**
 * Resolve the target Actor from (in order of precedence):
 *  1. Explicit anonymous actor-ref argument (looked up via `actorRefSlotId`)
 *  2. Rule `targetActor` variable
 *
 * Useful for any actuator that needs to determine a target actor from
 * call arguments or the current rule context.
 *
 * @param ctx - The execution context.
 * @param args - The action's argument list.
 * @param actorRefSlotId - Slot holding an optional explicit actor ref.
 * @returns The target actor, or undefined.
 */
export function resolveTargetActor(
  ctx: ExecutionContext,
  args: ReadonlyList<Value>,
  actorRefSlotId?: number
): Actor | undefined {
  // 1. Explicit anonymous actor-ref argument
  if (actorRefSlotId !== undefined) {
    const targetActorValue = args.at(actorRefSlotId);
    if (targetActorValue !== undefined && !isNilValue(targetActorValue)) {
      return resolveActor(targetActorValue as StructValue, ctx);
    }
  }

  // 2. Rule's targetActor variable
  const targetActorVar = getRuleVariable<NumberValue>(ctx, "targetActor");
  const targetId = targetActorVar?.v;
  return targetId !== undefined ? getActor(ctx, targetId) : undefined;
}

/** The rule variables a sensor's target lives in, which `it` and an action's default target read. */
const RULE_TARGET_VARIABLES = ["targetActor", "targetPos", "targetActors", "targetPositions"] as const;

/**
 * Store `target` as the rule's target, and `found` (which holds `target`) as
 * every actor the sensor found. A sensor calls this when it returns true and
 * {@link clearRuleTarget} on every path that returns false.
 *
 * @param ctx - The execution context of the sensor's call.
 * @param target - The actor `it` names and actions aim at by default.
 * @param found - Every actor the sensor found, read by `move away from`.
 */
export function setRuleTarget(ctx: ExecutionContext, target: Actor, found: readonly Actor[]): void {
  const targetPos = new Vector2(target.sprite.x, target.sprite.y);
  const live = found.filter((actor) => actor.sprite.body !== undefined);
  setRuleVariable(ctx, "targetActors", mkListValue("", List.from(live.map((actor) => mkNumberValue(actor.actorId)))));
  setRuleVariable(
    ctx,
    "targetPositions",
    mkListValue("", List.from(live.map((actor) => mkVector2Value(new Vector2(actor.sprite.x, actor.sprite.y)))))
  );
  setRuleVariable(ctx, "targetActor", mkNumberValue(target.actorId));
  setRuleVariable(ctx, "targetPos", mkVector2Value(targetPos));
  getSelf(ctx)?.debugTargetPositions.set(target.actorId, targetPos);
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
