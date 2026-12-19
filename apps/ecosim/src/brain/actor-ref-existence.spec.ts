/**
 * A held `ActorRef` whose actor the engine has killed reads as nothing. The
 * type resolves a dying actor to no actor, so its existence hook reports the
 * value gone, its field getter answers absent, and its field setter rejects --
 * none of them reaching the killed actor's destroyed sprite -- and a variable
 * assigned it through a conversion holds nothing, the conversion not called.
 * The `it` tile with no live target reads as nothing too: an action placing it
 * is not dispatched, and a variable assigned it holds nothing. Core's
 * `changed` after `me` reads the actor by its conversion to a number. These
 * tests run compiled brains on the VM in an environment carrying the ecosim
 * module, either with a held value written straight into the brain's variable
 * or with a target placed in sight, and call the type's hooks directly.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { coreModule, createWendooEnvironment } from "@wendoo/core";
import type { IBrainTileDef } from "@wendoo/core/brain";
import { mkAccessorTileId, mkLiteralTileId, mkOperatorTileId } from "@wendoo/core/brain";
import { __test__appendTile } from "@wendoo/core/brain/__test__";
import { TypeDiagCode } from "@wendoo/core/brain/compiler";
import type { BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainDef } from "@wendoo/core/brain/model";
import { BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import {
  CoreHostActions,
  CoreOpId,
  CoreTypeIds,
  type ErrorValue,
  type ExecutionContext,
  getClosedStructFieldByName,
  mkActuatorTileId,
  mkNumberValue,
  mkSensorTileId,
  mkShaperTileId,
  NativeType,
  NIL_VALUE,
  type StructTypeDef,
  type StructValue,
  type Value,
} from "@wendoo/core/runtime";
import { EcosimHostActions } from "./abi-ids";
import type { Actor } from "./actor";
import { createEcosimModule } from "./index";
import { EcosimTypeIds, mkActorRefDirect } from "./type-system";

/** An actor the engine has killed: marked dying, with a destroyed sprite whose every read throws. */
function killedActor(): Actor {
  return {
    actorId: 7,
    isDying: true,
    get sprite(): never {
      throw new TypeError("the destroyed sprite has no body");
    },
  } as unknown as Actor;
}

/** An actor the engine runs, its sprite at (12, 34). */
function liveActor(): Actor {
  return { actorId: 3, isDying: false, sprite: { x: 12, y: 34, rotation: 0 } } as unknown as Actor;
}

/**
 * A read a brain makes through the `ActorRef` it holds in `held`, each its own
 * rule: `out` is `DO [out = held.position.x]`, the accessor chain; `id` is
 * `DO [id = held]`, the conversion to a number; `pos` is `DO [pos = held]`, the
 * conversion to a `Vector2`.
 */
type HeldRead = "out" | "id" | "pos";

/** What one think of a brain holding an `ActorRef` in `held` observed. */
interface HeldThink {
  /** Every fault the VM raised. */
  readonly faults: ErrorValue[];
  /** The value `out` holds after the think. */
  readonly out: Value | undefined;
  /** The value `id` holds after the think. */
  readonly id: Value | undefined;
  /** The value `pos` holds after the think. */
  readonly pos: Value | undefined;
  /** The (x, y) fields of the value `pos` holds after the think; both undefined when it holds no struct. */
  readonly posFields: readonly [Value | undefined, Value | undefined];
}

/** Builds a brain making each read in `reads`, writes an `ActorRef` to `actor` into `held`, and runs one think. */
function thinkHolding(actor: Actor, reads: readonly HeldRead[]): HeldThink {
  const environment = createWendooEnvironment({ modules: [coreModule(), createEcosimModule()] });
  const tiles = environment.brainServices.edit.tiles;
  const brainDef = BrainDef.emptyBrainDef(environment.brainServices, "Held Actor Brain");
  const page = brainDef.pages().get(0) as BrainPageDef;
  const variables = new Map<string, IBrainTileDef>();
  const variable = (name: string, typeId: string): IBrainTileDef => {
    let tile = variables.get(name);
    if (!tile) {
      tile = new BrainTileVariableDef(`variable:existspec.${name}`, name, typeId, `existspec.${name}`);
      brainDef.catalog().registerTileDef(tile);
      variables.set(name, tile);
    }
    return tile;
  };
  const assign = tiles.get(mkOperatorTileId(CoreOpId.Assign))!;
  const held = () => variable("held", EcosimTypeIds.ActorRef);
  const sequences: Record<HeldRead, () => IBrainTileDef[]> = {
    out: () => [
      variable("out", CoreTypeIds.Number),
      assign,
      held(),
      tiles.get(mkAccessorTileId(EcosimTypeIds.ActorRef, "position"))!,
      tiles.get(mkAccessorTileId(EcosimTypeIds.Vector2, "x"))!,
    ],
    id: () => [variable("id", CoreTypeIds.Number), assign, held()],
    pos: () => [variable("pos", EcosimTypeIds.Vector2), assign, held()],
  };
  reads.forEach((read, index) => {
    const sequence = sequences[read]();
    const rule = (index === 0 ? page.children().get(0) : page.appendNewRule()) as BrainRuleDef;
    for (const tile of sequence) {
      __test__appendTile(rule.do(), tile);
    }
  });

  const faults: ErrorValue[] = [];
  const brain = environment.createBrain(brainDef, {
    vmEvents: {
      onFiberFault: ({ err }) => {
        faults.push(err);
      },
    },
  });
  brain.startup();
  brain.setVariable("held", mkActorRefDirect(actor));
  brain.think(16);

  const vector2 = environment.brainServices.runtime.types.get(EcosimTypeIds.Vector2) as StructTypeDef;
  const pos = brain.getVariable("pos") as StructValue | undefined;
  return {
    faults,
    out: brain.getVariable("out"),
    id: brain.getVariable("id"),
    pos,
    posFields: pos
      ? [getClosedStructFieldByName(vector2, pos, "x"), getClosedStructFieldByName(vector2, pos, "y")]
      : [undefined, undefined],
  };
}

