import {
  ContextTypeIds,
  CoreTypeIds,
  Dict,
  type ExecutionContext,
  extractNumberValue,
  extractStringValue,
  getClosedStructFieldByName,
  List,
  MathOps,
  mkCallDef,
  mkClosedStructValue,
  mkClosedStructValueByName,
  mkNativeStructValue,
  mkNumberValue,
  mkStringValue,
  mkTypeId,
  NativeType,
  NIL_VALUE,
  type NumberValue,
  type ReadonlyList,
  type StructTypeDef,
  type StructValue,
  TypeUtils,
  type Value,
  Vector2,
  VOID_VALUE,
  type WendooModuleApi,
} from "@wendoo/core/app";
import { EcosimFuncId, EcosimTypeAtomId } from "./abi-ids";
import type { Actor } from "./actor";
import { actorBodyRadius } from "./archetypes";
import { Barrier, nearestPointOn, type Referent, referentId, referentKind } from "./barrier";
import { getSelf } from "./execution-context-types";
import { isSightSide } from "./sight-side";

/** Names of the native struct types this module registers. */
export const EcosimTypeNames = {
  ActorRef: "ActorRef",
  Vector2: "Vector2",
};

/** Registered type ids of the module's native struct types. */
export const EcosimTypeIds = {
  ActorRef: mkTypeId(NativeType.Struct, EcosimTypeNames.ActorRef),
  Vector2: mkTypeId(NativeType.Struct, EcosimTypeNames.Vector2),
};

/** Field ids (also storage slots) for the `Vector2` struct. */
enum Vector2Field {
  X = 0,
  Y = 1,
}

/**
 * Field ids (also storage slots) for the `ActorRef` struct. Single source for
 * both the registered `fieldIndex` and the getter/setter dispatch.
 */
enum ActorRefField {
  Id = 0,
  Position = 1,
  Rotation = 2,
  EnergyPct = 3,
  Forward = 4,
  Kind = 5,
}

/**
 * Field id of the `self` field this app adds to the core `Context` struct. Core
 * owns Context ids 0-5; app extensions start at 6.
 */
const CONTEXT_SELF_FIELD_ID = 6;

/**
 * Key of the `Vector2` literal `origin`, holding 0 in both `x` and `y`, and
 * the value every `Vector2` variable starts holding. Public identity in saved
 * brains, which place the literal by a tile id derived from it: never rename
 * or reuse it.
 */
export const VECTOR2_ORIGIN_KEY = "origin";

/** A fresh `Vector2` struct value holding 0 in both `x` and `y`. */
export function mkVector2Origin(): StructValue {
  return mkClosedStructValue(EcosimTypeIds.Vector2, List.from<Value>([mkNumberValue(0), mkNumberValue(0)]));
}

const Vector2Fields = List.from([
  { name: "x", typeId: CoreTypeIds.Number, fieldIndex: Vector2Field.X },
  { name: "y", typeId: CoreTypeIds.Number, fieldIndex: Vector2Field.Y },
]);

let vector2TypeDef: StructTypeDef | undefined;

function requireVector2TypeDef(): StructTypeDef {
  if (!vector2TypeDef) {
    throw "Vector2 type is not registered";
  }
  return vector2TypeDef;
}

// -------------------------------------------------------
// Vector2 helpers
// -------------------------------------------------------

/**
 * Wraps a runtime vector into a brain-visible `Vector2` struct value.
 *
 * @param v - The vector to wrap.
 * @returns The struct value. Throws if the `Vector2` type is not registered.
 */
export function mkVector2Value(v: Vector2) {
  const typeDef = requireVector2TypeDef();
  return mkClosedStructValueByName(
    typeDef,
    new Dict([
      ["x", mkNumberValue(v.X)],
      ["y", mkNumberValue(v.Y)],
    ])
  );
}

/**
 * Reads a runtime vector out of a brain `Vector2` struct value.
 *
 * @param value - The struct value to read.
 * @returns The vector, or undefined when `value` is not a registered `Vector2`.
 */
