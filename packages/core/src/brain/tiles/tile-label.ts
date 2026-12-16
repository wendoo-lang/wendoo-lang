import { kTileLabelContext } from "../../localization/catalog";
import type { Localizer } from "../../localization/localizer";
import { StringUtils as SU } from "../../platform/string";
import { TypeUtils } from "../../platform/types";
import { type IBrainTileDef, LiteralDisplayFormats } from "../interfaces";
import type { BrainTileAccessorDef } from "./accessors";
import { getCatalogFallbackLabel } from "./catalog";
import { applyDisplayFormat } from "./display-format";
import type { BrainTileLiteralDef } from "./literals";
import type { BrainTileOutputDef } from "./outputs";
import type { BrainTileVariableDef } from "./variables";

/**
 * The text a tile's own content reads as: a literal's value (formatted under
 * its display format, else its value label, else its value as text) or a
 * variable's name. Undefined for every other kind.
 */
function ownContentLabel(tileDef: IBrainTileDef): string | undefined {
  if (tileDef.kind === "literal") {
    const literalDef = tileDef as BrainTileLiteralDef;
    const format = literalDef.displayFormat;
    if (format !== LiteralDisplayFormats.Default && TypeUtils.isNumber(literalDef.value)) {
      return applyDisplayFormat(literalDef.value, format);
    }
    return literalDef.valueLabel || SU.toString(literalDef.value);
  }
  if (tileDef.kind === "variable") {
    return (tileDef as BrainTileVariableDef).varName;
  }
  return undefined;
}

/**
 * The vocabulary term naming a tile: an accessor's field name, an output's
 * name, else its tile id's trailing segment.
 */
function vocabularyTerm(tileDef: IBrainTileDef): string {
  if (tileDef.kind === "accessor") {
    return (tileDef as BrainTileAccessorDef).fieldName;
  }
  if (tileDef.kind === "output") {
    return (tileDef as BrainTileOutputDef).outputName;
  }
  return getCatalogFallbackLabel(tileDef);
}

/**
 * Whether `tileDef`'s `metadata.label` is its author's own text rather than
 * vocabulary: a page's name, or the name a user gave a literal.
 */
function labelIsAuthorText(tileDef: IBrainTileDef): boolean {
  if (tileDef.kind === "page") {
    return true;
  }
  return tileDef.kind === "literal" && (tileDef as BrainTileLiteralDef).displayName !== undefined;
}

/**
 * The label a tile takes where it authors none, unlocalized and ignoring
 * `metadata.label`: its own content (a literal's value, a variable's name), else
 * its vocabulary term (an accessor's field name, an output's name, else the
 * trailing segment of its tile id).
 */
export function tileDefaultLabel(tileDef: IBrainTileDef): string {
  return ownContentLabel(tileDef) ?? vocabularyTerm(tileDef);
}

/**
 * The name `tileDef` goes by on every surface, in `localizer`'s locale: its
 * authored `metadata.label` where that is not empty, else its own content,
 * else its vocabulary term (see {@link tileDefaultLabel}). Authored labels and
 * vocabulary terms localize under `kTileLabelContext`; a page's name, a
 * variable's name, a literal's value and the name a user gave a literal are the
 * author's text and read as written.
 */
export function tileLabel(tileDef: IBrainTileDef, localizer: Localizer): string {
  const label = tileDef.metadata?.label;
  if (label !== undefined && label !== "") {
    return labelIsAuthorText(tileDef) ? label : localizer.tr(label, undefined, kTileLabelContext);
  }
  const ownContent = ownContentLabel(tileDef);
  if (ownContent !== undefined) {
    return ownContent;
  }
  return localizer.tr(vocabularyTerm(tileDef), undefined, kTileLabelContext);
}
