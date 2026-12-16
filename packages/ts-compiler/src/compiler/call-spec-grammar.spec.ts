/**
 * Call-spec grammar conformance on call specs authored in TypeScript -- checks
 * that an action's `args`, written with the authoring functions of the
 * `wendoo` module (`modifier`, `param`, `choice`, `optional`, `repeated`,
 * `conditional`, `seq`), compiles to the call spec tree the author wrote, and
 * that the parser holds the compiled spec to the reference matcher of
 * `@wendoo/core/brain/compiler/__test__` as it holds a spec built in core.
 *
 * The trees come from the kit's generator, kept to what the authoring surface
 * expresses: argument leaves that are a modifier, a parameter, a bare number or
 * a bare string, none declaring `required` or `optionalValue`; a `bag` only as
 * the root, since the `args` array is the root bag and the surface has no
 * `bag` function; a `repeat` whose item is a modifier, since `repeated` takes
 * only a modifier; a name only on a `choice`, the one spec the surface
 * names (`choice("<name>", ...)`); and no word at two leaves, since each
 * modifier and parameter of an action is read through an `args` property of
 * its own and a repeat is reported (`DuplicateArgName`). Every such tree of 1
 * to 3 nodes is taken, and the ones among a seeded sample of larger trees; the
 * trees left out only for a repeated word are compiled too, and each reports
 * the repeat and compiles to no program. A tree is written as the
 * source an author would write: its root bag's items, or the tree itself, as
 * the `args` array; a modifier word as `modifier("A", { label: "A" })`, a
 * parameter word as `param("P", { type: "number" })`, a bare value as an
 * anonymous parameter of its type. Every tree becomes one action of one
 * project, a sensor or an actuator by turns.
 *
 * The compiled spec equals the tree, up to the tile ids the package gives an
 * action's own words (`privateArgTileId`), with a root bag around a tree whose
 * root is not one. The compiled actions of the trees, and one hand-written
 * action that calls every authoring function, are applied to an
 * environment as a project compile applies them (`buildCompiledActionBundle`,
 * `replaceActionBundle`), discovered from its catalog, and compared on their
 * real tiles: soundness holds with no exception, and every completeness
 * mismatch is listed exactly: its shortest form in `KNOWN_INCOMPLETENESS`,
 * each in a tree with a feature of `grammar.specFeatures` (a tree in the exact
 * class has none), and a mismatch whose sequence extends that of a shorter one
 * in the fixture file
 * `__fixtures__/call-spec-grammar-extensions.txt`, which holds per tree its
 * printed spec, its features, the count of its entries by kind and a hash of
 * its sorted entries (`grammar.compareGroupFixture`; run the spec with
 * `WENDOO_REGENERATE_GOLDENS=1` to rewrite it, and the run writes every entry
 * to `__fixtures__/call-spec-grammar-extensions.listing.tmp`, a path git
 * ignores); a tree in the exact class has none.
 */

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

import { coreModule, createWendooEnvironment } from "@wendoo/core";
import type { BrainServices, IBrainTileDef } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import {
  type __test__CatalogAction,
  type __test__GrammarHarness,
  __test__usageCorpus as corpus,
  __test__grammar as grammar,
} from "@wendoo/core/brain/compiler/__test__";
import {
  type BrainActionCallSpec,
  bag,
  CoreTypeIds,
  choice,
  conditional,
  mkActuatorTileId,
  mkModifierTileId,
  mkParameterTileId,
  mkSensorTileId,
  optional,
  param,
  seq,
} from "@wendoo/core/runtime";
import { buildCompiledActionBundle } from "../runtime/action-bundle.js";
import { TEST_PROJECT_NAMESPACE } from "../testing/index.js";
import { UserTileProject } from "./compile.js";
import { DescriptorDiagCode } from "./diag-codes.js";
import { privateArgTileId } from "./symbol-keys.js";

/** The leaf kinds of the generator the surface expresses. */
const kSurfaceLeaves = ["mod", "param", "anon", "anonStr"] as const;
/** The exhaustive tree sizes. */
const kTreeMinSize = 1;
const kTreeMaxSize = 3;
/** The sampled trees before the surface filter: seed, count, sizes, and the chance a word is shared. */
const kSampleSeed = 20261207;
const kSampledTrees = 4000;
const kSampledMinSize = 4;
const kSampledMaxSize = 8;
const kSampledShare = 0.35;
/** The plan each compiled action is compared with on its tiles. */
const kPlan = { budget: 1500, maxLength: 6, seed: 20261207, samples: 40, sampleMin: 7, sampleMax: 10 };

/** The trees in the surface, exhaustive and sampled, and the sequences compared on their compiled actions. */
const kCounts = { exhaustive: 120, sampled: 109, compared: 192739, legal: 1203 };
/** The trees left out of the surface only for a word at two leaves, exhaustive and sampled. */
const kRepeatingCounts = { exhaustive: 8, sampled: 11 };

/**
 * The shortest form of every completeness mismatch of the compiled trees (a
 * sequence no shorter mismatch of its tree is a prefix of), as `<printed tree>
 * | <kind> | <sequence>`, the tree printed as generated and the words named as
 * the author wrote them. Every one is in a tree with the feature
 * `shared-tile`: a bare value can fill more than one anonymous leaf, and the
 * first leaf in matching order that accepts it takes it where the rules may
 * leave it to the other. The surface writes such a tree without a diagnostic,
 * as core's builders do.
 */
