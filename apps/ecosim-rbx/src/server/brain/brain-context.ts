import {
  ContextTypeIds,
  CoreTypeIds,
  type ExecutionContext,
  extractListValue,
  List,
  mkCallDef,
  mkNativeStructValue,
  NIL_VALUE,
  type ReadonlyList,
  type StructValue,
  type Value,
  VOID_VALUE,
  type WendooModuleApi,
} from "@wendoo/core/app";
import { EcosimFuncId } from "./abi-ids";
import { clearRuleTarget, getRuleTargetPosition, setRuleTarget } from "./actions/utils";
import type { Referent } from "./barrier";
import { getRuleTarget } from "./execution-context-types";
import { EcosimTypeIds, mkVector2Value, resolveReferent } from "./type-system";

/**
 * Adds this app's methods to the core `BrainContext` struct and registers their
 * host functions.
 *
 * @param api - The module registration API.
 */
export function registerBrainContext(api: WendooModuleApi) {
  const { types, functions } = api.brainServices.runtime;

  const nullableActorRefTypeId = types.addNullableType(EcosimTypeIds.ActorRef);
  const actorRefListTypeId = types.instantiate("List", List.from([EcosimTypeIds.ActorRef]));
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
      {
        name: "setTargetActor",
        params: List.from([
          { name: "target", typeId: nullableActorRefTypeId },
          { name: "found", typeId: actorRefListTypeId, optional: true },
        ]),
        returnTypeId: CoreTypeIds.Void,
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

  // Sets the rule's target as `see` and `bump` do. Null, or an actor that has
  // died, clears it. Of `found`, actors that have died are left out, and the
  // target is counted among them whether or not the caller listed it.
  functions.register(
    EcosimFuncId.BrainContextSetTargetActor,
    "BrainContext.setTargetActor",
    false,
    {
      exec: (ctx: ExecutionContext, args: ReadonlyList<Value>): Value => {
        const target = resolveReferent(args.get(1) as StructValue, ctx);
        if (!target) {
          clearRuleTarget(ctx);
          return VOID_VALUE;
        }
        const found: Referent[] = [target];
        extractListValue(args.at(2))?.forEach((value) => {
          const referent = resolveReferent(value as StructValue, ctx);
          if (referent && !found.includes(referent)) found.push(referent);
        });
        setRuleTarget(ctx, target, found);
        return VOID_VALUE;
      },
    },
    emptyCallDef
  );
}
