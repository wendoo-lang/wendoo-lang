/**
 * A nested store (`h.pos.x = v`) into an object whose fields can be hooked: by
 * the object and the type it is held under, the site of the store, and the right
 * side. Each such row gives the `x` and `y` the link holds after the store.
 *
 * The second list of rows stores into `pos` of a host object by way of a copy of
 * it (a variable, `?:`, a function result, a list element), and by a chain inside
 * a closure or a method. The third stores through a read-only field that holds a
 * host object of its own.
 */
import type { Row } from "../row.js";

/** User types with fields of `HostMover`, `HostTwin` and `HostFrame`, whose hooks and read-only fields they do not show. */
const TYPES = `interface UserFrame { inner: HostVec }
interface UserTwin { pos: HostVec; facing: HostVec }
interface User { id: number; pos: HostVec; facing: HostVec; frame: UserFrame; twin: UserTwin }`;

/** A plain object of the type `User`, whose fields start as those of a `HostMover`. */
const PLAIN = `const o: User = { id: 7, pos: { x: 1, y: 2 }, facing: { x: 1, y: 0 },
  frame: { inner: { x: 3, y: 4 } }, twin: { pos: { x: 1, y: 2 }, facing: { x: 1, y: 0 } } };`;

/** An object under a type: the statement that binds it to `h`, or the signature of a function that has it as `h` and the value given to it. */
interface Holder {
  bind?: string;
  through?: { signature: string; given: string };
  /** What the object is written as; `h` by default. */
  object?: string;
  /** Whether the type declares `facing` read-only, so that TypeScript rejects a store straight to it. */
  showsReadOnly?: true;
}

const HOLDERS: Record<string, Holder> = {
  hostType: { object: "args.m", showsReadOnly: true },
  userCast: { object: "(args.m as User)" },
  userVariable: { bind: "const h: User = args.m;" },
  union: { bind: "const h: HostMover | User = args.m;", showsReadOnly: true },
  generic: { through: { signature: "<T extends User>(h: T, ctx: Context)", given: "args.m" } },
  plainUnderUser: { bind: `${PLAIN} const h = o;` },
  plainUnderHost: { bind: `${PLAIN} const h = o as unknown as HostMover;`, showsReadOnly: true },
};

/** What a right side stores into beside the target: the link whose number is stored, and the hooked field that is replaced. */
interface Link {
  /** The path of the struct whose `x` the site stores. */
  path: string;
  /** The hooked field on that path, and a value for it that holds 7 and 8. */
  hooked: string;
  replacement: string;
  /** The rest of the path below the hooked field. */
  below?: string;
}

const NEW_VEC = "{ x: 7, y: 8 }";
const POS: Link = { path: "pos", hooked: "pos", replacement: NEW_VEC };

/** The sites: the link stored through, and the store of `value` on the object `h`. */
const SITES: Record<string, { link: Link; store: (h: string, value: string) => string }> = {
  plain: { link: POS, store: (h, value) => `${h}.pos.x = ${value};` },
  compound: { link: POS, store: (h, value) => `${h}.pos.x += ${value};` },
  literalKey: { link: POS, store: (h, value) => `${h}["pos"].x = ${value};` },
  certainKey: { link: POS, store: (h, value) => `const k = "pos"; ${h}[k].x = ${value};` },
  keyOfTwo: {
    link: POS,
    store: (h, value) => `const k: "pos" | "facing" = ctx.time >= 0 ? "pos" : "facing"; ${h}[k].x = ${value};`,
  },
  twoLinks: {
    link: { path: "frame.inner", hooked: "frame", replacement: `({ inner: ${NEW_VEC} } as HostFrame)`, below: "inner" },
    store: (h, value) => `${h}.frame.inner.x = ${value};`,
  },
  twoHookedLinks: {
    link: { path: "twin.pos", hooked: "twin.pos", replacement: NEW_VEC },
    store: (h, value) => `${h}.twin.pos.x = ${value};`,
  },
  wholeField: { link: POS, store: (h, value) => `${h}.pos = { x: ${value}, y: 6 };` },
  readOnlyLink: {
    link: { path: "facing", hooked: "facing", replacement: NEW_VEC },
    store: (h, value) => `${h}.facing.x = ${value};`,
  },
};