const KNOWN_INCOMPLETENESS: readonly string[] = [
  // The optional bare string takes the only bare value, so the required one
  // after it gets none.
  'seq(p("P"), optional(astr()), astr()) | refuses | P 1 1',
  'seq(p("P"), optional(astr()), astr()) | refuses | P 1 "s"',
  'seq(p("P"), optional(astr()), astr()) | refuses | P "s" 1',
  'seq(p("P"), optional(astr()), astr()) | refuses | P "s" "s"',
  'bag(optional(astr()), astr()) | refuses | "s"',
  "bag(optional(astr()), astr()) | refuses | 1",
];

/** The fixture of the listed mismatches' extensions, its full listing, and the variable that rewrites both. */
const kFixtureDir = resolve(dirname(fileURLToPath(import.meta.url)), "__fixtures__");
const kFixturePath = resolve(kFixtureDir, "call-spec-grammar-extensions.txt");
const kListingPath = resolve(kFixtureDir, "call-spec-grammar-extensions.listing.tmp");
const kRegenerateVariable = "WENDOO_REGENERATE_GOLDENS";
const kFixtureOptions = {
  kindOf: grammar.entryKind,
  cap: 40,
  regenerate: `${kRegenerateVariable}=1 npx tsx --test src/compiler/call-spec-grammar.spec.ts`,
};

/** The header of the fixture and of its listing. */
const kFixtureHeader = [
  "Completeness mismatches of the call specs authored in TypeScript whose",
  "sequence extends that of a shorter mismatch, one line per tree as `features:",
  "<features> | <printed tree> | <count by kind> | <hash of the sorted",
  "entries>`; an entry reads `<printed tree> | <kind> | <sequence>`, and the",
  "shortest forms are listed in `call-spec-grammar.spec.ts`. The spec compares",
  `this file exactly; run it with ${kRegenerateVariable}=1 to rewrite it and the`,
  "full listing beside it.",
];

/** The `args` of the hand-written action, which calls every authoring function. */
const kHandWrittenArgs = `
    choice("pace", modifier("fast", { label: "Fast" }), modifier("slow", { label: "Slow" })),
    optional(param("range", { type: "number" })),
    repeated(modifier("ping", { label: "Ping" }), { min: 0, max: 3 }),
    optional(conditional("pace", param("boost", { type: "number" }), modifier("calm", { label: "Calm" }))),
    optional(seq(modifier("start", { label: "Start" }), param("power", { type: "number" }))),
    optional(param("target", { type: "string", anonymous: true })),
`;

/** Whether `tree` is one the authoring surface writes; see the file header. */
function inSurface(tree: BrainActionCallSpec): boolean {
  return writable(tree) && !repeatsWord(tree);
}

/** Whether every node of `tree` is one the authoring surface writes, its words aside. */
function writable(tree: BrainActionCallSpec): boolean {
  const ok = (node: BrainActionCallSpec, root: boolean): boolean => {
    if (node.name !== undefined && node.type !== "choice") return false;
    if (node.type === "bag" && !root) return false;
    if (node.type === "arg") return node.required === undefined && !node.optionalValue;
    if (node.type === "repeat" && !(node.item.type === "arg" && node.item.tileId.startsWith(mkModifierTileId("")))) {
      return false;
    }
    return grammar.children(node).every((child) => ok(child, false));
  };
  return ok(tree, true);
}

/** The word a kit word's tile id names (`tile.modifier->grammar.A` names `A`). */
function wordOf(tileId: string): string {
  return tileId.slice(tileId.lastIndexOf(".") + 1);
}

/** Whether one word stands at two argument leaves of `tree`; a bare value is written with a name of its own. */
function repeatsWord(tree: BrainActionCallSpec): boolean {
  const words: string[] = [];
  const visit = (node: BrainActionCallSpec): void => {
    if (node.type === "arg") {
      if (!node.anonymous) words.push(wordOf(node.tileId));
      return;
    }
    for (const child of grammar.children(node)) visit(child);
  };
  visit(tree);
  return new Set(words).size !== words.length;
}

/** `tree` written as the `args` array an author writes for it. */
function renderArgs(tree: BrainActionCallSpec): string {
  let anonymous = 0;
  const render = (node: BrainActionCallSpec): string => {
    switch (node.type) {
      case "arg": {
        if (node.anonymous) {
          const type = node.tileId.endsWith(".string") ? "string" : "number";
          anonymous++;
          return `param("v${anonymous}", { type: "${type}", anonymous: true })`;
        }
        const word = wordOf(node.tileId);
        return node.tileId.startsWith(mkModifierTileId(""))
          ? `modifier("${word}", { label: "${word}" })`
          : `param("${word}", { type: "number" })`;
      }
      case "seq":
        return `seq(${node.items.map(render).join(", ")})`;
      case "bag":
        throw new Error("a bag below the root is outside the surface");
      case "choice": {
        const name = node.name === undefined ? [] : [JSON.stringify(node.name)];
        return `choice(${[...name, ...node.options.map(render)].join(", ")})`;
      }
      case "optional":
        return `optional(${render(node.item)})`;
      case "repeat": {
        const bounds = [
          ...(node.min === undefined ? [] : [`min: ${node.min}`]),
          ...(node.max === undefined ? [] : [`max: ${node.max}`]),
        ];
        return bounds.length === 0
          ? `repeated(${render(node.item)})`
          : `repeated(${render(node.item)}, { ${bounds.join(", ")} })`;
      }
      case "conditional": {
        const branches = node.else ? [node.then, node.else] : [node.then];
        return `conditional(${JSON.stringify(node.condition)}, ${branches.map(render).join(", ")})`;
      }
    }
  };
  const items = tree.type === "bag" ? tree.items : [tree];
  return items.map(render).join(",\n    ");
}

