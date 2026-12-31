/**
 * Runs the app's real game in Node: Phaser's own scene manager, scene clock and
 * Matter runner, with the app's scenes and configuration and Phaser's headless
 * renderer. The caller refreshes the screen by hand, at a rate of its choosing.
 * {@link gameScreen} stands in for a renderer where a test needs one.
 * Import this module before anything that imports `phaser`.
 */

import { registerHooks } from "node:module";
import { coreModule, createWendooEnvironment, type WendooEnvironment } from "@wendoo/core/app";
import type { BrainDef } from "@wendoo/core/brain/model";
import type { Archetype } from "@/brain/actor";
import type { Engine } from "@/brain/engine";
import { createEcosimModule } from "@/brain/index";
import type { ObstaclePlacement } from "@/brain/world-definition";
import type { DrawingSteps } from "@/game/drawing-steps";
import type { Playground } from "@/game/scenes/Playground";
import type { SoundOutput } from "@/game/sound-output";
import type { EcosimEnvironmentStore } from "@/services/ecosim-environment-store";

// Node resolves `phaser` to its CommonJS sources, one of whose dependencies is
// not published. The bundle Vite takes is whole.
const PHASER_BUNDLE = new URL("../../node_modules/phaser/dist/phaser.esm.js", import.meta.url).href;
registerHooks({
  resolve: (specifier, context, nextResolve) =>
    specifier === "phaser" ? { url: PHASER_BUNDLE, shortCircuit: true } : nextResolve(specifier, context),
});

/** The time the page's clock shows, in ms. Phaser's runner budgets its steps by it. */
let pageTime = 1000;

/** A 2D canvas context that takes every call and property and draws nothing. */
const canvasContext = new Proxy<Record<PropertyKey, unknown>>(
  {
    measureText: () => ({ width: 10, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }),
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
  },
  { get: (target, key) => (key in target ? target[key] : () => ({})) }
);

/**
 * A renderer for {@link HeadlessGame.attachScreen}. It draws a frame as the
 * number of sprites in it, and every canvas of the page encodes the frame it
 * holds. As a WebGL canvas does, it holds the frame only until the task that
 * drew it ends.
 */
export const gameScreen = {
  frame: "blank",
  /** Frames drawn since the page began. */
  drawn: 0,
  preRender(): void {
    this.frame = "0";
  },
  render(_scene: unknown, children: readonly { type: string }[]): void {
    this.frame = String(children.filter(({ type }) => type === "Sprite").length);
  },
  postRender(): void {
    this.drawn++;
    setTimeout(() => {
      this.frame = "blank";
    }, 0);
  },
  destroy(): void {},
  /** What `toDataURL` of a canvas returns. */
  encode(): string {
    return `data:image/jpeg,${this.frame}`;
  },
};

/**
 * The page's screen: the size in CSS pixels of the element the game stands in,
 * and the pixels of the screen to one of them. A case may change it as the game
 * runs; the game looks at it on each refresh.
 */
export const pageScreen = { width: 1024, height: 768, devicePixelRatio: 1 };

/** An element as large as {@link pageScreen}, or placed and sized by its style where that says so. */
function pageElement(): object {
  const style: Record<string, string> = {};
  const styled = (property: string, otherwise: number) => Number.parseFloat(style[property] ?? "") || otherwise;
  return {
    style,
    getContext: () => canvasContext,
    toDataURL: () => gameScreen.encode(),
    addEventListener: () => {},
    removeEventListener: () => {},
    appendChild: () => {},
    getBoundingClientRect: () => {
      const [x, y] = [styled("marginLeft", 0), styled("marginTop", 0)];
      const [width, height] = [styled("width", pageScreen.width), styled("height", pageScreen.height)];
      return { x, y, left: x, top: y, width, height };
    },
  };
}

/** An image that loads right after it is given a source. Phaser boots once its built-in ones have. */
class LoadedImage {
  onload?: () => void;
  set src(_source: string) {
    setTimeout(() => this.onload?.(), 0);
  }
}

/** The parts of a page Phaser looks at as it loads and boots. */
function installPage(): void {
  const page = {
    document: {
      ...pageElement(),
      createElement: pageElement,
      documentElement: pageElement(),
      body: pageElement(),
      readyState: "complete",
      getElementById: () => null,
    },
    Image: LoadedImage,
    HTMLElement: class {},
    HTMLCanvasElement: class {},
    HTMLVideoElement: class {},
    screen: { width: 1024, height: 768 },
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    focus: () => {},
  };
  Object.assign(globalThis, page);
  const window = Object.create(globalThis, {
    performance: { value: { now: () => pageTime } },
    devicePixelRatio: { get: () => pageScreen.devicePixelRatio },
  });
  Object.assign(globalThis, { window });
}

