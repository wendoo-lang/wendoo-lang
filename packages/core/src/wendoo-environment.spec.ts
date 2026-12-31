import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  BitSet,
  type CompiledActionArtifact,
  type CompiledActionBundle,
  coreModule,
  createWendooEnvironment,
  Dict,
  List,
  type ReadonlyList,
  type TileDefinitionInput,
  type WendooBrain,
  type WendooEnvironment,
  type WendooModule,
} from "@wendoo/core";
import {
  APP_CAPABILITY_BIT_OFFSET,
  type Brain,
  type BrainServices,
  type ITileCatalog,
  mkVariableFactoryTileId,
  mkVariableTileId,
} from "@wendoo/core/brain";
import { BrainDef } from "@wendoo/core/brain/model";
import {
  BrainTileParameterDef,
  BrainTileSensorDef,
  BrainTileVariableDef,
  getCatalogFallbackLabel,
} from "@wendoo/core/brain/tiles";
import {
  BYTECODE_VERSION,
  CoreTypeIds,
  type ExecutionContext,
  mkCallDef,
  mkNumberValue,
  mkTypeId,
  NativeType,
  Op,
  type StructTypeDef,
  TRUE_VALUE,
  type Value,
} from "@wendoo/core/runtime";

const noopCodec = {
  encode(): void {},
  decode(): undefined {
    return undefined;
  },
  stringify(): string {
    return "noop";
  },
};

type WendooEnvironmentInternals = {
  brainServices: BrainServices;
  bundleCatalog: ITileCatalog;
  trackedBrains: List<unknown>;
  invalidatedBrains: List<unknown>;
  buildCatalogChain(definition: BrainDef, overlays: List<ITileCatalog>): List<ITileCatalog>;
};

function getEnvironmentServices(environment: WendooEnvironment): BrainServices {
  return (environment as unknown as { brainServices: BrainServices }).brainServices;
}

function getEnvironmentInternals(environment: WendooEnvironment): WendooEnvironmentInternals {
  return environment as unknown as WendooEnvironmentInternals;
}

function getRawCatalog(catalog: unknown): ITileCatalog {
  return (catalog as { rawCatalog(): ITileCatalog }).rawCatalog();
}

function resolveTileFromChain(catalogs: List<ITileCatalog>, tileId: string): BrainTileSensorDef | undefined {
  for (let i = 0; i < catalogs.size(); i++) {
    const tile = catalogs.get(i)!.get(tileId);
    if (tile) {
      return tile as BrainTileSensorDef;
    }
  }
  return undefined;
}

function createAlphaModule(capture: {
  sensorTile?: BrainTileSensorDef;
  parameterTile?: BrainTileParameterDef;
  typeId?: string;
}): WendooModule {
  return {
    id: "alpha-module",
    install(api): void {
      const alphaTypeId = mkTypeId(NativeType.Struct, "AlphaThing");
      const alphaDef: StructTypeDef = {
        coreType: NativeType.Struct,
        typeId: alphaTypeId,
        codec: noopCodec,
        name: "AlphaThing",
        atomId: 1024,
        fields: List.empty(),
        fieldIndexByName: new Dict<string, number>(),
      };
      capture.typeId = api.defineType(alphaDef);

      const helperCallDef = mkCallDef({ type: "bag", items: [] });
      api.registerFunction({
        id: 2101,
        name: "alpha.helper",
        isAsync: false,
        fn: {
          exec: (_ctx: ExecutionContext, _args: ReadonlyList<Value>) => mkNumberValue(7),
        },
        callDef: helperCallDef,
      });

      api.registerOperator({
        spec: {
          id: "alpha_eq",
          parse: { fixity: "infix", precedence: 4, assoc: "none" },
        },
        overloads: [
          {
            argTypes: [CoreTypeIds.Number, CoreTypeIds.Number],
            resultType: CoreTypeIds.Boolean,
            fnId: 2102,
            fn: {
              exec: () => TRUE_VALUE,
            },
          },
        ],
      });

      capture.parameterTile = new BrainTileParameterDef("alpha-extra", CoreTypeIds.Number, { hidden: true });
      api.registerTile(capture.parameterTile);

      const sensorCallDef = mkCallDef({ type: "bag", items: [] });
      const descriptor = {
        key: "alpha.sensor",
        kind: "sensor" as const,
        callDef: sensorCallDef,
        isAsync: false,
        outputType: CoreTypeIds.Boolean,
      };
      capture.sensorTile = new BrainTileSensorDef("alpha.sensor", descriptor);
      api.registerHostSensor({
        descriptor,
        actionId: 3401,
        function: {
          id: 4401,
          name: "alpha.sensor",
          isAsync: false,
          fn: {
            exec: () => TRUE_VALUE,
          },
          callDef: sensorCallDef,
        },
        actionFn: { exec: () => TRUE_VALUE },
        tile: capture.sensorTile,
      });
    },
  };
}

