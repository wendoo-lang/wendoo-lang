import type {
  EnumTypeDef,
  FunctionTypeDef,
  ITypeRegistry,
  ListTypeDef,
  MapTypeDef,
  NullableTypeDef,
  StructTypeDef,
  TypeDef,
  UnionTypeDef,
} from "@wendoo/core/runtime";
import { NativeType } from "@wendoo/core/runtime";

const AMBIENT_HEADER = `/// <reference no-default-lib="true"/>

declare var NaN: number;
declare var Infinity: number;

declare function parseInt(string: string, radix?: number): number;
declare function parseFloat(string: string): number;
declare function isNaN(number: number): boolean;
declare function isFinite(number: number): boolean;

/** @deprecated Not supported in Wendoo Runtime */
type Object = {};
/** @deprecated Not supported in Wendoo Runtime */
type Function = {};
/** @deprecated Not supported in Wendoo Runtime */
type CallableFunction = {};
/** @deprecated Not supported in Wendoo Runtime */
type NewableFunction = {};
/** @deprecated Not supported in Wendoo Runtime */
type IArguments = {};
/** @deprecated Not supported in Wendoo Runtime */
type RegExp = {};

interface SymbolConstructor {
  readonly iterator: unique symbol;
}
declare var Symbol: SymbolConstructor;

interface IteratorYieldResult<TYield> {
  done?: false;
  value: TYield;
}

interface IteratorReturnResult<TReturn> {
  done: true;
  value: TReturn;
}

type IteratorResult<T, TReturn = unknown> = IteratorYieldResult<T> | IteratorReturnResult<TReturn>;

interface Iterator<T, TReturn = unknown, TNext = unknown> {
  next(...[value]: [] | [TNext]): IteratorResult<T, TReturn>;
  return?(value?: TReturn): IteratorResult<T, TReturn>;
  throw?(e?: unknown): IteratorResult<T, TReturn>;
}

interface Iterable<T, TReturn = unknown, TNext = unknown> {
  [Symbol.iterator](): Iterator<T, TReturn, TNext>;
}

interface IterableIterator<T, TReturn = unknown, TNext = unknown> extends Iterator<T, TReturn, TNext> {
  [Symbol.iterator](): IterableIterator<T, TReturn, TNext>;
}

declare type PromiseConstructorLike = new <T>(
  executor: (resolve: (value: T | PromiseLike<T>) => void, reject: (reason?: unknown) => void) => void
) => PromiseLike<T>;

interface Math {
  readonly E: number;
  readonly LN10: number;
  readonly LN2: number;
  readonly LOG2E: number;
  readonly LOG10E: number;
  readonly PI: number;
  readonly SQRT1_2: number;
  readonly SQRT2: number;
  abs(x: number): number;
  acos(x: number): number;
  asin(x: number): number;
  atan(x: number): number;
  atan2(y: number, x: number): number;
  ceil(x: number): number;
  cos(x: number): number;
  exp(x: number): number;
  floor(x: number): number;
  log(x: number): number;
  max(...values: number[]): number;
  min(...values: number[]): number;
  pow(x: number, y: number): number;
  random(): number;
  round(x: number): number;
  sin(x: number): number;
  sqrt(x: number): number;
  tan(x: number): number;
}
declare var Math: Math;

interface String {
  toString(): string;
  charAt(pos: number): string;
  charCodeAt(index: number): number;
  concat(...strings: string[]): string;
  indexOf(searchString: string, position?: number): number;
  lastIndexOf(searchString: string, position?: number): number;
  slice(start?: number, end?: number): string;
  substring(start: number, end?: number): string;
  toLowerCase(): string;
  toUpperCase(): string;
  trim(): string;
  split(separator: string, limit?: number): string[];
  valueOf(): string;
  readonly length: number;
  [Symbol.iterator](): IterableIterator<string>;
  readonly [index: number]: string;
}

interface StringConstructor {
  (value?: unknown): string;
  readonly prototype: String;
  fromCharCode(...codes: number[]): string;
}
declare var String: StringConstructor;

interface Buffer {
  length(): number;
  get(index: number): number;
}

interface BufferConstructor {
  from(values: number[]): Buffer;
  fromHex(hex: string): Buffer;
  fromString(value: string): Buffer;
  isBuffer(arg: unknown): arg is Buffer;
}
declare var Buffer: BufferConstructor;

interface Boolean {
  toString(): string;
  valueOf(): boolean;
}

interface BooleanConstructor {
  <T>(value?: T): boolean;
  readonly prototype: Boolean;
}
declare var Boolean: BooleanConstructor;

interface Number {
  toString(): string;
  valueOf(): number;
}

interface NumberConstructor {
  (value?: unknown): number;
  readonly prototype: Number;
  readonly MAX_VALUE: number;
  readonly MIN_VALUE: number;
  readonly NaN: number;
  readonly NEGATIVE_INFINITY: number;
  readonly POSITIVE_INFINITY: number;
}
declare var Number: NumberConstructor;

interface TemplateStringsArray extends ReadonlyArray<string> {
  readonly raw: readonly string[];
}

interface ArrayLike<T> {
  readonly length: number;
  readonly [n: number]: T;
}

interface ConcatArray<T> {
  readonly length: number;
  readonly [n: number]: T;
  join(separator?: string): string;
  slice(start?: number, end?: number): T[];
}

interface ReadonlyArray<T> {
  readonly length: number;
  toString(): string;
  concat(...items: ConcatArray<T>[]): T[];
  concat(...items: (T | ConcatArray<T>)[]): T[];
  join(separator?: string): string;
  slice(start?: number, end?: number): T[];
  indexOf(searchElement: T, fromIndex?: number): number;
  lastIndexOf(searchElement: T, fromIndex?: number): number;
  every<S extends T>(
    predicate: (value: T, index: number, array: readonly T[]) => value is S,
    thisArg?: unknown
  ): this is readonly S[];
  every(predicate: (value: T, index: number, array: readonly T[]) => unknown, thisArg?: unknown): boolean;
  some(predicate: (value: T, index: number, array: readonly T[]) => unknown, thisArg?: unknown): boolean;
  forEach(callbackfn: (value: T, index: number, array: readonly T[]) => void, thisArg?: unknown): void;
  map<U>(callbackfn: (value: T, index: number, array: readonly T[]) => U, thisArg?: unknown): U[];
  filter<S extends T>(predicate: (value: T, index: number, array: readonly T[]) => value is S, thisArg?: unknown): S[];
  filter(predicate: (value: T, index: number, array: readonly T[]) => unknown, thisArg?: unknown): T[];
  reduce(callbackfn: (previousValue: T, currentValue: T, currentIndex: number, array: readonly T[]) => T): T;
  reduce(
    callbackfn: (previousValue: T, currentValue: T, currentIndex: number, array: readonly T[]) => T,
    initialValue: T
  ): T;
  reduce<U>(
    callbackfn: (previousValue: U, currentValue: T, currentIndex: number, array: readonly T[]) => U,
    initialValue: U
  ): U;
  find(predicate: (value: T, index: number, obj: readonly T[]) => unknown, thisArg?: unknown): T | undefined;
  findIndex(predicate: (value: T, index: number, obj: readonly T[]) => unknown, thisArg?: unknown): number;
  includes(searchElement: T, fromIndex?: number): boolean;
  [Symbol.iterator](): IterableIterator<T>;
  readonly [n: number]: T;
}

interface Array<T> {
  length: number;
  toString(): string;
  push(...items: T[]): number;
  pop(): T | undefined;
  shift(): T | undefined;
  unshift(...items: T[]): number;
  concat(...items: ConcatArray<T>[]): T[];
  concat(...items: (T | ConcatArray<T>)[]): T[];
  join(separator?: string): string;
  reverse(): T[];
  slice(start?: number, end?: number): T[];
  sort(compareFn?: (a: T, b: T) => number): this;
  splice(start: number, deleteCount?: number): T[];
  splice(start: number, deleteCount: number, ...items: T[]): T[];
  indexOf(searchElement: T, fromIndex?: number): number;
  lastIndexOf(searchElement: T, fromIndex?: number): number;
  every<S extends T>(predicate: (value: T, index: number, array: T[]) => value is S, thisArg?: unknown): this is S[];
  every(predicate: (value: T, index: number, array: T[]) => unknown, thisArg?: unknown): boolean;
  some(predicate: (value: T, index: number, array: T[]) => unknown, thisArg?: unknown): boolean;
  forEach(callbackfn: (value: T, index: number, array: T[]) => void, thisArg?: unknown): void;
  map<U>(callbackfn: (value: T, index: number, array: T[]) => U, thisArg?: unknown): U[];
  filter<S extends T>(predicate: (value: T, index: number, array: T[]) => value is S, thisArg?: unknown): S[];
  filter(predicate: (value: T, index: number, array: T[]) => unknown, thisArg?: unknown): T[];
  reduce(callbackfn: (previousValue: T, currentValue: T, currentIndex: number, array: T[]) => T): T;
  reduce(callbackfn: (previousValue: T, currentValue: T, currentIndex: number, array: T[]) => T, initialValue: T): T;
  reduce<U>(callbackfn: (previousValue: U, currentValue: T, currentIndex: number, array: T[]) => U, initialValue: U): U;
  find(predicate: (value: T, index: number, obj: T[]) => unknown, thisArg?: unknown): T | undefined;
  findIndex(predicate: (value: T, index: number, obj: T[]) => unknown, thisArg?: unknown): number;
  includes(searchElement: T, fromIndex?: number): boolean;
  [Symbol.iterator](): IterableIterator<T>;
  [n: number]: T;
}

interface ArrayConstructor {
  from<T>(arrayLike: ArrayLike<T>): T[];
  from<T, U>(arrayLike: ArrayLike<T>, mapfn: (v: T, k: number) => U): U[];
  isArray(arg: unknown): arg is readonly unknown[];
  readonly prototype: unknown[];
}
declare var Array: ArrayConstructor;

interface Map<K, V> {
  get(key: K): V | undefined;
  set(key: K, value: V): this;
  has(key: K): boolean;
  delete(key: K): boolean;
  clear(): void;
  keys(): K[];
  values(): V[];
  forEach(callbackfn: (value: V, key: K) => void): void;
  readonly size: number;
}

interface MapConstructor {
  new <K, V>(): Map<K, V>;
  new <K, V>(entries: readonly (readonly [K, V])[]): Map<K, V>;
}
declare var Map: MapConstructor;

interface PromiseLike<T> {
  then<TResult1 = T, TResult2 = never>(
    onfulfilled?: ((value: T) => TResult1 | PromiseLike<TResult1>) | undefined | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | undefined | null
  ): PromiseLike<TResult1 | TResult2>;
}

interface Promise<T> {
  then<TResult1 = T, TResult2 = never>(
    onfulfilled?: ((value: T) => TResult1 | PromiseLike<TResult1>) | undefined | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | undefined | null
  ): Promise<TResult1 | TResult2>;
  catch<TResult = never>(
    onrejected?: ((reason: unknown) => TResult | PromiseLike<TResult>) | undefined | null
  ): Promise<TResult>;
}

declare var Promise: {
  new <T>(
    executor: (resolve: (value: T | PromiseLike<T>) => void, reject: (reason?: unknown) => void) => void
  ): Promise<T>;
};

type Partial<T> = { [P in keyof T]?: T[P] };
type Required<T> = { [P in keyof T]-?: T[P] };
type Readonly<T> = { readonly [P in keyof T]: T[P] };
type Pick<T, K extends keyof T> = { [P in K]: T[P] };
type Record<K extends string | number | symbol, T> = { [P in K]: T };
type Exclude<T, U> = T extends U ? never : T;
type Extract<T, U> = T extends U ? T : never;
type Omit<T, K extends string | number | symbol> = Pick<T, Exclude<keyof T, K>>;
/** Marker that binds \`this\` to \`T\` inside the methods of a contextually-typed object literal. */
interface ThisType<T> {}
type NonNullable<T> = T & {};
type Parameters<T extends (...args: never) => unknown> = T extends (...args: infer P) => unknown ? P : never;
type ConstructorParameters<T extends abstract new (...args: never) => unknown> = T extends abstract new (
  ...args: infer P
) => unknown
  ? P
  : never;
type ReturnType<T extends (...args: never) => unknown> = T extends (...args: never) => infer R ? R : never;
type InstanceType<T extends abstract new (...args: never) => unknown> = T extends abstract new (
  ...args: never
) => infer R
  ? R
  : never;
type Awaited<T> = T extends null | undefined
  ? T
  : T extends object & { then(onfulfilled: infer F, ...args: infer _): unknown }
    ? F extends (value: infer V, ...args: infer _) => unknown
      ? Awaited<V>
      : never
    : T;
type Uppercase<S extends string> = intrinsic;
type Lowercase<S extends string> = intrinsic;
type Capitalize<S extends string> = intrinsic;
type Uncapitalize<S extends string> = intrinsic;
type NoInfer<T> = intrinsic;
`;