installPage();
const phaser = await import("phaser");
// The page's bundle publishes `Phaser` as a global, which the scene reads.
Object.assign(globalThis, { Phaser: phaser });
// With no renderer to draw it, a generated texture is blank at the size asked for.
phaser.GameObjects.Graphics.prototype.generateTexture = function (key, width = 1, height = 1) {
  this.scene.textures.createCanvas(key as string, width, height);
  return this;
};
// With no network, a loaded picture is blank at the size asked for, from the moment it is asked for.
phaser.Loader.FileTypesManager.register(
  "svg",
  function (this: Phaser.Loader.LoaderPlugin, key: string, _url: string, size: { width: number; height: number }) {
    if (!this.textureManager.exists(key)) this.textureManager.createCanvas(key, size.width, size.height);
    return this;
  }
);
const { gameConfig, SCENE_BRAIN_STATE_KEY, SOUND_OUTPUT_REGISTRY_KEY, STORE_REGISTRY_KEY } = await import("./main");
const { DRAWING_STEPS_REGISTRY_KEY } = await import("./drawing-pace");

/** What the headless game opens as its project. */
export interface HeadlessGameOptions {
  /** The brains of the project, built against the environment given. */
  brains(environment: WendooEnvironment): Partial<Record<Archetype, BrainDef>>;
  readonly counts: Readonly<Record<Archetype, number>>;
  /** None when absent. */
  readonly obstacles?: readonly ObstaclePlacement[];
  readonly timeScale?: number;
  /** Settles before the project's brains can be read; at once when absent. */
  readonly brainsReadable?: Promise<void>;
  /** What decides how the world is drawn. The game has its own when absent. */
  readonly drawingSteps?: DrawingSteps;
  /** What the sounds are played on, and whether the person has muted them. The game has no sound output when absent. */
  readonly sound?: { readonly output: SoundOutput; isMuted(): boolean };
}

/** The running game, and the hand on its screen's refreshes. */
export interface HeadlessGame {
  readonly scene: Playground;
  /** The engine of the scene as it stands, a new one after each restart. */
  engine(): Engine;
  /** Refresh the screen `count` times, `hz` times a second. */
  refresh(hz: number, count: number): void;
  /** Let the promises that have settled run what waits on them. */
  settle(): Promise<void>;
  /** Give the game {@link gameScreen} as its renderer. Its own refreshes go on drawing nothing. */
  attachScreen(): void;
  destroy(): void;
}

/** Boot the app's game over a project made of `options`, with the parts of the store the game reads, and show its world. */
export async function startHeadlessGame(options: HeadlessGameOptions): Promise<HeadlessGame> {
  const env = createWendooEnvironment({ modules: [coreModule(), createEcosimModule()] });
  const brains = options.brains(env);
  const subscribe = () => () => {};
  const store = {
    env,
    activeProjectManifest: { id: "headless" },
    getObstacles: () => options.obstacles ?? [],
    getDesiredCounts: () => options.counts,
    getUiPreferences: () => ({ timeScale: options.timeScale ?? 1 }),
    getSoundsMuted: () => options.sound?.isMuted() ?? false,
    loadBrainFromProject: async (archetype: Archetype) => {
      await options.brainsReadable;
      return brains[archetype]?.clone();
    },
    saveBrainForArchetype: async () => {},
    flushPendingBrainRebuilds: () => {},
    subscribeToDocRevision: subscribe,
    onProjectUnloading: subscribe,
    onProjectLoaded: subscribe,
    onExternalProjectDataChange: subscribe,
    brainEdits: { setRunner: () => () => {} },
    setPictureSource: () => () => {},
  } as unknown as EcosimEnvironmentStore;
  return startHeadlessGameOver(store, options.sound?.output, options.drawingSteps);
}

/** Boot the app's game over the project open in `store`, with `soundOutput` and `drawingSteps` if any, and refresh the screen twice. */
export async function startHeadlessGameOver(
  store: EcosimEnvironmentStore,
  soundOutput?: SoundOutput,
  drawingSteps?: DrawingSteps
): Promise<HeadlessGame> {
  const game = new phaser.Game({
    ...gameConfig,
    type: phaser.HEADLESS,
    parent: undefined,
    banner: false,
  });
  // The step the game's loop would take, which the game may put its own in front of as it boots.
  game.step = game.headlessStep;
  game.registry.set(STORE_REGISTRY_KEY, store);
  game.registry.set(SCENE_BRAIN_STATE_KEY, () => {});
  game.registry.set(SOUND_OUTPUT_REGISTRY_KEY, soundOutput);
  game.registry.set(DRAWING_STEPS_REGISTRY_KEY, drawingSteps);
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  const refresh = (hz: number, count: number): void => {
    for (let i = 0; i < count; i++) {
      pageTime += 1000 / hz;
      game.step(pageTime, 1000 / hz);
    }
  };
  while (!game.isRunning) await settle();
  refresh(60, 2);
  await settle();

  const scene = game.scene.getScene("Playground") as Playground;
  return {
    scene,
    engine: () => (scene as unknown as { engine: Engine }).engine,
    refresh,
    settle,
    attachScreen: () => {
      Object.assign(game, { renderer: gameScreen });
    },
    destroy: () => {
      game.destroy(true);
      // It goes at its next step, which half the drawing rate takes on every second refresh of a 60 Hz screen.
      refresh(30, 1);
    },
  };
}