/** The source of an action `id` of `kind` whose `args` array holds `args`. */
function actionSource(id: string, kind: "sensor" | "actuator", args: string): string {
  const imports = `import { ${kind === "sensor" ? "Sensor" : "Actuator"}, type Context, modifier, param, choice, optional, repeated, conditional, seq } from "wendoo";`;
  const body =
    kind === "sensor"
      ? "onExecute(ctx: Context, args: Record<string, unknown>): number {\n    return 1;\n  },"
      : "onExecute(ctx: Context, args: Record<string, unknown>): void {},";
  return `${imports}

export default ${kind === "sensor" ? "Sensor" : "Actuator"}({
  id: "${id}",
  name: "${id}",
  args: [
    ${args}
  ],
  ${body}
});
`;
}

/** The spec `tree` compiles to in action `id`: its words given the action's own tile ids, under a root bag. */
function expectedSpec(tree: BrainActionCallSpec, id: string): BrainActionCallSpec {
  const own = (node: BrainActionCallSpec): BrainActionCallSpec => {
    switch (node.type) {
      case "arg": {
        if (node.anonymous) return node;
        const tileId = privateArgTileId(TEST_PROJECT_NAMESPACE, id, wordOf(node.tileId));
        return node.tileId.startsWith(mkModifierTileId(""))
          ? { ...node, tileId: mkModifierTileId(tileId) }
          : { ...node, tileId: mkParameterTileId(tileId) };
      }
      case "seq":
      case "bag":
        return { ...node, items: node.items.map(own) };
      case "choice":
        return { ...node, options: node.options.map(own) };
      case "optional":
      case "repeat":
        return { ...node, item: own(node.item) };
      case "conditional":
        return conditional(node.condition, own(node.then), node.else ? own(node.else) : undefined);
    }
  };
  return tree.type === "bag" ? own(tree) : bag(own(tree));
}

/** `spec` as plain data with every field that holds `undefined` dropped, for comparing trees. */
const plain = (spec: BrainActionCallSpec): unknown => JSON.parse(JSON.stringify(spec));

/** A type name of the authoring surface to its core type id. */
function resolveTypeId(name: string): string | undefined {
  switch (name) {
    case "number":
      return CoreTypeIds.Number;
    case "string":
      return CoreTypeIds.String;
    case "boolean":
      return CoreTypeIds.Boolean;
    default:
      return undefined;
  }
}

/**
 * What fails the comparison: every soundness entry, every completeness entry
 * `known` does not list, and every entry of `known` the comparison did not find.
 */
function failures(entries: readonly string[], known: readonly string[]) {
  const soundness = entries.filter(grammar.isSoundnessEntry);
  const completeness = entries.filter((entry) => !grammar.isSoundnessEntry(entry));
  return { soundness, ...grammar.diffAllowlist(completeness, known) };
}

type Authored = { id: string; kind: "sensor" | "actuator"; tree: BrainActionCallSpec | undefined; source: string };