/** The core types the type map lists, each name with its TypeScript type. */
const CORE_TYPE_MAP_ENTRIES: readonly (readonly [name: string, tsType: string])[] = [
  ["boolean", "boolean"],
  ["number", "number"],
  ["string", "string"],
  ["buffer", "Buffer"],
];

const AMBIENT_MODULE_START = `
declare module "wendoo" {
  interface WendooTypeMap {
${CORE_TYPE_MAP_ENTRIES.map(([name, tsType]) => `    ${name}: ${tsType};\n`).join("")}`;

const AMBIENT_MODULE_END = `
  type WendooValue = WendooTypeMap[keyof WendooTypeMap];
  type WendooType = keyof WendooTypeMap | (string & {});
  /** An \`enum\` binding used where a type is named; it names the enum's registered type. */
  type EnumTypeRef = Record<string, string | number>;

  export interface WendooPlatformContext {}

  /** The properties of \`args\` a declared argument gives, as \`S\`. */
  interface ArgSlots<S> {
    readonly __slots: S;
  }
  interface ModifierSpec<S = {}> extends ArgSlots<S> {
    readonly __brand: "modifier";
  }
  interface ParamSpec<S = {}> extends ArgSlots<S> {
    readonly __brand: "param";
  }
  interface ChoiceSpec<S = {}> extends ArgSlots<S> {
    readonly __brand: "choice";
  }
  interface OptionalSpec<S = {}> extends ArgSlots<S> {
    readonly __brand: "optional";
  }
  interface RepeatedSpec<S = {}> extends ArgSlots<S> {
    readonly __brand: "repeated";
  }
  interface ConditionalSpec<S = {}> extends ArgSlots<S> {
    readonly __brand: "conditional";
  }
  interface SeqSpec<S = {}> extends ArgSlots<S> {
    readonly __brand: "seq";
  }
  type ArgSpec<S = unknown> =
    | ModifierSpec<S>
    | ParamSpec<S>
    | ChoiceSpec<S>
    | OptionalSpec<S>
    | RepeatedSpec<S>
    | ConditionalSpec<S>
    | SeqSpec<S>;

  /** The last dot-separated segment of \`N\`. */
  type ArgName<N extends string> = N extends \`\${string}.\${infer Rest}\` ? ArgName<Rest> : N;
  /** The value type a parameter's \`type\` names. */
  type ArgValue<T> = T extends TypeRef<infer V>
    ? V
    : T extends keyof WendooTypeMap
      ? WendooTypeMap[T]
      : T extends string
        ? unknown
        : T[Exclude<keyof T, number>];
  type MergeSlots<U> = (U extends unknown ? (slots: U) => void : never) extends (slots: infer I) => void ? I : never;
  /** The properties of \`args\` the argument list \`A\` declares. */
  type SlotsOf<A extends readonly ArgSpec[]> = MergeSlots<A[number]["__slots"]>;

  /** Declares a modifier word of an action, which its body reads as the \`args\` property named by the last dot-separated segment of \`id\` (\`modifier.turn.left\` is \`args.left\`). */
  export function modifier<N extends string>(
    id: N,
    opts?: { label: string; icon?: string }
  ): ModifierSpec<{ [K in ArgName<N>]: number | undefined }>;
  /** Declares a typed parameter of an action, which its body reads as \`args.<name>\`, or for a dotted name as \`args\` of its last segment (\`parameter.count\` is \`args.count\`). \`label\` and \`icon\` set what its tile shows. */
  export function param<N extends string, T extends WendooType | TypeRef<unknown> | EnumTypeRef>(
    name: N,
    opts: { type: T; default?: unknown } & (
      | { anonymous?: false; label?: string; icon?: string }
      | { anonymous: true; label?: undefined; icon?: undefined }
    )
  ): ParamSpec<{ [K in ArgName<N>]: ArgValue<T> | undefined }>;
  /**
   * Declares a named choice: a call takes one of \`items\`. \`conditional()\`
   * refers to the choice by \`name\`. Two choices of one action may not share
   * a name; a repeat is reported as a problem.
   */
  export function choice<A extends readonly ArgSpec[]>(name: string, ...items: A): ChoiceSpec<SlotsOf<A>>;
  /** Declares a choice: a call takes one of \`items\`. */
  export function choice<A extends readonly ArgSpec[]>(...items: A): ChoiceSpec<SlotsOf<A>>;
  export function optional<S>(item: ArgSpec<S>): OptionalSpec<S>;
  export function repeated<S>(item: ModifierSpec<S>, opts?: { min?: number; max?: number }): RepeatedSpec<S>;
  export function conditional<S, E = {}>(
    condition: string,
    thenItem: ArgSpec<S>,
    elseItem?: ArgSpec<E>
  ): ConditionalSpec<S & E>;
  export function seq<A extends readonly ArgSpec[]>(...items: A): SeqSpec<SlotsOf<A>>;

  /**
   * One named, typed output a sensor exposes. The \`(type, name)\` pair is the
   * output identity: it derives a downstream inline value-tile and the backing
   * rule variable that \`setOutput\` writes and the tile reads. Two sensors that
   * declare the same identity share one tile and one variable.
   */
  export interface OutputSpec {
    /** Output name; the second half of the output identity. */
    name: string;
    /** Output value type, named by TypeRef token (preferred) or type name; the first half of the output identity. */
    type: WendooType | TypeRef<unknown> | EnumTypeRef;
    label?: string;
    icon?: string;
    docs?: string;
    tags?: string[];
    /**
     * When true, a brain may write a field through this output's tile, as in
     * assigning to an accessor tile placed after it; the write reaches the
     * value \`setOutput\` stored. Defaults to false.
     */
    writableResult?: boolean;
  }

  export interface SensorConfig<A extends readonly ArgSpec[] = []> {
    /** Stable identifier for this action, assigned automatically on first compile. Treat as opaque; do not edit or reuse. */
    id?: string;
    name: string;
    label?: string;
    icon?: string;
    docs?: string;
    tags?: string[];
    /** When true, this sensor can only start a WHEN side; otherwise it can go anywhere its value fits. */
    headOnly?: boolean;
    /**
     * When true, a bare WHEN that is exactly this sensor gates on value
     * presence: it fires on a delivered falsy value (0, "", false) and skips
     * only when \`onExecute\` returns null (absent). Exclude null from the
     * sensor's value domain when set.
     */
    presenceGated?: boolean;
    /** Return value type, named by TypeRef token (preferred) or type name; defaults to the \`onExecute\` return annotation. */
    returnType?: WendooType | TypeRef<unknown> | EnumTypeRef;
    /** The type of WHEN result this tile requires, named by TypeRef token (preferred) or type name; the editor offers and accepts the tile only where the WHEN result it reads is of that type. */
    consumesWhenResult?: WendooType | TypeRef<unknown> | EnumTypeRef;
    args?: A;
    /** Named, typed outputs this sensor exposes; each surfaces downstream as an inline value-tile written via \`setOutput\`. */
    outputs?: OutputSpec[];
    onExecute: (ctx: Context, args: { [K in keyof SlotsOf<A>]: SlotsOf<A>[K] }) => unknown;
    onPageEntered?(ctx: Context): void;
    onPageExited?(ctx: Context): void;
  }

  export interface ActuatorConfig<A extends readonly ArgSpec[] = []> {
    /** Stable identifier for this action, assigned automatically on first compile. Treat as opaque; do not edit or reuse. */
    id?: string;
    name: string;
    label?: string;
    icon?: string;
    docs?: string;
    tags?: string[];
    /** The type of WHEN result this tile requires, named by TypeRef token (preferred) or type name; the editor offers and accepts the tile only where the WHEN result it reads is of that type. */
    consumesWhenResult?: WendooType | TypeRef<unknown> | EnumTypeRef;
    args?: A;
    onExecute: (ctx: Context, args: { [K in keyof SlotsOf<A>]: SlotsOf<A>[K] }) => void | Promise<void>;
    onPageEntered?(ctx: Context): void;
    onPageExited?(ctx: Context): void;
  }

  export interface ShaperConfig<I, O, A extends readonly ArgSpec[] = []> {
    /** Stable identifier for this action, assigned automatically on first compile. Treat as opaque; do not edit or reuse. */
    id?: string;
    name: string;
    label?: string;
    icon?: string;
    docs?: string;
    tags?: string[];
    /** When true, the tile picker offers this shaper again in a chain of shapers that already holds it. */
    canRepeat?: boolean;
    /** The type of WHEN result this tile requires, named by TypeRef token (preferred) or type name; the editor offers and accepts the tile only where the WHEN result it reads is of that type. */
    consumesWhenResult?: WendooType | TypeRef<unknown> | EnumTypeRef;
    args?: A;
    /** The type of the value this shaper reads, named by TypeRef token (preferred) or type name; absent, it reads the signal's true or false. */
    input?: TypeRef<I> | WendooType | EnumTypeRef;
    /** The type of the value this shaper produces, named by TypeRef token (preferred) or type name; absent, it produces true or false. */
    output?: TypeRef<O> | WendooType | EnumTypeRef;
    onSignal: (ctx: Context, signal: I, args: { [K in keyof SlotsOf<A>]: SlotsOf<A>[K] }) => O | undefined | Promise<O | undefined>;
    onPageEntered?(ctx: Context): void;
    onPageExited?(ctx: Context): void;
  }

  export function Sensor<A extends readonly ArgSpec[] = []>(config: SensorConfig<A>): unknown;
  export function Actuator<A extends readonly ArgSpec[] = []>(config: ActuatorConfig<A>): unknown;
  /** Declares a shaper: a tile that transforms the signal or value standing before it. */
  export function Shaper<I = boolean, O = boolean, A extends readonly ArgSpec[] = []>(
    config: ShaperConfig<I, O, A>
  ): unknown;

  /**
   * Write one of the enclosing sensor's declared outputs for this evaluation.
   * \`name\` must be a string literal matching an entry of the sensor's
   * \`outputs\`; \`value\` is stored where the matching output tile reads it. Pass
   * \`null\` to clear an output. Valid only inside a sensor \`onExecute\`.
   */
  export function setOutput(ctx: Context, name: string, value: unknown): void;

  /**
   * Lifecycle config for a {@link System}. \`init\` and \`think\` plus any extra
   * methods run with \`this\` bound to the System's state \`S\` and its methods \`M\`.
   */
  export interface SystemConfig<S> {
    /** Display / debug name for this System. */
    name: string;
    /** Initial state: a plain object of VM-representable values (numbers, strings, booleans, small structs). */
    state: S;
    /** Runs once at brain startup, before any rule or think. \`this\` is the state and methods. */
    init?(ctx: Context): void;
    /** Runs every think, after rule evaluation, regardless of the active page. \`this\` is the state and methods. */
    think?(ctx: Context): void;
  }

  /**
   * Declare a System: one shared, brain-global singleton with persistent state,
   * a one-time \`init\`, a per-think \`think\`, and methods. Every reference to the
   * returned binding -- in this module or an importing one -- coordinates through
   * the single instance. The binding, and \`this\` inside \`init\`/\`think\`/methods,
   * is an object of the state fields and the methods.
   */
  export function System<S, M>(
    config: SystemConfig<S> & M & ThisType<S & Omit<M, keyof SystemConfig<S>>>
  ): S & Omit<M, keyof SystemConfig<S>>;

  /**
   * Value token naming a registered Wendoo type. \`T\` is the TS-side value
   * type the token names; a surface that accepts a TypeRef infers its argument
   * and return types from the token.
   */
  export interface TypeRef<T> {
    readonly __typeRefBrand: T;
  }

  /** Token for the core \`number\` type. */
  export const NumberType: TypeRef<number>;
  /** Token for the core \`string\` type. */
  export const StringType: TypeRef<string>;
  /** Token for the core \`boolean\` type. */
  export const BooleanType: TypeRef<boolean>;
  /** Token for the core \`buffer\` type. */
  export const BufferType: TypeRef<Buffer>;

  /** What a derived tile shows. */
  interface TileDisplay {
    /** Replaces the tile's default name. */
    label?: string;
    /** Path of an image file, relative to the file that declares the struct. */
    icon?: string;
  }

  /** Configuration for a {@link StructType} declaration. */
  export interface StructTypeConfig<F> {
    /** Display name (tiles, picker). */
    name: string;
    /** Field name -> field type, in declaration order; declaration order is storage order. */
    fields: F;
    /** Derives one accessor tile per field; an object also gives the fields it names a label or an icon. */
    accessors?: boolean | { [K in keyof NoInfer<F>]?: TileDisplay };
    /** Derives a "create variable" factory tile for the type; an object also gives it a label or an icon. */
    variables?: boolean | TileDisplay;
  }

  /** The TS value type a struct field type spec names. */
  type StructFieldValue<S> = S extends TypeRef<infer V>
    ? V
    : S extends keyof WendooTypeMap
      ? WendooTypeMap[S]
      : unknown;

  /** The TS object type of a struct instance, derived from a fields config. */
  type StructValueOf<F> = { -readonly [K in keyof F]: StructFieldValue<F[K]> };

  /**
   * Binding returned by a {@link StructType} declaration: a {@link TypeRef}
   * naming the declared type, and a callable factory constructing instances
   * (\`Position({x: 1, y: 2})\`).
   */
  export interface StructTypeBinding<T> extends TypeRef<T> {
    (init: T): T;
  }

  /**
   * Declare a struct type: a named record of typed fields usable across the
   * tile surface. The returned binding names the type wherever a TypeRef is
   * accepted and constructs instances when called. Every importer of the
   * binding resolves to the one declared type.
   */
  export function StructType<const F extends Record<string, TypeRef<unknown> | WendooType>>(
    config: StructTypeConfig<F>
  ): StructTypeBinding<StructValueOf<F>>;

  /** The TS instance type of a {@link StructType} binding: \`StructOf<typeof Position>\`. */
  export type StructOf<R> = R extends TypeRef<infer T> ? T : never;

  /** Configuration for a {@link Conversion} declaration. */
  export interface ConversionConfig<F, T> {
    /** Stable identifier for this conversion, assigned automatically on first compile. Treat as opaque; do not edit or reuse. */
    id?: string;
    /** Source type, named by an imported TypeRef token (preferred) or a type name. */
    from: TypeRef<F> | WendooType;
    /** Target type, named by an imported TypeRef token (preferred) or a type name. */
    to: TypeRef<T> | WendooType;
    /** Relative cost used to pick among conversion paths; a small positive integer. */
    cost: number;
    /** Computes the \`to\`-typed value from a \`from\`-typed value. Must be synchronous. */
    convert(value: F): T;
  }

  /**
   * Declare an implicit value conversion from \`from\`-typed values to
   * \`to\`-typed values. The brain compiler inserts it wherever a \`from\`-typed
   * value fills a \`to\`-expected slot; \`convert\` compiles as a user function
   * and runs once per inserted conversion. One declaration registers one
   * \`(from, to)\` pair program-wide.
   */
  export function Conversion<F, T>(config: ConversionConfig<F, T>): unknown;
}
`;