function createVariableFactoryStructModule(capture: { typeId?: string }): WendooModule {
  return {
    id: "gamma-module",
    install(api): void {
      const gammaDef: StructTypeDef & { variableFactory: boolean } = {
        coreType: NativeType.Struct,
        typeId: mkTypeId(NativeType.Struct, "GammaThing"),
        codec: noopCodec,
        name: "GammaThing",
        atomId: 1030,
        fields: List.empty(),
        fieldIndexByName: new Dict<string, number>(),
        variableFactory: true,
      };
      capture.typeId = api.defineType(gammaDef);
    },
  };
}

function createHostSensorModule(
  moduleId: string,
  key: string,
  sensorId: string = key
): { module: WendooModule; tile: BrainTileSensorDef } {
  const sensorCallDef = mkCallDef({ type: "bag", items: [] });
  const descriptor = {
    key,
    kind: "sensor" as const,
    callDef: sensorCallDef,
    isAsync: false,
    outputType: CoreTypeIds.Boolean,
  };
  const tile = new BrainTileSensorDef(sensorId, descriptor);

  return {
    tile,
    module: {
      id: moduleId,
      install(api): void {
        api.registerHostSensor({
          descriptor,
          actionId: 3301,
          function: {
            id: 4301,
            name: key,
            isAsync: false,
            fn: {
              exec: () => TRUE_VALUE,
            },
            callDef: sensorCallDef,
          },
          actionFn: { exec: () => TRUE_VALUE },
          tile,
        });
      },
    },
  };
}

function createBundleSensor(
  key: string,
  sensorId: string = key,
  visualLabel?: string
): { artifact: CompiledActionArtifact; tile: BrainTileSensorDef } {
  const descriptor = {
    key,
    kind: "sensor" as const,
    callDef: mkCallDef({ type: "bag", items: [] }),
    isAsync: false,
    outputType: CoreTypeIds.Boolean,
  };

  return {
    artifact: {
      version: BYTECODE_VERSION,
      functions: List.from([
        {
          code: List.from([{ op: Op.RET }]),
          numParams: 0,
          name: "entry",
        },
      ]),
      constantPools: {
        numbers: List.empty<number>(),
        strings: List.empty<string>(),
        values: List.empty(),
      },
      variableNames: List.empty(),
      entryPoint: 0,
      key: descriptor.key,
      kind: descriptor.kind,
      callDef: descriptor.callDef,
      outputType: descriptor.outputType,
      isAsync: descriptor.isAsync,
      numStateSlots: 0,
      entryFuncId: 0,
      revisionId: `${key}.rev1`,
    },
    tile: new BrainTileSensorDef(sensorId, descriptor, {
      metadata: visualLabel ? { label: visualLabel } : undefined,
    }),
  };
}

function withRevision(artifact: CompiledActionArtifact, revisionId: string): CompiledActionArtifact {
  return {
    ...artifact,
    revisionId,
  };
}

function createActionBundle(
  revision: string,
  entries: readonly { artifact: CompiledActionArtifact; tile: BrainTileSensorDef }[]
): CompiledActionBundle {
  const actions = new Dict<string, CompiledActionArtifact>();
  const tiles = List.empty<BrainTileSensorDef>();

  const entryList = List.from(entries);
  for (let i = 0; i < entryList.size(); i++) {
    const entry = entryList.get(i)!;
    actions.set(entry.artifact.key, entry.artifact);
    const tile: TileDefinitionInput = entry.tile;
    tile.provenance = { owners: ["spec/bundle"] };
    tiles.push(entry.tile);
  }

  return {
    revision,
    actions,
    tiles: tiles.toArray(),
    roots: [],
  };
}

function createSensorBrainDef(services: BrainServices, name: string, sensorTile: BrainTileSensorDef): BrainDef {
  const brainDef = BrainDef.emptyBrainDef(services, name);
  const rule = brainDef.pages().get(0)!.children().get(0)!;
  rule.when().appendTile(sensorTile);
  return brainDef;
}