describe("call specs authored in TypeScript", () => {
  let exhaustive: BrainActionCallSpec[];
  let sampled: BrainActionCallSpec[];
  /**
   * The counts of the trees left out only for a repeated word, exhaustive and
   * sampled, and per tree its printed spec, its diagnostic codes and whether it
   * compiled to a program.
   */
  let repeating: { exhaustive: number; sampled: number; outcomes: string[] };
  let authored: Authored[];
  const compiled = new Map<string, { spec?: BrainActionCallSpec; codes: number[] }>();
  let services: BrainServices;
  let harness: __test__GrammarHarness;
  let discovered: __test__CatalogAction[];
  let argTypes: { checked: number; disagreements: string[] };
  const results = new Map<string, { entries: string[]; extensions: string[]; compared: number; legal: number }>();

  before(() => {
    const allExhaustive = grammar
      .enumerateTrees(kTreeMinSize, kTreeMaxSize, kSurfaceLeaves)
      .map((tree) => tree.spec)
      .filter(writable);
    const allSampled = grammar
      .sampleTrees(kSampleSeed, kSampledTrees, kSampledMinSize, kSampledMaxSize, kSampledShare)
      .map((tree) => tree.spec)
      .filter(writable);
    exhaustive = allExhaustive.filter(inSurface);
    sampled = allSampled.filter(inSurface);

    const repeatingTrees = [...allExhaustive, ...allSampled].filter(repeatsWord);
    const repeatingProject = new UserTileProject({
      projectNamespace: TEST_PROJECT_NAMESPACE,
      services: __test__createBrainServices(),
    });
    repeatingProject.setFiles(
      new Map(repeatingTrees.map((tree, k) => [`rw${k}.ts`, actionSource(`rw${k}`, "actuator", renderArgs(tree))]))
    );
    const repeatingResult = repeatingProject.compileAll();
    repeating = {
      exhaustive: allExhaustive.filter(repeatsWord).length,
      sampled: allSampled.filter(repeatsWord).length,
      outcomes: repeatingTrees.map((tree, k) => {
        const file = `rw${k}.ts`;
        const codes = [
          ...(repeatingResult.tsErrors.get(file) ?? []),
          ...(repeatingResult.results.get(file)?.diagnostics ?? []),
        ];
        const program = repeatingResult.results.get(file)?.program !== undefined;
        return `${grammar.printSpec(tree)} | ${[...new Set(codes.map((d) => d.code))].join(",")} | program ${program}`;
      }),
    };
    authored = [...exhaustive, ...sampled].map((tree, k) => {
      const kind = k % 2 === 0 ? "actuator" : "sensor";
      const id = `gt${k}`;
      return { id, kind, tree, source: actionSource(id, kind, renderArgs(tree)) };
    });
    authored.push({
      id: "handwritten",
      kind: "sensor",
      tree: undefined,
      source: actionSource("handwritten", "sensor", kHandWrittenArgs.trim()),
    });

    const compileServices = __test__createBrainServices();
    const project = new UserTileProject({ projectNamespace: TEST_PROJECT_NAMESPACE, services: compileServices });
    project.setFiles(new Map(authored.map((action) => [`${action.id}.ts`, action.source])));
    const result = project.compileAll();
    for (const action of authored) {
      const file = `${action.id}.ts`;
      const entry = result.results.get(file) as
        | { program?: { callDef: { callSpec: BrainActionCallSpec } }; diagnostics: { code: number }[] }
        | undefined;
      const codes = [...(result.tsErrors.get(file) ?? []), ...(entry?.diagnostics ?? [])].map((d) => d.code);
      compiled.set(action.id, { spec: entry?.program?.callDef.callSpec, codes });
    }

    const bundle = buildCompiledActionBundle(result, { resolveTypeId, services: compileServices });
    assert.ok(bundle, "the project compiles to a bundle");
    const environment = createWendooEnvironment({ modules: [coreModule()] });
    environment.replaceActionBundle(bundle);
    services = environment.brainServices;
    const [catalog, bundleCatalog] = environment.tileCatalogs();
    harness = grammar.createHarness(services, {
      tileOf: (symbol): IBrainTileDef | undefined =>
        symbol.kind === "value" ? undefined : (bundleCatalog.get(symbol.tileId) ?? catalog.get(symbol.tileId)),
    });
    discovered = grammar.catalogActions(bundleCatalog);
    argTypes = grammar.anonymousArgTypeDisagreements([bundleCatalog, catalog], services);
    const byTile = new Map(discovered.map((action) => [action.tile.tileId, action]));
    for (const action of authored) {
      const found = byTile.get(tileIdOf(action));
      if (found === undefined) continue;
      // The words read with the author's names, so an entry reads as the tree does.
      const prefix = privateArgTileId(TEST_PROJECT_NAMESPACE, action.id, "");
      const alphabet = found.alphabet.map((symbol) =>
        symbol.kind === "value" ? symbol : { ...symbol, name: symbol.name.replace(prefix, "") }
      );
      const result = grammar.compareCatalogAction(harness, { ...found, alphabet }, kPlan, services.app.localizer);
      const label = action.tree === undefined ? "handwritten" : grammar.printSpec(action.tree);
      const relabel = (entry: string): string => `${label}${entry.slice(found.tile.tileId.length)}`;
      results.set(action.id, {
        ...result,
        entries: result.entries.map(relabel),
        extensions: result.extensions.map(relabel),
      });
    }
  });

  /** The fixture groups of `entries`: one per generated tree, under its features. */
  const fixtureGroups = (entries: readonly string[]) => {
    const labels = [...new Set(authored.filter((a) => a.tree !== undefined).map((a) => grammar.printSpec(a.tree!)))];
    return labels.map((label) => ({
      key: label,
      header: `features: ${grammar.specFeatures(authored.find((a) => a.tree && grammar.printSpec(a.tree) === label)!.tree!).join(", ")}`,
      entries: entries.filter((entry) => entry.startsWith(`${label} | `)),
    }));
  };

  /** The tile id of an authored action's tile. */
  function tileIdOf(action: Authored): string {
    const key = `${TEST_PROJECT_NAMESPACE}:user.${action.kind}.${action.id}`;
    return action.kind === "sensor" ? mkSensorTileId(key) : mkActuatorTileId(key);
  }

  test("the tree counts are pinned", () => {
    const compared = [...results.values()].reduce((total, result) => total + result.compared, 0);
    const legal = [...results.values()].reduce((total, result) => total + result.legal, 0);
    assert.deepEqual({ exhaustive: exhaustive.length, sampled: sampled.length, compared, legal }, kCounts);
  });

  test("every tree left out only for a repeated word reports the repeat and compiles to no program", () => {
    assert.deepEqual({ exhaustive: repeating.exhaustive, sampled: repeating.sampled }, kRepeatingCounts);
    const unexpected = repeating.outcomes.filter(
      (outcome) => !outcome.endsWith(` | ${DescriptorDiagCode.DuplicateArgName} | program false`)
    );
    assert.deepEqual(unexpected, []);
  });

  test("every authored action compiles with no diagnostic", () => {
    const failed = authored
      .filter((action) => compiled.get(action.id)?.codes.length !== 0 || compiled.get(action.id)?.spec === undefined)
      .map(
        (action) =>
          `${action.tree ? grammar.printSpec(action.tree) : action.id} | ${compiled.get(action.id)?.codes.join(",")}`
      );
    assert.deepEqual(failed, []);
  });

  test("every tree compiles to the tree itself", () => {
    const differ = authored
      .filter((action) => action.tree !== undefined)
      .filter((action) => {
        const spec = compiled.get(action.id)?.spec;
        return spec === undefined || !isDeepStrictEqual(plain(spec), plain(expectedSpec(action.tree!, action.id)));
      })
      .map((action) => grammar.printSpec(action.tree!));
    assert.deepEqual(differ, []);
  });

  test("the environment discovers every compiled action, of both kinds, with its compiled spec", () => {
    const byTile = new Map(discovered.map((action) => [action.tile.tileId, action]));
    for (const action of authored) {
      const found = byTile.get(tileIdOf(action));
      assert.ok(found, action.id);
      assert.deepEqual(plain(found.spec), plain(compiled.get(action.id)!.spec!), action.id);
    }
    assert.equal(discovered.length, authored.length);
    assert.ok(discovered.some((action) => action.tile.kind === "sensor"));
    assert.ok(discovered.some((action) => action.tile.kind === "actuator"));
  });

  test("the parser knows every anonymous argument of a compiled action by the type of its parameter tile", () => {
    // The converted tier of "Typed Bare Values" resolves an argument's type
    // from the name its tile id spells; type checking reads the parameter tile.
    assert.ok(argTypes.checked > 0, "the compiled actions hold anonymous arguments");
    assert.deepEqual(argTypes.disagreements, []);
  });

  test("the parser agrees with the reference on every compiled action, soundness and completeness alike", () => {
    const entries: string[] = [];
    const extensions: string[] = [];
    for (const action of authored) {
      const result = results.get(action.id);
      assert.ok(result && result.compared > 0, action.id);
      const extended = new Set(result.extensions);
      entries.push(...result.entries.filter((entry) => !extended.has(entry)));
      extensions.push(...result.extensions);
    }
    assert.deepEqual(failures(entries, KNOWN_INCOMPLETENESS), { soundness: [], unlisted: [], stale: [] });
    const groups = fixtureGroups(extensions);
    assert.equal(groups.flatMap((group) => group.entries).length, extensions.length, "every entry names its tree");
    if (process.env[kRegenerateVariable] === "1") {
      writeFileSync(kFixturePath, grammar.renderGroupFixture(kFixtureHeader, groups));
      writeFileSync(kListingPath, grammar.renderGroupListing(kFixtureHeader, groups));
    }
    const failed = grammar.compareGroupFixture(groups, readFileSync(kFixturePath, "utf8"), kFixtureOptions);
    assert.deepEqual(failed, [], failed.join("\n\n"));
    assert.equal(grammar.renderGroupFixture(kFixtureHeader, groups), readFileSync(kFixturePath, "utf8"));
    const changed = groups
      .filter((group) => group.entries.length > 0)
      .map((group, k) =>
        k === 0 ? { ...group, entries: [...group.entries.slice(1), `${group.entries[0]} 1`] } : group
      );
    assert.equal(
      grammar.compareGroupFixture(changed, readFileSync(kFixturePath, "utf8"), kFixtureOptions).length,
      1,
      "a planted change to one entry of a tree fails that tree"
    );
  });

  test("a tree in the exact class has no completeness entry, and the hand-written action is in it", () => {
    for (const action of authored) {
      const spec = compiled.get(action.id)!.spec!;
      if (grammar.specFeatures(spec).length === 0) assert.deepEqual(results.get(action.id)?.entries, [], action.id);
    }
    assert.deepEqual(grammar.specFeatures(compiled.get("handwritten")!.spec!), []);
  });

  test("a planted mismatch fails the comparison, and so does a listed entry it does not find", () => {
    // The parser parses the hand-written action's tile while the reference
    // reads a planted spec: one with a required word no sequence holds rejects
    // every call the parser accepts, and one that takes the real spec twice
    // accepts calls the parser refuses.
    const action = discovered.find((a) => a.tile.tileId === tileIdOf(authored[authored.length - 1]));
    assert.ok(action);
    const plan = { ...kPlan, budget: 200, samples: 0 };
    const narrower = grammar.compareCatalogAction(
      harness,
      { ...action, spec: bag(action.spec, grammar.m("planted")) },
      plan,
      services.app.localizer
    );
    const wider = grammar.compareCatalogAction(
      harness,
      { ...action, spec: seq(action.spec, optional(action.spec)) },
      plan,
      services.app.localizer
    );
    assert.notDeepEqual(failures(narrower.entries, KNOWN_INCOMPLETENESS).soundness, []);
    assert.notDeepEqual(failures(wider.entries, KNOWN_INCOMPLETENESS).unlisted, []);
    const real = [...results.values()].flatMap((result) => {
      const extended = new Set(result.extensions);
      return result.entries.filter((entry) => !extended.has(entry));
    });
    assert.deepEqual(failures(real, [...KNOWN_INCOMPLETENESS, wider.entries[0]]).stale, [wider.entries[0]]);
  });
});

