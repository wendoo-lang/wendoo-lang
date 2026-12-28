/**
 * The functions user TypeScript reads and sets a rule's target through:
 * `getTargetActor`, `getTargetPosition` and `setTargetActor` of `ctx.brain`,
 * and `getActorById` of `ctx.engine`, each called as the host calls it. The
 * rule's target lives in the rule variables `targetActor` (an id) and
 * `targetPos` (a position), and everything the sensor found in `targetActors`
 * and `targetPositions`. A sensor of the app writes them, and a user's own
 * sensor may write them too.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { coreModule, createWendooEnvironment } from "@wendoo/core";
import { List, Vector2 } from "@wendoo/core/app";
import {
  type ExecutionContext,
  extractListValue,
  extractNumberValue,
  type HostSyncFn,
  mkListValue,
  mkNumberValue,
  NIL_VALUE,
  type StructValue,
  type Value,
} from "@wendoo/core/runtime";
import { clearRuleTarget, setRuleTarget } from "@/brain/actions/utils";
import type { Actor } from "./actor";
import { Barrier, type Referent } from "./barrier";
import { createEcosimModule } from "./index";
import { EcosimTypeIds, extractVector2, mkActorRefDirect, mkVector2Value } from "./type-system";

const ROCK = new Barrier("obstacle", 1, { position: { x: 300, y: 80 }, angle: 0 }, 100, 60);
const DEER = {
  actorId: 3,
  archetype: "herbivore",
  isDying: false,
  sprite: { body: {}, x: 200, y: 10, rotation: 0 },
} as unknown as Actor;

const DEAD = { ...DEER, actorId: 4, isDying: true } as unknown as Actor;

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
    setTarget: (target: Referent | null, found?: readonly Referent[]) =>
      call(
        "BrainContext.setTargetActor",
        target ? mkActorRefDirect(target) : NIL_VALUE,
        found ? mkListValue(`List<${EcosimTypeIds.ActorRef}>`, List.from(found.map(mkActorRefDirect))) : NIL_VALUE
      ),
    foundIds: () =>
      extractListValue(variables.get("targetActors"))
        ?.toArray()
        .map((id) => extractNumberValue(id)),
    /** How many positions stand beside the ids; undefined when `move away from` works them out from the ids. */
    foundPositionCount: () => extractListValue(variables.get("targetPositions"))?.size(),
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

describe("setTargetActor sets all that see and bump set", () => {
  test("a target alone is everything found", () => {
    const rule = ruleOf();
    rule.setTarget(DEER);

    assert.equal(rule.targetActor(), DEER);
    assert.deepEqual(rule.targetPosition(), [200, 10]);
    assert.deepEqual(rule.foundIds(), [DEER.actorId]);
    assert.equal(rule.foundPositionCount(), 1);
  });

  test("null clears the target and what was found", () => {
    const rule = ruleOf();
    rule.setTarget(DEER, [DEER, ROCK]);
    rule.setTarget(null, [DEER]);

    assert.equal(rule.targetActor(), undefined);
    assert.equal(rule.targetPosition(), undefined);
    assert.equal(rule.foundIds(), undefined);
    assert.equal(rule.foundPositionCount(), undefined);
  });

  test("creatures and barriers found together are kept by their ids", () => {
    for (const target of [DEER, ROCK]) {
      const rule = ruleOf();
      rule.setTarget(target, [target, target === DEER ? ROCK : DEER]);

      assert.equal(rule.targetActor(), target);
      assert.deepEqual(new Set(rule.foundIds()), new Set([DEER.actorId, ROCK.id]));
      assert.equal(rule.foundPositionCount(), undefined, "a barrier's point moves with the acting creature");
    }
  });

  test("the target counts as found though the list leaves it out, and nothing counts twice", () => {
    const rule = ruleOf();
    rule.setTarget(DEER, [ROCK, ROCK]);
    assert.deepEqual(rule.foundIds(), [DEER.actorId, ROCK.id]);
    rule.setTarget(ROCK, []);
    assert.deepEqual(rule.foundIds(), [ROCK.id]);
  });

  test("a creature that has died is no target, and is not among the found", () => {
    const rule = ruleOf();
    rule.setTarget(DEER, [DEAD, DEER]);
    assert.deepEqual(rule.foundIds(), [DEER.actorId]);

    rule.setTarget(DEAD, [DEER]);
    assert.equal(rule.targetActor(), undefined);
    assert.equal(rule.foundIds(), undefined);
  });
});
