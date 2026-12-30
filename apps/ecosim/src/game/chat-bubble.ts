import type { Scene } from "phaser";
import { type BubbleTexture, bubbleTexturesOf, canvasDensity, showBalloon } from "./bubble-textures";

/** Where chat bubbles lie among the objects of the scene: over everything else. */
const DEPTH = 100;

/** Lengths are in world pixels. */
const PADDING = 6;
const CORNER_RADIUS = 6;
const POINTER_HEIGHT = 6;
const POINTER_HALF_WIDTH = 5;
const EDGE_WIDTH = 1.5;

const WORDS_STYLE = {
  fontFamily: "Arial, sans-serif",
  fontSize: "12px",
  color: "#000000",
  wordWrap: { width: 140 },
  align: "center",
} as const;

/** What a bubble shows, for one density of the canvas. */
interface Drawing {
  readonly resolution: number;
  readonly balloon: BubbleTexture;
  readonly words: BubbleTexture;
}

/**
 * Words in a white balloon whose pointer has its tip at the place of the
 * bubble. Call {@link place} before each drawing of the scene; the bubble is
 * empty until the first call.
 */
export class ChatBubble {
  private readonly bubble: Phaser.GameObjects.Container;
  private images?: { readonly balloon: Phaser.GameObjects.Image; readonly words: Phaser.GameObjects.Image };
  private drawing?: Drawing;

  constructor(
    private readonly scene: Scene,
    private readonly text: string
  ) {
    this.bubble = scene.add.container(0, 0);
    this.bubble.setDepth(DEPTH);
  }

  /** Put the tip of the pointer at (`x`, `y`). */
  place(x: number, y: number): void {
    this.bubble.setPosition(x, y);
    const resolution = canvasDensity(this.scene);
    if (this.drawing?.resolution !== resolution) this.draw(resolution);
  }

  destroy(): void {
    this.bubble.destroy();
    this.putBackTextures();
  }

  /** Show the balloon and the words as drawn for `resolution` canvas pixels to a world pixel. */
  private draw(resolution: number): void {
    const { scene } = this;
    const textures = bubbleTexturesOf(scene);
    const words = textures.take(`words ${resolution} ${this.text}`, () =>
      createWordsTexture(scene, this.text, resolution)
    );
    const width = words.width + 2 * PADDING;
    const height = words.height + 2 * PADDING;
    const size = { width, height: height + POINTER_HEIGHT };
    const balloon = textures.takeBalloon(scene, `chat_balloon_${width}x${height}`, size, resolution, (graphics) =>
      drawBalloon(graphics, width, height)
    );

    if (!this.images) {
      this.images = { balloon: scene.add.image(0, 0, balloon.key), words: scene.add.image(0, 0, words.key) };
      this.bubble.add([this.images.balloon, this.images.words]);
    }
    showBalloon(this.images.balloon, balloon, width / 2, height + POINTER_HEIGHT);
    this.images.words
      .setTexture(words.key)
      .setDisplaySize(words.width, words.height)
      .setOrigin(0.5, 1)
      .setPosition(0, -(POINTER_HEIGHT + PADDING));

    this.putBackTextures();
    this.drawing = { resolution, balloon, words };
  }

  private putBackTextures(): void {
    if (!this.drawing) return;
    const textures = bubbleTexturesOf(this.scene);
    textures.putBack(this.drawing.words);
    textures.putBack(this.drawing.balloon);
    this.drawing = undefined;
  }
}

/**
 * Create the texture of `text`, wrapped and centered, with `resolution` pixels to
 * a world pixel. It is the one Phaser gives a text object, which is itself never shown.
 */
function createWordsTexture(scene: Scene, text: string, resolution: number) {
  const words = scene.make.text({ text, style: { ...WORDS_STYLE, resolution } }, false);
  const { texture, frame, canvas, width, height } = words;
  // A text object leaves its frame without what an image needs to show it: the size of the canvas and a density of 1.
  Object.assign(frame.source, { width: canvas.width, height: canvas.height, resolution: 1 });
  frame.setSize(canvas.width, canvas.height);
  return { key: texture.key, width, height };
}

/** Draw the balloon around a box of `width` by `height` from (0, 0), its pointer under the middle. */
function drawBalloon(graphics: Phaser.GameObjects.Graphics, width: number, height: number): void {
  // The shadow
  graphics.fillStyle(0x000000, 0.12);
  graphics.fillRoundedRect(1, 1, width, height, CORNER_RADIUS);

  graphics.fillStyle(0xffffff, 0.95);
  graphics.fillRoundedRect(0, 0, width, height, CORNER_RADIUS);
  graphics.lineStyle(EDGE_WIDTH, 0x333333, 0.8);
  graphics.strokeRoundedRect(0, 0, width, height, CORNER_RADIUS);

  // The pointer, whose filling opens the edge of the box above it
  const [left, tip, right] = [width / 2 - POINTER_HALF_WIDTH, width / 2, width / 2 + POINTER_HALF_WIDTH];
  graphics.fillTriangle(left, height, right, height, tip, height + POINTER_HEIGHT);
  graphics.lineBetween(left, height, tip, height + POINTER_HEIGHT);
  graphics.lineBetween(tip, height + POINTER_HEIGHT, right, height);
}