function isStructTypeDef(def: TypeDef): def is StructTypeDef {
  return def.coreType === NativeType.Struct;
}

function isNativeBacked(def: StructTypeDef): boolean {
  return def.fieldGetter !== undefined || def.fieldSetter !== undefined || def.snapshotNative !== undefined;
}

function typeDefToTs(def: TypeDef, registry: ITypeRegistry): string {
  if (def.nullable) {
    const baseDef = registry.get((def as NullableTypeDef).baseTypeId);
    if (!baseDef) return "unknown";
    return `${typeDefToTs(baseDef, registry)} | null`;
  }
  if (def.coreType === NativeType.Union) {
    const parts: string[] = [];
    (def as UnionTypeDef).memberTypeIds.forEach((mid) => {
      parts.push(typeIdToTs(mid, registry));
    });
    return parts.join(" | ");
  }
  switch (def.coreType) {
    case NativeType.Void:
      return "void";
    case NativeType.Nil:
      return "null";
    case NativeType.Boolean:
      return "boolean";
    case NativeType.Number:
      return "number";
    case NativeType.String:
      return "string";
    case NativeType.Buffer:
      return "Buffer";
    case NativeType.Any:
      return "WendooValue";
    case NativeType.Struct:
    case NativeType.Enum:
      return def.name;
    case NativeType.List: {
      const elemTs = typeIdToTs((def as ListTypeDef).elementTypeId, registry);
      return `Array<${elemTs}>`;
    }
    case NativeType.Map: {
      const mapDef = def as MapTypeDef;
      const keyTs = typeIdToTs(mapDef.keyTypeId, registry);
      const valTs = typeIdToTs(mapDef.valueTypeId, registry);
      return `Map<${keyTs}, ${valTs}>`;
    }
    case NativeType.Function: {
      const fnDef = def as FunctionTypeDef;
      if (fnDef.paramTypeIds) {
        const params: string[] = [];
        let i = 0;
        fnDef.paramTypeIds.forEach((pid) => {
          params.push(`arg${i}: ${typeIdToTs(pid, registry)}`);
          i++;
        });
        return `(${params.join(", ")}) => ${typeIdToTs(fnDef.returnTypeId, registry)}`;
      }
      return "Function";
    }
    default:
      return "unknown";
  }
}

