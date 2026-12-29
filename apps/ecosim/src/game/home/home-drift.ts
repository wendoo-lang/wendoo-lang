import type { Archetype } from "@/brain/actor";
import { actorBodyRadius } from "@/brain/archetypes";

/** A rectangle in world pixels. */
export interface Area {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** A creature that drifts. Its place is that of its center, in world pixels. */
export interface Drifter {
  readonly archetype: Archetype;
  readonly x: number;
  readonly y: number;
  /** The way it faces and, but for a plant, moves. In radians, as Phaser turns. */
  readonly heading: number;
}

/** A way and how far along it, or a place, in world pixels. */
interface Vector {
  x: number;
  y: number;
}

/** An animal, which moves the way it faces. */
interface Swimmer extends Vector {
  readonly archetype: Archetype;
  heading: number;
  /** World pixels per second. */
  speed: number;
  /** How far its wandering turns it off its way, in radians. */
  wander: number;
}

/** A plant, which sways about `root`. */
interface Plant extends Vector {
  readonly archetype: Archetype;
  readonly heading: number;
  root: Vector;
  /** Where in its sway it starts, in radians. */
  readonly phase: number;
}

type Population = Readonly<Record<Archetype, number>>;

const POPULATION: Population = { carnivore: 1, herbivore: 5, plant: 8 };
/** The population of an area under {@link SMALL_AREA} square world pixels. */
const SMALL_POPULATION: Population = { carnivore: 1, herbivore: 3, plant: 5 };
const SMALL_AREA = 60_000;
/** The population of an area under {@link TINY_AREA} square world pixels. */
const TINY_POPULATION: Population = { carnivore: 1, herbivore: 1, plant: 4 };
const TINY_AREA = 18_000;

/** Longest time in seconds one step moves the creatures by. */
const MAX_STEP = 0.05;

/** Speeds in world pixels per second. */
const CARNIVORE_SPEED = 8;
const HERBIVORE_SPEED = 10;
/** Speed of a herbivore as the carnivore comes into its reach, and what is added by the time they meet. */
const GLIDE_SPEED = { from: 12, more: 24 };

/** Fastest an animal turns, in radians per second. */
const TURN_RATE = 1;

/** Clear space in world pixels that always stays between two bodies, and between a body and the edge of the area. */
const GAP = 4;
/** Distance in world pixels between two bodies under which one turns away from the other, and how strongly. */
const PLANT_REACH = { distance: 14, strength: 2.4 };
const ANIMAL_REACH = { distance: 36, strength: 2.4 };
const CARNIVORE_REACH = { distance: 95, strength: 9 };
/** Distance in world pixels from the edge of the area within which an animal turns back, as far as the area has room for it. */
const EDGE_REACH = 62;
const EDGE_STRENGTH = 2;

/** Farthest a plant sways from its root, in world pixels, and the time in seconds it takes there and back. */
const SWAY = { distance: 2.5, period: 14 };

/** Numbers from 0 up to 1 that follow from `seed` alone. */
function numbersFrom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** `angle` as the same angle from -PI to PI. */
const wrapAngle = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

function populationOf({ width, height }: Area): Population {
  const size = width * height;
  if (size < TINY_AREA) return TINY_POPULATION;
  return size < SMALL_AREA ? SMALL_POPULATION : POPULATION;
}

/**
 * The calm motion of the creatures on the home screen. The animals drift about
 * an area and keep clear of its edges, of the plants and of each other, and
 * herbivores glide off when the carnivore comes near. The plants sway where
 * they stand. No two bodies ever touch. All of it follows from the area, the
 * seed and the steps taken.
 */
export class HomeDrift {
  private readonly population: Population;
  private readonly next: () => number;
  private readonly plants: Plant[];
  private readonly swimmers: Swimmer[];
  private seconds = 0;

  constructor(
    private area: Area,
    seed: number
  ) {
    this.population = populationOf(area);
    this.next = numbersFrom(seed);
    const taken: Vector[] = [];
    const placed = (archetype: Archetype) =>
      Array.from({ length: this.population[archetype] }, () => {
        const place = this.freePlace(taken);
        taken.push(place);
        return { archetype, ...place };
      });
    this.plants = placed("plant").map((plant) => ({
      ...plant,
      root: { x: plant.x, y: plant.y },
      heading: 0,
      phase: 2 * Math.PI * this.next(),
    }));
    this.swimmers = [...placed("herbivore"), ...placed("carnivore")].map((animal) => ({
      ...animal,
      heading: 2 * Math.PI * this.next(),
      speed: 0,
      wander: 0,
    }));
    this.sway();
    this.keepApart();
  }

  /** The creatures, the undermost first. They stay the same objects as they move. */
  get drifters(): readonly Drifter[] {
    return [...this.plants, ...this.swimmers];
  }

  /**
   * Move the creatures into `area`, each to where it was in the one before in
   * proportion. Returns false, and does nothing, when `area` calls for another
   * number of creatures.
   */
  moveInto(area: Area): boolean {
    if (populationOf(area) !== this.population) return false;
    const before = this.area;
    const moved = ({ x, y }: Vector): Vector => ({
      x: area.left + ((x - before.left) / before.width) * area.width,
      y: area.top + ((y - before.top) / before.height) * area.height,
    });
    this.area = area;
    for (const plant of this.plants) plant.root = moved(plant.root);
    for (const animal of this.swimmers) Object.assign(animal, moved(animal));
    this.sway();
    this.keepApart();
    return true;
  }