/** The corpus words of a spec (`corpus.slowly` names `slowly`). */
const corpusWord = (tileId: string): string => tileId.slice(tileId.lastIndexOf(corpus.prefix) + corpus.prefix.length);

/**
 * The first part of a corpus spec the authoring surface cannot write, in
 * preorder, or undefined when it writes the spec: a name on a node other than
 * a choice, an argument declaring `required`, `optionalValue`, `default`,
 * `range`, `unit` or `derived`, an anonymous argument whose tile id names no
 * type, a `bag` below the root, or a `repeat` whose item is not a modifier.
 */
function firstUnwritable(spec: BrainActionCallSpec, root = true): string | undefined {
  if (spec.name !== undefined && spec.type !== "choice") return `a name on a ${spec.type}`;
  if (spec.type === "arg") {
    for (const option of ["required", "optionalValue", "default", "range", "unit", "derived"] as const) {
      if (spec[option] !== undefined) return `the argument option \`${option}\``;
    }
    if (spec.anonymous && !spec.tileId.includes("->anon.")) return "an anonymous argument whose tile id names no type";
    return undefined;
  }
  if (spec.type === "bag" && !root) return "a bag below the root";
  if (spec.type === "repeat" && !(spec.item.type === "arg" && spec.item.tileId.startsWith(mkModifierTileId("")))) {
    return "a repeat whose item is not a modifier";
  }
  for (const child of grammar.children(spec)) {
    const found = firstUnwritable(child, false);
    if (found) return found;
  }
  return undefined;
}