function typeIdToTs(typeId: string, registry: ITypeRegistry): string {
  const def = registry.get(typeId);
  if (!def) return "unknown";
  return typeDefToTs(def, registry);
}

function needsQuoting(name: string): boolean {
  return !/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(name);
}

function propertyName(name: string): string {
  return needsQuoting(name) ? JSON.stringify(name) : name;
}

function generateStructInterface(def: StructTypeDef, registry: ITypeRegistry): string {
  const nativeBacked = isNativeBacked(def);
  const hasPerFieldReadOnly = def.fields.some((f) => f.readOnly === true);
  const extension = def.name === "Context" ? " extends WendooPlatformContext" : "";
  let result = `  export interface ${def.name}${extension} {\n`;
  if (nativeBacked) {
    result += "    readonly __brand: unique symbol;\n";
  }
  def.fields.forEach((field) => {
    const tsType = typeIdToTs(field.typeId, registry);
    const fieldName = propertyName(field.name);
    const isReadOnly = hasPerFieldReadOnly ? field.readOnly === true : nativeBacked;
    const prefix = isReadOnly ? "readonly " : "";
    const optionalMark = field.optional === true ? "?" : "";
    result += `    ${prefix}${fieldName}${optionalMark}: ${tsType};\n`;
  });
  def.methods?.forEach((method) => {
    const params: string[] = [];
    method.params.forEach((p) => {
      params.push(`${p.name}${p.optional ? "?" : ""}: ${typeIdToTs(p.typeId, registry)}`);
    });
    const returnType = typeIdToTs(method.returnTypeId, registry);
    const fullReturn = method.isAsync ? `Promise<${returnType}>` : returnType;
    result += `    ${method.name}(${params.join(", ")}): ${fullReturn};\n`;
  });
  result += "  }\n";
  return result;
}

