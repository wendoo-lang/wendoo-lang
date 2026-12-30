import type { HostActionIds } from "@wendoo/core/app";

/**
 * Stable numeric ids for the sim module's host functions and host actions.
 *
 * Both id spaces live in the target range (at or above
 * `TARGET_FUNC_ID_BASE` / `TARGET_ACTION_ID_BASE` from core). An id, once
 * assigned, is permanent: never change it and never reuse it. Append new
 * members at the next free id.
 */

/** Stable funcIds of the sim module's host functions. */
export enum EcosimFuncId {
  Vector2Add = 1024,
  Vector2Sub = 1025,
  Vector2Mul = 1026,
  Vector2Div = 1027,
  Vector2Dot = 1028,
  Vector2Cross = 1029,
  Vector2Magnitude = 1030,
  Vector2Normalize = 1031,
  Vector2Distance = 1032,
  Vector2Lerp = 1033,
  Vector2Angle = 1034,
  Vector2Rotate = 1035,
  BrainContextGetTargetActor = 1036,
  BrainContextGetTargetPosition = 1037,
  EngineContextGetActorsByArchetype = 1038,
  EngineContextGetActorById = 1039,
  ConvActorRefToNumber = 1040,
  ConvActorRefToVector2 = 1041,
  ConvVector2ToString = 1042,
  SensorBump = 1043,
  SensorSee = 1044,
  ActuatorEat = 1045,
  ActuatorMove = 1046,
  ActuatorSay = 1047,
  ActuatorShoot = 1048,
  ActuatorTurn = 1049,
  ConvActorRefToString = 1050,
  EngineContextGetObstacles = 1051,
  EngineContextGetWalls = 1052,
  ActorRefNearestPointOn = 1053,
  BrainContextSetTargetActor = 1054,
  ConvPageToString = 1055,
  ConvPageToNumber = 1056,
  OpEqualToPageString = 1057,
  OpEqualToStringPage = 1058,
  OpEqualToPageNumber = 1059,
  OpEqualToNumberPage = 1060,
  OpEqualToPagePage = 1061,
  OpNotEqualToPageString = 1062,
  OpNotEqualToStringPage = 1063,
  OpNotEqualToPageNumber = 1064,
  OpNotEqualToNumberPage = 1065,
  OpNotEqualToPagePage = 1066,
  ConvSoundToString = 1067,
  OpEqualToSoundSound = 1068,
  OpNotEqualToSoundSound = 1069,
  ActuatorPlaySound = 1070,
  SensorHear = 1071,
  ActorRefPlaySound = 1072,
}

/**
 * Stable type-atom ids of the sim module's native struct types. Serialized
 * programs reference nominal types by these values, so an id, once assigned,
 * is never changed or reused. All values are at or above core's
 * `TARGET_TYPE_ATOM_BASE`. Append new members at the next free id.
 */
export enum EcosimTypeAtomId {
  Vector2 = 1024,
  ActorRef = 1025,
  Page = 1026,
  Sound = 1027,
  PlaySoundOptions = 1028,
}

/**
 * Identity records of the sim module's sensors and actuators, one per host
 * action. The record is the single declaration of each action's key and
 * action id; `fnId` references the action's {@link EcosimFuncId} member. Action
 * ids are permanent once assigned: append new records at the next free
 * action id and never renumber or reuse one.
 */
export const EcosimHostActions = {
  Bump: { key: "sensor.bump", actionId: 1024, fnId: EcosimFuncId.SensorBump },
  See: { key: "sensor.see", actionId: 1025, fnId: EcosimFuncId.SensorSee },
  Eat: { key: "actuator.eat", actionId: 1026, fnId: EcosimFuncId.ActuatorEat },
  Move: { key: "actuator.move", actionId: 1027, fnId: EcosimFuncId.ActuatorMove },
  Say: { key: "actuator.say", actionId: 1028, fnId: EcosimFuncId.ActuatorSay },
  Shoot: { key: "actuator.shoot", actionId: 1029, fnId: EcosimFuncId.ActuatorShoot },
  Turn: { key: "actuator.turn", actionId: 1030, fnId: EcosimFuncId.ActuatorTurn },
  PlaySound: { key: "actuator.play_sound", actionId: 1031, fnId: EcosimFuncId.ActuatorPlaySound },
  Hear: { key: "sensor.hear", actionId: 1032, fnId: EcosimFuncId.SensorHear },
} as const satisfies Record<string, HostActionIds>;