export function extractVector2(value: StructValue): Vector2 | undefined {
  if (value.t !== NativeType.Struct || value.typeId !== EcosimTypeIds.Vector2) {
    return undefined;
  }
  if (!vector2TypeDef) {
    return undefined;
  }
  const xField = getClosedStructFieldByName(vector2TypeDef, value, "x") as NumberValue | undefined;
  const yField = getClosedStructFieldByName(vector2TypeDef, value, "y") as NumberValue | undefined;
  if (xField && yField && xField.t === NativeType.Number && yField.t === NativeType.Number) {
    return new Vector2(xField.v, yField.v);
  }
  return undefined;
}

// -------------------------------------------------------
// ActorRef helpers
// -------------------------------------------------------

/**
 * Resolve what a native-backed actorRef StructValue stands for: a live Actor,
 * or a Barrier. The `native` field is either a resolver function
 * `(ctx) => Referent | undefined` or a direct reference.
 *
 * @param source - The actorRef struct value.
 * @param ctx - The execution context passed to a resolver handle.
 * @returns The referenced actor, or undefined when the handle is empty, when a
 *   resolver finds no actor, and when the actor is dying (the engine has killed
 *   it): a killed actor resolves as no actor.
 */
export function resolveReferent(source: StructValue, ctx: ExecutionContext): Referent | undefined {
  const raw = source.native;
  if (raw === undefined) return undefined;
  const referent = TypeUtils.isFunction(raw)
    ? (raw as (ctx: ExecutionContext) => Referent | undefined)(ctx)
    : (raw as Referent);
  if (referent instanceof Barrier) return referent;
  return referent?.isDying ? undefined : referent;
}

/**
 * The position a brain reads `referent` at: an actor's center, an obstacle's
 * center, or the point of a wall nearest to the reading actor. Undefined for a
 * barrier when no actor is reading.
 */
function referentPosition(referent: Referent, ctx: ExecutionContext): Vector2 | undefined {
  if (!(referent instanceof Barrier)) return new Vector2(referent.sprite.x, referent.sprite.y);
  const selfActor = getSelf(ctx);
  return selfActor ? referent.positionFrom(selfActor.sprite.x, selfActor.sprite.y) : undefined;
}

/**
 * Snapshot the native handle for actorRef during deep-copy (assignment).
 * If the native handle is a resolver function, call it to get the current Actor
 * or Barrier and store the direct reference. This ensures that `$target = [it]`
 * captures the specific one at assignment time rather than re-resolving lazily
 * later.
 */
function actorRefSnapshotNative(source: StructValue, ctx: ExecutionContext): unknown {
  const raw = source.native;
  if (raw === undefined) return raw;
  if (TypeUtils.isFunction(raw)) {
    return (raw as (ctx: ExecutionContext) => Referent | undefined)(ctx);
  }
  // Already a direct reference -- return as-is
  return raw;
}

/**
 * Existence hook for the actorRef native struct type: whether the value
 * resolves to an actor the engine has not killed, or to a barrier.
 */
function actorRefExists(source: StructValue, ctx: ExecutionContext): boolean {
  return resolveReferent(source, ctx) !== undefined;
}

/**
 * Field getter for the actorRef native struct type. A barrier has no energy.
 */
function actorRefFieldGetter(source: StructValue, fieldId: number, ctx: ExecutionContext): Value | undefined {
  const referent = resolveReferent(source, ctx);
  if (!referent) return undefined;
  const rotation = referent instanceof Barrier ? referent.pose.angle : referent.sprite.rotation;
  switch (fieldId) {
    case ActorRefField.Id:
      return mkNumberValue(referentId(referent));
    case ActorRefField.Position: {
      const position = referentPosition(referent, ctx);
      return position && mkVector2Value(position);
    }
    case ActorRefField.Rotation:
      return mkNumberValue(rotation);
    case ActorRefField.EnergyPct:
      return referent instanceof Barrier ? undefined : mkNumberValue(referent.energy / referent.maxEnergy);
    case ActorRefField.Forward:
      return mkVector2Value(new Vector2(math.cos(rotation), math.sin(rotation)));
    case ActorRefField.Kind:
      return mkStringValue(referentKind(referent));
    default:
      return undefined;
  }
}