const CORE_TYPE_MAP_NAMES = new Set(CORE_TYPE_MAP_ENTRIES.map(([name]) => name));

/** The kinds of a type the type map lists beside the nullable ones. */
const TYPE_MAP_KINDS: ReadonlySet<NativeType> = new Set([
  NativeType.Struct,
  NativeType.Enum,
  NativeType.Boolean,
  NativeType.Number,
  NativeType.String,
  NativeType.List,
]);

/**
 * Whether the type map of the ambient declaration (`WendooTypeMap`) lists the
 * registered type `def` under its name. It lists the core types a value can be
 * declared with and the types a host registers. It lists no type a project
 * declares, whose name holds `::`, and none registered on demand.
 */
export function isListedInTypeMap(def: TypeDef): boolean {
  if (CORE_TYPE_MAP_NAMES.has(def.name)) return true;
  if (def.autoInstantiated || def.name.includes("::")) return false;
  return def.nullable === true || TYPE_MAP_KINDS.has(def.coreType);
}

function isEnumTypeDef(def: TypeDef): def is EnumTypeDef {
  return def.coreType === NativeType.Enum;
}

/** A name TypeScript takes for an enum member without quotes. */
const ENUM_MEMBER_IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

/**
 * The initializer of an enum member of value `value`. A number that is not finite
 * is a division, because `NaN` and `Infinity` name a member of the enum where it
 * has one of that name.
 */
