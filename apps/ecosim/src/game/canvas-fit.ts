import type { Game } from "phaser";
import { WORLD_WIDTH } from "@/brain/world-definition";

/**
 * Most pixels across the canvas of a game that shows the world: three for each pixel of the world. A
 * canvas shown with more pixels than this is stretched to them, so the cost of
 * drawing the world stops growing with the screen.
 */
export const MAX_CANVAS_WIDTH = 3 * WORLD_WIDTH;

/** The canvas is 4 to 3, as the world is, in whole pixels both ways. */
const CANVAS_STEP = { width: 4, height: 3 } as const;

/**
 * Keep the game's canvas as large as fits its parent element, with one canvas
 * pixel for each pixel of the screen up to {@link MAX_CANVAS_WIDTH}. The size
 * is looked at before each step of the game, so a canvas that changes is drawn
 * again before it is seen. Call it once a game in the scale mode `NONE` has booted.
 *
 * The scale manager's size, the size of the cameras and the place of a pointer
 * are in canvas pixels. A scene zooms its camera by the scale manager's width
 * over {@link WORLD_WIDTH} to draw in world pixels.
 *
 * @param mostDensity - Most canvas pixels to a world pixel, asked for on each
 * step. A canvas held to it keeps its place and size on the page.
 */
export function keepCanvasFitted(game: Game, mostDensity: () => number): void {
  const fit = () => fitCanvas(game, mostDensity());
  fit();
  game.events.on("prestep", fit);
}

/** Canvas pixels to a world pixel that {@link keepCanvasFitted} gives the canvas of `game` where nothing holds them down. */
export function canvasDensityWanted(game: Game): number {
  return Math.min(screenWidthOf(game), MAX_CANVAS_WIDTH) / WORLD_WIDTH;
}

/** Pixels of the screen across the place of the canvas, a whole number of {@link CANVAS_STEP}s. 0 while the parent is not laid out. */
function screenWidthOf({ scale }: Game): number {
  const { width, height } = scale.parentSize;
  const steps = Math.floor(
    Math.min(width / CANVAS_STEP.width, height / CANVAS_STEP.height) * window.devicePixelRatio + 1e-6
  );
  return steps * CANVAS_STEP.width;
}

function fitCanvas(game: Game, mostDensity: number): void {
  const { renderer, scale, input } = game;
  // Buffers cannot be made anew without a WebGL context. The first step with it back fits the canvas.
  if (renderer && "contextLost" in renderer && renderer.contextLost) return;

  const screenWidth = screenWidthOf(game);
  if (screenWidth === 0) return;

  const width = Math.min(screenWidth, MAX_CANVAS_WIDTH, mostDensity * WORLD_WIDTH);
  const zoom = screenWidth / window.devicePixelRatio / width;
  const previousWidth = scale.width;
  if (width === previousWidth && zoom === scale.zoom) return;

  scale.resize(width, (width / CANVAS_STEP.width) * CANVAS_STEP.height).setZoom(zoom);
  // A pointer that rests through the change stays at its place in the world.
  for (const pointer of input.pointers) pointer.position.scale(width / previousWidth);
}
