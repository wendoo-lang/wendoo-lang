import type { Scene } from "phaser";

/** Clear space in world pixels around what is drawn on a balloon's texture. */
const MARGIN = 2;

/** Texture pixels to a canvas pixel in a balloon, whose edges then stay crisp where they fall between canvas pixels. */
const BALLOON_DENSITY = 2;

/** How many textures that no bubble shows are kept for the next that needs the same. */
const SPARE_TEXTURES = 48;

/** A texture in the texture manager, and the size in world pixels to show it at. */
interface SizedTexture {
  readonly key: string;
  readonly width: number;
  readonly height: number;
}

/** A texture bubbles share. */
export interface BubbleTexture extends SizedTexture {
  /** Names what is on the texture and the density it is made for. */
  readonly content: string;
}

/**
 * The textures the bubbles beside the creatures of a game are drawn with, each
 * made for one density of the canvas. Bubbles that need the same one share it,
 * and it is kept for a while after the last of them has gone, over a restart of
 * the scene too. Give each one taken back with {@link putBack}. Get them from
 * {@link bubbleTexturesOf}.
 */
export class BubbleTextures {
  /**
   * By content, with the number of bubbles that show each. Of those that none
   * shows, the longest unused comes first.
   */
  private readonly kept = new Map<string, { readonly texture: BubbleTexture; users: number }>();

  constructor(private readonly manager: Phaser.Textures.TextureManager) {}

  /** The texture with `content`, which `make` creates where there is none. */
  take(content: string, make: () => SizedTexture): BubbleTexture {
    let entry = this.kept.get(content);
    if (!entry) {
      entry = { texture: { content, ...make() }, users: 0 };
      this.kept.set(content, entry);
    }
    entry.users++;
    return entry.texture;
  }

  /**
   * The texture of a balloon that `draw` draws in the box from (0, 0) of
   * `width` by `height` world pixels, for `resolution` canvas pixels to a world
   * pixel. Show it with {@link showBalloon}.
   *
   * @param name - Names what is drawn, its size included where that varies.
   */
  takeBalloon(
    scene: Scene,
    name: string,
    { width, height }: { width: number; height: number },
    resolution: number,
    draw: (graphics: Phaser.GameObjects.Graphics) => void
  ): BubbleTexture {
    const key = `tex_${name}_${resolution}`;
    return this.take(key, () => {
      const density = BALLOON_DENSITY * resolution;
      const pixelsAcross = Math.ceil((width + 2 * MARGIN) * density);
      const pixelsDown = Math.ceil((height + 2 * MARGIN) * density);
      const graphics = scene.add.graphics();
      graphics.scaleCanvas(density, density);
      graphics.translateCanvas(MARGIN, MARGIN);
      draw(graphics);
      graphics.generateTexture(key, pixelsAcross, pixelsDown);
      graphics.destroy();
      return { key, width: pixelsAcross / density, height: pixelsDown / density };
    });
  }

  putBack({ content }: BubbleTexture): void {
    const entry = this.kept.get(content)!;
    entry.users--;
    this.kept.delete(content);
    this.kept.set(content, entry);
    const spare = [...this.kept.values()].filter(({ users }) => users === 0);
    if (spare.length <= SPARE_TEXTURES) return;
    const { texture } = spare[0]!;
    this.kept.delete(texture.content);
    // It is gone already where the game is being destroyed.
    if (this.manager.exists(texture.key)) this.manager.remove(texture.key);
  }
}

const texturesOfGames = new WeakMap<Phaser.Textures.TextureManager, BubbleTextures>();

/** The bubble textures of the game `scene` belongs to. */
export function bubbleTexturesOf({ textures }: Scene): BubbleTextures {
  let bubbleTextures = texturesOfGames.get(textures);
  if (!bubbleTextures) {
    bubbleTextures = new BubbleTextures(textures);
    texturesOfGames.set(textures, bubbleTextures);
  }
  return bubbleTextures;
}

/** Canvas pixels to a world pixel in `scene`, which the textures of its bubbles are made for. */
export const canvasDensity = (scene: Scene): number => scene.cameras.main.zoom;

/** Show a balloon's texture on `image` at its size, the point (`x`, `y`) of what was drawn at the image's place. */
export function showBalloon(image: Phaser.GameObjects.Image, texture: BubbleTexture, x: number, y: number): void {
  const { key, width, height } = texture;
  image
    .setTexture(key)
    .setDisplaySize(width, height)
    .setOrigin((x + MARGIN) / width, (y + MARGIN) / height);
}
