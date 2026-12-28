import { Display, type Scene } from "phaser";
import { WORLD_HEIGHT, WORLD_WIDTH } from "@/brain/world-definition";

/** Name of the ground among the objects of its scene. */
export const GROUND_NAME = "ground";

/** Most real time in ms one frame moves the ground by, so that it does not jump after a long one. */
const MAX_FRAME_MS = 100;

interface Point {
  readonly x: number;
  readonly y: number;
}

/** A blob: the place it wanders about, and its radius when it is round and alone. In world pixels. */
interface Blob extends Point {
  readonly radius: number;
}

const LIGHT_BLOBS: readonly Blob[] = [
  { x: 180, y: 200, radius: 125 },
  { x: 500, y: 250, radius: 135 },
  { x: 840, y: 190, radius: 115 },
  { x: 330, y: 570, radius: 130 },
  { x: 720, y: 590, radius: 140 },
];
const DARK_BLOBS: readonly Blob[] = [
  { x: 160, y: 430, radius: 105 },
  { x: 600, y: 420, radius: 110 },
  { x: 880, y: 430, radius: 100 },
];
/** In the order of the shader's arrays. */
const BLOBS = [...LIGHT_BLOBS, ...DARK_BLOBS];
/** Waves a blob moves by: two for each way it wanders, one for its stretch and one for its turn. */
const WAVES_PER_BLOB = 6;

const DOT_COUNT = 40;
const LIGHT_DOT = { key: "tex_ground_dot_light", color: 0xa0b0eb, alpha: 0.2 };
const DARK_DOT = { key: "tex_ground_dot_dark", color: 0x0e122a, alpha: 0.32 };
/** How far a dot goes with the blobs around it, as a part of how far they go. */
const DOT_RIDE = 0.6;
/** Distance in world pixels over which a blob's hold on a dot fades. */
const DOT_REACH = 200;
/** Side in pixels of a dot's texture. A power of two, so that the browser makes smaller copies of it. */
const DOT_TEXTURE_SIZE = 64;
/**
 * Radius in pixels of the circle on a dot's texture. The clear space around it
 * keeps the texture wider than a pixel of the smallest canvas, so no dot is missed.
 */
const DOT_TEXTURE_RADIUS = 16;

/** Passes on the place in the world and the size of a canvas pixel, both in widths of the world. */
const VERTEX_SOURCE = `
precision highp float;
uniform mat4 uProjectionMatrix;
uniform mat4 uViewMatrix;
attribute vec2 inPosition;
varying vec2 place;
varying float pixel;

void main() {
  gl_Position = uProjectionMatrix * uViewMatrix * vec4(inPosition, 1.0, 1.0);
  place = inPosition / ${WORLD_WIDTH}.0;
  pixel = 1.0 / (length(uViewMatrix[0].xy) * ${WORLD_WIDTH}.0);
}
`;

/**
 * Each blob is a field that is 1 on its outline and higher inside. The fields
 * of one tint add up, and the tint covers where the sum is over 1, so blobs
 * that come near flow into one. The edges of the world push the sum down, which
 * keeps every blob inside them. A field is a vec3: its value, then its slope,
 * which gives the distance to the outline for a smooth edge one pixel wide.
 */
const FRAGMENT_SOURCE = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
const vec2 WORLD = vec2(1.0, ${WORLD_HEIGHT / WORLD_WIDTH});
const float EDGE_PUSH = 5.0;
const float EDGE_REACH = 0.02;
uniform vec2 centers[${BLOBS.length}];
uniform vec3 shapes[${BLOBS.length}];
varying vec2 place;
varying float pixel;

float cover(vec3 field) {
  return clamp(0.5 + (field.x - 1.0) / (max(length(field.yz), 0.001) * pixel), 0.0, 1.0);
}

