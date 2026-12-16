import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { coreModule, createHostSensor, createWendooEnvironment, List, type WendooModule } from "@wendoo/core";
import { type BrainServices, isHeadOnlyTileDef, mkOperatorTileId, TilePlacement } from "@wendoo/core/brain";
import { __test__appendTile } from "@wendoo/core/brain/__test__";
import { BrainDef } from "@wendoo/core/brain/model";
import { BrainTileAccessorDef, BrainTileLiteralDef, BrainTileSensorDef } from "@wendoo/core/brain/tiles";
import {
  bag,
  CoreOpId,
  CoreParameterId,
  CoreTypeIds,
  isDeclaredArgSlot,
  mkCallDef,
  mkNativeStructValue,
  mkNumberValue,
  mkTypeId,
  NativeType,
  type NumberValue,
  optional,
  param,
  TRUE_VALUE,
  type TypeId,
} from "@wendoo/core/runtime";

/** Host-owned state a native "actor" struct reads from and writes to by reference. */
interface ActorState {
  health: number;
}

/**
 * Register a native reference "Actor" struct (a `fieldSetter`-backed live
 * reference), an always-true WHEN sensor, and two sensors returning the same
 * live actor: one with `writableResult`, one read-only.
 */
function createActorModule(host: ActorState): {
  module: WendooModule;
  captured: {
    actorTypeId?: TypeId;
    writableTile?: BrainTileSensorDef;
    readOnlyTile?: BrainTileSensorDef;
    alwaysTile?: BrainTileSensorDef;
    healthAccessor?: BrainTileAccessorDef;
  };
} {
  const captured: {
    actorTypeId?: TypeId;
    writableTile?: BrainTileSensorDef;
    readOnlyTile?: BrainTileSensorDef;
    alwaysTile?: BrainTileSensorDef;
    healthAccessor?: BrainTileAccessorDef;
  } = {};

  const module: WendooModule = {
    id: "actor-module",
    install(api): void {
      const numTypeId = mkTypeId(NativeType.Number, "number");
      const actorTypeId = api.brainServices.runtime.types.addStructType("Actor", {
        atomId: 40100,
        fields: List.from([{ name: "health", typeId: numTypeId, fieldIndex: 0 }]),
        fieldGetter: (source, fieldId) =>
          fieldId === 0 ? mkNumberValue((source.native as ActorState).health) : undefined,
        fieldSetter: (source, fieldId, val) => {
          if (fieldId === 0) {
            (source.native as ActorState).health = (val as NumberValue).v;
            return true;
          }
          return false;
        },
      });
      captured.actorTypeId = actorTypeId;

      const healthAccessor = new BrainTileAccessorDef(actorTypeId, "health", CoreTypeIds.Number, {
        metadata: { label: "health" },
      });
      api.brainServices.edit.tiles.registerTileDef(healthAccessor);
      captured.healthAccessor = healthAccessor;

      const actorCallDef = mkCallDef({ type: "bag", items: [] });
      const registerActor = (key: string, writableResult: boolean, fnId: number, actionId: number) => {
        const descriptor = {
          key,
          kind: "sensor" as const,
          callDef: actorCallDef,
          isAsync: false,
          outputType: actorTypeId,
        };
        const tile = new BrainTileSensorDef(key, descriptor, {
          writableResult,
          metadata: { label: key },
        });
        api.registerHostSensor({
          descriptor,
          actionId,
          function: {
            id: fnId,
            name: key,
            isAsync: false,
            fn: { exec: () => mkNativeStructValue(actorTypeId, host) },
            callDef: actorCallDef,
          },
          actionFn: { exec: () => mkNativeStructValue(actorTypeId, host) },
          tile,
        });
        return tile;
      };
      captured.writableTile = registerActor("game.actor", true, 40201, 40301);
      captured.readOnlyTile = registerActor("readonly.actor", false, 40202, 40302);

      const alwaysCallDef = mkCallDef({ type: "bag", items: [] });
      const alwaysDescriptor = {
        key: "always",
        kind: "sensor" as const,
        callDef: alwaysCallDef,
        isAsync: false,
        outputType: CoreTypeIds.Boolean,
      };
      const alwaysTile = new BrainTileSensorDef("always", alwaysDescriptor);
      api.registerHostSensor({
        descriptor: alwaysDescriptor,
        actionId: 40303,
        function: {
          id: 40203,
          name: "always",
          isAsync: false,
          fn: { exec: () => TRUE_VALUE },
          callDef: alwaysCallDef,
        },
        actionFn: { exec: () => TRUE_VALUE },
        tile: alwaysTile,
      });
      captured.alwaysTile = alwaysTile;
    },
  };

  return { module, captured };
}