/** The words of the corpus's eight-wide choice of modifiers; the six-wide one takes the first six. */
const kTiltWords = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth"];

/**
 * The corpus actions the surface writes, each as the `args` an author writes
 * for it; a struct result or value names the corpus type, which the
 * environment registers.
 */
const TWINS: readonly { key: string; kind: "sensor" | "actuator"; args: string }[] = [
  {
    key: "roll",
    kind: "actuator",
    args: `optional(choice(repeated(modifier("slowly", { label: "s" }), { min: 1, max: 3 }), repeated(modifier("quickly", { label: "q" }), { min: 1, max: 3 }))),
    optional(choice(modifier("forward", { label: "f" }), modifier("backward", { label: "b" })))`,
  },
  {
    key: "lift",
    kind: "actuator",
    args: `optional(choice(repeated(modifier("slowly", { label: "s" }), { min: 1, max: 3 }), repeated(modifier("quickly", { label: "q" }), { min: 1, max: 3 }))),
    optional(choice(modifier("raise", { label: "r" }), modifier("lower", { label: "l" })))`,
  },
  {
    key: "heard",
    kind: "sensor",
    args: `optional(choice(modifier("low", { label: "l" }), modifier("middle", { label: "m" }), modifier("high", { label: "h" })))`,
  },
  {
    key: "mark",
    kind: "actuator",
    args: `optional(modifier("brisk", { label: "b" })),
    optional(modifier("calm", { label: "c" })),
    optional(modifier("quiet", { label: "q" })),
    optional(modifier("steady", { label: "s" }))`,
  },
  { key: "aim", kind: "actuator", args: `param("target", { type: "Spot", anonymous: true })` },
  { key: "nudge", kind: "actuator", args: `optional(param("amount", { type: "number", anonymous: true }))` },
  { key: "within", kind: "sensor", args: `optional(param("amount", { type: "number", anonymous: true }))` },
  {
    key: "pace",
    kind: "actuator",
    args: `optional(choice(repeated(modifier("slowly", { label: "s" }), { min: 1, max: 3 }), repeated(modifier("quickly", { label: "q" }), { min: 1, max: 3 }))),
    optional(choice(modifier("forward", { label: "f" }), modifier("backward", { label: "b" })))`,
  },
  {
    key: "leaning",
    kind: "sensor",
    args: `optional(choice(modifier("forward", { label: "f" }), modifier("backward", { label: "b" })))`,
  },
  {
    key: "felt",
    kind: "sensor",
    args: `optional(choice(modifier("low", { label: "l" }), modifier("middle", { label: "m" }), modifier("high", { label: "h" })))`,
  },
  {
    key: "tilt",
    kind: "sensor",
    args: `optional(choice(${kTiltWords.map((w) => `modifier("${w}", { label: "${w}" })`).join(", ")}))`,
  },
  {
    key: "shake",
    kind: "sensor",
    args: `optional(choice(${kTiltWords
      .slice(0, 6)
      .map((w) => `modifier("${w}", { label: "${w}" })`)
      .join(", ")}))`,
  },
  {
    key: "send",
    kind: "actuator",
    args: `optional(choice(${["number", "string", "boolean", "buffer"].map((t) => `param("v${t}", { type: "${t}", anonymous: true })`).join(", ")}))`,
  },
  {
    key: "stick",
    kind: "sensor",
    args: `optional(modifier("raw", { label: "r" })),
    optional(modifier("smoothed", { label: "s" }))`,
  },
  {
    key: "steer",
    kind: "sensor",
    args: `${["up", "down", "left", "right"].map((w) => `optional(modifier("${w}", { label: "${w}" }))`).join(",\n    ")},
    optional(param("seat", { type: "Seat", anonymous: true }))`,
  },
  {
    key: "nearest",
    kind: "sensor",
    args: `optional(choice(${["Glyph", "Piece", "Plan"].map((t) => `param("v${t}", { type: "${t}", anonymous: true })`).join(", ")})),
    optional(choice(modifier("above", { label: "a" }), modifier("below", { label: "b" }))),
    optional(choice(modifier("left", { label: "l" }), modifier("right", { label: "r" })))`,
  },
  { key: "reset", kind: "actuator", args: "" },
  { key: "halt", kind: "actuator", args: "" },
  { key: "self", kind: "sensor", args: "" },
  { key: "scan", kind: "sensor", args: "" },
];

