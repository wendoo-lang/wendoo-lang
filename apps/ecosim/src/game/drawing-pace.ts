import type { Game } from "phaser";
import { canvasDensityWanted, keepCanvasFitted } from "./canvas-fit";
import { DrawingSteps } from "./drawing-steps";
import type { Playground } from "./scenes/Playground";

/** Registry key of the {@link DrawingSteps} a game goes by. One without it has its own. */
export const DRAWING_STEPS_REGISTRY_KEY = "__drawingSteps";

/**
 * Least time in ms between two drawings at half the rate. Every second refresh of
 * a 60 or 75 Hz screen comes after it and every fourth of a 120 or 144 Hz one, and
 * the one before none of them so late that the choice would waver.
 */
const LEAST_INTERVAL = 26;

/**
 * Draw the world of `game` with the effort its {@link DrawingSteps} call for: the
 * canvas as fine as they allow, and on every refresh of the screen or 30 times a
 * second. A refresh that is passed over takes no step of the game, and the next
 * takes the physics steps of both. For the `postBoot` callback of the game.
 */
export function paceDrawing(game: Game): void {
  const steps: DrawingSteps = game.registry.get(DRAWING_STEPS_REGISTRY_KEY) ?? new DrawingSteps();
  const scene = () => game.scene.getScene("Playground") as Playground | null;
  const takeStep = game.step;
  let effort = steps.effort;
  const pace = new PhysicsPace();
  let lastDrawnAt = Number.NEGATIVE_INFINITY;
  let passedOver = 0;

  // The loop of the game is started with this after the callback.
  game.step = (time, delta) => {
    const interval = time - lastDrawnAt;
    if (effort.isHalfRate && interval >= 0 && interval < LEAST_INTERVAL) {
      passedOver += delta;
      return;
    }
    const load = scene()?.drawingLoad();
    steps.addFrame(time, load === undefined ? undefined : { density: canvasDensityWanted(game), load });
    effort = steps.effort;
    pace.follow(scene()?.matter?.world, effort.isHalfRate);
    lastDrawnAt = time;
    takeStep.call(game, time, delta + passedOver);
    passedOver = 0;
  };
  keepCanvasFitted(game, () => effort.mostDensity);
}

/** The frame times in ms the physics begins with at the full rate: few, so that the true ones soon outweigh them. */
const FULL_RATE_TIMES: readonly number[] = new Array(20).fill(1000 / 60);

/**
 * Keeps the pace of the physics over a change between the full drawing rate and
 * half of it. The physics takes its steps by the mean time of the last frames, so
 * the world would run slow or fast for some seconds. At half the rate it begins
 * with times of its own, and at the full rate as if frames had come at 60 Hz. A
 * machine at its limit needs that: with longer times it can settle for more steps
 * to a drawing, and stay slower than it was.
 */
class PhysicsPace {
  private world?: Phaser.Physics.Matter.World;
  /** The rate of the last drawing. */
  private wasHalfRate = false;
  /** The rate the frame times of the physics are of. */
  private timesAreHalfRate = false;

  /** Call before the step of each drawing. */
  follow(world: Phaser.Physics.Matter.World | undefined, isHalfRate: boolean): void {
    if (world !== this.world) this.timesAreHalfRate = false;
    this.world = world;
    // The first drawing after a change comes a frame of the old rate after the last.
    if (world && this.wasHalfRate !== this.timesAreHalfRate) {
      const times = this.wasHalfRate ? [] : [...FULL_RATE_TIMES];
      Object.assign(world.runner, { frameDeltaHistory: times });
      this.timesAreHalfRate = this.wasHalfRate;
    }
    this.wasHalfRate = isHalfRate;
  }
}
