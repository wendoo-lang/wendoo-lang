import {
  BrainDef,
  bag,
  CoreTypeIds,
  createHostActuator,
  createHostSensor,
  type ExecutionContext,
  FALSE_VALUE,
  mkActuatorTileId,
  mkCallDef,
  mkSensorTileId,
  TARGET_ACTION_ID_BASE,
  TARGET_FUNC_ID_BASE,
  TRUE_VALUE,
  VOID_VALUE,
  type WendooEnvironment,
  type WendooModule,
} from "@wendoo/core/app";

/** The host object a brain runs against, passed to `createBrain` as its `context`. */
export interface Lamp {
  /** Whether the button is held down. Written by the host, read by the `button` sensor. */
  isButtonPressed: boolean;
  /** Whether the lamp is lit. Cleared by the host before each tick, set by the `light up` actuator. */
  isLit: boolean;
}

/** Tile id of the `button` sensor. */
export const BUTTON_TILE_ID = mkSensorTileId("lamp.button");

/** Tile id of the `light up` actuator. */
export const LIGHT_TILE_ID = mkActuatorTileId("lamp.light");

const noArguments = mkCallDef(bag());

function lampOf(ctx: ExecutionContext): Lamp {
  return ctx.data as Lamp;
}

/** Registers the lamp's sensor and actuator with an environment. */
export function lampModule(): WendooModule {
  return {
    id: "lamp",
    install(api) {
      api.registerHostSensor(
        createHostSensor({
          key: "lamp.button",
          actionId: TARGET_ACTION_ID_BASE,
          fnId: TARGET_FUNC_ID_BASE,
          callDef: noArguments,
          outputType: CoreTypeIds.Boolean,
          fn: { exec: (ctx) => (lampOf(ctx).isButtonPressed ? TRUE_VALUE : FALSE_VALUE) },
          metadata: { label: "button", iconUrl: "/icons/button.svg" },
        })
      );
      api.registerHostActuator(
        createHostActuator({
          key: "lamp.light",
          actionId: TARGET_ACTION_ID_BASE + 1,
          fnId: TARGET_FUNC_ID_BASE + 1,
          callDef: noArguments,
          fn: {
            exec: (ctx) => {
              lampOf(ctx).isLit = true;
              return VOID_VALUE;
            },
          },
          metadata: { label: "light up", iconUrl: "/icons/light.svg" },
        })
      );
    },
  };
}

/** Builds the brain a new lamp starts with: WHEN `button` DO `light up`. */
export function starterBrain(environment: WendooEnvironment): BrainDef {
  const brainDef = BrainDef.emptyBrainDef(environment.brainServices, "Lamp");
  const rule = brainDef.pages().get(0)!.children().get(0)!;
  const [tiles] = environment.tileCatalogs();
  rule.when().appendTile(tiles.get(BUTTON_TILE_ID)!);
  rule.do().appendTile(tiles.get(LIGHT_TILE_ID)!);
  return brainDef;
}