function enumMemberInitializer(value: string | number): string {
  if (typeof value === "string") return JSON.stringify(value);
  if (Number.isFinite(value)) return String(value);
  return Number.isNaN(value) ? "0 / 0" : value > 0 ? "1 / 0" : "-1 / 0";
}

/**
 * The declaration of a host's enum: a TypeScript `enum` of the same name, each
 * member with its value. A key that is no identifier is quoted. A key written
 * exactly as the text of a finite number is, such as `1` or `-1.5` but not `01`,
 * has no declaration, because TypeScript takes no such name for an enum member.
 */
function generateEnumType(def: EnumTypeDef): string {
  const members: string[] = [];
  def.symbols.forEach((sym) => {
    const numberOfKey = Number(sym.key);
    if (Number.isFinite(numberOfKey) && String(numberOfKey) === sym.key) return;
    const name = ENUM_MEMBER_IDENTIFIER.test(sym.key) ? sym.key : JSON.stringify(sym.key);
    members.push(`${name} = ${enumMemberInitializer(sym.value)}`);
  });
  return `  export enum ${def.name} { ${members.join(", ")} }\n`;
}

interface AmbientTypeDeclarationParts {
  typeDeclarations: string;
  typeMapEntries: string;
}

function buildAmbientDeclarationParts(
  registry: ITypeRegistry,
  includeDef: (def: TypeDef) => boolean
): AmbientTypeDeclarationParts {
  let typeDeclarations = "";
  let typeMapEntries = "";

  for (const [, def] of registry.entries()) {
    if (CORE_TYPE_MAP_NAMES.has(def.name)) continue;
    if (!isListedInTypeMap(def) || !includeDef(def)) continue;

    if (def.nullable) {
      const tsType = typeDefToTs(def, registry);
      typeMapEntries += `    ${propertyName(def.name)}: ${tsType};\n`;
    } else if (isStructTypeDef(def)) {
      typeDeclarations += generateStructInterface(def, registry);
      typeMapEntries += `    ${propertyName(def.name)}: ${def.name};\n`;
    } else if (isEnumTypeDef(def)) {
      typeDeclarations += generateEnumType(def);
      typeMapEntries += `    ${propertyName(def.name)}: ${def.name};\n`;
    } else if (def.coreType === NativeType.List) {
      const tsType = typeDefToTs(def, registry);
      typeDeclarations += `  export type ${def.name} = ${tsType};\n`;
      typeMapEntries += `    ${propertyName(def.name)}: ${def.name};\n`;
    } else {
      typeMapEntries += `    ${propertyName(def.name)}: ${typeDefToTs(def, registry)};\n`;
    }
  }

  return { typeDeclarations, typeMapEntries };
}

