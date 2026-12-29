/**
 * Pins the name every shipped tile goes by: each visible tile not named by its
 * own data authors a label, core's `tileLabel` reads every visible tile as the
 * editor shows it except where `tileVisuals` gives the label, and no tile reads as
 * a fragment of its tile id. Sweeps the other direction too: every
 * `tileVisuals` entry names a tile the environment ships.
 *
 * Pins the art as well: every tile the editor can show resolves to an icon file
 * the app serves from `public/assets/brain/icons`, and every file there is drawn
 * by something or listed as unused.
 */

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { BrainTileKind, IBrainTileDef } from "@wendoo/core/app";
import { CoreTypeIds, coreModule, createWendooEnvironment, mkActuatorTileId, mkPageTileId } from "@wendoo/core/app";
import { isLiteralFactoryTileId, isVariableFactoryTileId } from "@wendoo/core/brain";
import {
  type BrainTileFactoryDef,
  type BrainTileLiteralDef,
  BrainTileMissingDef,
  BrainTilePageDef,
  type BrainTileParameterDef,
  manufactureLiteralTile,
  manufactureVariableTile,
  tileLabel,
} from "@wendoo/core/brain/tiles";
import { createDefaultLocalizer } from "@wendoo/core/localization";
import { resolveTileVisualFrom, tileFaceKind } from "@wendoo/ui/brain-editor/tile-visual-utils";
import { EcosimHostActions } from "../abi-ids";
import { ARCHETYPE_NAMES } from "../archetypes";
import { ICON_BASE } from "../icon-base";
import { createEcosimModule } from "../index";
import { EcosimTypeIds } from "../type-system";
import { dataTypeIconMap } from "./data-type-icons";
import { tileVisuals } from "./tile-visuals";
import { genVisualForTile } from "./visual-provider";

/**
 * Tile kinds whose name comes from the tile's own data: a literal value, a
 * variable name, an accessor field name, an output name, a page name.
 */
const DATA_LABELED_KINDS = new Set<string>(["literal", "variable", "accessor", "output", "page"]);

/** Separates a tile id's namespace from its local name; a label carrying it came from the id. */
const kTileIdSeparator = "->";

/** Every catalog tile of the shipped ecosim environment, including hidden and deprecated tiles. */
function catalogTiles(): IBrainTileDef[] {
  const environment = createWendooEnvironment({ modules: [coreModule(), createEcosimModule()] });
  const tiles: IBrainTileDef[] = [];
  for (const catalog of environment.tileCatalogs()) {
    const all = catalog.getAll();
    for (let i = 0; i < all.size(); i++) {
      const tileDef = all.get(i);
      if (!tileDef) {
        continue;
      }
      tiles.push(tileDef);
    }
  }
  return tiles;
}

/** Every catalog tile of the shipped ecosim environment the tile picker can offer. */
function visibleCatalogTiles(): IBrainTileDef[] {
  return catalogTiles().filter((tileDef) => !tileDef.hidden && !tileDef.deprecated);
}

/** The label the editor shows for `tileDef`, through the app's own visual resolver. */
function shownLabel(tileDef: IBrainTileDef): string {
  return resolveTileVisualFrom(genVisualForTile, tileDef).label;
}

/** True for a tile whose `tileVisuals` entry carries a label of the app's own, which is shown over the tile's. */
function appOverridesLabel(tileDef: IBrainTileDef): boolean {
  return tileVisuals.get(tileDef.tileId)?.label !== undefined;
}

