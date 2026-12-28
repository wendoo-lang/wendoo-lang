import {
  ContextTypeIds,
  type ExecutionContext,
  List,
  mkCallDef,
  mkNativeStructValue,
  NIL_VALUE,
  type Value,
  type WendooModuleApi,
} from "@wendoo/core/app";
import { EcosimFuncId } from "./abi-ids";
import { getRuleTargetPosition } from "./actions/utils";
import { getRuleTarget } from "./execution-context-types";
import { EcosimTypeIds, mkVector2Value } from "./type-system";

/**
 * Adds the `getTargetActor` and `getTargetPosition` methods to the core
 * `BrainContext` struct and registers their host functions.
 *
 * @param api - The module registration API.
 */
export function registerBrainContext(api: WendooModuleApi) {
  const { types, functions } = api.brainServices.runtime;

  const nullableActorRefTypeId = types.addNullableType(EcosimTypeIds.ActorRef);
  const nullableVector2TypeId = types.addNullableType(EcosimTypeIds.Vector2);

  types.addStructMethods(
    ContextTypeIds.BrainContext,
    List.from([
      {
        name: "getTargetActor",
        params: List.empty(),
        returnTypeId: nullableActorRefTypeId,
      },
      {
        name: "getTargetPosition",
        params: List.empty(),
        returnTypeId: nullableVector2TypeId,
      },
    ])
  );

  const emptyCallDef = mkCallDef({ type: "bag", items: [] });

  functions.register(
    EcosimFuncId.BrainContextGetTargetActor,
    "BrainContext.getTargetActor",
    false,
    {
      exec: (ctx: ExecutionContext): Value => {
        const target = getRuleTarget(ctx);
        if (!target) return NIL_VALUE;
        return mkNativeStructValue(EcosimTypeIds.ActorRef, target);
      },
    },
    emptyCallDef
  );

  functions.register(
    EcosimFuncId.BrainContextGetTargetPosition,
    "BrainContext.getTargetPosition",
    false,
    {
      exec: (ctx: ExecutionContext): Value => {
        const pos = getRuleTargetPosition(ctx);
        return pos ? mkVector2Value(pos) : NIL_VALUE;
      },
    },
    emptyCallDef
  );
}
