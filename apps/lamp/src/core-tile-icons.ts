import {
  CoreControlFlowId,
  CoreHostActions,
  CoreLiteralFactoryId,
  CoreOpId,
  CoreParameterId,
  CoreTypeIds,
  CoreVariableFactoryId,
  type IBrainTileDef,
  mkActuatorTileId,
  mkControlFlowTileId,
  mkLiteralFactoryTileId,
  mkLiteralTileId,
  mkOperatorTileId,
  mkParameterTileId,
  mkSensorTileId,
  mkShaperTileId,
  mkVariableFactoryTileId,
} from "@wendoo/core/app";

/** Directory the icons are served from. Holds the three icons the packages load by name as well. */
const ICON_BASE = "/assets/brain/icons";

/** Icon file name, without extension, by tile id. */
const iconNames = new Map<string, string>([
  // Operators
  [mkOperatorTileId(CoreOpId.And), "and"],
  [mkOperatorTileId(CoreOpId.Or), "or"],
  [mkOperatorTileId(CoreOpId.Not), "not"],
  [mkOperatorTileId(CoreOpId.Add), "plus"],
  [mkOperatorTileId(CoreOpId.Subtract), "minus"],
  [mkOperatorTileId(CoreOpId.Multiply), "multiply"],
  [mkOperatorTileId(CoreOpId.Divide), "divide"],
  [mkOperatorTileId(CoreOpId.Modulo), "modulo"],
  [mkOperatorTileId(CoreOpId.Negate), "negative"],
  [mkOperatorTileId(CoreOpId.EqualTo), "equals"],
  [mkOperatorTileId(CoreOpId.NotEqualTo), "not_equal"],
  [mkOperatorTileId(CoreOpId.LessThan), "less_than"],
  [mkOperatorTileId(CoreOpId.LessThanOrEqualTo), "less_than_or_equal_to"],
  [mkOperatorTileId(CoreOpId.GreaterThan), "greater_than"],
  [mkOperatorTileId(CoreOpId.GreaterThanOrEqualTo), "greater_than_or_equal_to"],
  [mkOperatorTileId(CoreOpId.Assign), "assign"],
  // Control Flow
  [mkControlFlowTileId(CoreControlFlowId.OpenParen), "open-paren"],
  [mkControlFlowTileId(CoreControlFlowId.CloseParen), "close-paren"],
  // Variable Factories
  [mkVariableFactoryTileId(CoreVariableFactoryId.Boolean), "boolean"],
  [mkVariableFactoryTileId(CoreVariableFactoryId.Number), "number"],
  [mkVariableFactoryTileId(CoreVariableFactoryId.String), "text"],
  // Literal Factories
  [mkLiteralFactoryTileId(CoreLiteralFactoryId.Number), "number"],
  [mkLiteralFactoryTileId(CoreLiteralFactoryId.String), "text"],
  // Well-known Literals
  [mkLiteralTileId(CoreTypeIds.Boolean, "true"), "true"],
  [mkLiteralTileId(CoreTypeIds.Boolean, "false"), "false"],
  [mkLiteralTileId(CoreTypeIds.Nil, "nil"), "nil"],
  // Parameters
  [mkParameterTileId(CoreParameterId.Above), "above"],
  [mkParameterTileId(CoreParameterId.Below), "below"],
  [mkParameterTileId(CoreParameterId.From), "from"],
  [mkParameterTileId(CoreParameterId.InputTo), "input-to"],
  [mkParameterTileId(CoreParameterId.As), "as"],
  [mkParameterTileId(CoreParameterId.OutputTo), "output-to"],
  [mkParameterTileId(CoreParameterId.By), "by"],
  // Sensors
  [mkSensorTileId(CoreHostActions.Random.key), "random"],
  [mkSensorTileId(CoreHostActions.OnPageEntered.key), "on-page-enter"],
  [mkSensorTileId(CoreHostActions.Timeout.key), "timer"],
  [mkSensorTileId(CoreHostActions.CurrentPage.key), "page"],
  [mkSensorTileId(CoreHostActions.PreviousPage.key), "page2"],
  // Shapers
  [mkShaperTileId(CoreHostActions.Once.key), "once"],
  [mkShaperTileId(CoreHostActions.Threshold.key), "threshold"],
  [mkShaperTileId(CoreHostActions.Count.key), "count"],
  [mkShaperTileId(CoreHostActions.Invert.key), "invert"],
  [mkShaperTileId(CoreHostActions.Latch.key), "latch"],
  [mkShaperTileId(CoreHostActions.Toggle.key), "toggle"],
  [mkShaperTileId(CoreHostActions.Nth.key), "nth"],
  [mkShaperTileId(CoreHostActions.Sustained.key), "sustained"],
  [mkShaperTileId(CoreHostActions.Linger.key), "linger"],
  [mkShaperTileId(CoreHostActions.Cooldown.key), "cooldown"],
  [mkShaperTileId(CoreHostActions.Mapped.key), "mapped"],
  [mkShaperTileId(CoreHostActions.Changed.key), "changed"],
  [mkShaperTileId(CoreHostActions.Smoothed.key), "smoothed"],
  [mkShaperTileId(CoreHostActions.Ramp.key), "ramp"],
  // Actuators
  [mkActuatorTileId(CoreHostActions.SwitchPage.key), "switch_page"],
  [mkActuatorTileId(CoreHostActions.RestartPage.key), "restart-page"],
]);

/** Icon URL by type id, for tiles that stand for a value: variables, literals and parameters. */
export const coreTypeIcons: ReadonlyMap<string, string> = new Map([
  [CoreTypeIds.Boolean, `${ICON_BASE}/boolean.svg`],
  [CoreTypeIds.Number, `${ICON_BASE}/number.svg`],
  [CoreTypeIds.String, `${ICON_BASE}/text.svg`],
]);

/** Icon URL of `tile` if it is a core tile, or `undefined` for any other tile. */
export function coreTileIcon(tile: IBrainTileDef): string | undefined {
  const name = tile.kind === "page" ? "page3" : iconNames.get(tile.tileId);
  return name && `${ICON_BASE}/${name}.svg`;
}
