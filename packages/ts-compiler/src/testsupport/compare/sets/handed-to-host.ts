/**
 * A struct value given to a host function under a struct type of the host, by
 * what the value is and by the way it is given. Every value user code makes has
 * `x` 5 and `y` 2.
 *
 * The host reads a struct in two forms: by the slots of the type it knows, or
 * after a test of the value's type (the ways whose name ends in `Tested`). The
 * stand-in finds each field by its name.
 */
import type { Row } from "../row.js";

/** The types of the values, and a function that makes each under the type `HostVec`. */
const ABOVE = `class Flipped { y = 2; x = 5; }
class Computed { y = 2; get x(): number { return 5; } }
interface Wide { z: number; y: number; x: number }
function literal(): HostVec { return { y: 2, x: 5 }; }
function flipped(): HostVec { return new Flipped(); }
function wide(): HostVec { const value: Wide = { z: 9, y: 2, x: 5 }; return value; }
function computed(): HostVec { const values: HostVec[] = [new Computed()]; return values[0]; }`;

const VALUES: Record<string, string> = {
  literal: "literal()",
  flipped: "flipped()",
  wide: "wide()",
  computed: "computed()",
  hostsOwn: "args.v!",
};

/** The body of each way, with the value in the variable `v`. */
const WAYS: Record<string, { body: string; async?: true; returns?: string }> = {
  argument: { body: "return args.r!.readSlots(v);" },
  argumentTested: { body: "return args.r!.read(v);" },
  twoArgumentsTested: { body: "return args.r!.readTwo(v, v);" },
  asyncArgumentTested: { body: "return await args.r!.readAsync(v);", async: true },
  asyncDiscardedTested: { body: "args.r!.readAsync(v); return args.r!.read(v);" },
  asyncDiscardedInChainTested: { body: "args.r?.readAsync(v); return args.r!.read(v);" },
  listElementTested: { body: "const l: HostVec[] = [v]; return args.r!.read(l[0]);" },
  receiver: { body: "return (v as HostSpot).readSelfSlots();" },
  receiverTested: { body: "return (v as HostSpot).readSelf();" },
  hookedStore: { body: "args.m!.pos = v; return args.r!.readSlots(args.m!.pos);" },
  hookedStoreTested: { body: "args.m!.pos = v; return args.r!.read(args.m!.pos);" },
  plainStoreThenChange: { body: `args.f!.inner = v; v.y = 9; return \`\${args.f!.inner.x},\${args.f!.inner.y}\`;` },
  plainStoreThenChangeOfField: { body: `args.f!.inner = v; args.f!.inner.y = 9; return \`\${v.x},\${v.y}\`;` },
  plainField: { body: "args.f!.inner = v; return args.r!.readFrameSlots(args.f!);" },
  plainFieldTested: { body: "args.f!.inner = v; return args.r!.readFrame(args.f!);" },
  literalProperty: { body: "const f: HostFrame = { inner: v }; return args.r!.readFrameSlots(f);" },
  literalPropertyTested: { body: "const f: HostFrame = { inner: v }; return args.r!.readFrame(f);" },
  listTested: { body: "const l: HostVec[] = [v]; return args.r!.readList(l);" },
  unionTested: { body: "return args.r!.readEither(v);" },
  changed: { body: "args.r!.change(v); return v.y;", returns: "number" },
  same: { body: "return args.r!.same(v, v);", returns: "number" },
};

const HOST_VALUES = { r: "HostReader", v: "HostVec", f: "HostFrame", m: "HostMover" };

const valuesByWays = Object.entries(VALUES).flatMap(([value, make]) =>
  Object.entries(WAYS).map(
    ([way, { body, async, returns }]): Row => ({
      title: `${value} ${way}`,
      items: { value, way },
      above: ABOVE,
      hostValues: HOST_VALUES,
      returns: returns ?? "string",
      async,
      body: `const v = ${make}; ${body}`,
    })
  )
);

/**
 * The ways of a value of the hooked type `HostMover`, whose fields are behind a
 * field getter: under `Widget`, two of whose fields it has, and under `HostVec`,
 * none of whose fields it has. `Widget` has methods a `HostMover` has not, so
 * TypeScript asks for a cast.
 */
const HOOKED_WAYS: Record<string, { body: string; returns: string }> = {
  argumentTested: { returns: "string", body: "return args.r!.readWidget((args.m! as HostMover | Widget) as Widget);" },
  noSharedFieldTested: { returns: "string", body: "return args.r!.read((args.m! as HostMover | HostVec) as HostVec);" },
  receiver: { returns: "number", body: "return ((args.m! as HostMover | Widget) as Widget).getValue('k');" },
  returned: { returns: "Widget", body: "return (args.m! as HostMover | Widget) as Widget;" },
  returnedNoSharedField: { returns: "HostVec", body: "return (args.m! as HostMover | HostVec) as HostVec;" },
};
const hooked = Object.entries(HOOKED_WAYS).map(
  ([way, { body, returns }]): Row => ({
    title: `hooked ${way}`,
    items: { value: "hooked", way },
    hostValues: HOST_VALUES,
    returns,
    body,
  })
);

/**
 * The ways of an object `v` whose accessor `x` counts how often it runs, in `reads`
 * of the same object `o`. Each row gives the count. The host reads `x` in the last
 * two, and in the first two it does not.
 */
const COUNTED_WAYS: Record<string, string> = {
  comparedWithAnother: "args.r!.same(v, args.v!);",
  storedInto: "args.r!.change(v);",
  readOnce: "args.r!.read(v);",
  readTwice: "args.r!.readTwo(v, v);",
};
const counted = Object.entries(COUNTED_WAYS).map(
  ([way, use]): Row => ({
    title: `counted ${way}`,
    items: { value: "counted", way },
    above: "class Counted { y = 2; reads = 0; get x(): number { this.reads += 1; return 5; } }",
    hostValues: HOST_VALUES,
    body: `const o = new Counted(); const a = o as Counted | HostVec; const v = a as HostVec; ${use} return o.reads;`,
  })
);

export const rows: Row[] = [...valuesByWays, ...hooked, ...counted];
