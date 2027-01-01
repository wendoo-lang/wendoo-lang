import { assertUnreachable, List } from "@wendoo/core";
import {
  type BrainServices,
  CoreCapabilityBits,
  type IBrainTileDef,
  type ITileMetadata,
  mkAccessorTileId,
  mkVariableFactoryTileId,
} from "@wendoo/core/brain";
import {
  BrainTileActuatorDef,
  BrainTileModifierDef,
  BrainTileOutputDef,
  BrainTileParameterDef,
  BrainTileSensorDef,
  BrainTileShaperDef,
  createAccessorTileDef,
  createVariableFactoryTileDef,
} from "@wendoo/core/brain/tiles";
import {
  type ActionDescriptor,
  mkAnonParameterId,
  mkModifierTileId,
  mkParameterTileId,
  type NamespacedTypeName,
  splitNamespacedTypeName,
  type TypeId,
  type UserArgIdentity,
} from "@wendoo/core/runtime";
import { BitSet } from "@wendoo/core/util";
import { collectModifiers, collectParams } from "../compiler/arg-spec-utils.js";
import { parseDeclarationIdentity, privateArgTileId } from "../compiler/symbol-keys.js";
import type {
  AuthoredTileDisplay,
  ExtractedModifier,
  ExtractedParam,
  UserAuthoredProgram,
  UserTileDefinition,
} from "../compiler/types.js";

/** Resolve a parameter type name to a runtime `TypeId`, or `undefined` when the type is not registered. */
export type UserTileTypeResolver = (typeName: string) => TypeId | undefined;

/** A tile surface a bundle registers: a compiled program or a program-less tile definition. */
export type UserTileSurface = UserAuthoredProgram | UserTileDefinition;

/** What a tile shows: a label, where an empty one is none, and the served URL of an icon. */
export type TileDisplay = Pick<AuthoredTileDisplay, "label" | "iconUrl">;

/** One declaration of a tile by a compiled surface. Several may declare one tile id; see {@link mergeTileDeclarations}. */
export interface TileDeclaration<T extends IBrainTileDef = IBrainTileDef> {
  tileId: string;
  /** The project namespace that owns the declaration. */
  namespace: string;
  /** What this declaration says the tile shows. Empty for a tile whose display `build` holds. */
  shows: TileDisplay;
  /** Build the tile, showing `display`. */
  build(display: TileDisplay): T;
}

/**
 * One declaration for each tile id of `declarations`: the first, showing the
 * first label and the first icon that the declarations of the id give.
 */
export function mergeTileDeclarations<T extends IBrainTileDef>(
  declarations: readonly TileDeclaration<T>[]
): Map<string, TileDeclaration<T>> {
  const merged = new Map<string, TileDeclaration<T>>();
  for (const declaration of declarations) {
    const first = merged.get(declaration.tileId);
    const shows = {
      label: first?.shows.label || declaration.shows.label,
      iconUrl: first?.shows.iconUrl ?? declaration.shows.iconUrl,
    };
    merged.set(declaration.tileId, { ...(first ?? declaration), shows });
  }
  return merged;
}

/**
 * The metadata of a tile that shows `display`. An empty label makes it read by
 * its default one (see `tileLabel`). Undefined where there is neither a label
 * nor an icon.
 */
function displayMetadata({ label, iconUrl }: TileDisplay): ITileMetadata | undefined {
  return label || iconUrl ? { label: label ?? "", iconUrl } : undefined;
}

/** One struct-derived tile paired with the namespace of the library declaring the struct. */
export interface OwnedStructTypeTile {
  tile: IBrainTileDef;
  /** Namespace segment of the struct's cross-module identity: the library or host project declaring it. */
  namespace: string;
}

/**
 * The accessor and variable-factory tiles of a program's declared or imported
 * struct types: one accessor per field for a declaration with `accessors`, one
 * variable factory for one with `variables`. The struct's declaring root, taken
 * from its cross-module identity, owns them, and their ids derive from its
 * registered type id, so every program collecting one declared type declares
 * the same tiles under the same owner.
 */
export function declareStructTiles(program: UserAuthoredProgram, services: BrainServices): TileDeclaration[] {
  const tiles: TileDeclaration[] = [];
  for (const { identity, name, typeId, fields, accessors, variables, variableDisplay } of program.structTypes ?? []) {
    const { namespace } = parseDeclarationIdentity(identity);
    for (const field of accessors ? fields : []) {
      tiles.push({
        tileId: mkAccessorTileId(typeId, field.name),
        namespace,
        shows: field,
        build: (display) =>
          createAccessorTileDef(typeId, field.name, field.typeId, { metadata: displayMetadata(display) }),
      });
    }
    if (variables) {
      tiles.push({
        tileId: mkVariableFactoryTileId(typeId),
        namespace,
        shows: variableDisplay ?? {},
        build: ({ label, iconUrl }) =>
          createVariableFactoryTileDef(typeId, typeId, { metadata: { label: label || name, iconUrl } }, services),
      });
    }
  }
  return tiles;
}