describe("wendoo environment", () => {
  test("an app-registered struct variable factory reads with the type's display name", () => {
    const capture: { typeId?: string } = {};
    const environment = createWendooEnvironment({
      modules: [coreModule(), createVariableFactoryStructModule(capture)],
    });
    const services = getEnvironmentServices(environment);

    const factory = services.edit.tiles.get(mkVariableFactoryTileId(capture.typeId!));
    assert.ok(factory, "expected the app struct variable factory tile to be registered");
    assert.equal(factory.metadata?.label, "GammaThing", "the factory reads with the struct's display name");
    assert.notEqual(
      factory.metadata?.label,
      getCatalogFallbackLabel(factory),
      "the label must not collapse to the raw tile-id fallback"
    );
  });

  test("registers a module's host function, of either kind, with the capabilities it declares", () => {
    const capabilities = new BitSet().set(APP_CAPABILITY_BIT_OFFSET);
    const callDef = mkCallDef({ type: "bag", items: [] });
    const fn = { exec: () => TRUE_VALUE };
    const environment = createWendooEnvironment({
      modules: [
        coreModule(),
        {
          id: "capable-functions",
          install(api): void {
            api.registerFunction({ id: 2101, name: "sync", isAsync: false, fn, callDef, capabilities });
            api.registerFunction({ id: 2102, name: "async", isAsync: true, fn, callDef, capabilities });
            api.registerFunction({ id: 2103, name: "plain", isAsync: false, fn, callDef });
          },
        },
      ],
    });
    const { functions } = getEnvironmentServices(environment).runtime;

    assert.equal(functions.get("sync")?.capabilities, capabilities);
    assert.equal(functions.get("async")?.capabilities, capabilities);
    assert.equal(functions.get("plain")?.capabilities, undefined);
  });

  test("isolates module-owned registries between environments", () => {
    const capture: {
      sensorTile?: BrainTileSensorDef;
      parameterTile?: BrainTileParameterDef;
      typeId?: string;
    } = {};

    const envA = createWendooEnvironment({ modules: [coreModule(), createAlphaModule(capture)] });
    const envB = createWendooEnvironment({ modules: [coreModule()] });

    const servicesA = getEnvironmentServices(envA);
    const servicesB = getEnvironmentServices(envB);

    assert.equal(servicesA.runtime.types.resolveByName("AlphaThing"), capture.typeId);
    assert.equal(servicesB.runtime.types.resolveByName("AlphaThing"), undefined);

    assert.ok(servicesA.runtime.functions.get("alpha.helper"));
    assert.equal(servicesB.runtime.functions.get("alpha.helper"), undefined);

    const alphaTile = servicesA.edit.tiles.get(capture.parameterTile!.tileId);
    assert.ok(alphaTile);
    assert.equal(alphaTile.tileId, capture.parameterTile!.tileId);
    assert.equal(servicesB.edit.tiles.get(capture.parameterTile!.tileId), undefined);

    const alphaAction = servicesA.runtime.actions.getByKey("alpha.sensor");
    assert.ok(alphaAction);
    assert.equal(servicesB.runtime.actions.getByKey("alpha.sensor"), undefined);

    assert.ok(servicesA.runtime.operatorTable.get("alpha_eq"));
    assert.equal(servicesB.runtime.operatorTable.get("alpha_eq"), undefined);

    const brainDef = BrainDef.emptyBrainDef(servicesA, "Alpha Brain");
    const rule = brainDef.pages().get(0)!.children().get(0)!;
    rule.when().appendTile(capture.sensorTile!);

    const serialized = brainDef.toJson();
    const restored = envA.deserializeBrainJson(serialized);
    assert.equal(restored.pages().get(0)!.children().get(0)!.when().tiles().get(0)!.tileId, capture.sensorTile!.tileId);
    const restoredB = envB.deserializeBrainJson(serialized);
    assert.equal(restoredB.pages().get(0)!.children().get(0)!.when().tiles().get(0)!.kind, "missing");
    assert.equal(
      restoredB.pages().get(0)!.children().get(0)!.when().tiles().get(0)!.tileId,
      capture.sensorTile!.tileId
    );

    const alphaBrain = envA.createBrain(brainDef);
    assert.equal(alphaBrain.status, "active");
    const envBBrain = envB.createBrain(brainDef);
    assert.equal(envBBrain.status, "invalidated");
  });

  test("creates independent runnable brains from one definition", () => {
    const environment = createWendooEnvironment({ modules: [coreModule()] });
    const sharedDefinition = BrainDef.emptyBrainDef(getEnvironmentServices(environment), "Reusable Brain");
    sharedDefinition.appendNewPage();

    const firstPageId = sharedDefinition.pages().get(0)!.pageId();
    const secondPageId = sharedDefinition.pages().get(1)!.pageId();

    const firstBrain = environment.createBrain(sharedDefinition, { context: { id: "first" } });
    const secondBrain = environment.createBrain(sharedDefinition, { context: { id: "second" } });

    firstBrain.startup();
    secondBrain.startup();

    firstBrain.requestPageChange(1);
    firstBrain.think(1);

    assert.equal(firstBrain.getCurrentPageId(), secondPageId);
    assert.equal(secondBrain.getCurrentPageId(), firstPageId);

    firstBrain.setVariable("counter", mkNumberValue(42));
    assert.equal((firstBrain.getVariable("counter") as { v: number }).v, 42);
    assert.equal(secondBrain.getVariable("counter"), undefined);
    assert.notEqual(firstBrain.getProgram(), secondBrain.getProgram());
  });

  test("deserializes persisted brains through the environment", () => {
    const capture: {
      sensorTile?: BrainTileSensorDef;
      parameterTile?: BrainTileParameterDef;
      typeId?: string;
    } = {};
    const environment = createWendooEnvironment({ modules: [coreModule(), createAlphaModule(capture)] });

    const brainDef = BrainDef.emptyBrainDef(getEnvironmentServices(environment), "Persisted Brain");
    const rule = brainDef.pages().get(0)!.children().get(0)!;
    const variableTile = new BrainTileVariableDef(
      mkVariableTileId("counter-id"),
      "counter",
      CoreTypeIds.Number,
      "counter-id"
    );

    brainDef.catalog().registerTileDef(variableTile);
    rule.when().appendTile(capture.sensorTile!);
    rule.do().appendTile(variableTile);

    const restoredFromJson = environment.deserializeBrainJson(brainDef.toJson());
    const restoredJsonRule = restoredFromJson.pages().get(0)!.children().get(0)!;
    assert.equal(restoredJsonRule.when().tiles().get(0)!.tileId, capture.sensorTile!.tileId);
    assert.equal(restoredJsonRule.do().tiles().get(0)!.tileId, variableTile.tileId);
  });

  test("deserializes persisted brains against hydrated and bundled tile metadata", () => {
    const environment = createWendooEnvironment({ modules: [coreModule()] });
    const bundled = createBundleSensor("bundle.persisted");
    const brainDef = createSensorBrainDef(getEnvironmentServices(environment), "Hydrated Brain", bundled.tile);

    const preHydrate = environment.deserializeBrainJson(brainDef.toJson());
    assert.equal(preHydrate.pages().get(0)!.children().get(0)!.when().tiles().get(0)!.kind, "missing");
    assert.equal(preHydrate.pages().get(0)!.children().get(0)!.when().tiles().get(0)!.tileId, bundled.tile.tileId);

    environment.hydrateTileMetadata({
      revision: "hydrated.bundle.persisted",
      tiles: [bundled.tile],
    });

    const restoredFromJson = environment.deserializeBrainJson(brainDef.toJson());
    assert.equal(
      restoredFromJson.pages().get(0)!.children().get(0)!.when().tiles().get(0)!.tileId,
      bundled.tile.tileId
    );

    const bornInvalidated = environment.createBrain(restoredFromJson);
    assert.equal(bornInvalidated.status, "invalidated");

    // Providing the missing action revives the born-invalidated brain through
    // the same per-tick retry path that revives a brain whose rebuild failed.
    environment.replaceActionBundle(createActionBundle("bundle.persisted.rev1", [bundled]));
    environment.rebuildInvalidatedBrains();
    assert.equal(bornInvalidated.status, "active");

    const brain = environment.createBrain(restoredFromJson);
    assert.equal(brain.status, "active");
  });

  test("builds catalog chains with shared-first precedence", () => {
    const sharedSensor = createHostSensorModule("shared-order-module", "shared.order", "shared-order");
    const environment = createWendooEnvironment({ modules: [coreModule(), sharedSensor.module] });
    const internals = getEnvironmentInternals(environment);
    const overlay = environment.createCatalog();
    const overlayRaw = getRawCatalog(overlay);

    const overlayShared = createBundleSensor("overlay.shared", "shared-order").tile;
    const overlayLayered = createBundleSensor("overlay.layered", "layered-order").tile;
    overlay.registerTile(overlayShared);
    overlay.registerTile(overlayLayered);

    const localShared = createBundleSensor("local.shared", "shared-order").tile;
    const localLayered = createBundleSensor("local.layered", "layered-order").tile;
    const brainDef = BrainDef.emptyBrainDef(getEnvironmentServices(environment), "Catalog Order Brain");
    brainDef.catalog().registerTileDef(localShared);
    brainDef.catalog().registerTileDef(localLayered);

    const initialChain = internals.buildCatalogChain(brainDef, List.from([overlayRaw]));
    assert.equal(initialChain.size(), 3);
    assert.equal(initialChain.get(0), internals.brainServices.edit.tiles);
    assert.equal(initialChain.get(1), overlayRaw);
    assert.equal(initialChain.get(2), brainDef.catalog());
    assert.equal(resolveTileFromChain(initialChain, sharedSensor.tile.tileId), sharedSensor.tile);
    assert.equal(resolveTileFromChain(initialChain, overlayLayered.tileId), overlayLayered);

    const hydratedShared = createBundleSensor("hydrated.shared", "shared-order").tile;
    const hydratedLayered = createBundleSensor("hydrated.layered", "layered-order").tile;
    environment.hydrateTileMetadata({
      revision: "hydrated.rev1",
      tiles: [hydratedShared, hydratedLayered],
    });

    const hydratedChain = internals.buildCatalogChain(brainDef, List.from([overlayRaw]));
    assert.equal(hydratedChain.size(), 4);
    assert.equal(hydratedChain.get(0), internals.brainServices.edit.tiles);
    assert.equal(hydratedChain.get(1), internals.bundleCatalog);
    assert.equal(hydratedChain.get(2), overlayRaw);
    assert.equal(hydratedChain.get(3), brainDef.catalog());
    assert.equal(resolveTileFromChain(hydratedChain, sharedSensor.tile.tileId), sharedSensor.tile);
    assert.equal(resolveTileFromChain(hydratedChain, overlayLayered.tileId), hydratedLayered);

    const bundleShared = createBundleSensor("bundle.shared", "shared-order");
    const bundleLayered = createBundleSensor("bundle.layered", "layered-order");
    environment.replaceActionBundle(createActionBundle("bundle.rev1", [bundleShared, bundleLayered]));

    const bundleChain = internals.buildCatalogChain(brainDef, List.from([overlayRaw]));
    assert.equal(bundleChain.size(), 4);
    assert.equal(bundleChain.get(0), internals.brainServices.edit.tiles);
    assert.equal(bundleChain.get(1), internals.bundleCatalog);
    assert.equal(bundleChain.get(2), overlayRaw);
    assert.equal(bundleChain.get(3), brainDef.catalog());
    assert.equal(resolveTileFromChain(bundleChain, sharedSensor.tile.tileId), sharedSensor.tile);
    assert.equal(resolveTileFromChain(bundleChain, overlayLayered.tileId), bundleLayered.tile);
  });

  test("stores hydrated and bundled tiles without mutating tile metadata", () => {
    const environment = createWendooEnvironment({ modules: [coreModule()] });
    const internals = getEnvironmentInternals(environment);

    const hydrated = createBundleSensor("hydrated.visual");
    environment.hydrateTileMetadata({
      revision: "hydrated.visual.rev1",
      tiles: [hydrated.tile],
    });

    assert.equal(internals.bundleCatalog.get(hydrated.tile.tileId)?.metadata, undefined);

    const bundled = createBundleSensor("bundle.visual");
    environment.replaceActionBundle(createActionBundle("bundle.visual.rev1", [bundled]));

    assert.equal(internals.bundleCatalog.get(bundled.tile.tileId)?.metadata, undefined);
  });

  test("selectively invalidates brains whose linked bundle action revisions change", () => {
    const environment = createWendooEnvironment({ modules: [coreModule()] });
    const alpha = createBundleSensor("bundle.alpha");
    const beta = createBundleSensor("bundle.beta");

    environment.replaceActionBundle(createActionBundle("bundle.rev1", [alpha, beta]));

    const alphaBrain = environment.createBrain(
      createSensorBrainDef(getEnvironmentServices(environment), "Alpha Brain", alpha.tile)
    );
    const betaBrain = environment.createBrain(
      createSensorBrainDef(getEnvironmentServices(environment), "Beta Brain", beta.tile)
    );
    const localBrain = environment.createBrain(
      BrainDef.emptyBrainDef(getEnvironmentServices(environment), "Local Brain")
    );

    const events: {
      changedActionKeys: readonly string[];
      invalidatedBrains: readonly unknown[];
    }[] = [];
    const unsubscribe = environment.onBrainsInvalidated((event) => {
      events.push(event);
    });

    const revisionOnlyUpdate = environment.replaceActionBundle(createActionBundle("bundle.rev2", [alpha, beta]));

    assert.deepEqual(revisionOnlyUpdate.changedActionKeys, []);
    assert.equal(revisionOnlyUpdate.invalidatedBrains.length, 0);
    assert.equal(alphaBrain.status, "active");
    assert.equal(betaBrain.status, "active");
    assert.equal(localBrain.status, "active");

    const selectiveUpdate = environment.replaceActionBundle(
      createActionBundle("bundle.rev3", [
        { artifact: withRevision(alpha.artifact, "bundle.alpha.rev2"), tile: alpha.tile },
        beta,
      ])
    );

    unsubscribe();

    assert.deepEqual(selectiveUpdate.changedActionKeys, ["bundle.alpha"]);
    assert.equal(selectiveUpdate.invalidatedBrains.length, 1);
    assert.equal(selectiveUpdate.invalidatedBrains[0], alphaBrain);
    assert.equal(alphaBrain.status, "invalidated");
    assert.equal(betaBrain.status, "active");
    assert.equal(localBrain.status, "active");

    assert.equal(events.length, 1);
    assert.deepEqual(events[0]!.changedActionKeys, ["bundle.alpha"]);
    assert.equal(events[0]!.invalidatedBrains.length, 1);
    assert.equal(events[0]!.invalidatedBrains[0], alphaBrain);

    environment.rebuildInvalidatedBrains();

    assert.equal(alphaBrain.status, "active");
    assert.equal(betaBrain.status, "active");
    assert.equal(localBrain.status, "active");
  });

  test("a brain that runs on with a placeholder is invalidated when the action of its tile comes back", () => {
    const environment = createWendooEnvironment({ modules: [coreModule()] });
    const alpha = createBundleSensor("bundle.alpha");
    environment.replaceActionBundle(createActionBundle("bundle.rev1", [alpha]));
    const definition = createSensorBrainDef(getEnvironmentServices(environment), "Alpha Brain", alpha.tile);
    const brain = environment.createBrain(definition);
    const resolveAndRebuild = () => {
      definition.resolvePlacedTiles(List.from(environment.tileCatalogs()));
      environment.rebuildInvalidatedBrains();
    };

    environment.replaceActionBundle(createActionBundle("bundle.rev2", []));
    resolveAndRebuild();
    assert.equal(brain.status, "active");
    assert.equal(brain.getProgram()!.actions?.size() ?? 0, 0);

    environment.replaceActionBundle(createActionBundle("bundle.rev3", [alpha]));
    assert.equal(brain.status, "invalidated");
    resolveAndRebuild();
    assert.equal(brain.status, "active");
    assert.equal(brain.getProgram()!.actions?.size(), 1);
  });

  test("rebuildInvalidatedBrains rebuilds valid brains even when another fails to rebuild", () => {
    const environment = createWendooEnvironment({ modules: [coreModule()] });
    const good = createBundleSensor("bundle.good");
    const bad = createBundleSensor("bundle.bad");
    environment.replaceActionBundle(createActionBundle("bundle.rev1", [good, bad]));

    const goodBrain = environment.createBrain(
      createSensorBrainDef(getEnvironmentServices(environment), "Good Brain", good.tile)
    );
    const badBrain = environment.createBrain(
      createSensorBrainDef(getEnvironmentServices(environment), "Bad Brain", bad.tile)
    );

    // New bundle changes good's revision (invalidates goodBrain) and drops bad
    // (invalidates badBrain and leaves its action unresolvable on rebuild).
    environment.replaceActionBundle(
      createActionBundle("bundle.rev2", [
        { artifact: withRevision(good.artifact, "bundle.good.rev2"), tile: good.tile },
      ])
    );

    assert.equal(goodBrain.status, "invalidated");
    assert.equal(badBrain.status, "invalidated");

    environment.rebuildInvalidatedBrains();

    assert.equal(goodBrain.status, "active");
    assert.equal(badBrain.status, "invalidated");
  });

  test("a brain that does not build keeps its variables for the build that succeeds, and starts then", () => {
    const environment = createWendooEnvironment({ modules: [coreModule()] });
    const sensor = createBundleSensor("bundle.sensor");
    const installed = createActionBundle("bundle.rev1", [sensor]);
    const definition = () => {
      const def = createSensorBrainDef(getEnvironmentServices(environment), "Scoring Brain", sensor.tile);
      const score = new BrainTileVariableDef(mkVariableTileId("score"), "score", CoreTypeIds.Number, "score");
      def.catalog().registerTileDef(score);
      def.pages().get(0)!.appendNewRule()!.when().appendTile(score);
      return def;
    };
    environment.replaceActionBundle(installed);
    const rebuilt = environment.createBrain(definition());
    const replaced = environment.createBrain(definition());
    for (const brain of [rebuilt, replaced]) {
      brain.startup();
      brain.setVariable("score", mkNumberValue(7));
    }

    // Without the sensor neither builds: one was running, the other never has.
    environment.replaceActionBundle(createActionBundle("bundle.rev2", []));
    environment.rebuildInvalidatedBrains();
    environment.rebuildInvalidatedBrains();
    const first = environment.createBrain(definition(), { replaces: replaced });
    const second = environment.createBrain(definition(), { replaces: first });
    second.startup();
    for (const brain of [rebuilt, second]) assert.equal(brain.status, "invalidated");

    environment.replaceActionBundle(installed);
    environment.rebuildInvalidatedBrains();
    for (const brain of [rebuilt, second]) {
      assert.equal(brain.status, "active");
      assert.deepEqual(brain.getVariable("score"), mkNumberValue(7));
      const pages: number[] = [];
      brain.events().on("page_deactivated", ({ pageIndex }) => {
        pages.push(pageIndex);
      });
      brain.shutdown();
      assert.deepEqual(pages, [0], "it runs again, so it leaves its page when it is shut down");
    }
  });

  /**
   * A two-page brain whose first page reads the sensor `bundle.sensor` and a
   * number variable, in an environment that has the sensor. `uninstall` takes
   * the sensor away, after which the brain does not build, and `install` brings
   * it back; each rebuilds the brains it invalidates.
   */
  function newEventStage() {
    const environment = createWendooEnvironment({ modules: [coreModule()] });
    const sensor = createBundleSensor("bundle.sensor");
    const apply = (revision: string, sensors: (typeof sensor)[]) => {
      environment.replaceActionBundle(createActionBundle(revision, sensors));
      environment.rebuildInvalidatedBrains();
    };
    const install = () => apply("bundle.rev1", [sensor]);
    install();
    const def = createSensorBrainDef(getEnvironmentServices(environment), "Events Brain", sensor.tile);
    const score = new BrainTileVariableDef(mkVariableTileId("score"), "score", CoreTypeIds.Number, "score");
    def.catalog().registerTileDef(score);
    def.pages().get(0)!.appendNewRule()!.when().appendTile(score);
    def.appendNewPage();
    return { environment, def, install, uninstall: () => apply("bundle.rev2", []) };
  }

  /** The page events `brain` reports from now on, as "+0" for page 0 activated and "-0" for it deactivated. */
  function pageLog(brain: WendooBrain): string[] {
    const log: string[] = [];
    brain.events().on("page_activated", ({ pageIndex }) => log.push(`+${pageIndex}`));
    brain.events().on("page_deactivated", ({ pageIndex }) => log.push(`-${pageIndex}`));
    return log;
  }

  test("a listener hears a brain through rebuilds: the end of each run, then the start of the next, once", () => {
    const { environment, def } = newEventStage();
    const brain = environment.createBrain(def);
    const log = pageLog(brain);
    const gates: (number | undefined)[] = [];
    brain.events().on("rule_when_evaluated", ({ ruleFuncId }) => gates.push(ruleFuncId));
    brain.rebuild();
    assert.deepEqual(log, [], "a brain that is not started runs nothing");

    brain.startup();
    brain.requestPageChange(1);
    brain.think(16);
    brain.rebuild();
    brain.rebuild();
    assert.deepEqual(log, ["+0", "-0", "+1", "-1", "+1", "-1", "+1"]);

    brain.requestPageChange(0);
    gates.length = 0;
    brain.think(32);
    assert.ok(gates.length > 0);
    assert.equal(new Set(gates).size, gates.length, "each gate is reported by the one runtime there is");
  });

  test("a rebuild that fails ends the run, and the one that succeeds starts the next", () => {
    const { environment, def, install, uninstall } = newEventStage();
    const brain = environment.createBrain(def);
    const log = pageLog(brain);
    brain.startup();
    uninstall();
    environment.rebuildInvalidatedBrains();
    brain.think(16);
    assert.deepEqual(log, ["+0", "-0"]);
    install();
    assert.deepEqual(log, ["+0", "-0", "+0"]);
  });

  test("a brain that does not build goes on with its page in the build that succeeds", () => {
    const { environment, def, install, uninstall } = newEventStage();
    const onSecondPage = () => {
      const brain = environment.createBrain(def);
      brain.startup();
      brain.requestPageChange(1);
      brain.think(16);
      return brain;
    };
    const rebuilt = onSecondPage();
    const replaced = onSecondPage();

    // One goes through two failed rebuilds, the other through two brains that never build.
    uninstall();
    environment.rebuildInvalidatedBrains();
    const first = environment.createBrain(def, { replaces: replaced });
    first.startup();
    const second = environment.createBrain(def, { replaces: first });
    second.startup();
    for (const brain of [rebuilt, second]) assert.equal(brain.status, "invalidated");
    const logs = [pageLog(rebuilt), pageLog(second)];

    install();
    assert.deepEqual(logs, [["+1"], ["+1"]]);
    for (const brain of [rebuilt, second]) {
      assert.equal(brain.getPreviousPageId(), def.pages().get(0)!.pageId());
      brain.shutdown();
      brain.startup();
    }
    assert.deepEqual(logs, [
      ["+1", "-1", "+0"],
      ["+1", "-1", "+0"],
    ]);
  });

  test("a brain shut down while it does not build starts on its first page", () => {
    const { environment, def, install, uninstall } = newEventStage();
    const running = environment.createBrain(def);
    running.startup();
    running.requestPageChange(1);
    running.think(16);
    uninstall();
    const brain = environment.createBrain(def, { replaces: running });
    brain.startup();
    brain.shutdown();
    const log = pageLog(brain);
    install();
    assert.deepEqual(log, []);
    brain.startup();
    assert.deepEqual(log, ["+0"]);
  });

  test("a listener added before the brain first builds hears it start", () => {
    const { environment, def, install, uninstall } = newEventStage();
    uninstall();
    const brain = environment.createBrain(def);
    const log = pageLog(brain);
    brain.startup();
    assert.deepEqual(log, []);
    install();
    assert.deepEqual(log, ["+0"]);
  });

  test("a brain's own pages are activated and deactivated before its listeners hear of it, after a rebuild too", () => {
    const { environment, def } = newEventStage();
    const brain = environment.createBrain(def);
    const log: string[] = [];
    const page = (brain as WendooBrain & Brain).pages.get(0)!;
    page.activate = () => log.push("page on");
    page.deactivate = () => log.push("page off");
    brain.events().on("page_activated", () => log.push("told on"));
    brain.events().on("page_deactivated", () => log.push("told off"));
    brain.startup();
    brain.rebuild();
    assert.deepEqual(log, ["page on", "told on", "page off", "told off", "page on", "told on"]);
  });

  test("listeners hear the end of a disposed or replaced brain, and nothing of the brain that replaces it", () => {
    const { environment, def } = newEventStage();
    const disposed = environment.createBrain(def);
    const disposedLog = pageLog(disposed);
    disposed.startup();
    disposed.dispose();
    assert.deepEqual(disposedLog, ["+0", "-0"]);
    assert.equal(disposed.events().hasListeners("page_activated"), false);

    const replaced = environment.createBrain(def);
    const replacedLog = pageLog(replaced);
    replaced.startup();
    const successor = environment.createBrain(def, { replaces: replaced });
    const successorLog = pageLog(successor);
    successor.startup();
    assert.deepEqual(replacedLog, ["+0", "-0"]);
    assert.deepEqual(successorLog, ["+0"]);
  });

  test("rebuildInvalidatedBrains without args rebuilds all brains invalidated across overlapping replacements", () => {
    const environment = createWendooEnvironment({ modules: [coreModule()] });
    const alpha = createBundleSensor("bundle.alpha");
    const beta = createBundleSensor("bundle.beta");

    environment.replaceActionBundle(createActionBundle("bundle.rev1", [alpha, beta]));

    const alphaBrain = environment.createBrain(
      createSensorBrainDef(getEnvironmentServices(environment), "Alpha Brain", alpha.tile)
    );
    const betaBrain = environment.createBrain(
      createSensorBrainDef(getEnvironmentServices(environment), "Beta Brain", beta.tile)
    );

    const firstUpdate = environment.replaceActionBundle(
      createActionBundle("bundle.rev2", [
        { artifact: withRevision(alpha.artifact, "bundle.alpha.rev2"), tile: alpha.tile },
        beta,
      ])
    );

    assert.equal(firstUpdate.invalidatedBrains.length, 1);
    assert.equal(firstUpdate.invalidatedBrains[0], alphaBrain);
    assert.equal(alphaBrain.status, "invalidated");
    assert.equal(betaBrain.status, "active");

    const secondUpdate = environment.replaceActionBundle(
      createActionBundle("bundle.rev3", [
        { artifact: withRevision(alpha.artifact, "bundle.alpha.rev2"), tile: alpha.tile },
        { artifact: withRevision(beta.artifact, "bundle.beta.rev2"), tile: beta.tile },
      ])
    );

    assert.equal(secondUpdate.invalidatedBrains.length, 1);
    assert.equal(secondUpdate.invalidatedBrains[0], betaBrain);
    assert.equal(alphaBrain.status, "invalidated");
    assert.equal(betaBrain.status, "invalidated");

    environment.rebuildInvalidatedBrains();

    assert.equal(alphaBrain.status, "active");
    assert.equal(betaBrain.status, "active");
  });

  test("disposing a brain removes it from tracking and excludes it from later invalidation and rebuild", () => {
    const environment = createWendooEnvironment({ modules: [coreModule()] });
    const internals = getEnvironmentInternals(environment);
    const alpha = createBundleSensor("bundle.alpha");
    const beta = createBundleSensor("bundle.beta");

    environment.replaceActionBundle(createActionBundle("bundle.rev1", [alpha, beta]));

    const alphaBrain = environment.createBrain(
      createSensorBrainDef(getEnvironmentServices(environment), "Alpha Brain", alpha.tile)
    );
    const betaBrain = environment.createBrain(
      createSensorBrainDef(getEnvironmentServices(environment), "Beta Brain", beta.tile)
    );

    assert.equal(internals.trackedBrains.size(), 2);
    assert.equal(internals.invalidatedBrains.size(), 0);

    const invalidation = environment.replaceActionBundle(
      createActionBundle("bundle.rev2", [
        { artifact: withRevision(alpha.artifact, "bundle.alpha.rev2"), tile: alpha.tile },
        beta,
      ])
    );

    assert.equal(invalidation.invalidatedBrains.length, 1);
    assert.equal(invalidation.invalidatedBrains[0], alphaBrain);
    assert.equal(internals.trackedBrains.size(), 2);
    assert.equal(internals.invalidatedBrains.size(), 1);

    alphaBrain.dispose();

    assert.equal(alphaBrain.status, "disposed");
    assert.equal(betaBrain.status, "active");
    assert.equal(internals.trackedBrains.size(), 1);
    assert.equal(internals.invalidatedBrains.size(), 0);

    const disposedOnlyUpdate = environment.replaceActionBundle(
      createActionBundle("bundle.rev3", [
        { artifact: withRevision(alpha.artifact, "bundle.alpha.rev3"), tile: alpha.tile },
        beta,
      ])
    );

    assert.deepEqual(disposedOnlyUpdate.changedActionKeys, ["bundle.alpha"]);
    assert.equal(disposedOnlyUpdate.invalidatedBrains.length, 0);

    environment.rebuildInvalidatedBrains();

    assert.equal(alphaBrain.status, "disposed");
    assert.equal(betaBrain.status, "active");
    assert.equal(internals.trackedBrains.size(), 1);
    assert.equal(internals.invalidatedBrains.size(), 0);
  });

  test("keeps tile presentation isolated between environments", () => {
    const envA = createWendooEnvironment({ modules: [coreModule()] });
    const envB = createWendooEnvironment({ modules: [coreModule()] });
    const bundleA = createBundleSensor("bundle.visual", "bundle.visual", "Alpha Label");
    const bundleB = createBundleSensor("bundle.visual", "bundle.visual", "Beta Label");

    envA.replaceActionBundle(createActionBundle("bundle.visual.revA", [bundleA]));
    envB.replaceActionBundle(createActionBundle("bundle.visual.revB", [bundleB]));

    const json = createSensorBrainDef(getEnvironmentServices(envA), "Visual Brain", bundleA.tile).toJson();
    const restoredA = envA.deserializeBrainJson(json);
    const restoredB = envB.deserializeBrainJson(json);
    const restoredTileA = restoredA.pages().get(0)!.children().get(0)!.when().tiles().get(0)!;
    const restoredTileB = restoredB.pages().get(0)!.children().get(0)!.when().tiles().get(0)!;

    assert.equal(restoredTileA.tileId, restoredTileB.tileId);
    assert.equal(restoredTileA.metadata?.label, "Alpha Label");
    assert.equal(restoredTileB.metadata?.label, "Beta Label");
    assert.notEqual(restoredTileA.metadata?.label, restoredTileB.metadata?.label);
  });
});
