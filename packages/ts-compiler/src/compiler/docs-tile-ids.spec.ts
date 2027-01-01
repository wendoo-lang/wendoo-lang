/**
 * The tile ids in a library's docs pages. A page names the library's own tiles
 * under the coordinate the library is published as. Installed, the library
 * compiles under that coordinate; open as the project, it compiles under a
 * private namespace, and its ids in the docs follow.
 *
 * The pages below write `{own}` where a page names one of the library's own
 * tiles or types. The author writes the published coordinate there, and the
 * compiled docs hold the namespace the library compiled under. Every other
 * mention of the coordinate is written out, and stays.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type CompiledActionBundle, coreModule, createWendooEnvironment } from "@wendoo/core";
import { mkActionTileId } from "@wendoo/core/runtime";
import { createWorkspaceCompiler } from "../workspace-compiler.js";
import { buildAmbientDeclarations } from "./ambient.js";
import { renamespaceDocsTileIds } from "./docs-tile-ids.js";
import { declarationMount } from "./mounts.js";

const PUBLISHED = "acme/lib-pad";
const PRIVATE = "4f0c-private-id";
const OTHER = "acme/lib-other";

const inNamespace = (page: string, namespace: string): string => page.replaceAll("{own}", () => namespace);

const BUTTON_ID = "padButton0000001";

/** The ids of the tiles the library declares, one of each form that carries the namespace. */
const OWN_TILE_IDS = {
  sensor: `tile.sensor->{own}:user.sensor.${BUTTON_ID}`,
  actuator: "tile.actuator->{own}:user.actuator.padLight00000001",
  shaper: "tile.shaper->{own}:user.shaper.padFlip000000001",
  modifier: `tile.modifier->{own}:user.${BUTTON_ID}.firmly`,
  parameter: `tile.parameter->{own}:user.${BUTTON_ID}.within`,
  anonymousParameter: "tile.parameter->anon.{own}:/index.ts::Position",
  output: "tile.out->number:<number>.{own}:force",
  structOutput: "tile.out->struct:<{own}:/index.ts::Position>.{own}:spot",
  accessor: "tile.accessor->struct:<{own}:/index.ts::Position>->x",
  variableFactory: "tile.var.factory->struct:<{own}:/index.ts::Position>",
};

const DEPENDENCY_TILE_ID = `tile.sensor->${OTHER}:user.sensor.otherProbe000001`;

const REFERENCES_PAGE = Object.values(OWN_TILE_IDS)
  .map((tileId) => `- \`tile:${tileId}\``)
  .join("\n");

const FENCE_PAGE = `\`\`\`brain
{
  "ruleJsons": [
    { "version": 1, "comment": "${PUBLISHED}:user.sensor.x", "when": ["${OWN_TILE_IDS.sensor}", "${OWN_TILE_IDS.modifier}"],
      "do": ["${OWN_TILE_IDS.actuator}", "tile.var->spot1", "${OWN_TILE_IDS.accessor}"],
      "children": [{ "when": ["${DEPENDENCY_TILE_ID}"], "do": [] }] }
  ],
  "catalog": [
    { "version": 1, "kind": "variable", "tileId": "tile.var->spot1", "varName": "${PUBLISHED}:spot",
      "varType": "struct:<{own}:/index.ts::Position>", "uniqueId": "spot1" }
  ]
}
\`\`\``;

const BUTTON_PAGE = `\`tile:\${tileId}\`

# Button

Part of ${PUBLISHED}: see ${PUBLISHED}:user.sensor.${BUTTON_ID}.

${FENCE_PAGE}

## See Also

${REFERENCES_PAGE}
- \`tile:${DEPENDENCY_TILE_ID}\`

\`\`\`assistant
\`tile:tile.sensor->${PUBLISHED}:user.sensor.${BUTTON_ID}\`
\`\`\`
`;

const OUTPUT_DOCS = `How hard \`tile:${OWN_TILE_IDS.sensor}\` is pressed.`;