/**
 * Move `actor` to the place nearest to `place` where its whole body is inside
 * the world. A coordinate of `place` that is not a number leaves the actor's
 * own as it was.
 */
function placeInsideWorld(actor: Actor, place: Vector2): void {
  const { sprite, engine } = actor;
  const radius = actorBodyRadius(actor.archetype);
  const x = MathOps.isNaN(place.X) ? sprite.x : place.X;
  const y = MathOps.isNaN(place.Y) ? sprite.y : place.Y;
  sprite.setPosition(
    math.max(radius, math.min(x, engine.worldWidth - radius)),
    math.max(radius, math.min(y, engine.worldHeight - radius))
  );
}

/**
 * Field setter for the actorRef native struct type. Writing a barrier's
 * position or rotation is accepted and changes nothing.
 */
function actorRefFieldSetter(source: StructValue, fieldId: number, value: Value, ctx: ExecutionContext): boolean {
  const actor = resolveReferent(source, ctx);
  if (!actor) return false;
  if (actor instanceof Barrier) return fieldId === ActorRefField.Position || fieldId === ActorRefField.Rotation;
  switch (fieldId) {
    case ActorRefField.Position: {
      const vec = extractVector2(value as StructValue);
      if (!vec) return false;
      placeInsideWorld(actor, vec);
      return true;
    }
    case ActorRefField.Rotation: {
      const angle = extractNumberValue(value);
      if (angle === undefined) return false;
      actor.sprite.setRotation(angle);
      return true;
    }
    default:
      return false;
  }
}

/**
 * Create an actorRef value backed by a resolver function.
 * The resolver is called with the ExecutionContext at field-access time,
 * so the value is always current and identity-correct across brain copies.
 *
 * Example: `mkActorRefResolver(getSelf)` for the [me] tile.
 *
 * @param resolver - Called with the execution context to produce the actor.
 * @returns The actorRef struct value.
 */
export function mkActorRefResolver(resolver: (ctx: ExecutionContext) => Referent | undefined): StructValue {
  return mkNativeStructValue(EcosimTypeIds.ActorRef, resolver);
}

/**
 * Create an actorRef value backed by a direct Actor or Barrier reference.
 * Use this for literal actor tiles where the user picked a specific actor.
 *
 * @param referent - The actor or barrier the value refers to.
 * @returns The actorRef struct value.
 */
export function mkActorRefDirect(referent: Referent): StructValue {
  return mkNativeStructValue(EcosimTypeIds.ActorRef, referent);
}

/**
 * Registers the module's `Vector2` and `ActorRef` types, their conversions and
 * methods, and the `Context.self` field.
 *
 * @param api - The module registration API.
 */