describe("ecosim tile visuals", () => {
  test("every visible catalog tile authors a label, and reads as it", () => {
    const localizer = createDefaultLocalizer();
    const offenders: string[] = [];
    for (const tileDef of visibleCatalogTiles()) {
      if (DATA_LABELED_KINDS.has(tileDef.kind)) {
        continue;
      }
      const authored = tileDef.metadata?.label;
      if (!authored) {
        offenders.push(tileDef.tileId);
        continue;
      }
      assert.equal(tileLabel(tileDef, localizer), authored, tileDef.tileId);
    }
    assert.deepEqual(offenders, [], `tiles without an authored label: ${offenders.join(", ")}`);
  });

  test("no visible catalog tile reads as a namespaced fragment of its tile id", () => {
    const localizer = createDefaultLocalizer();
    const leaking = visibleCatalogTiles()
      .filter(
        (tileDef) =>
          tileLabel(tileDef, localizer).includes(kTileIdSeparator) || shownLabel(tileDef).includes(kTileIdSeparator)
      )
      .map((tileDef) => tileDef.tileId);
    assert.deepEqual(leaking, [], `tiles reading as a tile-id fragment: ${leaking.join(", ")}`);
  });

  test("every visible tile reads in the default locale as it is shown, except where the app overrides the label", () => {
    const localizer = createDefaultLocalizer();
    const visible = [
      ...visibleCatalogTiles(),
      ...shownTiles()
        .filter((tile) => tile.source === "minted")
        .map((tile) => tile.tileDef),
    ];
    const overridden = visible.filter(appOverridesLabel);
    assert.ok(overridden.length > 0, "the app overrides some labels, so the exception is exercised");
    const disagreeing = visible
      .filter((tileDef) => !appOverridesLabel(tileDef))
      .filter((tileDef) => tileLabel(tileDef, localizer) !== shownLabel(tileDef))
      .map((tileDef) => `${tileDef.tileId}: ${tileLabel(tileDef, localizer)} / ${shownLabel(tileDef)}`);
    assert.deepEqual(disagreeing, [], `tiles whose name differs from the label shown: ${disagreeing.join(", ")}`);
  });

  test("every tile-visuals map entry targets a shipped catalog tile and carries an icon", () => {
    const shippedTileIds = new Set(catalogTiles().map((tileDef) => tileDef.tileId));
    const staleKeys: string[] = [];
    const iconless: string[] = [];
    for (const [tileId, visual] of tileVisuals) {
      if (!shippedTileIds.has(tileId)) {
        staleKeys.push(tileId);
      }
      if (!visual.iconUrl) {
        iconless.push(tileId);
      }
    }
    assert.deepEqual(staleKeys, [], `map keys without a shipped catalog tile: ${staleKeys.join(", ")}`);
    assert.deepEqual(iconless, [], `map entries without an icon: ${iconless.join(", ")}`);
  });
});

/** The folder `ICON_BASE` serves from. */
const kIconFolder = fileURLToPath(new URL("../../../public/assets/brain/icons/", import.meta.url));

/** The repository root, where the shared editor packages live. */
const kRepoRoot = fileURLToPath(new URL("../../../../../", import.meta.url));

/**
 * The question mark: the icon `genVisualForTile` maps a missing tile to, and
 * the one it substitutes, with a warning, for any other tile that resolves no
 * icon of its own. No tile the editor shows is drawn with it.
 */
const kQuestionMarkUrl = `${ICON_BASE}/question_mark.svg`;

/**
 * Where the editor meets the tiles of each kind, which is what makes
 * `shownTiles` complete. "catalog": the shipped environment's tile catalogs
 * register them. "minted": a brain mints them while it is edited -- a variable
 * from each variable factory, a literal from each literal factory, a page tile
 * for each page -- so the walk mints one from each source.
 *
 * Two kinds are walked from neither. A missing tile stands in for a tile a
 * brain names and no catalog holds, so it has no art of its own:
 * `genVisualForTile` maps that kind to the question mark, and a test below pins
 * that. No tile def carries the kind "undefined".
 */
const kKindSources: Record<BrainTileKind, readonly ("catalog" | "minted")[]> = {
  sensor: ["catalog"],
  actuator: ["catalog"],
  parameter: ["catalog"],
  modifier: ["catalog"],
  operator: ["catalog"],
  controlFlow: ["catalog"],
  accessor: ["catalog"],
  output: ["catalog"],
  factory: ["catalog"],
  literal: ["catalog", "minted"],
  variable: ["minted"],
  page: ["minted"],
  shaper: ["catalog"],
  missing: [],
  undefined: [],
};

/** A value each literal factory of the shipped catalog mints a literal for, keyed by the type it produces. */
const kLiteralSampleValues = new Map<string, unknown>([
  [CoreTypeIds.Number, 1],
  [CoreTypeIds.String, "a"],
]);

