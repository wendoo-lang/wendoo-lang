import type { Scene } from "phaser";
import type { Archetype } from "@/brain/actor";
import { actorBodyRadius } from "@/brain/archetypes";
import { mixColors } from "@/lib/color";

/** Name of an energy gauge among the objects of its scene. */
export const ENERGY_GAUGE_NAME = "energy-gauge";

/** Where gauges lie among the objects of the scene: over the obstacles, under the creatures at 0. */
const DEPTH = -1;

/**
 * The gauge of each kind of creature. Energies are parts of a full one.
 * `hungry` is the energy at and under which it shows, `gap` the distance in
 * world pixels from the edge of the body to the middle of the gauge, and `half`
 * the angle in radians from its lowest point to either end.
 */
const ANIMAL = { hungry: 0.6, gap: 7, half: 0.88 };
const PLANT = { hungry: 0.5, gap: 6, half: 1.05 };
/** How far energy rises over `hungry` before the gauge hides again. */
const HIDE_MARGIN = 0.03;

/** Widths are in world pixels. */
const TRACK = { color: 0x141a38, alpha: 0.6, width: 6 };
const FILL_WIDTH = 3.6;
/** The part of the gauge that stays filled however little energy is left. */
const SHORTEST_FILL = 0.06;

const GREEN = 0x5ee078;
const YELLOW = 0xffd652;
const RED = 0xff5258;
/** Energy from which the fill is green, down to which it turns yellow, and at and under which it is red. */
const COLOR_ENERGIES = { green: 0.54, yellow: 0.4, red: 0.3 };

/** Time in ms in which the fill closes most of the way to an energy that has jumped. */
const SETTLE_MS = 120;
/** Time in ms the gauge takes to come in or go. */
const FADE_MS = 300;
/** Change of energy too small to see, for which the fill is not drawn anew. */
const UNSEEN_CHANGE = 0.002;

/** Straight pieces along each side of a band, and around each of its ends. */
const SIDE_PIECES = 14;
const END_PIECES = 8;

/**
 * The energy of a creature, as a short curved gauge under it: on a dark,
 * translucent track lies a colored fill, which begins at the left and shortens
 * as energy falls. Hidden while the creature is well fed. Call {@link update}
 * before each drawing of the scene.
 */
export class EnergyGauge {
  private readonly gauge: Phaser.GameObjects.Container;
  private readonly fill: Phaser.GameObjects.Polygon;
  private readonly radius: number;
  private readonly kind: typeof ANIMAL;
  /** The energy the gauge shows, which follows the creature's own. */
  private shown: number;
  /** The energy the fill is drawn for. */
  private drawn?: number;
  private isHungry = false;
  private opacity = 0;

  /** @param energy - The creature's energy, from 0 to 1. */
  constructor(scene: Scene, archetype: Archetype, energy: number) {
    this.kind = archetype === "plant" ? PLANT : ANIMAL;
    this.radius = actorBodyRadius(archetype) + this.kind.gap;
    this.shown = energy;

    const track = scene.add.polygon(0, 0, this.band(1, TRACK.width), TRACK.color, TRACK.alpha).setOrigin(0, 0);
    this.fill = scene.add.polygon(0, 0, this.band(1, FILL_WIDTH), GREEN).setOrigin(0, 0);
    this.gauge = scene.add.container(0, 0, [track, this.fill]);
    this.gauge.setName(ENERGY_GAUGE_NAME).setDepth(DEPTH).setVisible(false);
  }

  /**
   * Put the gauge under a creature at (`x`, `y`) and show `energy`, from 0 to 1.
   *
   * @param delta - Time in ms since the last call.
   */
  update(x: number, y: number, energy: number, delta: number): void {
    this.shown += (energy - this.shown) * (1 - Math.exp(-delta / SETTLE_MS));
    this.isHungry = this.shown <= this.kind.hungry + (this.isHungry ? HIDE_MARGIN : 0);
    const step = delta / FADE_MS;
    this.opacity = this.isHungry ? Math.min(this.opacity + step, 1) : Math.max(this.opacity - step, 0);
    this.gauge.setVisible(this.opacity > 0);
    if (!this.gauge.visible) return;
    this.gauge.setPosition(x, y).setAlpha(this.opacity);
    if (this.drawn === undefined || Math.abs(this.shown - this.drawn) > UNSEEN_CHANGE) this.drawFill();
  }

  destroy(): void {
    this.gauge.destroy();
  }

  private drawFill(): void {
    this.drawn = this.shown;
    this.fill.setTo(this.band(Math.max(this.shown, SHORTEST_FILL), FILL_WIDTH)).setFillStyle(energyColor(this.shown));
  }

  /**
   * The outline of a band with round ends along the gauge, from its left end over
   * `part` of its length, about the center of the creature.
   */
  private band(part: number, width: number): { x: number; y: number }[] {
    const radius = this.radius;
    const { half } = this.kind;
    const left = Math.PI / 2 + half;
    const right = left - 2 * half * part;
    const around = (x: number, y: number, r: number, from: number, to: number, pieces: number) =>
      Array.from({ length: pieces + 1 }, (_, i) => {
        const angle = from + ((to - from) * i) / pieces;
        return { x: x + r * Math.cos(angle), y: y + r * Math.sin(angle) };
      });
    /** The half circle at the end at `angle`, turned from `start` on. Its corners on the sides are left to them. */
    const end = (angle: number, start: number) =>
      around(radius * Math.cos(angle), radius * Math.sin(angle), width / 2, start, start - Math.PI, END_PIECES).slice(
        1,
        -1
      );
    return [
      ...around(0, 0, radius + width / 2, left, right, SIDE_PIECES),
      ...end(right, right),
      ...around(0, 0, radius - width / 2, right, left, SIDE_PIECES),
      ...end(left, left + Math.PI),
    ];
  }
}

/** Green, then yellow, then at once red: orange is the color of a herbivore. */
function energyColor(energy: number): number {
  const { green, yellow, red } = COLOR_ENERGIES;
  if (energy <= red) return RED;
  return mixColors(YELLOW, GREEN, Math.min(Math.max((energy - yellow) / (green - yellow), 0), 1));
}