/** Build the tiles {@link declareStructTiles} gives for `program` alone, each with the namespace that owns it. */
export function buildStructTypeTiles(
  program: UserAuthoredProgram,
  services: BrainServices
): readonly OwnedStructTypeTile[] {
  return declareStructTiles(program, services).map(({ namespace, shows, build }) => ({
    tile: build(shows),
    namespace,
  }));
}

/** Output of {@link buildUserTileMetadata}: the tile metadata pieces a brain needs to register a user tile. */
export interface BuiltUserTileMetadata {
  actionDescriptor: ActionDescriptor;
  actionTile: BrainTileActuatorDef | BrainTileSensorDef | BrainTileShaperDef;
  parameterTiles: readonly BrainTileParameterDef[];
  /** Modifier tiles the tile's call spec places: private ones keyed `<namespace>:user.<id>.<modifier>`, shared ones by their unscoped `modifier.` id. */
  modifierTiles: readonly BrainTileModifierDef[];
  /** Inline output value-tiles derived from a sensor's `outputs` (empty for actuators or sensors without outputs). */
  outputTiles: readonly BrainTileOutputDef[];
}

function buildActionDescriptor(program: UserTileSurface): ActionDescriptor {
  return {
    key: program.key,
    kind: program.kind,
    callDef: program.callDef,
    isAsync: program.isAsync,
    outputType: program.outputType,
    shaper: program.shaper,
  };
}

function getParameterId(program: UserTileSurface, param: ExtractedParam): string {
  if (param.anonymous) return mkAnonParameterId(param.type);
  if (param.name.startsWith("parameter.")) return param.name;
  return privateArgTileId(program.projectNamespace, program.id, param.name);
}

/** Identity components of a parameter tile, matching {@link getParameterId}'s three id forms. */
function getParameterIdentity(
  program: UserTileSurface,
  param: ExtractedParam
): { userArg?: UserArgIdentity; anonType?: NamespacedTypeName } {
  if (param.anonymous) {
    const split = splitNamespacedTypeName(param.type);
    return { anonType: split ?? { localName: param.type } };
  }
  if (param.name.startsWith("parameter.")) return {};
  return { userArg: { namespace: program.projectNamespace, actionId: program.id, argName: param.name } };
}

/** Resolve a modifier's tile id: shared `modifier.` ids stay unscoped; private ids are scoped by the stable action id under the project namespace. */
function getModifierId(program: UserTileSurface, modifier: ExtractedModifier): string {
  if (modifier.id.startsWith("modifier.")) return modifier.id;
  return privateArgTileId(program.projectNamespace, program.id, modifier.id);
}

/** The parameter tiles the call spec of `program` places. Undefined when a parameter's type cannot be resolved. */
function declareParameterTiles(
  program: UserTileSurface,
  resolveTypeId: UserTileTypeResolver
): TileDeclaration<BrainTileParameterDef>[] | undefined {
  const tiles: TileDeclaration<BrainTileParameterDef>[] = [];
  for (const param of collectParams(program.args)) {
    const typeId = resolveTypeId(param.type);
    if (!typeId) {
      return undefined;
    }
    const parameterId = getParameterId(program, param);
    tiles.push({
      tileId: mkParameterTileId(parameterId),
      namespace: program.projectNamespace,
      shows: param.anonymous ? {} : param,
      build: (display) =>
        new BrainTileParameterDef(parameterId, typeId, {
          ...getParameterIdentity(program, param),
          metadata: displayMetadata(display),
        }),
    });
  }
  return tiles;
}

/**
 * The modifier tiles the call spec of `program` places: private modifiers (keyed
 * `<namespace>:user.<id>.<modifier>`) and shared modifiers declared with a label
 * (keyed by their unscoped `modifier.` id). A bare shared reference (a
 * `modifier.` id with no label) names a modifier declared or registered
 * elsewhere and declares nothing.
 */
function declareModifierTiles(program: UserTileSurface): TileDeclaration<BrainTileModifierDef>[] {
  const tiles: TileDeclaration<BrainTileModifierDef>[] = [];
  for (const modifier of collectModifiers(program.args)) {
    const isShared = modifier.id.startsWith("modifier.");
    if (isShared && modifier.label === "") {
      continue;
    }
    const modifierId = getModifierId(program, modifier);
    const userArg = isShared
      ? undefined
      : { namespace: program.projectNamespace, actionId: program.id, argName: modifier.id };
    tiles.push({
      tileId: mkModifierTileId(modifierId),
      namespace: program.projectNamespace,
      shows: modifier,
      build: (display) => new BrainTileModifierDef(modifierId, { metadata: displayMetadata(display), userArg }),
    });
  }
  return tiles;
}

/**
 * Build the inline output value-tiles for a sensor's declared outputs. Output
 * identity is the resolved type plus the output name scoped by the declaring
 * project's namespace; the tile's label stays the bare declared name. Returns
 * undefined when an output's type cannot be resolved.
 */
