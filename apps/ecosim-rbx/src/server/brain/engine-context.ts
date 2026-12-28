import {
  ContextTypeIds,
  CoreTypeIds,
  type ExecutionContext,
  extractNumberValue,
  extractStringValue,
  List,
  mkCallDef,
  mkListValue,
  mkNativeStructValue,
  NIL_VALUE,
  type ReadonlyList,
  type Value,
  type WendooModuleApi,
} from "@wendoo/core/app";
import { EcosimFuncId } from "./abi-ids";
import type { Archetype } from "./actor";
import type { BarrierKind } from "./barrier";
import { getReferent, getSelf } from "./execution-context-types";
import { EcosimTypeIds, mkActorRefDirect } from "./type-system";

const VALID_ARCHETYPES = new Set<string>(["carnivore", "herbivore", "plant"]);

/**
 * Adds this app's methods to the core `EngineContext` struct and registers
 * their host functions.
 *
 * @param api - The module registration API.
 */
export function registerEngineContext(api: WendooModuleApi) {
  const { types, functions } = api.brainServices.runtime;

  const actorRefListTypeId = types.instantiate("List", List.from([EcosimTypeIds.ActorRef]));
  const nullableActorRefTypeId = types.addNullableType(EcosimTypeIds.ActorRef);

  types.addStructMethods(
    ContextTypeIds.EngineContext,
    List.from([
      {
        name: "getActorsByArchetype",
        params: List.from([{ name: "archetype", typeId: CoreTypeIds.String }]),
        returnTypeId: actorRefListTypeId,
      },
      {
        name: "getActorById",
        params: List.from([{ name: "id", typeId: CoreTypeIds.Number }]),
        returnTypeId: nullableActorRefTypeId,
      },
      {
        name: "getObstacles",
        params: List.empty(),
        returnTypeId: actorRefListTypeId,
      },
      {
        name: "getWalls",
        params: List.empty(),
        returnTypeId: actorRefListTypeId,
      },
    ])
  );

  const emptyCallDef = mkCallDef({ type: "bag", items: [] });

  functions.register(
    EcosimFuncId.EngineContextGetActorsByArchetype,
    "EngineContext.getActorsByArchetype",
    false,
    {
      exec: (ctx: ExecutionContext, args: ReadonlyList<Value>): Value => {
        const selfActor = getSelf(ctx);
        if (!selfActor) return mkListValue(actorRefListTypeId, List.empty());
        const archetypeStr = extractStringValue(args.at(1));
        if (archetypeStr === undefined || !VALID_ARCHETYPES.has(archetypeStr)) {
          return mkListValue(actorRefListTypeId, List.empty());
        }
        const actors = selfActor.engine.getActorsByArchetype(archetypeStr as Archetype);
        const refs = List.from(actors.map((actor) => mkNativeStructValue(EcosimTypeIds.ActorRef, actor)));
        return mkListValue(actorRefListTypeId, refs);
      },
    },
    emptyCallDef
  );

  functions.register(
    EcosimFuncId.EngineContextGetActorById,
    "EngineContext.getActorById",
    false,
    {
      exec: (ctx: ExecutionContext, args: ReadonlyList<Value>): Value => {
        const id = extractNumberValue(args.at(1));
        if (id === undefined) return NIL_VALUE;
        const referent = getReferent(ctx, id);
        if (!referent) return NIL_VALUE;
        return mkNativeStructValue(EcosimTypeIds.ActorRef, referent);
      },
    },
    emptyCallDef
  );

  /** The implementation of a host function that returns every barrier of `kind`. */
  const barriersOf = (kind: BarrierKind) => ({
    exec: (ctx: ExecutionContext): Value => {
      const found = getSelf(ctx)?.engine.barriers.filter((barrier) => barrier.kind === kind) ?? [];
      return mkListValue(actorRefListTypeId, List.from(found.map(mkActorRefDirect)));
    },
  });

  functions.register(
    EcosimFuncId.EngineContextGetObstacles,
    "EngineContext.getObstacles",
    false,
    barriersOf("obstacle"),
    emptyCallDef
  );

  functions.register(
    EcosimFuncId.EngineContextGetWalls,
    "EngineContext.getWalls",
    false,
    barriersOf("wall"),
    emptyCallDef
  );
}