/** An untyped anonymous value as an author writes it, after a bare number in a choice, compiled beside the twins. */
const kUntypedArgs = `optional(choice(param("n", { type: "number", anonymous: true }), param("value", { type: "any", anonymous: true })))`;

describe("TypeScript-authored twins of the usage corpus", () => {
  let corpusActions: Map<string, __test__CatalogAction>;
  let compiled: Map<string, { spec?: BrainActionCallSpec; codes: number[] }>;
  let untyped: BrainActionCallSpec | undefined;
  /** Per value type, the option of the choice a bare value fills and its diagnostic codes: authored, and built in core. */
  let untypedFills: { authored: string[]; typeless: string[] };
  let twinResults: Map<string, { twin: string[]; corpus: string[] }>;
  let twinArgTypes: { checked: number; disagreements: string[] };
  const id = (key: string): string => `twin-${key}`;

  before(() => {
    const environment = createWendooEnvironment({ modules: [coreModule(), corpus.module()] });
    const services = environment.brainServices;
    corpusActions = new Map(
      grammar
        .catalogActions(services.edit.tiles)
        .filter((action) => action.tile.tileId.includes(`->${corpus.prefix}`))
        .map((action) => [
          action.tile.tileId.slice(action.tile.tileId.indexOf(corpus.prefix) + corpus.prefix.length),
          action,
        ])
    );
    const project = new UserTileProject({ projectNamespace: TEST_PROJECT_NAMESPACE, services });
    project.setFiles(
      new Map([
        ...TWINS.map((twin): [string, string] => [
          `${id(twin.key)}.ts`,
          actionSource(id(twin.key), twin.kind, twin.args),
        ]),
        ["untyped.ts", actionSource("untyped", "actuator", kUntypedArgs)],
      ])
    );
    const result = project.compileAll();
    untyped = (result.results.get("untyped.ts") as { program?: { callDef: { callSpec: BrainActionCallSpec } } })
      ?.program?.callDef.callSpec;
    compiled = new Map();
    for (const twin of TWINS) {
      const file = `${id(twin.key)}.ts`;
      const entry = result.results.get(file) as
        | { program?: { callDef: { callSpec: BrainActionCallSpec } }; diagnostics: { code: number }[] }
        | undefined;
      const codes = [...(result.tsErrors.get(file) ?? []), ...(entry?.diagnostics ?? [])].map((d) => d.code);
      compiled.set(twin.key, { spec: entry?.program?.callDef.callSpec, codes });
    }

    // The twins applied as a project compile applies them, beside the corpus, and compared on their tiles.
    const typeIds = new Map<string, string>([...corpus.valueTypes, "any"].map((type) => [type, corpus.typeIdOf(type)]));
    const bundle = buildCompiledActionBundle(result, { resolveTypeId: (name) => typeIds.get(name), services });
    assert.ok(bundle, "the twins compile to a bundle");
    environment.replaceActionBundle(bundle);
    const [catalog, bundleCatalog] = environment.tileCatalogs();
    const harness = grammar.createHarness(environment.brainServices, {
      tileOf: (symbol): IBrainTileDef | undefined =>
        symbol.kind === "value" ? undefined : (bundleCatalog.get(symbol.tileId) ?? catalog.get(symbol.tileId)),
    });
    const bare = (action: __test__CatalogAction): __test__CatalogAction => ({
      ...action,
      alphabet: action.alphabet.map((s) =>
        s.kind === "value" ? s : { ...s, name: s.name.slice(s.name.lastIndexOf(".") + 1) }
      ),
    });
    const plan = { budget: 800, maxLength: 5, seed: 20261207, samples: 20, sampleMin: 6, sampleMax: 9 };
    const compare = (action: __test__CatalogAction, key: string): string[] =>
      grammar
        .compareCatalogAction(harness, bare(action), plan, environment.brainServices.app.localizer)
        .entries.map((entry) => `${key}${entry.slice(action.tile.tileId.length)}`);
    const twinTiles = new Map(grammar.catalogActions(bundleCatalog).map((action) => [action.tile.tileId, action]));
    twinArgTypes = grammar.anonymousArgTypeDisagreements([bundleCatalog, catalog], environment.brainServices);
    // The authored untyped action, and the same choice built in core with the
    // corpus's typeless value, each given a bare value of three types.
    const typeless = harness.mkCall(
      bag(
        optional(choice(param("anon.number", { anonymous: true }), param(`${corpus.prefix}value`, { anonymous: true })))
      )
    );
    const authored = bundleCatalog.get(mkActuatorTileId(`${TEST_PROJECT_NAMESPACE}:user.actuator.untyped`));
    assert.ok(authored && (authored.kind === "actuator" || authored.kind === "sensor"), "the untyped action compiles");
    const fillsOf = (call: __test__CatalogAction["tile"]): string[] =>
      ["number", "string", "Spot"].map((type) => {
        const outcome = harness.outcome(call, [grammar.valueSymbol(type)]);
        const slots = call.action.callDef.argSlots.toArray();
        const options = outcome.fills.map(([, slotId]) => {
          const slot = slots[slotId];
          return "argSpec" in slot && slot.argSpec.tileId.endsWith("anon.number") ? "number" : "untyped";
        });
        return `${type} -> ${options.join(",")} | ${outcome.diags.map((d) => d.code).join(",")}`;
      });
    untypedFills = { authored: fillsOf(authored as __test__CatalogAction["tile"]), typeless: fillsOf(typeless) };
    twinResults = new Map();
    for (const twin of TWINS) {
      const key = `${TEST_PROJECT_NAMESPACE}:user.${twin.kind}.${id(twin.key)}`;
      const tile = twinTiles.get(twin.kind === "sensor" ? mkSensorTileId(key) : mkActuatorTileId(key));
      assert.ok(tile, twin.key);
      twinResults.set(twin.key, {
        twin: compare(tile, twin.key),
        corpus: compare(corpusActions.get(twin.key)!, twin.key),
      });
    }
  });

  test("the parser and the reference agree on every twin as on the corpus action it copies", () => {
    for (const [key, { twin, corpus: original }] of twinResults) assert.deepEqual(twin, original, key);
    assert.deepEqual(
      [...twinResults.values()].flatMap((r) => r.twin),
      [],
      "no twin's spec has a feature that lets ordered matching stop short"
    );
  });

  test("the parser knows every anonymous argument of a twin by the type of its parameter tile", () => {
    // The converted tier of "Typed Bare Values" resolves an argument's type
    // from the name its tile id spells; type checking reads the parameter tile.
    assert.ok(twinArgTypes.checked > 0, "the twins hold anonymous arguments");
    assert.deepEqual(twinArgTypes.disagreements, []);
  });

  test("an untyped anonymous value is written as the type `any` and compiles to an argument whose tile id names `any`", () => {
    assert.ok(untyped);
    const choiceNode = grammar.children(grammar.children(untyped)[0])[0];
    const leaf = grammar.children(choiceNode)[1];
    assert.equal(leaf.type === "arg" ? leaf.tileId : "", mkParameterTileId("anon.any"));
  });

  test("an untyped value authored in a choice takes a bare value as the corpus's typeless value does", () => {
    // The parser reads an anonymous argument of the `any` type as naming no
    // type ("Typed Bare Values"), so after the number option it takes every
    // value but a number, as an argument whose tile id names no type does.
    assert.deepEqual(untypedFills.authored, untypedFills.typeless);
    assert.deepEqual(untypedFills.typeless, ["number -> number | ", "string -> untyped | ", "Spot -> untyped | "]);
  });

  /** The corpus spec of `key` with its words given the twin's own tile ids. */
  function twinSpec(key: string): BrainActionCallSpec {
    const own = (node: BrainActionCallSpec): BrainActionCallSpec => {
      switch (node.type) {
        case "arg": {
          if (node.anonymous) return node;
          const tileId = privateArgTileId(TEST_PROJECT_NAMESPACE, id(key), corpusWord(node.tileId));
          return {
            ...node,
            tileId: node.tileId.startsWith(mkModifierTileId("")) ? mkModifierTileId(tileId) : mkParameterTileId(tileId),
          };
        }
        case "seq":
        case "bag":
          return { ...node, items: node.items.map(own) };
        case "choice":
          return { ...node, options: node.options.map(own) };
        case "optional":
        case "repeat":
          return { ...node, item: own(node.item) };
        case "conditional":
          return conditional(node.condition, own(node.then), node.else ? own(node.else) : undefined);
      }
    };
    return own(corpusActions.get(key)!.spec);
  }

  test("every twin compiles with no diagnostic to the corpus action's spec", () => {
    const differ: string[] = [];
    for (const twin of TWINS) {
      const { spec, codes } = compiled.get(twin.key)!;
      if (codes.length > 0 || spec === undefined) differ.push(`${twin.key} | codes ${codes.join(",")}`);
      else if (!isDeepStrictEqual(plain(spec), plain(twinSpec(twin.key)))) {
        differ.push(`${twin.key} | ${grammar.printSpec(spec)} | ${grammar.printSpec(twinSpec(twin.key))}`);
      }
    }
    assert.deepEqual(differ, []);
  });

  test("every corpus action is a twin or listed as unwritable with the first part the surface cannot write", () => {
    const unwritable: Record<string, string> = {};
    for (const [key, action] of corpusActions) {
      const reason = firstUnwritable(action.spec);
      if (reason !== undefined) unwritable[key] = reason;
    }
    assert.deepEqual(unwritable, UNWRITABLE);
    for (const twin of TWINS) assert.equal(firstUnwritable(corpusActions.get(twin.key)!.spec), undefined, twin.key);
  });
});

/** The corpus actions the surface cannot write, each with the first part it cannot write. */
const UNWRITABLE: Readonly<Record<string, string>> = {
  banner: "a bag below the root",
  beep: "the argument option `unit`",
  burst: "a bag below the root",
  caption: "a bag below the root",
  chant: "a name on a arg",
  collect: "a repeat whose item is not a modifier",
  configure: "the argument option `default`",
  dash: "the argument option `derived`",
  finish: "a bag below the root",
  glide: "the argument option `derived`",
  place: "a bag below the root",
  play: "a bag below the root",
  plot: "the argument option `range`",
  recite: "a name on a seq",
  score: "a bag below the root",
  show: "a repeat whose item is not a modifier",
  sweep: "a bag below the root",
  "take-flag": "a name on a arg",
  "take-number": "a name on a arg",
  "take-text": "a name on a arg",
  title: "a bag below the root",
  travel: "a name on a arg",
  wait: "a name on a arg",
  write: "a name on a arg",
};