function buildOutputTiles(
  program: UserTileSurface,
  resolveTypeId: UserTileTypeResolver
): readonly BrainTileOutputDef[] | undefined {
  const outputTiles: BrainTileOutputDef[] = [];
  for (const output of program.outputs ?? []) {
    const typeId = resolveTypeId(output.type);
    if (!typeId) {
      return undefined;
    }
    const metadata: ITileMetadata = {
      label: output.label ?? output.name,
      iconUrl: output.iconUrl,
      docsMarkdown: output.docs,
      tags: output.tags,
    };
    outputTiles.push(
      new BrainTileOutputDef(typeId, output.name, {
        metadata,
        namespace: program.projectNamespace,
        writableResult: output.writableResult,
      })
    );
  }
  return outputTiles;
}

/** What a user tile's surface registers, its parameter and modifier tiles as declarations to merge with other surfaces'. */
export interface DeclaredUserTile
  extends Pick<BuiltUserTileMetadata, "actionDescriptor" | "actionTile" | "outputTiles"> {
  parameters: readonly TileDeclaration<BrainTileParameterDef>[];
  modifiers: readonly TileDeclaration<BrainTileModifierDef>[];
}

/** Every tile of `declared`, its action and output tiles, which show what their own surface says, included. */
export function tileDeclarationsOf(declared: DeclaredUserTile, namespace: string): TileDeclaration[] {
  const own = [...declared.outputTiles, declared.actionTile];
  return [
    ...declared.parameters,
    ...declared.modifiers,
    ...own.map((tile) => ({ tileId: tile.tileId, namespace, shows: {}, build: () => tile })),
  ];
}

/**
 * Build the action descriptor, action tile, parameter tiles, and output tiles for
 * a compiled user tile. The action tile of a program has the program's
 * `capabilities` among its own. Returns undefined when a parameter or output
 * type cannot be resolved.
 */
export function buildUserTileMetadata(
  program: UserTileSurface,
  resolveTypeId: UserTileTypeResolver
): BuiltUserTileMetadata | undefined {
  const declared = declareUserTile(program, resolveTypeId);
  if (!declared) {
    return undefined;
  }
  const { actionDescriptor, actionTile, parameters, modifiers, outputTiles } = declared;
  const build = <T extends IBrainTileDef>(tiles: readonly TileDeclaration<T>[]): T[] =>
    Array.from(mergeTileDeclarations(tiles).values(), (tile) => tile.build(tile.shows));
  return {
    actionDescriptor,
    actionTile,
    parameterTiles: build(parameters),
    modifierTiles: build(modifiers),
    outputTiles,
  };
}

/** The tiles of the surface `program`, as {@link buildUserTileMetadata} describes them. */
export function declareUserTile(
  program: UserTileSurface,
  resolveTypeId: UserTileTypeResolver
): DeclaredUserTile | undefined {
  if (program.kind === "conversion") {
    throw new Error(`Conversion "${program.key}" has no tile metadata`);
  }
  const parameters = declareParameterTiles(program, resolveTypeId);
  const outputTiles = program.kind === "sensor" ? buildOutputTiles(program, resolveTypeId) : [];
  if (!parameters || !outputTiles) {
    return undefined;
  }
  const actionDescriptor = buildActionDescriptor(program);

  const metadata: ITileMetadata = {
    label: program.label ?? program.name,
    iconUrl: program.iconUrl,
    docsMarkdown: program.docsMarkdown,
    tags: program.tags,
  };

  const hostCaps = "capabilities" in program ? program.capabilities : undefined;
  const userTileCaps = new BitSet(hostCaps).set(CoreCapabilityBits.UserTile);
  if (program.presenceGated) {
    userTileCaps.set(CoreCapabilityBits.PresenceGated);
  }

  const providedOutputs = List.from(outputTiles.map((tile) => tile.outputKey));
  const userIdentity = { namespace: program.projectNamespace, actionId: program.id };
  let actionTile: BrainTileSensorDef | BrainTileActuatorDef | BrainTileShaperDef;
  switch (program.kind) {
    case "sensor":
      actionTile = new BrainTileSensorDef(program.key, actionDescriptor, {
        metadata,
        capabilities: userTileCaps,
        providedOutputs,
        consumesWhenResult: program.consumesWhenResult,
        headOnly: program.headOnly === true,
        userIdentity,
      });
      break;
    case "actuator":
      actionTile = new BrainTileActuatorDef(program.key, actionDescriptor, {
        metadata,
        capabilities: userTileCaps,
        consumesWhenResult: program.consumesWhenResult,
        userIdentity,
      });
      break;
    case "shaper":
      actionTile = new BrainTileShaperDef(program.key, actionDescriptor, {
        metadata,
        capabilities: userTileCaps,
        consumesWhenResult: program.consumesWhenResult,
        canRepeat: program.canRepeat === true,
        userIdentity,
      });
      break;
    default:
      return assertUnreachable(program.kind);
  }

  return {
    actionDescriptor,
    actionTile,
    parameters,
    modifiers: declareModifierTiles(program),
    outputTiles,
  };
}
