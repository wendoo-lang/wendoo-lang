import { Game, Scale, Scene, WEBGL } from "phaser";
import { WORLD_HEIGHT, WORLD_WIDTH } from "@/brain/world-definition";
import { MAX_CANVAS_WIDTH } from "@/game/canvas-fit";
import { addBodyImage, addEyesImage, createCreatureTextures } from "@/game/creature-drawing";
import { destroyGame } from "@/game/destroy-game";
import { Ground } from "@/game/ground";
import { worldLook } from "@/game/world-look";
import { type Area, type Drifter, HomeDrift } from "./home-drift";

/** CSS pixels to a world pixel. The creatures are the larger the more room they have. */
const LEAST_SCALE = 1.5;
const MOST_SCALE = 2;
/** The room the creatures get, in square world pixels, wherever a scale between the two gives it. */
const ROOM = 90_000;
/** CSS pixels the creatures keep from the element they stand clear of, and the most of the room beside it that takes. */
const CLEARANCE = 92;
const MOST_CLEARANCE_SHARE = 1 / 3;
/** What the creatures' first places and their wandering follow from. */
const SEED = 8;

/** Where the world is on the page. */
export interface HomeWorldPlace {
  /** The element the world fills. Its size may change. */
  readonly parent: HTMLElement;
  /** What the creatures keep to the right of, where it stands beside or over `parent` and not under it. */
  readonly clearOf: HTMLElement;
}

/** The running world of the home screen, and the hand on it. */
export interface HomeWorld {
  /** Have the world stand still, or move on from where it stands. */
  setPaused(isPaused: boolean): void;
  destroy(): void;
}

/**
 * Show a calm world in `place`: a few creatures that drift over the ground of
 * the simulation, with no brains and no physics. It is a game of its own, so
 * destroy it when its place goes. It rests while it is scrolled out of view or
 * its page is hidden. Throws where there is no WebGL.
 *
 * @param onShown - Called once, when the world has first been drawn.
 */
export function startHomeWorld(place: HomeWorldPlace, isPaused: boolean, onShown: () => void): HomeWorld {
  const game = new Game({
    type: WEBGL,
    parent: place.parent,
    ...worldLook,
    // All of this world is drawn with textures, whose own edges are smooth.
    render: { ...worldLook.render, antialiasGL: false },
    scale: { mode: Scale.NONE },
    input: { keyboard: false, mouse: false, touch: false, gamepad: false },
    audio: { noAudio: true },
    autoFocus: false,
    banner: false,
    scene: new HomeScene(place),
  });

  let hasBeenDrawn = false;
  let isInView = true;
  /** The loop can be put to sleep once it has taken a step. A hidden page gives it no steps. */
  const rest = () => {
    if (!hasBeenDrawn) return;
    if (isInView && !isPaused) game.loop.wake();
    else game.loop.sleep();
  };
  game.events.once("postrender", () => {
    hasBeenDrawn = true;
    rest();
    onShown();
  });

  // A world at rest is drawn once more, unmoved, where its canvas no longer fits or was lost.
  const redrawAtRest = () => {
    if (hasBeenDrawn && !game.loop.running) game.step(performance.now(), 0);
  };
  const resizes = new ResizeObserver(redrawAtRest);
  resizes.observe(place.parent);
  resizes.observe(place.clearOf);
  if (game.renderer && "gl" in game.renderer) game.renderer.on("restorewebgl", redrawAtRest);

  const views = new IntersectionObserver((entries) => {
    isInView = entries[entries.length - 1]?.isIntersecting ?? isInView;
    rest();
  });
  views.observe(place.parent);

  return {
    setPaused: (paused) => {
      isPaused = paused;
      rest();
    },
    destroy: () => {
      resizes.disconnect();
      views.disconnect();
      destroyGame(game);
    },
  };
}

/** What the page says of a place, in CSS pixels but for the pixel ratio. */
interface Layout {
  readonly width: number;
  readonly height: number;
  /** Width from the left that the creatures stay out of. */
  readonly clear: number;
  readonly pixelRatio: number;
}