const LIBRARY_FILES: Readonly<Record<string, string>> = {
  "index.ts": `import { NumberType, StructType } from "wendoo";

export const Position = StructType({
  name: "position",
  fields: { x: NumberType, y: NumberType },
  accessors: true,
  variables: true,
});
`,
  "button.ts": `import { modifier, NumberType, optional, param, Sensor, type Context } from "wendoo";
import { Position } from "./index";

export default Sensor({
  id: "${BUTTON_ID}",
  name: "button",
  docs: "./button.md",
  args: [
    optional(modifier("firmly", { label: "firmly" })),
    optional(param("within", { type: NumberType })),
    optional(param("near", { type: Position, anonymous: true })),
  ],
  outputs: [
    { name: "force", type: NumberType, docs: ${JSON.stringify(inNamespace(OUTPUT_DOCS, PUBLISHED))} },
    { name: "spot", type: Position },
  ],
  onExecute(ctx: Context): boolean {
    return true;
  },
});
`,
  "light.ts": `import { Actuator, type Context } from "wendoo";

export default Actuator({ id: "padLight00000001", name: "light", onExecute(ctx: Context): void {} });
`,
  "flip.ts": `import { Shaper } from "wendoo";

export default Shaper({ id: "padFlip000000001", name: "flip", onSignal(ctx, signal) { return !signal; } });
`,
  "button.md": inNamespace(BUTTON_PAGE, PUBLISHED),
};

/** The bundle of the library open as the project, published under what `publishedNamespace` gives. */
function compileAsProject(publishedNamespace?: () => string | undefined): CompiledActionBundle {
  return compile(PRIVATE, LIBRARY_FILES, undefined, publishedNamespace);
}

function compile(
  projectNamespace: string,
  projectFiles: Readonly<Record<string, string>>,
  library?: string,
  publishedNamespace?: () => string | undefined
): CompiledActionBundle {
  const environment = createWendooEnvironment({ modules: [coreModule()] });
  const compiler = createWorkspaceCompiler({
    projectNamespace,
    publishedNamespace,
    environment,
    mounts: [
      declarationMount([
        { path: "wendoo.core.d.ts", content: buildAmbientDeclarations(environment.brainServices.runtime.types) },
      ]),
    ],
    ...(library === undefined
      ? {}
      : {
          dependencies: [{ coordinate: library }],
          dependencyMounts: [
            {
              namespace: library,
              files: new Map(Object.entries(LIBRARY_FILES).map(([path, content]) => [`/${path}`, content])),
            },
          ],
        }),
  });
  compiler.replaceWorkspace(
    new Map(
      Object.entries(projectFiles).map(([path, content]) => [
        path,
        { kind: "file", content, etag: path, isReadonly: false },
      ])
    )
  );
  const { files, bundle } = compiler.compile();
  assert.deepEqual([...files.values()].flat(), []);
  assert.ok(bundle);
  return bundle;
}

function docsOf(bundle: CompiledActionBundle, tileId: string): string | undefined {
  return bundle.tiles.find((tile) => tile.tileId === tileId)?.metadata?.docsMarkdown;
}

/** The page of the library's button, as the library compiled under `namespace` shows it. */
function buttonPage(namespace: string): string {
  const own = mkActionTileId("sensor", `${namespace}:user.sensor.${BUTTON_ID}`);
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the docs placeholder, not a template expression
  return inNamespace(BUTTON_PAGE, namespace).replace("${tileId}", own);
}

/** Assert that the library compiled under `namespace` names, in its docs, tiles that `bundle` holds. */
function assertDocsNameOwnTiles(bundle: CompiledActionBundle, namespace: string): void {
  const registered = new Set(bundle.tiles.map((tile) => tile.tileId));
  for (const [form, tileId] of Object.entries(OWN_TILE_IDS)) {
    assert.ok(registered.has(inNamespace(tileId, namespace)), `the library declares the ${form} under ${namespace}`);
  }
  assert.equal(docsOf(bundle, inNamespace(OWN_TILE_IDS.sensor, namespace)), buttonPage(namespace));
  assert.equal(
    docsOf(bundle, inNamespace(OWN_TILE_IDS.output, namespace)),
    inNamespace(OUTPUT_DOCS, namespace),
    "an output's docs name the library's tiles too"
  );
}