/** The files in the icon folder that no tile, data type, archetype, or shared editor chrome draws. Exact. */
const kUnusedIcons = ["actor-type.svg", "brain.svg", "move.svg", "object.svg", "ts-logo-128.svg"];

/** A tile the editor can show, as the art sweep walks it. */
interface ShownTile {
  /**
   * The tile id of a catalog tile or a page tile; for a variable or literal a
   * brain mints, the factory it comes from, since its own id is fresh per mint.
   */
  readonly key: string;
  readonly source: "catalog" | "minted";
  readonly tileDef: IBrainTileDef;
}

/**
 * True for a parameter tile no rule places: an anonymous one, whose slot takes a
 * value directly, and a hidden one, which the editor never offers.
 * `getActionArgEntries` in packages/ui/src/brain-editor/action-arg-tiles.ts
 * documents such a slot by its value type rather than by a tile.
 */
function isNeverPlacedParameter(tileDef: IBrainTileDef): boolean {
  return (
    tileDef.kind === "parameter" &&
    (tileDef.hidden === true || (tileDef as BrainTileParameterDef).anonType !== undefined)
  );
}

/** Every tile the editor can show in the shipped ecosim app, walked as {@link kKindSources} lays out. */
function shownTiles(): ShownTile[] {
  const shown: ShownTile[] = [];
  for (const tileDef of catalogTiles()) {
    if (isNeverPlacedParameter(tileDef)) {
      continue;
    }
    shown.push({ key: tileDef.tileId, source: "catalog", tileDef });
    if (tileDef.kind !== "factory") {
      continue;
    }
    const factory = tileDef as BrainTileFactoryDef;
    if (isVariableFactoryTileId(factory.tileId)) {
      const variable = manufactureVariableTile(factory, undefined, "v");
      assert.ok(variable, `${factory.tileId} mints a variable`);
      shown.push({ key: `variable from ${factory.tileId}`, source: "minted", tileDef: variable });
    } else if (isLiteralFactoryTileId(factory.tileId)) {
      assert.ok(kLiteralSampleValues.has(factory.producedDataType), `a sample value for ${factory.tileId}`);
      const literal = manufactureLiteralTile(factory, undefined, kLiteralSampleValues.get(factory.producedDataType));
      assert.ok(literal, `${factory.tileId} mints a literal`);
      shown.push({ key: `literal from ${factory.tileId}`, source: "minted", tileDef: literal });
    } else {
      assert.fail(`${factory.tileId} is neither a variable factory nor a literal factory`);
    }
  }
  const pageTile = new BrainTilePageDef("page-1", "page 1");
  shown.push({ key: pageTile.tileId, source: "minted", tileDef: pageTile });
  return shown;
}

/** The icon folder's file name an icon URL addresses, or undefined for a URL outside `ICON_BASE`. */
function iconFileName(iconUrl: string | undefined): string | undefined {
  const prefix = `${ICON_BASE}/`;
  return iconUrl?.startsWith(prefix) ? iconUrl.slice(prefix.length) : undefined;
}

/** True when `iconUrl` addresses a file the icon folder holds. */
function iconFileExists(iconUrl: string | undefined): boolean {
  const name = iconFileName(iconUrl);
  return name !== undefined && existsSync(join(kIconFolder, name));
}

/**
 * The icon file names the shared editor packages address by name through
 * `staticAssetUrl`, read from their non-spec source: chrome every host app must
 * serve from its icon folder.
 */
function sharedEditorIconNames(): string[] {
  const pattern = /staticAssetUrl\("assets\/brain\/icons\/([^"]+)"\)/g;
  const names = new Set<string>();
  for (const root of ["packages/ui/src", "packages/docs/src"]) {
    const dir = join(kRepoRoot, root);
    for (const file of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
      if (!/\.tsx?$/.test(file) || /\.spec\.tsx?$/.test(file)) {
        continue;
      }
      for (const match of readFileSync(join(dir, file), "utf8").matchAll(pattern)) {
        names.add(match[1]);
      }
    }
  }
  return [...names];
}

