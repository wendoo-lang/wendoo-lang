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
 * again before it is seen. For the `postBoot` callback of a game in the scale
 * mode `NONE`.
 *
 * The scale manager's size, the size of the cameras and the place of a pointer
 * are in canvas pixels. A scene zooms its camera by the scale manager's width
 * over {@link WORLD_WIDTH} to draw in world pixels.
 */
export function keepCanvasFitted(game: Game): void {
  const fit = () => fitCanvas(game);
  fit();
  game.events.on("prestep", fit);
}

function fitCanvas({ renderer, scale, input }: Game): void {
  // Buffers cannot be made anew without a WebGL context. The first step with it back fits the canvas.
  if (renderer && "contextLost" in renderer && renderer.contextLost) return;

  const { width: parentWidth, height: parentHeight } = scale.parentSize;
  const pixelRatio = window.devicePixelRatio;
  const steps = Math.floor(
    Math.min(parentWidth / CANVAS_STEP.width, parentHeight / CANVAS_STEP.height) * pixelRatio + 1e-6
  );
  // The parent has no size while it is not laid out.
  if (steps < 1) return;

  const screenWidth = steps * CANVAS_STEP.width;
  const width = Math.min(screenWidth, MAX_CANVAS_WIDTH);
  const zoom = screenWidth / pixelRatio / width;
  const previousWidth = scale.width;
  if (width === previousWidth && zoom === scale.zoom) return;

  scale.resize(width, (width / CANVAS_STEP.width) * CANVAS_STEP.height).setZoom(zoom);
  // A pointer that rests through the change stays at its place in the world.
  for (const pointer of input.pointers) pointer.position.scale(width / previousWidth);
}