describe("a library's docs name its own tiles", () => {
  test("open as the project, under the project's private namespace", () => {
    assertDocsNameOwnTiles(
      compileAsProject(() => PUBLISHED),
      PRIVATE
    );
  });

  test("installed, under the published coordinate", () => {
    // The project's own published namespace has no effect on the libraries it installs.
    const bundle = compile(PRIVATE, {}, PUBLISHED, () => OTHER);
    assertDocsNameOwnTiles(bundle, PUBLISHED);
  });

  test("a project published under nothing keeps the ids its docs are written with", () => {
    const sensor = inNamespace(OWN_TILE_IDS.sensor, PRIVATE);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the docs placeholder, not a template expression
    const expected = inNamespace(BUTTON_PAGE, PUBLISHED).replace("${tileId}", sensor);
    assert.equal(docsOf(compileAsProject(), sensor), expected);
    assert.equal(
      docsOf(
        compileAsProject(() => undefined),
        sensor
      ),
      expected
    );
  });
});

/** Check `page` with its `{own}` ids under the published coordinate, turned into ids under `to`. */
function assertRenamespaced(page: string, from = PUBLISHED, to = PRIVATE): void {
  assert.equal(renamespaceDocsTileIds(inNamespace(page, from), from, to), inNamespace(page, to));
}

const REFERENCE = "`tile:tile.sensor->{own}:user.sensor.a`";
const WRITTEN_OUT = `tile:tile.sensor->${PUBLISHED}:user.sensor.a`;
const FENCE_BODY = '{ "tile": "tile.sensor->{own}:user.sensor.a" }';

describe("which ids are the library's own", () => {
  const unchanged: Readonly<Record<string, string>> = {
    "a longer coordinate with the same start": `\`tile:tile.sensor->${PUBLISHED}-extra:user.sensor.a\``,
    "a longer coordinate with the same end": `\`tile:tile.sensor->x-${PUBLISHED}:user.sensor.a\``,
    "another library": `\`tile:${DEPENDENCY_TILE_ID}\``,
    "another case": "`tile:tile.sensor->Acme/lib-pad:user.sensor.a`",
    "a literal's label": `\`tile:tile.literal->string:<string>->${PUBLISHED}:a\``,
    "a literal's label that reads as a type id": `\`tile:tile.literal->string:<string>-><${PUBLISHED}:a>\``,
    "a core tile": "`tile:tile.op->add`",
  };
  for (const [name, page] of Object.entries(unchanged)) {
    test(`${name} is not`, () => assertRenamespaced(page));
  }

  test("types nested in a type id are", () => {
    assertRenamespaced("`tile:tile.var.factory->list:<List<struct:<{own}:/a.ts::P>>>`");
    assertRenamespaced("`tile:tile.var.factory->map:<Map<string:<string>,struct:<{own}:/a.ts::P>>>`");
    assertRenamespaced("`tile:tile.parameter->anon.struct:<{own}:/a.ts::P>,struct:<{own}:/a.ts::Q>`");
    assertRenamespaced("`tile:tile.accessor->struct:<{own}:/a.ts::P?>->x`");
  });

  test("the namespaces are plain text, whatever characters they hold", () => {
    assertRenamespaced(REFERENCE, "acme/lib.pad", "$&$1");
    assertRenamespaced("`tile:tile.sensor->acme/libxpad:user.sensor.a`", "acme/lib.pad", PRIVATE);
  });
});

