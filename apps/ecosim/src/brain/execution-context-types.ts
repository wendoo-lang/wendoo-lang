/**
 * Application-specific execution context types.
 *
 * This file defines type guards and utilities for safely accessing
 * application-specific data injected into the ExecutionContext.
 */

import { type ExecutionContext, getRuleVariable, isNumberValue } from "@wendoo/core/app";
import type { Actor } from "./actor";
import type { Referent } from "./barrier";

/**
 * Extended ExecutionContext interface with Actor data. This is a type-safe view
 * of the execution context for this application.
 */
export interface ActorExecutionContext extends ExecutionContext {
  data: Actor;
}

/**
 * Type guard to check if the execution context has Actor data.
 *
 * @param ctx - The execution context to check
 * @returns True if ctx.data is an Actor instance
 */
export function hasActorData(ctx: ExecutionContext): ctx is ActorExecutionContext {
  return ctx.data !== undefined && ctx.data !== null && typeof ctx.data === "object" && "actorId" in ctx.data;
}

/**
 * Safely extract the Actor from the execution context. Returns undefined if no
 * Actor is present.
 *
 * @param ctx - The execution context
 * @returns The Actor instance or undefined
 */
export function getSelf(ctx: ExecutionContext): Actor | undefined {
  if (hasActorData(ctx)) {
    return ctx.data;
  }
  return undefined;
}

/**
 * Utility to get the actor or barrier an id names via the execution context.
 *
 * @param ctx - The execution context
 * @param id - An actor's id, or a barrier's, which is negative
 * @returns The actor or barrier, or undefined if not found
 */
export function getReferent(ctx: ExecutionContext, id: number): Referent | undefined {
  if (!hasActorData(ctx)) {
    return undefined;
  }
  const self = ctx.data;
  const engine = self.engine;
  return id < 0 ? engine.getBarrierById(id) : engine.getActorById(id);
}

/**
 * Utility to get the rule's target: the actor or barrier the rule's
 * "targetActor" variable names, if one was set.
 *
 * @param ctx - The execution context
 * @returns The target, or undefined if not set or not found
 */
export function getRuleTarget(ctx: ExecutionContext): Referent | undefined {
  const targetId = getRuleVariable(ctx, "targetActor");

  if (!isNumberValue(targetId)) {
    return undefined;
  }
  return getReferent(ctx, targetId.v);
}
