/**
 * What a compile does to the brains a host has open: each holds the tiles as
 * their files declare them now, as after loading the project again. A brain is
 * compared with that by the program it links to. Each case drives a real host
 * over IndexedDB by the entry point for file changes from outside the app.
 */

import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createIdbProjectStore, ProjectManager } from "@wendoo/app-host";
import { AppEnvironmentHost, collectBrainErrorDiagnostics } from "@wendoo/bridge-app";
import { BrainDef, coreModule, type IBrainDef, List, mkSensorTileId } from "@wendoo/core/app";
import type { IBrainTileDef } from "@wendoo/core/brain";
import { linkedBrainProgramToJson, mkModifierTileId, mkParameterTileId } from "@wendoo/core/runtime";
import { declarationMount, isCompilerControlledPath, type Mount } from "@wendoo/ts-compiler";

const MOUNTS: readonly Mount[] = [
  declarationMount([
    {
      path: "wendoo.core.d.ts",
      content: readFileSync(new URL("../../core/lib/wendoo.core.d.ts", import.meta.url), "utf8"),
    },
  ]),
];

const READER = "openbrain0000001";
const OTHER = "openbrain0000002";

/** A sensor of the id `id`, declared with `config` beside its name. */
function sensorSource(id: string, config: string, body = "return 1;"): string {
  return `import { modifier, optional, param, Sensor, type Context } from "wendoo";

export default Sensor({
  id: "${id}",
  name: "sensor ${id}",
  ${config}
  onExecute(ctx: Context): number | undefined {
    ${body}
  },
});
`;
}

const ONE_WORD = 'args: [optional(modifier("aa", { label: "aa" }))],';
const TWO_WORDS = 'args: [optional(modifier("bb", { label: "bb" })), optional(modifier("aa", { label: "aa" }))],';

/** A conversion of a number to a buffer, for which the core has none. */
const CONVERSION_SOURCE = `import { BufferType, Conversion, NumberType } from "wendoo";

export default Conversion({
  id: "openbrain0000003",
  from: NumberType,
  to: BufferType,
  cost: 1,
  convert(value: number): Buffer {
    return Buffer.from([value]);
  },
});
`;

/** A library that brings the conversion alone. */
const CONVERSION_LIBRARY = "wendoo-lang/lib-bytes";

let storeCounter = 0;
let host: AppEnvironmentHost;
let etags = 0;

function write(path: string, content: string): void {
  host.applyExternalProjectFileChange({ action: "write", path, content, newEtag: `e${++etags}` });
}

function sensorTileId(id: string): string {
  return mkSensorTileId(`${host.activeProjectManifest!.id}:user.sensor.${id}`);
}

function registered(tileId: string): IBrainTileDef {
  const tile = host.env
    .tileCatalogs()
    .map((catalog) => catalog.get(tileId))
    .find((found) => found !== undefined);
  assert.ok(tile, `${tileId} is registered`);
  return tile;
}

/** Store, under `key`, a brain whose first rule holds the tiles of `tileIds` on its WHEN side. */
async function saveBrain(key: string, tileIds: readonly string[]): Promise<IBrainDef> {
  const brain = BrainDef.emptyBrainDef(host.env.brainServices, key);
  brain.resolvePlacedTiles(List.from(host.env.tileCatalogs()));
  for (const tileId of tileIds) whenOf(brain).appendTile(registered(tileId));
  await host.saveBrainForKey(key, brain);
  return host.getCachedBrain(key)!;
}

const whenOf = (brain: IBrainDef) => brain.pages().get(0).children().get(0).when();
const tilesOf = (brain: IBrainDef) => whenOf(brain).tiles().toArray();

function programOf(brain: IBrainDef): string {
  const { program } = host.env.linkBrain(brain);
  assert.ok(program);
  return JSON.stringify(linkedBrainProgramToJson(program));
}

/** `brain` as loading the project again would give it. */
function reloaded(brain: IBrainDef): IBrainDef {
  const stored = JSON.parse(JSON.stringify(host.serializeBrainForStorage(brain)));
  return host.env.deserializeBrainJsonFromPlain(stored, host.activeProjectManifest!.id);
}

/** Count how often the first rule of `brain` is marked for a check or checked from here on. */
function countChecks(brain: IBrainDef): () => number {
  let checks = 0;
  whenOf(brain)
    .events()
    .on("tileSet_dirtyChanged", () => {
      checks++;
    });
  return () => checks;
}

beforeEach(async () => {
  const manager = new ProjectManager(await createIdbProjectStore(`open-brain-tiles-${storeCounter++}`), {
    filesystemOptions: { shouldExclude: (path) => isCompilerControlledPath(path, MOUNTS) },
  });
  host = new AppEnvironmentHost({
    projectManager: manager,
    modules: [coreModule()],
    mounts: MOUNTS,
    embeddedExtensions: [
      { canonicalOrigin: CONVERSION_LIBRARY, files: [{ path: "index.ts", content: CONVERSION_SOURCE }] },
    ],
  });
  await host.initialize("Project");
});

afterEach(() => host.dispose());