describe("ecosim tile icons", () => {
  test("every tile kind the editor shows is walked from where the editor meets it", () => {
    const shown = shownTiles();
    for (const source of ["catalog", "minted"] as const) {
      const walked = [...new Set(shown.filter((tile) => tile.source === source).map((tile) => tile.tileDef.kind))];
      const expected = (Object.keys(kKindSources) as BrainTileKind[]).filter((kind) =>
        kKindSources[kind].includes(source)
      );
      assert.deepEqual(walked.sort(), expected.sort(), `kinds walked from source "${source}"`);
    }
  });

  test("every tile the editor can show resolves to an icon file in the icon folder", () => {
    const withoutArt = shownTiles()
      .filter(({ tileDef }) => {
        const iconUrl = genVisualForTile(tileDef).iconUrl;
        return iconUrl === kQuestionMarkUrl || !iconFileExists(iconUrl);
      })
      .map((tile) => tile.key);
    assert.deepEqual(withoutArt, [], `tiles without art: ${withoutArt.join(", ")}`);
  });

  test("a sound is drawn as a picture of its own, and every other value in a frame", () => {
    const literals = shownTiles().filter(({ tileDef }) => tileDef.kind === "literal");
    const isSound = ({ tileDef }: ShownTile) => (tileDef as BrainTileLiteralDef).valueType === EcosimTypeIds.Sound;
    const drawnAsArt = ({ tileDef }: ShownTile) => tileFaceKind(tileDef, genVisualForTile(tileDef)) === "value-art";
    const pictures = literals.filter(isSound).map(({ tileDef }) => genVisualForTile(tileDef).iconUrl);
    assert.ok(pictures.length > 0);
    assert.equal(new Set(pictures).size, pictures.length);
    assert.deepEqual(literals.filter(drawnAsArt), literals.filter(isSound));
  });

  test("play sound carries no clock badge, since its rule goes on at once", () => {
    const [playSound] = shownTiles().filter(({ key }) => key === mkActuatorTileId(EcosimHostActions.PlaySound.key));
    assert.equal(genVisualForTile(playSound!.tileDef).waitsOnlyOnRequest, true);
  });

  test("a missing tile draws the question mark, which the icon folder holds, without a no-icon warning", (t) => {
    const warn = t.mock.method(console, "warn", () => {});
    const missing = new BrainTileMissingDef(mkPageTileId("missing-tile-icon"), "page", "gone");
    assert.equal(genVisualForTile(missing).iconUrl, kQuestionMarkUrl);
    assert.equal(warn.mock.callCount(), 0, "resolving a missing tile logs no warning");
    assert.ok(iconFileExists(kQuestionMarkUrl), `${kQuestionMarkUrl} is in the icon folder`);
  });

  test("every data type icon is in the icon folder", () => {
    const withoutArt = [...dataTypeIconMap].filter(([, iconUrl]) => !iconFileExists(iconUrl)).map(([typeId]) => typeId);
    assert.deepEqual(withoutArt, [], `data types without art: ${withoutArt.join(", ")}`);
  });

  test("every icon the sidebar and the shared editor address by name is in the icon folder", () => {
    const sharedNames = sharedEditorIconNames();
    const questionMarkName = iconFileName(kQuestionMarkUrl);
    assert.ok(
      questionMarkName && sharedNames.includes(questionMarkName),
      "the shared editor falls back to the question mark"
    );
    const absent = [...ARCHETYPE_NAMES.map((archetype) => `${archetype}.svg`), ...sharedNames].filter(
      (name) => !existsSync(join(kIconFolder, name))
    );
    assert.deepEqual(absent, [], `icons addressed by name and absent: ${absent.join(", ")}`);
  });

  test("every file in the icon folder is drawn by something, but for the listed unused files", () => {
    const drawn = new Set<string | undefined>([
      ...shownTiles().map(({ tileDef }) => iconFileName(genVisualForTile(tileDef).iconUrl)),
      ...[...dataTypeIconMap.values()].map(iconFileName),
      iconFileName(kQuestionMarkUrl),
      ...ARCHETYPE_NAMES.map((archetype) => `${archetype}.svg`),
      ...sharedEditorIconNames(),
    ]);
    const undrawn = readdirSync(kIconFolder).filter((file) => file.endsWith(".svg") && !drawn.has(file));
    assert.deepEqual(undrawn.sort(), [...kUnusedIcons].sort(), "icon files nothing draws");
  });
});
