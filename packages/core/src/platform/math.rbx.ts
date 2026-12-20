/// <reference types="@rbxts/types" />

/**
 * Platform-agnostic math operations - Roblox implementation
 */

export const MathOps = {
  ceil: (n: number) => math.ceil(n),
  floor: (n: number) => math.floor(n),
  // JavaScript rounding: a half rounds toward positive infinity, so -2.5 gives -2.
  round: (n: number) => {
    const floored = math.floor(n);
    return n - floored >= 0.5 ? floored + 1 : floored;
  },
  fround: (n: number) => {
    const b = buffer.create(4);
    buffer.writef32(b, 0, n);
    return buffer.readf32(b, 0);
  },
  entropy: () => math.random(),
  min: (a: number, b: number) => (a < b ? a : b),
  max: (a: number, b: number) => (a > b ? a : b),
  clz32: (n: number) => {
    // Count leading zeros for 32-bit integer
    if (n === 0) return 32;
    let count = 0;
    if ((n & 0xffff0000) === 0) {
      count += 16;
      n <<= 16;
    }
    if ((n & 0xff000000) === 0) {
      count += 8;
      n <<= 8;
    }
    if ((n & 0xf0000000) === 0) {
      count += 4;
      n <<= 4;
    }
    if ((n & 0xc0000000) === 0) {
      count += 2;
      n <<= 2;
    }
    if ((n & 0x80000000) === 0) {
      count += 1;
    }
    return count;
  },
  abs: (n: number) => math.abs(n),
  acos: (n: number) => math.acos(n),
  asin: (n: number) => math.asin(n),
  atan: (n: number) => math.atan(n),
  atan2: (y: number, x: number) => math.atan2(y, x),
  cos: (n: number) => math.cos(n),
  exp: (n: number) => math.exp(n),
  log: (n: number) => math.log(n),
  pow: (base: number, exp: number) => math.pow(base, exp),
  bitAnd: (a: number, b: number) => bit32.band(a, b),
  bitOr: (a: number, b: number) => bit32.bor(a, b),
  bitXor: (a: number, b: number) => bit32.bxor(a, b),
  bitNot: (a: number) => bit32.bnot(a),
  leftShift: (a: number, b: number) => bit32.lshift(a, b),
  rightShift: (a: number, b: number) => bit32.arshift(a, b),
  sin: (n: number) => math.sin(n),
  sqrt: (n: number) => math.sqrt(n),
  tan: (n: number) => math.tan(n),
  parseFloat: (value: string) => {
    const num = tonumber(value);
    return num !== undefined ? num : 0 / 0; // NaN
  },
  isNaN: (value: number) => value !== value,
};

export const INFINITY = math.huge;
