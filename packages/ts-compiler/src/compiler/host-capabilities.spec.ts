/**
 * The capability bits a compiled user tile has from the host functions its
 * code can reach.
 *
 * The host adds four functions to `Context`, one capability bit each but for
 * the last: `readSync` (`sync`), `readAsync` (asynchronous, `async`),
 * `readOther` (`other`) and `plain` (none). `bitsOf` gives the names of the
 * bits a tile has. Reach is what counts: a program carries every function of
 * the modules its file imports, also those it never calls, and these add
 * nothing.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { List } from "@wendoo/core";
import {
  APP_CAPABILITY_BIT_OFFSET,
  type AsyncHandle,
  BitSet,
  brainHasCapability,
  ContextTypeIds,
  CoreCapabilityBits,
  CoreTypeIds,
  coreModule,
  createWendooEnvironment,
  type ExecutionContext,
  type IBrainTileDef,
  mkCallDef,
  mkNumberValue,
  type ReadonlyList,
  type Value,
  type WendooEnvironment,
} from "@wendoo/core/app";
import { BrainDef } from "@wendoo/core/brain/model";
import { mkActionTileId, type TileActionKind } from "@wendoo/core/runtime";
import { buildCompiledActionBundle } from "../runtime/action-bundle.js";
import { TEST_PROJECT_NAMESPACE } from "../testing/index.js";
import { type ProjectCompileResult, UserTileProject } from "./project.js";
import { userActionKey } from "./symbol-keys.js";

const BITS = {
  sync: APP_CAPABILITY_BIT_OFFSET + 0,
  async: APP_CAPABILITY_BIT_OFFSET + 1,
  other: APP_CAPABILITY_BIT_OFFSET + 2,
} as const;

type BitName = keyof typeof BITS;

function createEnvironment(): WendooEnvironment {
  return createWendooEnvironment({
    modules: [
      coreModule(),
      {
        id: "readers",
        install(api) {
          const returnTypeId = CoreTypeIds.Number;
          const callDef = mkCallDef({ type: "bag", items: [] });
          const functions: readonly { name: string; isAsync: boolean; bit?: BitName }[] = [
            { name: "readSync", isAsync: false, bit: "sync" },
            { name: "readAsync", isAsync: true, bit: "async" },
            { name: "readOther", isAsync: false, bit: "other" },
            { name: "plain", isAsync: false },
          ];
          api.brainServices.runtime.types.addStructMethods(
            ContextTypeIds.Context,
            List.from(functions.map(({ name, isAsync }) => ({ name, params: List.empty(), returnTypeId, isAsync })))
          );
          for (const [index, { name, isAsync, bit }] of functions.entries()) {
            api.registerFunction({
              id: 6301 + index,
              name: `Context.${name}`,
              isAsync,
              fn: {
                exec: (_ctx: ExecutionContext, _args: ReadonlyList<Value>, handle?: AsyncHandle) => {
                  handle?.resolve(mkNumberValue(0));
                  return mkNumberValue(0);
                },
              },
              callDef,
              capabilities: bit && new BitSet().set(BITS[bit]),
            });
          }
        },
      },
    ],
  });
}

/** A project of `environment`, whose action bundle each `compile` applies. */
function openProject(environment = createEnvironment()) {
  const services = environment.brainServices;
  const project = new UserTileProject({ projectNamespace: TEST_PROJECT_NAMESPACE, services });
  return {
    environment,
    compile(files: Readonly<Record<string, string>>): ProjectCompileResult {
      project.setFiles(new Map(Object.entries(files)));
      const result = project.compileAll();
      const bundle = buildCompiledActionBundle(result, { services });
      assert.ok(bundle);
      environment.replaceActionBundle(bundle);
      return result;
    },
    tile(kind: TileActionKind = "sensor"): IBrainTileDef {
      const tileId = mkActionTileId(kind, userActionKey(TEST_PROJECT_NAMESPACE, kind, "tile"));
      const tile = environment
        .tileCatalogs()
        .find((catalog) => catalog.has(tileId))
        ?.get(tileId);
      assert.ok(tile, `tile ${tileId}`);
      return tile;
    },
  };
}