describe("an open brain after a compile", () => {
  /** The tile id of the word `word` of the sensor `id`. */
  const wordTileId = (id: string, word: string) =>
    mkModifierTileId(`${host.activeProjectManifest!.id}:user.${id}.${word}`);

  it("passes a placed word to its own slot after another was declared before it", async () => {
    write("reader.ts", sensorSource(READER, ONE_WORD));
    const brain = await saveBrain("robot", [sensorTileId(READER), wordTileId(READER, "aa")]);
    const before = programOf(brain);

    write("reader.ts", sensorSource(READER, TWO_WORDS));

    assert.equal(host.getCachedBrain("robot"), brain, "whoever holds the brain holds the current one");
    assert.notEqual(programOf(brain), before);
    assert.equal(programOf(brain), programOf(reloaded(brain)));
  });

  it("gates on presence once its sensor declares that", async () => {
    write("reader.ts", sensorSource(READER, ""));
    const brain = await saveBrain("robot", [sensorTileId(READER)]);
    const before = programOf(brain);

    write("reader.ts", sensorSource(READER, "presenceGated: true,"));

    assert.notEqual(programOf(brain), before);
    assert.equal(programOf(brain), programOf(reloaded(brain)));
  });

  it("shows a tile whose file was deleted as missing, with its problem, and as itself when the file is back", async () => {
    write("reader.ts", sensorSource(READER, ""));
    const brain = await saveBrain("robot", [sensorTileId(READER)]);
    assert.equal(collectBrainErrorDiagnostics(brain).length, 0);

    host.applyExternalProjectFileChange({ action: "delete", path: "reader.ts" });
    assert.deepEqual(
      tilesOf(brain).map(({ kind, tileId }) => [kind, tileId]),
      [["missing", sensorTileId(READER)]]
    );
    assert.notEqual(collectBrainErrorDiagnostics(brain).length, 0);
    assert.equal(programOf(brain), programOf(reloaded(brain)));

    write("reader.ts", sensorSource(READER, ""));
    assert.equal(tilesOf(brain)[0], registered(sensorTileId(READER)));
    assert.equal(collectBrainErrorDiagnostics(brain).length, 0);
  });

  it("holds the tile of a file made after the project was loaded without any", async () => {
    write("reader.ts", sensorSource(READER, ""));
    const stored = JSON.parse(
      JSON.stringify(host.serializeBrainForStorage(await saveBrain("robot", [sensorTileId(READER)])))
    );
    host.applyExternalProjectFileChange({ action: "delete", path: "reader.ts" });
    const loaded = host.env.deserializeBrainJsonFromPlain(stored, host.activeProjectManifest!.id);
    await host.saveBrainForKey("robot", loaded);

    write("reader.ts", sensorSource(READER, ""));

    assert.equal(tilesOf(loaded)[0], registered(sensorTileId(READER)));
    assert.equal(collectBrainErrorDiagnostics(loaded).length, 0);
  });

  it("is current in every brain that uses the tile, and one that does not is left alone", async () => {
    write("reader.ts", sensorSource(READER, ""));
    write("other.ts", sensorSource(OTHER, ""));
    const first = await saveBrain("first", [sensorTileId(READER)]);
    const second = await saveBrain("second", [sensorTileId(READER)]);
    const bystander = await saveBrain("bystander", [sensorTileId(OTHER)]);
    const bystanderTiles = tilesOf(bystander);
    const checksOfBystander = countChecks(bystander);

    write("reader.ts", sensorSource(READER, "presenceGated: true,"));

    for (const brain of [first, second]) assert.equal(tilesOf(brain)[0], registered(sensorTileId(READER)));
    assert.equal(tilesOf(bystander)[0], bystanderTiles[0]);
    assert.equal(checksOfBystander(), 0);
  });

  it("is left alone where the body of its tile changed and the declaration did not", async () => {
    write("reader.ts", sensorSource(READER, ONE_WORD));
    const brain = await saveBrain("robot", [sensorTileId(READER), wordTileId(READER, "aa")]);
    const [tile, word] = tilesOf(brain);
    const checks = countChecks(brain);

    write("reader.ts", sensorSource(READER, ONE_WORD, "return 2;"));

    assert.equal(tilesOf(brain)[0], tile);
    assert.equal(tilesOf(brain)[1], word);
    assert.equal(registered(sensorTileId(READER)), tile, "a tile placed from now on is the same object");
    assert.equal(checks(), 0);
  });

  it("is current, its problems too, when the host's listeners hear of the compile", async () => {
    write("reader.ts", sensorSource(READER, ""));
    const brain = await saveBrain("robot", [sensorTileId(READER)]);
    const heard: [string, number][] = [];
    const hear = () => heard.push([tilesOf(brain)[0]!.kind, collectBrainErrorDiagnostics(brain).length]);
    host.subscribeToDocRevision(hear);
    host.subscribeToCompileDiagnostics(hear);
    host.subscribeToBrainDiagnostics(hear);

    host.applyExternalProjectFileChange({ action: "delete", path: "reader.ts" });

    assert.ok(heard.length >= 2);
    for (const [kind, problems] of heard) {
      assert.equal(kind, "missing");
      assert.notEqual(problems, 0);
    }
  });
});

it("a brain that relies on a library's conversion has its problems checked anew as that is installed and removed", async () => {
  write("reader.ts", sensorSource(READER, 'args: [param("data", { type: "buffer" })],'));
  const data = mkParameterTileId(`${host.activeProjectManifest!.id}:user.${READER}.data`);
  await saveBrain("robot", [sensorTileId(READER), data, mkSensorTileId("random")]);
  const problems = () => collectBrainErrorDiagnostics(host.getCachedBrain("robot")!).length;
  assert.notEqual(problems(), 0, "a number is no buffer");

  await host.updateProjectExtensions({ [CONVERSION_LIBRARY]: `embedded:${CONVERSION_LIBRARY}` });
  assert.equal(problems(), 0);

  await host.updateProjectExtensions({});
  assert.notEqual(problems(), 0);
});