function getEnvironmentServices(environment: { brainServices?: BrainServices }): BrainServices {
  return (environment as unknown as { brainServices: BrainServices }).brainServices;
}

describe("createHostSensor `writableResult` forwarding", () => {
  test("writableResult: true forwards to the sensor tile def", () => {
    const def = createHostSensor({
      key: "wr.on",
      actionId: 41001,
      fnId: 41101,
      isAsync: false,
      fn: { exec: () => TRUE_VALUE },
      callDef: mkCallDef({ type: "bag", items: [] }),
      outputType: CoreTypeIds.Boolean,
      writableResult: true,
    });
    assert.equal((def.tile as BrainTileSensorDef).writableResult, true);
  });

  test("a sensor without writableResult defaults to a read-only result", () => {
    const def = createHostSensor({
      key: "wr.off",
      actionId: 41002,
      fnId: 41102,
      isAsync: false,
      fn: { exec: () => TRUE_VALUE },
      callDef: mkCallDef({ type: "bag", items: [] }),
      outputType: CoreTypeIds.Boolean,
    });
    assert.equal((def.tile as BrainTileSensorDef).writableResult, false);
  });
});

describe("createHostSensor `headOnly` forwarding", () => {
  /** A sensor with no argument under `key`, with action id `id` and function id `id + 100`, declaring `headOnly` when given. */
  const sensorOf = (key: string, id: number, headOnly?: boolean) =>
    createHostSensor({
      key,
      actionId: id,
      fnId: id + 100,
      isAsync: false,
      fn: { exec: () => mkNumberValue(0) },
      callDef: mkCallDef({ type: "bag", items: [] }),
      outputType: CoreTypeIds.Number,
      headOnly,
    });

  test("a sensor that declares no class is inline: its tile stands on either side, inline", () => {
    const tile = sensorOf("cls.none", 41003).tile;
    assert.equal(tile.placement, TilePlacement.EitherSide | TilePlacement.Inline);
    assert.equal(isHeadOnlyTileDef(tile), false);
  });

  test("headOnly false is inline", () => {
    const tile = sensorOf("cls.inline", 41004, false).tile;
    assert.equal(tile.placement, TilePlacement.EitherSide | TilePlacement.Inline);
  });

  test("headOnly true gives the sensor tile the WHEN-side placement alone", () => {
    const tile = sensorOf("cls.head", 41006, true).tile;
    assert.equal(tile.placement, TilePlacement.WhenSide);
    assert.equal(isHeadOnlyTileDef(tile), true);
  });

  test("an option named inline is a type error, as any unknown option is", () => {
    const def = createHostSensor({
      key: "cls.unknown",
      actionId: 41007,
      fnId: 41107,
      isAsync: false,
      fn: { exec: () => mkNumberValue(0) },
      callDef: mkCallDef({ type: "bag", items: [] }),
      outputType: CoreTypeIds.Number,
      // @ts-expect-error The class is `headOnly`; the options have no member of this name.
      inline: true,
    });
    assert.equal(def.tile.placement, TilePlacement.EitherSide | TilePlacement.Inline);
  });

  test("a sensor with a non-empty callDef registers with its class and keeps the call definition's slots", () => {
    const callDef = mkCallDef(
      bag(
        optional(param(CoreParameterId.AnonymousNumber, { anonymous: true })),
        optional(param("inl.period", { optionalValue: true }))
      )
    );
    const def = createHostSensor({
      key: "inl.args",
      actionId: 41005,
      fnId: 41105,
      isAsync: false,
      fn: { exec: () => mkNumberValue(0) },
      callDef,
      outputType: CoreTypeIds.Number,
    });
    const module: WendooModule = {
      id: "inline-args-module",
      install(api): void {
        api.registerHostSensor(def);
      },
    };
    const services = getEnvironmentServices(createWendooEnvironment({ modules: [coreModule(), module] }));

    const tile = services.edit.tiles.get(def.tile.tileId) as BrainTileSensorDef | undefined;
    assert.ok(tile !== undefined, "the sensor's tile is registered");
    assert.equal(tile.placement, TilePlacement.EitherSide | TilePlacement.Inline);
    const slotShape = (slots: BrainTileSensorDef["action"]["callDef"]["argSlots"]) =>
      slots.toArray().map((slot) => ({
        slotId: slot.slotId,
        tileId: isDeclaredArgSlot(slot) ? slot.argSpec.tileId : undefined,
      }));
    assert.equal(callDef.argSlots.size() > 0, true);
    assert.deepEqual(slotShape(tile.action.callDef.argSlots), slotShape(callDef.argSlots));
  });
});