function bitsOf(tile: IBrainTileDef): BitName[] {
  return (Object.keys(BITS) as BitName[]).filter((name) => tile.capabilities().get(BITS[name]) !== 0);
}

/** The file of a sensor whose `onExecute` has `body`; `rest` stands above the declaration, `members` in it. */
function sensor(body: string, { rest = "", members = "" } = {}): string {
  return `
import { Sensor, type Context } from "wendoo";
${rest}
export default Sensor({
  id: "tile",
  name: "tile",
  ${members}
  onExecute(ctx: Context): number {
    ${body}
  },
});
`;
}

const HELPERS = `
import { System, type Context } from "wendoo";
export function readsSync(ctx: Context): number { return ctx.readSync(); }
export function readsOther(ctx: Context): number { return ctx.readOther(); }
export function plain(ctx: Context): number { return ctx.plain(); }
export function callsBack(ctx: Context, read: (ctx: Context) => number): number { return read(ctx); }
export class Reader {
  constructor(private readonly ctx: Context) {}
  read(): number { return this.ctx.readSync(); }
}
export const Watch = System({
  name: "Watch",
  state: { seen: 0 },
  think(ctx: Context): void { this.seen = ctx.readOther(); },
});
`;

/** Files that hold a reader beside what the programs of `UNUSED_CASES` call. */
const METHODS = `
import { type Context } from "wendoo";
export class Quiet { value(ctx: Context): number { return ctx.plain(); } }
export class Loud { value(ctx: Context): number { return ctx.readSync(); } }
`;
const VARIABLES = `
import { type Context } from "wendoo";
export const unused = (ctx: Context): number => ctx.readOther();
export const plain = (ctx: Context): number => ctx.plain();
`;

const imports = (names: string) => ({ rest: `import { ${names} } from "./helpers";` });

interface Case {
  readonly name: string;
  readonly source: string;
  readonly bits: readonly BitName[];
}

/** Each program, and the bits of the functions it calls. */
const CASES: readonly Case[] = [
  { name: "a call in the entry", source: sensor("return ctx.readSync();"), bits: ["sync"] },
  { name: "a call of a function without bits", source: sensor("return ctx.plain();"), bits: [] },
  {
    name: "a detached asynchronous call",
    source: sensor("ctx.readAsync(); return 1;"),
    bits: ["async"],
  },
  {
    name: "an awaited asynchronous call",
    source: sensor("return await ctx.readAsync();").replace(
      "onExecute(ctx: Context): number",
      "async onExecute(ctx: Context): Promise<number>"
    ),
    bits: ["async"],
  },
  {
    name: "calls of two functions",
    source: sensor("return ctx.readSync() + ctx.readOther();"),
    bits: ["sync", "other"],
  },
  {
    name: "a helper of another file, beside one it does not call",
    source: sensor("return readsSync(ctx);", imports("readsSync, readsOther")),
    bits: ["sync"],
  },
  {
    name: "an imported file whose readers it does not call",
    source: sensor("return plain(ctx);", imports("plain")),
    bits: [],
  },
  {
    name: "a method of a class",
    source: sensor("return new Reader(ctx).read();", imports("Reader")),
    bits: ["sync"],
  },
  {
    name: "a function given as a value",
    source: sensor("return callsBack(ctx, readsOther);", imports("callsBack, readsOther")),
    bits: ["other"],
  },
  {
    name: "a closure",
    source: sensor("const read = () => ctx.readSync(); return read();"),
    bits: ["sync"],
  },
  {
    name: "a page hook of each kind",
    source: sensor("return 1;", {
      members:
        "onPageEntered(ctx: Context): void { ctx.readSync(); }, onPageExited(ctx: Context): void { ctx.readOther(); },",
    }),
    bits: ["sync", "other"],
  },
  {
    name: "the think of a System whose state it reads",
    source: sensor("return Watch.seen;", imports("Watch")),
    bits: ["other"],
  },
];