/** The registered `ActorRef` struct definition and the field ids of `position` and `rotation`. */
function actorRefType(): { typeDef: StructTypeDef; position: number; rotation: number } {
  const environment = createWendooEnvironment({ modules: [coreModule(), createEcosimModule()] });
  const typeDef = environment.brainServices.runtime.types.get(EcosimTypeIds.ActorRef) as StructTypeDef;
  return {
    typeDef,
    position: typeDef.fieldIndexByName.get("position")!,
    rotation: typeDef.fieldIndexByName.get("rotation")!,
  };
}

/**
 * A placeholder ExecutionContext for calling the ActorRef type hooks on a
 * directly held actor; valid only for hooks that do not read the context.
 */
const noContext = undefined as unknown as ExecutionContext;

describe("a held ActorRef whose actor was killed reads as nothing", () => {
  test("the type's existence hook reports it gone, and reports a live actor present", () => {
    const { typeDef } = actorRefType();

    assert.equal(typeDef.exists!(mkActorRefDirect(killedActor()), noContext), false);
    assert.equal(typeDef.exists!(mkActorRefDirect(liveActor()), noContext), true);
  });

  test("the type's field getter answers absent, never touching the destroyed sprite", () => {
    const { typeDef, position } = actorRefType();

    assert.equal(typeDef.fieldGetter!(mkActorRefDirect(killedActor()), position, noContext), undefined);
  });

  test("the type's field setter rejects the write, never touching the destroyed sprite", () => {
    const { typeDef, rotation } = actorRefType();

    assert.equal(typeDef.fieldSetter!(mkActorRefDirect(killedActor()), rotation, mkNumberValue(1), noContext), false);
  });

  test("an accessor chain through it reads nil without faulting", () => {
    const read = thinkHolding(killedActor(), ["out"]);

    assert.deepEqual(
      read.faults.map((f) => f.code),
      [],
      `the brain must not fault: ${read.faults.map((f) => f.message).join(" | ")}`
    );
    assert.equal(read.out?.t, NativeType.Nil);
  });

  test("its conversions are not called: a number and a Vector2 variable assigned it hold nothing", () => {
    const read = thinkHolding(killedActor(), ["id", "pos"]);

    assert.deepEqual(read.faults, []);
    assert.deepEqual(read.id, NIL_VALUE);
    assert.deepEqual(read.pos, NIL_VALUE);
  });

  test("the same reads through a live actor see its fields", () => {
    const read = thinkHolding(liveActor(), ["out", "id", "pos"]);

    assert.deepEqual(read.faults, []);
    assert.deepEqual(read.out, mkNumberValue(12));
    assert.deepEqual(read.id, mkNumberValue(3));
    assert.deepEqual(read.posFields, [mkNumberValue(12), mkNumberValue(34)]);
  });
});

/** Key of an `ActorRef` literal tile the ecosim module registers: `it`, the rule's target, or `me`, the thinking actor. */
type ActorLiteral = "it" | "me";

/** What one think of a brain placing and converting an `ActorRef` literal observed. */
interface LiteralThink {
  /** Every fault the VM raised. */
  readonly faults: ErrorValue[];
  /** Number of `eat` dispatches. */
  readonly eats: number;
  /** The value `id` holds after the think. */
  readonly id: Value | undefined;
}

/**
 * The WHEN side every rule of a {@link thinkPlacing} brain runs behind: none;
 * `see`, with the live actor {@link liveActor} makes in sight; or `not see`,
 * with nothing in sight.
 */
type Sighting = "none" | "seen" | "unseen";

/** The id of the actor {@link thinkPlacing} runs its brain as. */
const kSelfId = 1;