/** The right sides. The second and the third give 8. */
const VALUES: Record<string, (h: string, link: Link) => string> = {
  literal: () => "5",
  storesThroughLink: (h, { path }) => `(${h}.${path}.y = 8)`,
  replacesLink: (h, { hooked, replacement, below }) => `(${h}.${hooked} = ${replacement})${below ? `.${below}` : ""}.y`,
};

/**
 * Every holder at each site with each right side, without the store straight to
 * `facing` under a type that declares it read-only, which TypeScript rejects.
 */
const stores = Object.entries(HOLDERS).flatMap(([holder, { bind, through, object = "h", showsReadOnly }]) =>
  Object.entries(SITES).flatMap(([site, { link, store }]) =>
    Object.entries(VALUES)
      .filter(([value]) => !(showsReadOnly && site === "readOnlyLink" && value === "replacesLink"))
      .map(([value, make]): Row => {
        const seen = `${object}.${link.path}`;
        const use = `${store(object, make(object, link))} return \`\${${seen}.x},\${${seen}.y}\`;`;
        return {
          title: `${holder} ${site} ${value}`,
          items: { holder, site, value },
          above: through ? `${TYPES}\nfunction go${through.signature}: string { ${use} }` : TYPES,
          hostValues: { m: "HostMover" },
          returns: "string",
          body: through ? `return go(${through.given}, ctx);` : `${bind ?? ""} ${use}`,
        };
      })
  )
);

/** The types of the host object in the ways below, by the name of the holder. */
const WAY_TYPES: Record<string, string> = { hostType: "HostMover", userVariable: "User" };

/** The ways to the struct whose `x` is stored: the store, for the object `h` of the type `type`, and module-level text. */
const WAYS: Record<string, { above?: (type: string) => string; store: string }> = {
  variable: { store: "const p = h.pos; p.x = 5;" },
  conditional: { store: "(ctx.time >= 0 ? h.pos : h.facing).x = 5;" },
  functionResult: {
    above: (type) => `function posOf(m: ${type}): HostVec { return m.pos; }`,
    store: "posOf(h).x = 5;",
  },
  listElement: { store: "[h.pos][0].x = 5;" },
  closure: { store: "const f = (): void => { h.pos.x = 5; }; f();" },
  methodThis: {
    above: (type) => `class Owner { constructor(public m: ${type}) {} go(): void { this.m.pos.x = 5; } }`,
    store: "new Owner(h).go();",
  },
};

const ways = Object.entries(WAY_TYPES).flatMap(([holder, type]) =>
  Object.entries(WAYS).map(
    ([way, { above, store }]): Row => ({
      title: `${holder} by ${way}`,
      items: { holder, way },
      above: `${TYPES}\n${above?.(type) ?? ""}`,
      hostValues: { m: "HostMover" },
      returns: "string",
      body: `const h: ${type} = args.m; ${store} return \`\${h.pos.x},\${h.pos.y}\`;`,
    })
  )
);

/** The types a `HostCarrier` is held under: its own, and two of user code by the type of their `body`. */
const CARRIERS: Record<string, string> = {
  hostType: "HostCarrier",
  userOfHostType: "{ id: number; body: HostTwin }",
  userOfUserType: "{ id: number; body: UserTwin }",
};

/** The stores through the read-only field `body` of a `HostCarrier` `h`. */
const CARRIER_SITES: Record<string, string> = {
  plain: "h.body.pos.x = 5;",
  compound: "h.body.pos.x += 5;",
  uncertainKey: 'const k: string = "body"; h[k as "body"].pos.x = 5;',
};

const carried = Object.entries(CARRIERS).flatMap(([carrier, type]) =>
  Object.entries(CARRIER_SITES).map(
    ([site, store]): Row => ({
      title: `carrier ${carrier} ${site}`,
      items: { carrier, site },
      above: TYPES,
      hostValues: { c: "HostCarrier" },
      returns: "string",
      body: `const h: ${type} = args.c; ${store} return \`\${h.body.pos.x},\${h.body.pos.y}\`;`,
    })
  )
);

export const rows: Row[] = [...stores, ...ways, ...carried];