export function registerTypes(api: WendooModuleApi) {
  api.defineType({
    coreType: NativeType.Struct,
    typeId: EcosimTypeIds.Vector2,
    name: EcosimTypeNames.Vector2,
    atomId: EcosimTypeAtomId.Vector2,
    fields: Vector2Fields,
    accessors: true,
    variableFactory: true,
    zero: mkVector2Origin(),
  });
  vector2TypeDef = api.brainServices.runtime.types.get(EcosimTypeIds.Vector2) as StructTypeDef | undefined;
  if (!vector2TypeDef) {
    throw "Vector2 type registration failed";
  }

  api.defineType({
    coreType: NativeType.Struct,
    typeId: EcosimTypeIds.ActorRef,
    name: EcosimTypeNames.ActorRef,
    atomId: EcosimTypeAtomId.ActorRef,
    fields: List.from([
      { name: "id", typeId: CoreTypeIds.Number, readOnly: true, fieldIndex: ActorRefField.Id },
      { name: "position", typeId: EcosimTypeIds.Vector2, fieldIndex: ActorRefField.Position },
      { name: "rotation", typeId: CoreTypeIds.Number, fieldIndex: ActorRefField.Rotation },
      {
        name: "energy pct",
        typeId: CoreTypeIds.Number,
        readOnly: true,
        optional: true,
        fieldIndex: ActorRefField.EnergyPct,
      },
      { name: "forward", typeId: EcosimTypeIds.Vector2, readOnly: true, fieldIndex: ActorRefField.Forward },
      { name: "kind", typeId: CoreTypeIds.String, readOnly: true, fieldIndex: ActorRefField.Kind },
    ]),
    fieldGetter: actorRefFieldGetter,
    fieldSetter: actorRefFieldSetter,
    snapshotNative: actorRefSnapshotNative,
    exists: actorRefExists,
    accessors: ["id", "energy pct", "position"],
    variableFactory: true,
  });

  api.registerConversion({
    id: EcosimFuncId.ConvActorRefToNumber,
    fromType: EcosimTypeIds.ActorRef,
    toType: CoreTypeIds.Number,
    cost: 2,
    fn: {
      exec: (ctx: ExecutionContext, args: ReadonlyList<Value>) => {
        const value = args.get(0) as StructValue;
        const referent = resolveReferent(value, ctx);
        return mkNumberValue(referent ? referentId(referent) : 0);
      },
    },
  });
  api.registerConversion({
    id: EcosimFuncId.ConvActorRefToVector2,
    fromType: EcosimTypeIds.ActorRef,
    toType: EcosimTypeIds.Vector2,
    cost: 2,
    fn: {
      exec: (ctx: ExecutionContext, args: ReadonlyList<Value>) => {
        const value = args.get(0) as StructValue;
        const referent = resolveReferent(value, ctx);
        const position = referent && referentPosition(referent, ctx);
        return mkVector2Value(position ?? new Vector2(0, 0));
      },
    },
  });
  // The actor's kind and id, as "herbivore 12", or the barrier's kind and
  // ordinal, as "obstacle 3". Costs more than the conversion to a number, so a
  // reader taking the cheapest conversion reads an actor as its id.
  api.registerConversion({
    id: EcosimFuncId.ConvActorRefToString,
    fromType: EcosimTypeIds.ActorRef,
    toType: CoreTypeIds.String,
    cost: 3,
    fn: {
      exec: (ctx: ExecutionContext, args: ReadonlyList<Value>) => {
        const value = args.get(0) as StructValue;
        const referent = resolveReferent(value, ctx);
        if (referent instanceof Barrier) {
          return { t: NativeType.String, v: `${referent.kind} ${referent.ordinal}` };
        }
        return { t: NativeType.String, v: referent ? `${referent.archetype} ${referent.actorId}` : "" };
      },
    },
  });
  api.registerConversion({
    id: EcosimFuncId.ConvVector2ToString,
    fromType: EcosimTypeIds.Vector2,
    toType: CoreTypeIds.String,
    cost: 3,
    fn: {
      exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>) => {
        const value = args.get(0) as StructValue;
        const vec = extractVector2(value);
        return {
          t: NativeType.String,
          v: vec ? `(${string.format("%.2f", vec.X)}, ${string.format("%.2f", vec.Y)})` : "(invalid)",
        };
      },
    },
  });

  // -------------------------------------------------------
  // Vector2 methods
  // -------------------------------------------------------

  const { types, functions } = api.brainServices.runtime;
  const emptyCallDef = mkCallDef({ type: "bag", items: [] });

  types.addStructMethods(
    EcosimTypeIds.Vector2,
    List.from([
      {
        name: "add",
        params: List.from([{ name: "other", typeId: EcosimTypeIds.Vector2 }]),
        returnTypeId: EcosimTypeIds.Vector2,
      },
      {
        name: "sub",
        params: List.from([{ name: "other", typeId: EcosimTypeIds.Vector2 }]),
        returnTypeId: EcosimTypeIds.Vector2,
      },
      {
        name: "mul",
        params: List.from([{ name: "scalar", typeId: CoreTypeIds.Number }]),
        returnTypeId: EcosimTypeIds.Vector2,
      },
      {
        name: "div",
        params: List.from([{ name: "scalar", typeId: CoreTypeIds.Number }]),
        returnTypeId: EcosimTypeIds.Vector2,
      },
      {
        name: "dot",
        params: List.from([{ name: "other", typeId: EcosimTypeIds.Vector2 }]),
        returnTypeId: CoreTypeIds.Number,
      },
      {
        name: "cross",
        params: List.from([{ name: "other", typeId: EcosimTypeIds.Vector2 }]),
        returnTypeId: CoreTypeIds.Number,
      },
      {
        name: "magnitude",
        params: List.empty(),
        returnTypeId: CoreTypeIds.Number,
      },
      {
        name: "normalize",
        params: List.empty(),
        returnTypeId: EcosimTypeIds.Vector2,
      },
      {
        name: "distance",
        params: List.from([{ name: "other", typeId: EcosimTypeIds.Vector2 }]),
        returnTypeId: CoreTypeIds.Number,
      },
      {
        name: "lerp",
        params: List.from([
          { name: "goal", typeId: EcosimTypeIds.Vector2 },
          { name: "alpha", typeId: CoreTypeIds.Number },
        ]),
        returnTypeId: EcosimTypeIds.Vector2,
      },
      {
        name: "angle",
        params: List.from([{ name: "other", typeId: EcosimTypeIds.Vector2 }]),
        returnTypeId: CoreTypeIds.Number,
      },
      {
        name: "rotate",
        params: List.from([{ name: "angle", typeId: CoreTypeIds.Number }]),
        returnTypeId: EcosimTypeIds.Vector2,
      },
    ])
  );

  functions.register(
    EcosimFuncId.Vector2Add,
    "Vector2.add",
    false,
    {
      exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value => {
        const lhs = extractVector2(args.get(0) as StructValue);
        const other = extractVector2(args.get(1) as StructValue);
        if (!lhs || !other) return VOID_VALUE;
        return mkVector2Value(lhs.add(other));
      },
    },
    emptyCallDef
  );

  functions.register(
    EcosimFuncId.Vector2Sub,
    "Vector2.sub",
    false,
    {
      exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value => {
        const lhs = extractVector2(args.get(0) as StructValue);
        const other = extractVector2(args.get(1) as StructValue);
        if (!lhs || !other) return VOID_VALUE;
        return mkVector2Value(lhs.sub(other));
      },
    },
    emptyCallDef
  );

  functions.register(
    EcosimFuncId.Vector2Mul,
    "Vector2.mul",
    false,
    {
      exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value => {
        const lhs = extractVector2(args.get(0) as StructValue);
        const scalar = extractNumberValue(args.at(1));
        if (!lhs || scalar === undefined) return VOID_VALUE;
        return mkVector2Value(lhs.mul(scalar));
      },
    },
    emptyCallDef
  );

  functions.register(
    EcosimFuncId.Vector2Div,
    "Vector2.div",
    false,
    {
      exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value => {
        const lhs = extractVector2(args.get(0) as StructValue);
        const scalar = extractNumberValue(args.at(1));
        if (!lhs || scalar === undefined) return VOID_VALUE;
        return mkVector2Value(lhs.div(scalar));
      },
    },
    emptyCallDef
  );

  functions.register(
    EcosimFuncId.Vector2Dot,
    "Vector2.dot",
    false,
    {
      exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value => {
        const lhs = extractVector2(args.get(0) as StructValue);
        const other = extractVector2(args.get(1) as StructValue);
        if (!lhs || !other) return VOID_VALUE;
        return mkNumberValue(lhs.Dot(other));
      },
    },
    emptyCallDef
  );

  functions.register(
    EcosimFuncId.Vector2Cross,
    "Vector2.cross",
    false,
    {
      exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value => {
        const lhs = extractVector2(args.get(0) as StructValue);
        const other = extractVector2(args.get(1) as StructValue);
        if (!lhs || !other) return VOID_VALUE;
        return mkNumberValue(lhs.Cross(other));
      },
    },
    emptyCallDef
  );

  functions.register(
    EcosimFuncId.Vector2Magnitude,
    "Vector2.magnitude",
    false,
    {
      exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value => {
        const lhs = extractVector2(args.get(0) as StructValue);
        if (!lhs) return VOID_VALUE;
        return mkNumberValue(lhs.Magnitude);
      },
    },
    emptyCallDef
  );

  functions.register(
    EcosimFuncId.Vector2Normalize,
    "Vector2.normalize",
    false,
    {
      exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value => {
        const lhs = extractVector2(args.get(0) as StructValue);
        if (!lhs) return VOID_VALUE;
        return mkVector2Value(lhs.Unit);
      },
    },
    emptyCallDef
  );

  functions.register(
    EcosimFuncId.Vector2Distance,
    "Vector2.distance",
    false,
    {
      exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value => {
        const lhs = extractVector2(args.get(0) as StructValue);
        const other = extractVector2(args.get(1) as StructValue);
        if (!lhs || !other) return VOID_VALUE;
        return mkNumberValue(lhs.sub(other).Magnitude);
      },
    },
    emptyCallDef
  );

  functions.register(
    EcosimFuncId.Vector2Lerp,
    "Vector2.lerp",
    false,
    {
      exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value => {
        const lhs = extractVector2(args.get(0) as StructValue);
        const goal = extractVector2(args.get(1) as StructValue);
        const alpha = extractNumberValue(args.at(2));
        if (!lhs || !goal || alpha === undefined) return VOID_VALUE;
        return mkVector2Value(lhs.Lerp(goal, alpha));
      },
    },
    emptyCallDef
  );

  functions.register(
    EcosimFuncId.Vector2Angle,
    "Vector2.angle",
    false,
    {
      exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value => {
        const lhs = extractVector2(args.get(0) as StructValue);
        const other = extractVector2(args.get(1) as StructValue);
        if (!lhs || !other) return VOID_VALUE;
        return mkNumberValue(lhs.Angle(other));
      },
    },
    emptyCallDef
  );

  functions.register(
    EcosimFuncId.Vector2Rotate,
    "Vector2.rotate",
    false,
    {
      exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value => {
        const lhs = extractVector2(args.get(0) as StructValue);
        const angle = extractNumberValue(args.at(1));
        if (!lhs || angle === undefined) return VOID_VALUE;
        return mkVector2Value(lhs.rotate(angle));
      },
    },
    emptyCallDef
  );

  // -------------------------------------------------------
  // ActorRef methods
  // -------------------------------------------------------

  types.addStructMethods(
    EcosimTypeIds.ActorRef,
    List.from([
      {
        name: "nearestPointOn",
        params: List.from([
          { name: "target", typeId: EcosimTypeIds.ActorRef },
          { name: "side", typeId: CoreTypeIds.String, optional: true },
        ]),
        returnTypeId: types.addNullableType(EcosimTypeIds.Vector2),
      },
    ])
  );

  functions.register(
    EcosimFuncId.ActorRefNearestPointOn,
    "ActorRef.nearestPointOn",
    false,
    {
      exec: (ctx: ExecutionContext, args: ReadonlyList<Value>): Value => {
        const looker = resolveReferent(args.get(0) as StructValue, ctx);
        const target = resolveReferent(args.get(1) as StructValue, ctx);
        if (!looker || looker instanceof Barrier || !target) return NIL_VALUE;
        const side = extractStringValue(args.at(2));
        if (side !== undefined && !isSightSide(side)) return NIL_VALUE;
        const point = nearestPointOn(looker, target, side);
        return point ? mkVector2Value(point) : NIL_VALUE;
      },
    },
    emptyCallDef
  );

  // -------------------------------------------------------
  // Context.self field (ActorRef backed by executing actor)
  // -------------------------------------------------------

  types.addStructFields(
    ContextTypeIds.Context,
    List.from([{ name: "self", typeId: EcosimTypeIds.ActorRef, fieldIndex: CONTEXT_SELF_FIELD_ID }]),
    (source: StructValue, fieldId: number, ctx: ExecutionContext) => {
      if (fieldId !== CONTEXT_SELF_FIELD_ID) return undefined;
      const actor = getSelf(ctx);
      if (!actor) return undefined;
      return mkNativeStructValue(EcosimTypeIds.ActorRef, actor);
    }
  );
}
