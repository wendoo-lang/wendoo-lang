import type { ITileCatalog } from "@wendoo/core/brain";
import { type BrainTileVariableDef, findVariableNamed } from "@wendoo/core/brain/tiles";
import type { TypeId } from "@wendoo/core/runtime";

/**
 * The variable of a type other than `varType` that `catalog` holds under
 * `varName`, which refuses that name for a new variable of `varType`; undefined
 * when the name is free or names a variable of `varType`, which creating it
 * places. Names match as {@link findVariableNamed} matches them.
 */
export function createdVariableNameClash(
  catalog: ITileCatalog | undefined,
  varName: string,
  varType: TypeId
): BrainTileVariableDef | undefined {
  if (catalog === undefined) return undefined;
  return findVariableNamed(catalog, varName, (other) => other.varType !== varType);
}

/**
 * The variable other than `variableDef` that `catalog` holds under `newName`,
 * of any type, which refuses that name for renaming `variableDef`; undefined
 * when the name is free. Names match as {@link findVariableNamed} matches them.
 */
export function renamedVariableNameClash(
  catalog: ITileCatalog | undefined,
  variableDef: BrainTileVariableDef,
  newName: string
): BrainTileVariableDef | undefined {
  if (catalog === undefined) return undefined;
  return findVariableNamed(catalog, newName, (other) => other.uniqueId !== variableDef.uniqueId);
}

/**
 * The sentence a naming dialog shows while its name is refused by `clash`,
 * naming the clashing variable's type by its `dataTypeNames` word.
 */
export function variableNameClashNotice(
  clash: BrainTileVariableDef,
  dataTypeNames: ReadonlyMap<string, string>
): string {
  const typeWord = dataTypeNames.get(clash.varType);
  return typeWord === undefined
    ? "Another variable already has this name. Choose another name."
    : `A ${typeWord} variable already has this name. Choose another name.`;
}
