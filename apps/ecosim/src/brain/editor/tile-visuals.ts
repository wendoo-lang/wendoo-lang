import {
  CoreControlFlowId,
  CoreHostActions,
  CoreLiteralFactoryId,
  CoreOpId,
  CoreParameterId,
  CoreTypeIds,
  CoreVariableFactoryId,
  mkAccessorTileId,
  mkActuatorTileId,
  mkControlFlowTileId,
  mkLiteralFactoryTileId,
  mkLiteralTileId,
  mkModifierTileId,
  mkOperatorTileId,
  mkPageTileId,
  mkParameterTileId,
  mkSensorTileId,
  mkShaperTileId,
  mkVariableFactoryTileId,
} from "@wendoo/core/app";
import { EcosimHostActions } from "@/brain/abi-ids";
import { ICON_BASE } from "@/brain/icon-base";
import { EcosimTypeIds } from "@/brain/type-system";
import type { TileVisual } from "./types";

// Visual definitions for well-known tiles

// biome-ignore format: uniform one-liner-per-entry style
export const tileVisuals = new Map<string, Partial<TileVisual>>([
  // Operators
  [mkOperatorTileId(CoreOpId.And), { iconUrl: `${ICON_BASE}/and.svg` }],
  [mkOperatorTileId(CoreOpId.Or), { iconUrl: `${ICON_BASE}/or.svg` }],
  [mkOperatorTileId(CoreOpId.Not), { iconUrl: `${ICON_BASE}/not.svg` }],
  [mkOperatorTileId(CoreOpId.Add), { iconUrl: `${ICON_BASE}/plus.svg` }],
  [mkOperatorTileId(CoreOpId.Subtract), { iconUrl: `${ICON_BASE}/minus.svg` }],
  [mkOperatorTileId(CoreOpId.Multiply), { iconUrl: `${ICON_BASE}/multiply.svg` }],
  [mkOperatorTileId(CoreOpId.Divide), { iconUrl: `${ICON_BASE}/divide.svg` }],
  [mkOperatorTileId(CoreOpId.Modulo), { iconUrl: `${ICON_BASE}/modulo.svg` }],
  [mkOperatorTileId(CoreOpId.Negate), { iconUrl: `${ICON_BASE}/negative.svg` }],
  [mkOperatorTileId(CoreOpId.EqualTo), { iconUrl: `${ICON_BASE}/equals.svg` }],
  [mkOperatorTileId(CoreOpId.NotEqualTo), { iconUrl: `${ICON_BASE}/not_equal.svg` }],
  [mkOperatorTileId(CoreOpId.LessThan), { iconUrl: `${ICON_BASE}/less_than.svg` }],
  [mkOperatorTileId(CoreOpId.LessThanOrEqualTo), { iconUrl: `${ICON_BASE}/less_than_or_equal_to.svg` }],
  [mkOperatorTileId(CoreOpId.GreaterThan), { iconUrl: `${ICON_BASE}/greater_than.svg` }],
  [mkOperatorTileId(CoreOpId.GreaterThanOrEqualTo), { iconUrl: `${ICON_BASE}/greater_than_or_equal_to.svg` }],
  [mkOperatorTileId(CoreOpId.Assign), { iconUrl: `${ICON_BASE}/assign.svg` }],
  // Control Flow
  [mkControlFlowTileId(CoreControlFlowId.OpenParen), { iconUrl: `${ICON_BASE}/open-paren.svg` }],
  [mkControlFlowTileId(CoreControlFlowId.CloseParen), { iconUrl: `${ICON_BASE}/close-paren.svg` }],
  // Variable Factories
  [mkVariableFactoryTileId(CoreVariableFactoryId.Boolean), { iconUrl: `${ICON_BASE}/boolean.svg` }],
  [mkVariableFactoryTileId(CoreVariableFactoryId.Number), { iconUrl: `${ICON_BASE}/number.svg` }],
  [mkVariableFactoryTileId(CoreVariableFactoryId.String), { iconUrl: `${ICON_BASE}/text.svg` }],
  [mkVariableFactoryTileId(EcosimTypeIds.Vector2), { label: "create a vector2 variable", iconUrl: `${ICON_BASE}/vector2.svg` }],
  [mkVariableFactoryTileId(EcosimTypeIds.ActorRef), { label: "create an actor variable", iconUrl: `${ICON_BASE}/actor-mask.svg` }],
  [mkVariableFactoryTileId(EcosimTypeIds.Sound), { label: "create a sound variable", iconUrl: `${ICON_BASE}/sound.svg` }],
  // Literal Factories
  [mkLiteralFactoryTileId(CoreLiteralFactoryId.Number), { iconUrl: `${ICON_BASE}/number.svg` }],
  [mkLiteralFactoryTileId(CoreLiteralFactoryId.String), { iconUrl: `${ICON_BASE}/text.svg` }],
  // Well-known Literals
  [mkLiteralTileId(CoreTypeIds.Boolean, "true"), { iconUrl: `${ICON_BASE}/true.svg` }],
  [mkLiteralTileId(CoreTypeIds.Boolean, "false"), { iconUrl: `${ICON_BASE}/false.svg` }],
  [mkLiteralTileId(CoreTypeIds.Nil, "nil"), { iconUrl: `${ICON_BASE}/nil.svg` }],
  // Modifiers
  // Parameters
  [mkParameterTileId(CoreParameterId.Above), { iconUrl: `${ICON_BASE}/above.svg` }],
  [mkParameterTileId(CoreParameterId.Below), { iconUrl: `${ICON_BASE}/below.svg` }],
  [mkParameterTileId(CoreParameterId.From), { iconUrl: `${ICON_BASE}/from.svg` }],
  [mkParameterTileId(CoreParameterId.InputTo), { iconUrl: `${ICON_BASE}/input-to.svg` }],
  [mkParameterTileId(CoreParameterId.As), { iconUrl: `${ICON_BASE}/as.svg` }],
  [mkParameterTileId(CoreParameterId.OutputTo), { iconUrl: `${ICON_BASE}/output-to.svg` }],
  [mkParameterTileId(CoreParameterId.By), { iconUrl: `${ICON_BASE}/by.svg` }],
  // Sensors
  [mkSensorTileId(CoreHostActions.Random.key), { iconUrl: `${ICON_BASE}/random.svg` }],
  [mkSensorTileId(CoreHostActions.OnPageEntered.key), { iconUrl: `${ICON_BASE}/on-page-enter.svg` }],
  [mkSensorTileId(CoreHostActions.Timeout.key), { iconUrl: `${ICON_BASE}/timer.svg` }],
  [mkSensorTileId(CoreHostActions.CurrentPage.key), { iconUrl: `${ICON_BASE}/page.svg` }],
  [mkSensorTileId(CoreHostActions.PreviousPage.key), { iconUrl: `${ICON_BASE}/page2.svg` }],
  // Shapers
  [mkShaperTileId(CoreHostActions.Once.key), { iconUrl: `${ICON_BASE}/once.svg` }],
  [mkShaperTileId(CoreHostActions.Threshold.key), { iconUrl: `${ICON_BASE}/threshold.svg` }],
  [mkShaperTileId(CoreHostActions.Count.key), { iconUrl: `${ICON_BASE}/count.svg` }],
  [mkShaperTileId(CoreHostActions.Invert.key), { iconUrl: `${ICON_BASE}/invert.svg` }],
  [mkShaperTileId(CoreHostActions.Latch.key), { iconUrl: `${ICON_BASE}/latch.svg` }],
  [mkShaperTileId(CoreHostActions.Toggle.key), { iconUrl: `${ICON_BASE}/toggle.svg` }],
  [mkShaperTileId(CoreHostActions.Nth.key), { iconUrl: `${ICON_BASE}/nth.svg` }],
  [mkShaperTileId(CoreHostActions.Sustained.key), { iconUrl: `${ICON_BASE}/sustained.svg` }],
  [mkShaperTileId(CoreHostActions.Linger.key), { iconUrl: `${ICON_BASE}/linger.svg` }],
  [mkShaperTileId(CoreHostActions.Cooldown.key), { iconUrl: `${ICON_BASE}/cooldown.svg` }],
  [mkShaperTileId(CoreHostActions.Mapped.key), { iconUrl: `${ICON_BASE}/mapped.svg` }],
  [mkShaperTileId(CoreHostActions.Changed.key), { iconUrl: `${ICON_BASE}/changed.svg` }],
  [mkShaperTileId(CoreHostActions.Smoothed.key), { iconUrl: `${ICON_BASE}/smoothed.svg` }],
  [mkShaperTileId(CoreHostActions.Ramp.key), { iconUrl: `${ICON_BASE}/ramp.svg` }],
  // Actuators
  [mkActuatorTileId(CoreHostActions.SwitchPage.key), { iconUrl: `${ICON_BASE}/switch_page.svg` }],
  [mkActuatorTileId(CoreHostActions.RestartPage.key), { iconUrl: `${ICON_BASE}/restart-page.svg` }],
  [mkActuatorTileId(EcosimHostActions.PlaySound.key), { iconUrl: `${ICON_BASE}/play_sound.svg`, waitsOnlyOnRequest: true }],
  // Field Accessors
  [mkAccessorTileId(EcosimTypeIds.Vector2, "x"), { iconUrl: `${ICON_BASE}/vector2_x.svg` }],
  [mkAccessorTileId(EcosimTypeIds.Vector2, "y"), { iconUrl: `${ICON_BASE}/vector2_y.svg` }],
  [mkAccessorTileId(EcosimTypeIds.ActorRef, "energy pct"), { iconUrl: `${ICON_BASE}/energy_pct.svg` }],
  [mkAccessorTileId(EcosimTypeIds.ActorRef, "id"), { iconUrl: `${ICON_BASE}/id.svg` }],
  [mkAccessorTileId(EcosimTypeIds.ActorRef, "current page"), { iconUrl: `${ICON_BASE}/current_page.svg` }],
]);