/** Programs that call `plain` alone, and the bits their tile has all the same. */
const UNUSED_CASES: readonly Case[] = [
  {
    name: "a method of the name it calls, in a class it does not use",
    source: sensor("const quiet = new Quiet(); return quiet.value(ctx);", {
      rest: `import { Quiet } from "./methods";`,
    }),
    bits: ["sync"],
  },
  {
    name: "a function it does not call, held in a variable of an imported file",
    source: sensor("return plain(ctx);", { rest: `import { plain } from "./variables";` }),
    bits: ["other"],
  },
];

function testCase({ name, source, bits }: Case): void {
  test(`from ${name}`, () => {
    const { compile, tile } = openProject();
    const result = compile({
      "helpers.ts": HELPERS,
      "methods.ts": METHODS,
      "variables.ts": VARIABLES,
      "tile.ts": source,
    });

    assert.equal(result.tsErrors.size, 0, JSON.stringify([...result.tsErrors]));
    assert.ok(result.results.get("tile.ts")?.program, JSON.stringify(result.results.get("tile.ts")?.diagnostics));
    assert.deepEqual(bitsOf(tile()), bits);
    assert.notEqual(tile().capabilities().get(CoreCapabilityBits.UserTile), 0);
  });
}

describe("the capabilities of a compiled user tile", () => {
  for (const each of CASES) testCase(each);

  for (const [kind, source] of [
    [
      "actuator",
      `import { Actuator, type Context } from "wendoo";
export default Actuator({ id: "tile", name: "tile", onExecute(ctx: Context): void { ctx.readSync(); } });`,
    ],
    [
      "shaper",
      `import { Shaper } from "wendoo";
export default Shaper({ id: "tile", name: "tile", onSignal(ctx, signal) { return signal && ctx.readSync() > 0; } });`,
    ],
  ] as const) {
    test(`are those of its code on ${kind === "actuator" ? "an actuator" : "a shaper"} too`, () => {
      const { compile, tile } = openProject();
      compile({ "tile.ts": source });

      assert.deepEqual(bitsOf(tile(kind)), ["sync"]);
    });
  }

  test("follow the code of the last compile, and not what was compiled before", () => {
    const { compile, tile } = openProject();
    for (const [body, bits] of [
      ["return ctx.readSync();", ["sync"]],
      ["return ctx.readOther();", ["other"]],
      ["return ctx.plain();", []],
    ] as const) {
      compile({ "tile.ts": sensor(body) });
      assert.deepEqual(bitsOf(tile()), bits);
    }
  });

  test("are none for a tile that never compiled, and stay those of the last program while a later edit fails", () => {
    const { compile, tile } = openProject();
    const broken = sensor("const text: string = 1; return ctx.readSync();");

    assert.ok(compile({ "tile.ts": broken }).results.get("tile.ts")?.definition);
    assert.deepEqual(bitsOf(tile()), []);
    assert.notEqual(tile().capabilities().get(CoreCapabilityBits.UserTile), 0);

    compile({ "tile.ts": sensor("return ctx.readOther();") });
    compile({ "tile.ts": broken });
    assert.deepEqual(bitsOf(tile()), ["other"]);
  });

  test("reach a brain that holds the tile of an earlier compile as its tiles are resolved again", () => {
    const { environment, compile, tile } = openProject();
    compile({ "tile.ts": sensor("return ctx.plain();") });
    const brainDef = BrainDef.emptyBrainDef(environment.brainServices, "Brain");
    brainDef.pages().get(0).children().get(0).when().appendTile(tile());

    compile({ "tile.ts": sensor("return ctx.readSync();") });
    brainDef.resolvePlacedTiles(List.from(environment.tileCatalogs()));

    assert.equal(brainHasCapability(brainDef, BITS.sync), true);
  });
});

describe("bits a tile has without using what they name, a limit of following the calls", () => {
  for (const each of UNUSED_CASES) testCase(each);
});