/** Runs one think of a brain whose two rules are `DO [eat <literal>]` and `DO [id = <literal>]`, each behind `sighting`. */
function thinkPlacing(literal: ActorLiteral, sighting: Sighting): LiteralThink {
  const environment = createWendooEnvironment({ modules: [coreModule(), createEcosimModule()] });
  const tiles = environment.brainServices.edit.tiles;
  const brainDef = BrainDef.emptyBrainDef(environment.brainServices, "Actor Literal Brain");
  const page = brainDef.pages().get(0) as BrainPageDef;
  const id = new BrainTileVariableDef("variable:existspec.id", "id", CoreTypeIds.Number, "existspec.id");
  brainDef.catalog().registerTileDef(id);
  const actor = tiles.get(mkLiteralTileId(EcosimTypeIds.ActorRef, literal))!;
  const see = tiles.get(mkSensorTileId(EcosimHostActions.See.key))!;
  const whenTiles = { none: [], seen: [see], unseen: [tiles.get(mkOperatorTileId(CoreOpId.Not))!, see] }[sighting];
  const rules = [
    [tiles.get(mkActuatorTileId(EcosimHostActions.Eat.key))!, actor],
    [id, tiles.get(mkOperatorTileId(CoreOpId.Assign))!, actor],
  ];
  rules.forEach((doTiles, index) => {
    const rule = (index === 0 ? page.children().get(0) : page.appendNewRule()) as BrainRuleDef;
    for (const tile of whenTiles) {
      __test__appendTile(rule.when(), tile);
    }
    for (const tile of doTiles) {
      __test__appendTile(rule.do(), tile);
    }
  });
  const errors = environment
    .linkBrain(brainDef)
    .diagnostics.toArray()
    .filter((d) => d.severity === "error")
    .map((d) => d.code);
  assert.deepEqual(errors, [], "the brain must build");

  const target = liveActor();
  const self = {
    actorId: kSelfId,
    isDying: false,
    engine: { getActorById: (actorId: number) => (actorId === target.actorId ? target : undefined) },
    sightQueue: sighting === "seen" ? [{ actor: target, distanceSq: 100 }] : [],
    debugTargetPositions: new Map(),
  } as unknown as Actor;
  const faults: ErrorValue[] = [];
  const brain = environment.createBrain(brainDef, {
    context: self,
    vmEvents: {
      onFiberFault: ({ err }) => {
        faults.push(err);
      },
    },
  });
  let eats = 0;
  brain.events().on("host_action_returned", ({ actionId }) => {
    if (actionId === EcosimHostActions.Eat.actionId) eats++;
  });
  brain.startup();
  brain.think(16);
  return { faults, eats, id: brain.getVariable("id") };
}

describe("the it tile reads as nothing with no live target, and the it and me tiles dispatch when their actor lives", () => {
  test("behind `not see` with nothing in sight, an action placing it is not dispatched, and a number variable assigned it holds nothing", () => {
    const run = thinkPlacing("it", "unseen");

    assert.deepEqual(run.faults, []);
    assert.equal(run.eats, 0);
    assert.deepEqual(run.id, NIL_VALUE);
  });

  test("with a live target sensed, an action placing it is dispatched and a number variable assigned it holds the target's id", () => {
    const run = thinkPlacing("it", "seen");

    assert.deepEqual(run.faults, []);
    assert.equal(run.eats, 1);
    assert.deepEqual(run.id, mkNumberValue(liveActor().actorId));
  });

  test("an action placing me is dispatched, and a number variable assigned me holds the thinking actor's id", () => {
    const run = thinkPlacing("me", "none");

    assert.deepEqual(run.faults, []);
    assert.equal(run.eats, 1);
    assert.deepEqual(run.id, mkNumberValue(kSelfId));
  });
});

describe("core's changed reads an ActorRef by its conversion", () => {
  test("WHEN [me changed] DO [eat me] builds with no problem, the actor converted to a number", () => {
    const environment = createWendooEnvironment({ modules: [coreModule(), createEcosimModule()] });
    const tiles = environment.brainServices.edit.tiles;
    const brainDef = BrainDef.emptyBrainDef(environment.brainServices, "Changed Target Brain");
    const rule = (brainDef.pages().get(0) as BrainPageDef).children().get(0) as BrainRuleDef;
    const me = tiles.get(mkLiteralTileId(EcosimTypeIds.ActorRef, "me"))!;
    for (const tile of [me, tiles.get(mkShaperTileId(CoreHostActions.Changed.key))!]) {
      __test__appendTile(rule.when(), tile);
    }
    for (const tile of [tiles.get(mkActuatorTileId(EcosimHostActions.Eat.key))!, me]) {
      __test__appendTile(rule.do(), tile);
    }

    const diagnostics = environment.linkBrain(brainDef).diagnostics.toArray();
    assert.deepEqual(
      diagnostics.map((d) => d.code),
      [TypeDiagCode.DataTypeConverted]
    );
  });
});
