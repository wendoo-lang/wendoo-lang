import type { Scene } from "phaser";
import { WORLD_HEIGHT, WORLD_WIDTH } from "@/brain/world-definition";
import { GroundBlobs } from "./ground-blobs";
import { BLOBS, driftOf, type Point, spread } from "./ground-field";

/** Name of the ground among the objects of its scene. */
export const GROUND_NAME = "ground";

/** Most real time in ms one frame moves the ground by, so that it does not jump after a long one. */
const MAX_FRAME_MS = 100;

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

/**
 * The ground of the world, under everything else in its scene: large blobs that
 * drift, flow into each other and part, as oil does on water, and small dots
 * that ride along. Call {@link advance} on each frame to move it. Every place in
 * it follows from the time it has moved for, so all grounds move alike. It takes
 * no part in physics or input. The scene destroys it on a restart. Without WebGL
 * it has the dots alone.
 */
export class Ground {
  private readonly blobs?: GroundBlobs;
  private readonly dots: readonly Dot[];
  private seconds = 0;

  constructor(scene: Scene) {
    const ground = scene.add.container().setName(GROUND_NAME).setDepth(-Number.MAX_VALUE);
    if (scene.renderer && "gl" in scene.renderer) {
      this.blobs = new GroundBlobs(scene);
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
    this.blobs?.moveTo(this.seconds);
    for (const { image, home, holds } of this.dots) {
      const sum = (axis: "x" | "y") => holds.reduce((total, hold, i) => total + hold * drifts[i]![axis], 0);
      image.setPosition(home.x + sum("x"), home.y + sum("y"));
    }
  }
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