function buildAmbientDeclarationsFromRegistry(registry: ITypeRegistry): string {
  const parts = buildAmbientDeclarationParts(registry, () => true);
  return `${AMBIENT_HEADER}${AMBIENT_MODULE_START}${parts.typeMapEntries}  }\n\n${parts.typeDeclarations}${AMBIENT_MODULE_END}`;
}

function findField(def: StructTypeDef, name: string) {
  for (let i = 0; i < def.fields.size(); i++) {
    const field = def.fields.get(i);
    if (field.name === name) return field;
  }
  return undefined;
}

function hasMethod(def: StructTypeDef, name: string): boolean {
  if (!def.methods) return false;
  for (let i = 0; i < def.methods.size(); i++) {
    if (def.methods.get(i).name === name) return true;
  }
  return false;
}

function generateStructAugmentation(def: StructTypeDef, baseDef: StructTypeDef, registry: ITypeRegistry): string {
  let body = "";
  const hasPerFieldReadOnly = def.fields.some((f) => f.readOnly === true);
  def.fields.forEach((field) => {
    if (findField(baseDef, field.name) !== undefined) return;
    const tsType = typeIdToTs(field.typeId, registry);
    const fieldName = propertyName(field.name);
    const isReadOnly = hasPerFieldReadOnly ? field.readOnly === true : isNativeBacked(def);
    const prefix = isReadOnly ? "readonly " : "";
    const optionalMark = field.optional === true ? "?" : "";
    body += `    ${prefix}${fieldName}${optionalMark}: ${tsType};\n`;
  });
  def.methods?.forEach((method) => {
    if (hasMethod(baseDef, method.name)) return;
    const params: string[] = [];
    method.params.forEach((p) => {
      params.push(`${p.name}${p.optional ? "?" : ""}: ${typeIdToTs(p.typeId, registry)}`);
    });
    const returnType = typeIdToTs(method.returnTypeId, registry);
    const fullReturn = method.isAsync ? `Promise<${returnType}>` : returnType;
    body += `    ${method.name}(${params.join(", ")}): ${fullReturn};\n`;
  });
  if (body.length === 0) return "";
  return `  export interface ${def.name} {\n${body}  }\n`;
}