  /** Move on by `seconds`, or by {@link MAX_STEP} when that is less. */
  advance(seconds: number): void {
    const step = Math.min(seconds, MAX_STEP);
    this.seconds += step;
    this.sway();
    for (const animal of this.swimmers) this.steer(animal, step);
    this.keepApart();
  }

  /** The one of a few random places that is farthest from all of `taken`. */
  private freePlace(taken: readonly Vector[]): Vector {
    const { left, top, width, height } = this.area;
    const edge = 26;
    const places = Array.from({ length: 12 }, () => ({
      x: left + edge + this.next() * (width - 2 * edge),
      y: top + edge + this.next() * (height - 2 * edge),
    }));
    const room = (place: Vector) => Math.min(...taken.map(({ x, y }) => Math.hypot(place.x - x, place.y - y)));
    return places.reduce((best, place) => (room(place) > room(best) ? place : best));
  }

  private sway(): void {
    for (const plant of this.plants) {
      const turn = plant.phase + (2 * Math.PI * this.seconds) / SWAY.period;
      plant.x = plant.root.x + SWAY.distance * Math.cos(turn);
      plant.y = plant.root.y + SWAY.distance * 0.6 * Math.sin(turn);
    }
  }

  private steer(animal: Swimmer, step: number): void {
    const { left, top, width, height } = this.area;
    animal.wander += (this.next() - 0.5) * 2 * step;
    animal.wander *= 1 - 0.7 * step;

    // Where it wants to go: on its way, and a little toward the middle.
    let x = Math.cos(animal.heading + animal.wander) + (left + width / 2 - animal.x) / width;
    let y = Math.sin(animal.heading + animal.wander) + (1.4 * (top + height / 2 - animal.y)) / height;
    let speed = animal.archetype === "carnivore" ? CARNIVORE_SPEED : HERBIVORE_SPEED;

    for (const other of this.drifters) {
      if (other === animal) continue;
      const isFlight = other.archetype === "carnivore";
      const reach = isFlight ? CARNIVORE_REACH : other.archetype === "plant" ? PLANT_REACH : ANIMAL_REACH;
      const away = { x: animal.x - other.x, y: animal.y - other.y };
      const distance = Math.hypot(away.x, away.y);
      const nearness = 1 - (distance - bodies(animal, other)) / reach.distance;
      if (nearness <= 0) continue;
      x += (away.x / distance) * nearness * reach.strength;
      y += (away.y / distance) * nearness * reach.strength;
      if (isFlight) speed = Math.max(speed, GLIDE_SPEED.from + GLIDE_SPEED.more * nearness);
    }

    const reachX = Math.min(EDGE_REACH, width / 4);
    const reachY = Math.min(EDGE_REACH, height / 4);
    const length = Math.hypot(x, y) || 1;
    x = x / length + edgePush(animal.x - left, width, reachX);
    y = y / length + edgePush(animal.y - top, height, reachY);

    const turn = wrapAngle(Math.atan2(y, x) - animal.heading);
    animal.heading = wrapAngle(animal.heading + clamp(turn, -1, 1) * TURN_RATE * step);
    animal.speed += (speed - animal.speed) * 1.5 * step;
    animal.x += Math.cos(animal.heading) * animal.speed * step;
    animal.y += Math.sin(animal.heading) * animal.speed * step;
  }

  /** Move animals off whatever is nearer to them than {@link GAP}, and into the area. */
  private keepApart(): void {
    const { left, top, width, height } = this.area;
    for (let round = 0; round < 8; round++) {
      for (const [index, animal] of this.swimmers.entries()) {
        for (const plant of this.plants) push(animal, plant, 1);
        for (const other of this.swimmers.slice(index + 1)) {
          const part = push(animal, other, 0.5);
          if (part) push(other, animal, 1);
        }
        const edge = actorBodyRadius(animal.archetype) + GAP;
        animal.x = clamp(animal.x, left + edge, left + width - edge);
        animal.y = clamp(animal.y, top + edge, top + height - edge);
      }
    }
  }
}

/** The distance between the centers of two creatures whose bodies touch. */
const bodies = (a: Drifter, b: Drifter) => actorBodyRadius(a.archetype) + actorBodyRadius(b.archetype);

/** Move `animal` away from `other` by `part` of what lacks to {@link GAP}. Returns whether anything lacked. */
function push(animal: Swimmer, other: Drifter, part: number): boolean {
  const away = { x: animal.x - other.x, y: animal.y - other.y };
  const distance = Math.hypot(away.x, away.y);
  const lack = bodies(animal, other) + GAP - distance;
  if (lack <= 0) return false;
  // Two in one place part sideways.
  const way = distance > 0 ? { x: away.x / distance, y: away.y / distance } : { x: 1, y: 0 };
  animal.x += way.x * lack * part;
  animal.y += way.y * lack * part;
  return true;
}

/** The push back into a stretch of `length` from its ends, for a place `along` it: it grows over `reach` toward either end. */
function edgePush(along: number, length: number, reach: number): number {
  return EDGE_STRENGTH * (Math.max(0, 1 - along / reach) - Math.max(0, 1 - (length - along) / reach));
}