describe("writableResult sensor field write (headless, native reference struct)", () => {
  function setup(host: ActorState) {
    const { module, captured } = createActorModule(host);
    const environment = createWendooEnvironment({ modules: [coreModule(), module] });
    const services = getEnvironmentServices(environment);
    return { environment, services, captured };
  }

  // DO: [sensor] [health] [=] [42]
  function appendActorAssignRule(
    brainDef: BrainDef,
    services: BrainServices,
    captured: { alwaysTile?: BrainTileSensorDef; healthAccessor?: BrainTileAccessorDef },
    actorTile: BrainTileSensorDef
  ): void {
    const rule = brainDef.pages().get(0)!.children().get(0)!;
    __test__appendTile(rule.when(), captured.alwaysTile!);
    __test__appendTile(rule.do(), actorTile);
    __test__appendTile(rule.do(), captured.healthAccessor!);
    __test__appendTile(rule.do(), services.edit.tiles.get(mkOperatorTileId(CoreOpId.Assign))!);
    __test__appendTile(rule.do(), new BrainTileLiteralDef(CoreTypeIds.Number, 42, {}, services));
  }

  test("green: a writableResult sensor result is mutated by a field write end to end", () => {
    const host: ActorState = { health: 100 };
    const { environment, services, captured } = setup(host);
    const brainDef = BrainDef.emptyBrainDef(services, "Actor Brain");
    appendActorAssignRule(brainDef, services, captured, captured.writableTile!);

    const brain = environment.createBrain(brainDef);
    assert.equal(brain.status, "active", "the brain must build");
    brain.startup();
    brain.think(1);

    assert.equal(host.health, 42, "the field write must mutate the live actor state");
  });

  test("red: the same field write on a read-only sensor result is rejected and mutates nothing", () => {
    const host: ActorState = { health: 100 };
    const { environment, services, captured } = setup(host);
    const brainDef = BrainDef.emptyBrainDef(services, "ReadOnly Actor Brain");
    appendActorAssignRule(brainDef, services, captured, captured.readOnlyTile!);

    // The assignment is rejected during rule compilation (an ErrorExpr), so the
    // brain drops that action and the live actor state is never written.
    const brain = environment.createBrain(brainDef);
    brain.startup();
    brain.think(1);

    assert.equal(host.health, 100, "a read-only sensor result must not be mutated by the rejected field write");
  });
});