/** The layout of a place as it is now, or undefined while it has no size. */
function layoutOf({ parent, clearOf }: HomeWorldPlace): Layout | undefined {
  const { left, bottom, width, height } = parent.getBoundingClientRect();
  if (width < 1 || height < 1) return undefined;
  const beside = clearOf.getBoundingClientRect();
  const taken = beside.right - left;
  const clear = beside.top < bottom ? taken + Math.min(CLEARANCE, (width - taken) * MOST_CLEARANCE_SHARE) : 0;
  return { width, height, clear, pixelRatio: window.devicePixelRatio };
}

/** A creature of {@link HomeDrift} with the images it is drawn as. */
interface DrawnDrifter {
  readonly drifter: Drifter;
  readonly body: Phaser.GameObjects.Image;
  readonly eyes: Phaser.GameObjects.Image;
}

/** The scene of the home screen's world. It frames itself anew before each step, so a change is never seen half done. */
class HomeScene extends Scene {
  private ground: Ground;
  private layout?: Layout;
  private drift?: HomeDrift;
  private creatures: readonly DrawnDrifter[] = [];

  constructor(private readonly place: HomeWorldPlace) {
    super("Home");
  }

  create(): void {
    this.ground = new Ground(this);
    createCreatureTextures(this);
    this.cameras.main.setOrigin(0, 0);
    this.frame();
    this.game.events.on("prestep", this.frame, this);
  }

  update(_time: number, delta: number): void {
    this.ground.advance(delta, 1);
    this.drift?.advance(delta / 1000);
    for (const { drifter, body, eyes } of this.creatures) {
      body.setPosition(drifter.x, drifter.y);
      eyes.setPosition(drifter.x, drifter.y).setRotation(drifter.heading);
    }
  }

  /** Fit the canvas, the camera and the creatures to the place on the page. */
  private frame(): void {
    // Buffers cannot be made anew without a WebGL context. The first step with it back frames the world.
    const { renderer } = this.game;
    if ("contextLost" in renderer && renderer.contextLost) return;
    const layout = layoutOf(this.place);
    if (!layout || isSame(layout, this.layout)) return;
    this.layout = layout;
    const { width, height, clear, pixelRatio } = layout;

    const canvasWidth = Math.min(Math.round(width * pixelRatio), MAX_CANVAS_WIDTH);
    /** CSS pixels to a canvas pixel. */
    const stretch = width / canvasWidth;
    this.scale.resize(canvasWidth, Math.round(height / stretch)).setZoom(stretch);

    const roomy = Math.sqrt(((width - clear) * height) / ROOM);
    const scale = Math.max(
      Math.min(Math.max(roomy, LEAST_SCALE), MOST_SCALE),
      // The camera never shows more than the world.
      width / WORLD_WIDTH,
      height / WORLD_HEIGHT
    );
    const left = (WORLD_WIDTH - width / scale) / 2;
    const top = (WORLD_HEIGHT - height / scale) / 2;
    this.cameras.main.setZoom(scale / stretch).setScroll(left, top);

    this.settle({ left: left + clear / scale, top, width: (width - clear) / scale, height: height / scale });
  }

  /** Have the creatures drift in `area`: the ones there are, or new ones where it calls for another number. */
  private settle(area: Area): void {
    if (this.drift?.moveInto(area)) return;
    this.drift = new HomeDrift(area, SEED);
    for (const { body, eyes } of this.creatures) {
      body.destroy();
      eyes.destroy();
    }
    this.creatures = this.drift.drifters.map((drifter) => ({
      drifter,
      body: addBodyImage(this, drifter.archetype, drifter.x, drifter.y),
      eyes: addEyesImage(this, drifter.archetype, drifter.x, drifter.y),
    }));
  }
}

const isSame = (a: Layout, b: Layout | undefined) =>
  a.width === b?.width && a.height === b.height && a.clear === b.clear && a.pixelRatio === b.pixelRatio;