describe("where a page holds tile ids", () => {
  const pages: Readonly<Record<string, string>> = {
    "code spans of a heading, a paragraph and a table": `# ${REFERENCE}\n\nSee ${REFERENCE},\nand ${REFERENCE}.\n\n| a | b |\n|---|---|\n| stray \` | c |\n| ${REFERENCE} | ${REFERENCE} |`,
    "a code span of two backticks": "``tile:tile.sensor->{own}:user.sensor.a``",
    "a code span padded with blanks": "` tile:tile.sensor->{own}:user.sensor.a `",
    "other code spans": `\`${PUBLISHED}:a\` and \`see ${WRITTEN_OUT}\` and \`\`a \`${WRITTEN_OUT}\` b\`\``,
    "escaped backticks": `\\\`${WRITTEN_OUT}\\\` ${REFERENCE}`,
    "a brain fence with tokens in its info string": `\`\`\`brain noframe when\n${FENCE_BODY}\n\`\`\`\n${REFERENCE}`,
    "a brain fence of tildes": `~~~ brain\n${FENCE_BODY}\n~~~`,
    "a brain fence that runs to the end": `\`\`\`brain\n${FENCE_BODY}`,
    "a brain fence in a list item": `1. one\n\n   \`\`\`brain\n   ${FENCE_BODY}\n   \`\`\`\n\n2. ${REFERENCE}`,
    "a brain fence in a nested list item": `- one\n  - two\n\n    \`\`\`brain\n    ${FENCE_BODY}\n    \`\`\``,
    "a brain fence in a block quote": `> \`\`\`brain\n> [\n> { "when": ["tile.sensor->{own}:user.sensor.a"] }\n> ]\n> \`\`\`\n> ${REFERENCE}`,
    "a brain fence that ends with its block quote": `> \`\`\`brain\n> ${FENCE_BODY}\n\n${REFERENCE}`,
    "lines that end in CRLF": `\`\`\`brain\r\n${FENCE_BODY}\r\n\`\`\`\r\n\r\n${REFERENCE}\r\n`,
    "a fence of another language": `\`\`\`json\n${WRITTEN_OUT}\n\`${WRITTEN_OUT}\`\n\`\`\`\n${REFERENCE}`,
    "a fence of no language": `\`\`\`\n\`${WRITTEN_OUT}\`\n\`\`\`\n${REFERENCE}`,
    "a longer fence that shows a brain fence": `\`\`\`\`md\n\`\`\`brain\n${inNamespace(FENCE_BODY, PUBLISHED)}\n\`\`\`\n\`\`\`\`\n${REFERENCE}`,
    "a tilde fence that shows a brain fence": `~~~\n\`\`\`brain\n${inNamespace(FENCE_BODY, PUBLISHED)}\n\`\`\`\n~~~\n${REFERENCE}`,
    "indented code": `Code:\n\n    \`${WRITTEN_OUT}\`\n\n${REFERENCE}`,
    "a paragraph's indented second line": `See\n    ${REFERENCE}`,
  };
  for (const [name, page] of Object.entries(pages)) {
    test(name, () => assertRenamespaced(page));
  }
});

describe("the ids of a brain fence", () => {
  const fence = (body: string): string => `\`\`\`brain\n${body}\n\`\`\``;
  const bodies: Readonly<Record<string, string>> = {
    "one tile under the key tileId": `{"tileId" :"tile.sensor->{own}:user.sensor.a"}`,
    "several tiles": `{ "tiles": [ "tile.sensor->{own}:user.sensor.a", "tile.sensor->{own}:user.sensor.b" ] }`,
    "a list of rules, with a catalog and children": `[{ "catalog": [{ "kind": "missing", "tileId": "tile.sensor->{own}:user.sensor.a", "label": "tile.sensor->${PUBLISHED}:user.sensor.a" }], "children": [{ "do": ["tile.sensor->{own}:user.sensor.a"] }] }]`,
    "a literal of a library type": `{ "tiles": [], "catalog": [{ "kind": "literal", "tileId": "tile.literal->struct:<{own}:/a.ts::P>->${PUBLISHED}:a", "valueType": "struct:<{own}:/a.ts::P>", "value": { "tile": "tile.sensor->${PUBLISHED}:user.sensor.a" }, "valueLabel": "${PUBLISHED}:a" }] }`,
    "a comment that is a tile id": `[{ "comment": "tile.sensor->${PUBLISHED}:user.sensor.a", "when": [] }]`,
    "text that is not JSON": `{ "tile": "tile.sensor->${PUBLISHED}:user.sensor.a", }`,
  };
  for (const [name, body] of Object.entries(bodies)) {
    test(name, () => assertRenamespaced(fence(body)));
  }

  test("an id written with JSON escapes is the id it stands for", () => {
    const body = (id: string): string => fence(`{ "tile": "${id}" }`);
    assert.equal(
      renamespaceDocsTileIds(body("tile.sensor-\\u003eacme\\/lib-pad:user.sensor.a"), PUBLISHED, PRIVATE),
      body(`tile.sensor->${PRIVATE}:user.sensor.a`)
    );
  });
});
