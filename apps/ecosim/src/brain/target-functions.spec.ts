/**
 * The functions user TypeScript reads a rule's target through:
 * `getTargetActor` and `getTargetPosition` of `ctx.brain`, and `getActorById`
 * of `ctx.engine`, each called as the host calls it. The rule's target lives
 * in two rule variables, `targetActor` (an id) and `targetPos` (a position).
 * A sensor of the app writes them, and a user's own sensor may write them too.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { coreModule, createWendooEnvironment } from "@wendoo/core";
import { List, Vector2 } from "@wendoo/core/app";
import {
  type ExecutionContext,
  type HostSyncFn,
  mkNumberValue,
  NIL_VALUE,
  type StructValue,
  type Value,
} from "@wendoo/core/runtime";
import { clearRuleTarget, setRuleTarget } from "@/brain/actions/utils";
import type { Actor } from "./actor";
import { Barrier, type Referent } from "./barrier";
import { createEcosimModule } from "./index";
import { extractVector2, mkVector2Value } from "./type-system";

const ROCK = new Barrier("obstacle", 1, { position: { x: 300, y: 80 }, angle: 0 }, 100, 60);
const DEER = {
  actorId: 3,
  archetype: "herbivore",
  isDying: false,
  sprite: { body: {}, x: 200, y: 10, rotation: 0 },
} as unknown as Actor;

/** One rule of an actor at (100, 60), in a world holding {@link DEER} and {@link ROCK}. */
function ruleOf() {
  const environment = createWendooEnvironment({ modules: [coreModule(), createEcosimModule()] });
  const { runtime } = environment.brainServices;
  const variables = new Map<string, Value>();
  const ctx = {
    data: {
      actorId: 1,
      sprite: { x: 100, y: 60, rotation: 0 },
      debugTargetPositions: new Map(),
      engine: {
        getActorById: (id: number) => (id === DEER.actorId ? DEER : undefined),
        getBarrierById: (id: number) => (id === ROCK.id ? ROCK : undefined),
      },
    },
    services: {
      runtime,
      brain: {
        ruleVars: {
          getByName: (_rule: unknown, name: string) => variables.get(name) ?? NIL_VALUE,
          setByName: (_rule: unknown, name: string, value: Value) => variables.set(name, value),
        },
      },
    },
  } as unknown as ExecutionContext;
  const call = (name: string, ...args: Value[]): Value =>
    (runtime.functions.get(name)!.fn as HostSyncFn).exec(ctx, List.from([NIL_VALUE, ...args]));
  return {
    ctx,
    variables,
    targetActor: () => (call("BrainContext.getTargetActor") as StructValue).native as Referent | undefined,
    targetPosition: () => {
      const value = call("BrainContext.getTargetPosition");
      const position = value === NIL_VALUE ? undefined : extractVector2(ctx, value as StructValue);
      return position && [position.X, position.Y];
    },
    actorById: (id: number) => (call("EngineContext.getActorById", mkNumberValue(id)) as StructValue).native,
  };
}

describe("the target of a rule, as user code reads it", () => {
  test("a barrier the sensor found is the target, at its point nearest the actor", () => {
    const rule = ruleOf();
    setRuleTarget(rule.ctx, ROCK, [ROCK]);

    assert.equal(rule.targetActor(), ROCK);
    assert.deepEqual(rule.targetPosition(), [250, 60]);
  });

  test("a sensor that found nothing leaves no target after a barrier", () => {
    const rule = ruleOf();
    setRuleTarget(rule.ctx, ROCK, [ROCK]);
    clearRuleTarget(rule.ctx);

    assert.equal(rule.targetActor(), undefined);
    assert.equal(rule.targetPosition(), undefined);
  });

  test("a user's sensor that writes both variables sets the target and its position", () => {
    const rule = ruleOf();
    rule.variables.set("targetActor", mkNumberValue(DEER.actorId));
    rule.variables.set("targetPos", mkVector2Value(rule.ctx, new Vector2(7, 8)));

    assert.equal(rule.targetActor(), DEER);
    assert.deepEqual(rule.targetPosition(), [7, 8]);
  });

  test("a user's sensor that writes an id alone sets the actor or barrier it names", () => {
    const rule = ruleOf();
    rule.variables.set("targetActor", mkNumberValue(DEER.actorId));
    assert.equal(rule.targetActor(), DEER);
    assert.deepEqual(rule.targetPosition(), [200, 10]);

    rule.variables.set("targetActor", mkNumberValue(ROCK.id));
    assert.equal(rule.targetActor(), ROCK);
    assert.deepEqual(rule.targetPosition(), [250, 60]);
  });

  test("getActorById takes a barrier's id back to the barrier", () => {
    const rule = ruleOf();
    assert.equal(rule.actorById(DEER.actorId), DEER);
    assert.equal(rule.actorById(ROCK.id), ROCK);
    assert.equal(rule.actorById(-99), undefined);
  });
});
