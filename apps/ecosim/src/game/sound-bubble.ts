import type { Scene } from "phaser";
import type { Archetype } from "@/brain/actor";
import { actorBodyRadius } from "@/brain/archetypes";
import { ICON_BASE } from "@/brain/icon-base";
import { SOUNDS, type SoundDef } from "@/brain/sounds";
import { WORLD_HEIGHT, WORLD_WIDTH } from "@/brain/world-definition";
import { type BubbleTexture, bubbleTexturesOf, canvasDensity, showBalloon } from "./bubble-textures";

/** Name of a sound bubble among the objects of its scene. */
export const SOUND_BUBBLE_NAME = "sound-bubble";

/** Where sound bubbles lie among the objects of the scene: over the creatures at 0, under the chat bubbles at 100. */
const DEPTH = 99;

/** Lengths are in world pixels. */
const RADIUS = 15.75;
const TAIL_LENGTH = 5;
/** Half the angle in radians the tail takes of the bubble's edge. */
const TAIL_HALF_ANGLE = 0.32;
const EDGE_WIDTH = 1.5;
const PICTURE_SIZE = 29;
/** Clear space between a creature's body and the tip of the tail. */
const GAP = 1;

/** Where the bubble stands from its creature, in radians, before it changes sides at the right edge of the world. */
const UPPER_RIGHT = -Math.PI / 4;
const RIGHT = 0;

/**
 * Side in pixels of the texture a picture is drawn on, more than the largest
 * canvas shows it with. A power of two, so that it is smooth where it is shown
 * smaller.
 */
const TEXTURE_SIZE = 128;

/** Radius of the circle around the bubble, edge and tail included. */
const OUTER_RADIUS = RADIUS + TAIL_LENGTH + EDGE_WIDTH;

const pictureKey = ({ name }: SoundDef) => `tex_sound_${name}`;

/** Load the pictures of the sounds. Call from the `preload` of a scene that runs before any with a {@link SoundBubble}. */
export function loadSoundPictures(scene: Scene): void {
  for (const sound of SOUNDS) {
    scene.load.svg(pictureKey(sound), `${ICON_BASE}/sound_${sound.name}.svg`, {
      width: TEXTURE_SIZE,
      height: TEXTURE_SIZE,
    });
  }
}

/**
 * The picture of the sound a creature is making, in a small round bubble beside
 * it whose tail points at the creature. Hidden while the creature is silent.
 * Call {@link update} before each drawing of the scene.
 */
export class SoundBubble {
  private readonly bubble: Phaser.GameObjects.Container;
  private readonly balloon: Phaser.GameObjects.Image;
  /** The edge of the balloon, over the picture, whose white margin may reach under it. */
  private readonly edge: Phaser.GameObjects.Image;
  private readonly picture: Phaser.GameObjects.Image;
  /** From the center of the creature to that of the bubble. */
  private readonly distance: number;
  /** The sound the picture is of. */
  private shown?: SoundDef;
  /** What the balloon and its edge show, for one density of the canvas, while the bubble is in sight. */
  private drawing?: { readonly resolution: number; readonly balloon: BubbleTexture; readonly edge: BubbleTexture };

  constructor(
    private readonly scene: Scene,
    archetype: Archetype
  ) {
    this.distance = actorBodyRadius(archetype) + GAP + TAIL_LENGTH + RADIUS;
    this.balloon = scene.add.image(0, 0, "__DEFAULT");
    this.edge = scene.add.image(0, 0, "__DEFAULT");
    this.picture = scene.add.image(0, 0, pictureKey(SOUNDS[0]!));
    this.bubble = scene.add.container(0, 0, [this.balloon, this.picture, this.edge]);
    this.bubble.setName(SOUND_BUBBLE_NAME).setDepth(DEPTH).setVisible(false);
  }

  /**
   * Show the picture of `sound` beside a creature at (`x`, `y`), or hide the
   * bubble when there is none. It stands at the upper right; straight at the
   * right while the creature speaks, clear of its chat bubble; and on the left
   * where the right would reach over the edge of the world.
   */
  update(x: number, y: number, sound: SoundDef | undefined, isSpeaking: boolean): void {
    this.bubble.setVisible(sound !== undefined);
    if (!sound) {
      this.putBackTextures();
      return;
    }
    const resolution = canvasDensity(this.scene);
    if (this.drawing?.resolution !== resolution) this.drawBalloon(resolution);
    if (sound !== this.shown) {
      this.shown = sound;
      this.picture.setTexture(pictureKey(sound)).setDisplaySize(PICTURE_SIZE, PICTURE_SIZE);
    }
    const angle = isSpeaking ? RIGHT : UPPER_RIGHT;
    const across = this.distance * Math.cos(angle);
    const reach = RADIUS + EDGE_WIDTH;
    const centerX = x + across + reach > WORLD_WIDTH ? x - across : x + across;
    const centerY = Math.max(reach, Math.min(y + this.distance * Math.sin(angle), WORLD_HEIGHT - reach));
    this.bubble.setPosition(centerX, centerY);
    const towardCreature = Math.atan2(y - centerY, x - centerX);
    this.balloon.setRotation(towardCreature);
    this.edge.setRotation(towardCreature);
  }

  destroy(): void {
    this.bubble.destroy();
    this.putBackTextures();
  }

  /** Show the balloon and its edge as drawn for `resolution` canvas pixels to a world pixel. */
  private drawBalloon(resolution: number): void {
    const { scene } = this;
    const textures = bubbleTexturesOf(scene);
    const size = { width: 2 * OUTER_RADIUS, height: 2 * OUTER_RADIUS };
    const balloon = textures.takeBalloon(scene, "sound_balloon", size, resolution, (graphics) => {
      graphics.fillStyle(0xffffff, 0.95);
      traceBalloon(graphics).fillPath();
    });
    const edge = textures.takeBalloon(scene, "sound_balloon_edge", size, resolution, (graphics) => {
      graphics.lineStyle(EDGE_WIDTH, 0x333333, 0.8);
      traceBalloon(graphics).strokePath();
    });
    showBalloon(this.balloon, balloon, OUTER_RADIUS, OUTER_RADIUS);
    showBalloon(this.edge, edge, OUTER_RADIUS, OUTER_RADIUS);
    this.putBackTextures();
    this.drawing = { resolution, balloon, edge };
  }

  private putBackTextures(): void {
    if (!this.drawing) return;
    const textures = bubbleTexturesOf(this.scene);
    textures.putBack(this.drawing.balloon);
    textures.putBack(this.drawing.edge);
    this.drawing = undefined;
  }
}

/** Lay the outline of the bubble as the path of `graphics`, in the square from (0, 0) and with its tail to the right. */
function traceBalloon(graphics: Phaser.GameObjects.Graphics): Phaser.GameObjects.Graphics {
  return graphics
    .beginPath()
    .arc(OUTER_RADIUS, OUTER_RADIUS, RADIUS, TAIL_HALF_ANGLE, 2 * Math.PI - TAIL_HALF_ANGLE)
    .lineTo(OUTER_RADIUS + RADIUS + TAIL_LENGTH, OUTER_RADIUS)
    .closePath();
}
