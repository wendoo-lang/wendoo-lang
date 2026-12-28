import type { Scene } from "phaser";
import type { Archetype } from "@/brain/actor";
import { actorBodyRadius } from "@/brain/archetypes";

/** Name of an energy ring among the objects of its scene. */
export const ENERGY_RING_NAME = "energy-ring";

/** Where rings lie among the objects of the scene: over the obstacles, under the creatures at 0. */
const DEPTH = -1;

/** From the edge of a creature's body to the middle of the ring's line, in world pixels, as every width here. */
const GAP = 8;
const TRACK = { color: 0x0d1128, alpha: 0.42, width: 3 };
const ARC_WIDTH = 2.4;
const ENERGY_COLOR = 0xffd166;
const LOW_ENERGY_COLOR = 0xff7078;

/** Energy at and under which the arc has the color of low energy. Energies are parts of a full one. */
const LOW_ENERGY = 0.3;
/** Energy at which the ring of an animal and of a plant begins to show. */
const HUNGRY = { animal: 0.6, plant: 0.5 };
/** How far energy falls from there until the ring shows in full. */
const FADE_RANGE = 0.05;
/** The part of the circle the arc keeps however little energy is left. */
const SHORTEST_ARC = 0.03;
/** Time in ms in which the arc closes most of the way to an energy that has jumped. */
const SETTLE_MS = 120;
/** Least time in ms the ring takes to come in or go. */
const FADE_MS = 300;

/** Largest angle in radians one straight piece of the arc spans. */
const ARC_PIECE = 0.12;
/** Corners of the shape that rounds off an end of the arc. */
const END_CORNERS = 10;

/** Side in pixels of the track's texture. A power of two, so that the browser makes smaller copies of it. */
const TEXTURE_SIZE = 256;

/**
 * The energy of a creature, as an arc around it on a dark track. The arc begins
 * at the top, goes clockwise and shortens as energy falls. Hidden while the
 * creature is well fed. Call {@link update} before each drawing of the scene.
 */
export class EnergyRing {
  private readonly ring: Phaser.GameObjects.Container;
  private readonly arc: Phaser.GameObjects.Graphics;
  private readonly radius: number;
  private readonly hungry: number;
  /** The energy the ring shows, which follows the creature's own. */
  private shown: number;
  private opacity = 0;

  /** @param energy - The creature's energy, from 0 to 1. */
  constructor(scene: Scene, archetype: Archetype, energy: number) {
    this.radius = actorBodyRadius(archetype) + GAP;
    this.hungry = archetype === "plant" ? HUNGRY.plant : HUNGRY.animal;
    this.shown = energy;

    // Clear space around the track, so that its edge is smooth.
    const side = 2 * this.radius + 2 * TRACK.width;
    const track = scene.add.image(0, 0, createTrackTexture(scene, this.radius, side)).setScale(side / TEXTURE_SIZE);
    this.arc = scene.add.graphics();
    this.ring = scene.add.container(0, 0, [track, this.arc]);
    this.ring.setName(ENERGY_RING_NAME).setDepth(DEPTH).setVisible(false);
  }

  /**
   * Put the ring around (`x`, `y`) and show `energy`, from 0 to 1.
   *
   * @param delta - Time in ms since the last call.
   */
  update(x: number, y: number, energy: number, delta: number): void {
    this.shown += (energy - this.shown) * (1 - Math.exp(-delta / SETTLE_MS));
    const due = clamp((this.hungry - this.shown) / FADE_RANGE, 0, 1);
    const step = delta / FADE_MS;
    this.opacity = clamp(due, this.opacity - step, this.opacity + step);
    this.ring.setVisible(this.opacity > 0);
    if (!this.ring.visible) return;
    this.ring.setPosition(x, y).setAlpha(this.opacity);
    this.drawArc();
  }

  destroy(): void {
    this.ring.destroy();
  }

  private drawArc(): void {
    const { arc, radius, shown } = this;
    const span = 2 * Math.PI * Math.max(shown, SHORTEST_ARC);
    const pieces = Math.ceil(span / ARC_PIECE);
    const points = Array.from({ length: pieces + 1 }, (_, i) => {
      const angle = (i / pieces) * span - Math.PI / 2;
      return { x: radius * Math.cos(angle), y: radius * Math.sin(angle) };
    });
    const color = shown > LOW_ENERGY ? ENERGY_COLOR : LOW_ENERGY_COLOR;
    arc.clear().lineStyle(ARC_WIDTH, color).strokePoints(points).fillStyle(color);
    for (const end of [points[0]!, points[pieces]!]) {
      const corners = Array.from({ length: END_CORNERS }, (_, i) => {
        const angle = (2 * Math.PI * i) / END_CORNERS;
        return { x: end.x + (ARC_WIDTH / 2) * Math.cos(angle), y: end.y + (ARC_WIDTH / 2) * Math.sin(angle) };
      });
      arc.fillPoints(corners, true);
    }
  }
}

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

/**
 * Create the texture of a track of `radius` in the middle of a square of side
 * `side`, both in world pixels, and return its key. Textures outlive a scene
 * restart, so one that exists is kept.
 */
function createTrackTexture(scene: Scene, radius: number, side: number): string {
  const key = `tex_energy_track_${radius}`;
  if (scene.textures.exists(key)) return key;
  const graphics = scene.add.graphics();
  graphics.scaleCanvas(TEXTURE_SIZE / side, TEXTURE_SIZE / side);
  graphics.lineStyle(TRACK.width, TRACK.color, TRACK.alpha).strokeCircle(side / 2, side / 2, radius);
  graphics.generateTexture(key, TEXTURE_SIZE, TEXTURE_SIZE);
  graphics.destroy();
  return key;
}
