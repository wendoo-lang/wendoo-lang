import type { Game } from "phaser";

/** Size of a picture, in the 4 to 3 shape of the world. */
const PICTURE_WIDTH = 480;
const PICTURE_HEIGHT = 360;
/** JPEG, because not every browser encodes WebP. */
const PICTURE_TYPE = "image/jpeg";
const PICTURE_QUALITY = 0.8;

/**
 * Take a picture of the game's canvas as its scenes stand, scaled down, as a
 * data URL. The scenes are rendered once more and not updated, so the
 * simulation does not advance. Returns undefined when nothing can be rendered:
 * the game has no renderer, or its WebGL context is lost. Throws when the
 * browser cannot draw or encode the picture.
 */
export function takeGamePicture(game: Game): string | undefined {
  const { renderer } = game;
  if (!renderer || ("gl" in renderer && renderer.gl.isContextLost())) return undefined;

  // A WebGL canvas can be read only in the task that rendered it. These are the
  // render calls of Phaser's `Game.step`, without the game's own render events:
  // the input manager polls the pointer on those.
  renderer.preRender();
  game.scene.render(renderer);
  renderer.postRender();

  // Not every browser averages all the pixels it leaves out, which it need not
  // where it draws at half the size or more. So the canvas is halved until then.
  let picture = game.canvas;
  while (picture.width > 2 * PICTURE_WIDTH) {
    picture = drawnAt(picture, Math.ceil(picture.width / 2), Math.ceil(picture.height / 2));
  }
  return drawnAt(picture, PICTURE_WIDTH, PICTURE_HEIGHT).toDataURL(PICTURE_TYPE, PICTURE_QUALITY);
}

/** A new canvas of `width` by `height` with all of `source` on it. */
function drawnAt(source: HTMLCanvasElement, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("no 2D canvas to draw the picture on");
  context.imageSmoothingQuality = "high";
  context.drawImage(source, 0, 0, width, height);
  return canvas;
}
