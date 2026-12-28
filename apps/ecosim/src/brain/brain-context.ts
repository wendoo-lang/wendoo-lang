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
import { getRuleTargetPosition } from "@/brain/actions/utils";
import { getRuleTarget } from "@/brain/execution-context-types";
import { EcosimTypeIds, mkVector2Value } from "@/brain/type-system";
import { EcosimFuncId } from "./abi-ids";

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
        return pos ? mkVector2Value(ctx, pos) : NIL_VALUE;
      },
    },
    emptyCallDef
  );
}