function buildStructAugmentations(baseRegistry: ITypeRegistry, platformRegistry: ITypeRegistry): string {
  let result = "";
  for (const [typeId, def] of platformRegistry.entries()) {
    if (!isStructTypeDef(def)) continue;
    const baseDef = baseRegistry.get(typeId);
    if (!baseDef || !isStructTypeDef(baseDef)) continue;
    result += generateStructAugmentation(def, baseDef, platformRegistry);
  }
  return result;
}

/** Generate the ambient `.d.ts` source that exposes the host's registered types and functions to the user-tile compiler. */
export function buildAmbientDeclarations(types: ITypeRegistry): string {
  return buildAmbientDeclarationsFromRegistry(types);
}

/** Generate the core ambient declaration file for a registry containing only core Wendoo types. */
export function buildCoreAmbientDeclarations(types: ITypeRegistry): string {
  return buildAmbientDeclarationsFromRegistry(types);
}

/** Options that restrict which platform declarations a generated ambient file carries. */
export interface PlatformAmbientOptions {
  /**
   * Predicate selecting which non-core platform types the file declares. When
   * omitted, every non-core platform type is included. Use it to partition a
   * platform surface across several declaration-merging layer files.
   */
  includeType?: (def: TypeDef) => boolean;
  /**
   * Whether to emit augmentations of core structs (for example `Context`).
   * Defaults to true; set false on a layer file that should not carry them.
   */
  includeAugmentations?: boolean;
}

/** Generate a platform ambient declaration file that augments the core Wendoo module declarations. */
export function buildPlatformAmbientDeclarations(
  baseTypes: ITypeRegistry,
  platformTypes: ITypeRegistry,
  options?: PlatformAmbientOptions
): string {
  const includeType = options?.includeType ?? (() => true);
  const includeAugmentations = options?.includeAugmentations ?? true;
  const parts = buildAmbientDeclarationParts(
    platformTypes,
    (def) => baseTypes.get(def.typeId) === undefined && includeType(def)
  );
  const augmentations = includeAugmentations ? buildStructAugmentations(baseTypes, platformTypes) : "";
  return `declare module "wendoo" {\n  interface WendooTypeMap {\n${parts.typeMapEntries}  }\n\n${parts.typeDeclarations}${augmentations}}\n`;
}