void main() {
  vec2 low = EDGE_PUSH * exp(-place / EDGE_REACH);
  vec2 high = EDGE_PUSH * exp((place - WORLD) / EDGE_REACH);
  vec3 light = -vec3(low.x + low.y + high.x + high.y, (high - low) / EDGE_REACH);
  vec3 dark = light;
  for (int i = 0; i < ${BLOBS.length}; i++) {
    vec2 away = place - centers[i];
    vec3 shape = shapes[i];
    vec2 scaled = vec2(dot(shape.xy, away), dot(shape.yz, away));
    float value = exp(1.0 - dot(away, scaled));
    vec3 field = vec3(value, -2.0 * value * scaled);
    if (i < ${LIGHT_BLOBS.length}) light += field; else dark += field;
  }
  vec4 under = vec4(0.361, 0.424, 0.698, 1.0) * 0.13 * cover(light);
  vec4 over = vec4(0.071, 0.090, 0.204, 1.0) * 0.15 * cover(dark);
  gl_FragColor = over + under * (1.0 - over.a);
}
`;

/**
 * The ground of the world, under everything else in its scene: large blobs that
 * drift, flow into each other and part, as oil does on water, and small dots
 * that ride along. Call {@link advance} on each frame to move it. Every place in
 * it follows from the time it has moved for, so all grounds move alike. It takes
 * no part in physics or input. The scene destroys it on a restart. Without WebGL
 * it has the dots alone.
 */
export class Ground {
  private readonly blobs?: Phaser.GameObjects.Shader;
  private readonly dots: readonly Dot[];
  private seconds = 0;

  constructor(scene: Scene) {
    const ground = scene.add.container().setName(GROUND_NAME).setDepth(-Number.MAX_VALUE);
    if (scene.renderer && "gl" in scene.renderer) {
      const source = new Display.BaseShader(GROUND_NAME, FRAGMENT_SOURCE, VERTEX_SOURCE, {
        centers: { type: "2fv", value: null },
        shapes: { type: "3fv", value: null },
      });
      this.blobs = scene.add.shader(source, 0, 0, WORLD_WIDTH, WORLD_HEIGHT).setOrigin(0, 0);
      ground.add(this.blobs);
    }
    this.dots = Array.from({ length: DOT_COUNT }, (_, i) => createDot(scene, i));
    ground.add(this.dots.map(({ image }) => image));
    this.place();
  }

  /** Move on by a frame of `delta` ms of real time, `timeScale` times as fast as at 1. */
  advance(delta: number, timeScale: number): void {
    this.seconds += (Math.min(delta, MAX_FRAME_MS) / 1000) * timeScale;
    this.place();
  }

  /** Put the blobs and the dots where they are at the time reached. */
  private place(): void {
    const drifts = BLOBS.map((_, i) => driftOf(i, this.seconds));
    this.blobs
      ?.setUniform(
        "centers.value",
        BLOBS.flatMap(({ x, y }, i) => [(x + drifts[i]!.x) / WORLD_WIDTH, (y + drifts[i]!.y) / WORLD_WIDTH])
      )
      .setUniform(
        "shapes.value",
        BLOBS.flatMap(({ radius }, i) => shapeOf(i, radius / WORLD_WIDTH, this.seconds))
      );
    for (const { image, home, holds } of this.dots) {
      const sum = (axis: "x" | "y") => holds.reduce((total, hold, i) => total + hold * drifts[i]![axis], 0);
      image.setPosition(home.x + sum("x"), home.y + sum("y"));
    }
  }
}

/** The part after the point of `index` steps along a sequence that spreads evenly between 0 and 1. */
const spread = (index: number, step: number) => (0.5 + index * step) % 1;

/** Slow wave number `index`, from -1 to 1. Each has its own period, 80 to 170 seconds, and its own start. */
function wave(index: number, seconds: number): number {
  const period = 80 + 90 * spread(index, 0.618034);
  return Math.sin(2 * Math.PI * (seconds / period + spread(index, 0.754878)));
}

/** How far blob `index` is from the place it wanders about, in world pixels. */
function driftOf(index: number, seconds: number): Point {
  const first = index * WAVES_PER_BLOB;
  return {
    x: 50 * wave(first, seconds) + 30 * wave(first + 1, seconds),
    y: 50 * wave(first + 2, seconds) + 30 * wave(first + 3, seconds),
  };
}

/**
 * The ellipse of blob `index` as the matrix [[a, b], [b, c]] that takes a point
 * of its outline, from its center, to 1. Returned as [a, b, c].
 */
function shapeOf(index: number, radius: number, seconds: number): [number, number, number] {
  const first = index * WAVES_PER_BLOB;
  const stretch = 1.2 + 0.15 * wave(first + 4, seconds);
  const angle = 0.7 * wave(first + 5, seconds);
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const along = 1 / (radius * stretch) ** 2;
  const across = (stretch / radius) ** 2;
  return [along * cos ** 2 + across * sin ** 2, (along - across) * cos * sin, along * sin ** 2 + across * cos ** 2];
}

interface Dot {
  readonly image: Phaser.GameObjects.Image;
  /** Where the dot is when no blob has drifted. */
  readonly home: Point;
  /** For each blob, the part of its drift the dot takes. */
  readonly holds: readonly number[];
}

function createDot(scene: Scene, index: number): Dot {
  const { key, color, alpha } = index % 3 === 0 ? DARK_DOT : LIGHT_DOT;
  createDotTexture(scene, key, color);
  const home = { x: spread(index, 0.754878) * WORLD_WIDTH, y: spread(index, 0.56984) * WORLD_HEIGHT };
  const radius = 1 + 1.1 * spread(index, 0.618034);
  const image = scene.add.image(home.x, home.y, key).setAlpha(alpha);
  image.setScale(radius / DOT_TEXTURE_RADIUS);

  const pulls = BLOBS.map(({ x, y }) => Math.exp(-((x - home.x) ** 2 + (y - home.y) ** 2) / DOT_REACH ** 2));
  const total = pulls.reduce((sum, pull) => sum + pull, 0);
  return { image, home, holds: pulls.map((pull) => (DOT_RIDE * pull) / total) };
}

/** Create the texture of a dot in `color`. Textures outlive a scene restart, so one that exists is kept. */
function createDotTexture(scene: Scene, key: string, color: number): void {
  if (scene.textures.exists(key)) return;
  const graphics = scene.add.graphics();
  graphics.fillStyle(color, 1);
  graphics.fillCircle(DOT_TEXTURE_SIZE / 2, DOT_TEXTURE_SIZE / 2, DOT_TEXTURE_RADIUS);
  graphics.generateTexture(key, DOT_TEXTURE_SIZE, DOT_TEXTURE_SIZE);
  graphics.destroy();
}
