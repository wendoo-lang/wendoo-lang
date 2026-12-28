import type { Scene } from "phaser";
import type { Archetype } from "@/brain/actor";
import { ARCHETYPE_NAMES, ARCHETYPES, type ArchetypePhysicsConfig } from "@/brain/archetypes";
import { scaleBrightness } from "@/lib/color";

/** Where the light on the creatures comes from: up, and a little to the right. In radians, as Phaser turns. */
const LIGHT_ANGLE = -Math.PI / 2 + 0.55;
/** How far toward the light the lit circle of a body is moved, as a part of the body's radius. */
const LIT_CIRCLE_SHIFT = 0.3;
/** Brightness of the shaded part of a body, as a part of the body color's own. */
const SHADE_BRIGHTNESS = 0.72;

/**
 * Side in pixels of the texture a circle is drawn on, a body, its eyes or a
 * blip. It has more pixels than the largest canvas of the simulation shows any
 * of them with. A power of two, the only sizes a browser makes the smaller
 * copies for that keep a texture smooth where it is shown much smaller.
 */
const TEXTURE_SIZE = 128;
/** Clear space in a texture around the circle, in units of the circle's radius. */
const TEXTURE_MARGIN = 1;
/** Pixels of the texture to one unit of `radius`. */
const textureDensity = (radius: number) => TEXTURE_SIZE / (2 * (radius + TEXTURE_MARGIN));

/** Texture of a kind's body, drawn upright. */
const bodyTextureKey = (archetype: Archetype) => `tex_${archetype}_body`;
/** Texture of a kind's eyes, facing right, made by {@link createCreatureTextures}. Blank for a plant. */
export const eyesTextureKey = (archetype: Archetype) => `tex_${archetype}_eyes`;

/**
 * Draw a body in the square from (0, 0) of side `2 * radius`: the part of its
 * circle inside an equal circle moved toward the light in `color`, and the
 * crescent left over in a darker tone.
 */
function drawBody(graphics: Phaser.GameObjects.Graphics, { radius, color }: ArchetypePhysicsConfig): void {
  const shift = radius * LIT_CIRCLE_SHIFT;
  // The two circles cross at this angle to either side of the light.
  const tip = Math.acos(shift / 2 / radius);

  // The rim in the shade, closed by the straight line between the crossings.
  // The lit part covers that line.
  graphics.fillStyle(scaleBrightness(color, SHADE_BRIGHTNESS), 1);
  graphics.beginPath();
  graphics.arc(radius, radius, radius, LIGHT_ANGLE + tip, LIGHT_ANGLE - tip + 2 * Math.PI);
  graphics.fillPath();

  // The rim in the light, then the edge of the moved circle back across the body.
  const litX = radius + shift * Math.cos(LIGHT_ANGLE);
  const litY = radius + shift * Math.sin(LIGHT_ANGLE);
  graphics.fillStyle(color, 1);
  graphics.beginPath();
  graphics.arc(radius, radius, radius, LIGHT_ANGLE - tip, LIGHT_ANGLE + tip);
  graphics.arc(litX, litY, radius, LIGHT_ANGLE + Math.PI - tip, LIGHT_ANGLE + Math.PI + tip);
  graphics.fillPath();
}

/** Draw the eyes over a body of `radius` drawn by {@link drawBody}, near the front to show which way it faces. */
function drawEyes(graphics: Phaser.GameObjects.Graphics, radius: number): void {
  graphics.fillStyle(0xffffff, 1);
  graphics.fillCircle(2 * radius - 7.2, radius - 4.5, 5);
  graphics.fillCircle(2 * radius - 7.2, radius + 4.5, 5);
  graphics.fillStyle(0x000000, 1);
  graphics.fillCircle(2 * radius - 5, radius - 3.6, 1.5);
  graphics.fillCircle(2 * radius - 5, radius + 3.6, 1.5);
}

/**
 * Create the texture of a circle of `radius` from what `draw` draws in the
 * square from (0, 0) of side `2 * radius`. Show it at {@link circleTextureScale}.
 * Textures outlive a scene restart, so one that exists is kept.
 */
export function createCircleTexture(
  scene: Scene,
  key: string,
  radius: number,
  draw: (graphics: Phaser.GameObjects.Graphics) => void
): void {
  if (scene.textures.exists(key)) return;
  const graphics = scene.add.graphics();
  const density = textureDensity(radius);
  graphics.scaleCanvas(density, density);
  graphics.translateCanvas(TEXTURE_MARGIN, TEXTURE_MARGIN);
  draw(graphics);
  graphics.generateTexture(key, TEXTURE_SIZE, TEXTURE_SIZE);
  graphics.destroy();
}

/** The scale at which a texture made for a circle of `radius` shows it `scale` times its size in the world. */
export function circleTextureScale(radius: number, scale: number): number {
  return scale / textureDensity(radius);
}

/** Create the textures every kind of creature is drawn with: its body, and its eyes. */
export function createCreatureTextures(scene: Scene): void {
  for (const archetype of ARCHETYPE_NAMES) {
    const { physics } = ARCHETYPES[archetype];
    const { radius } = physics;
    createCircleTexture(scene, bodyTextureKey(archetype), radius, (graphics) => drawBody(graphics, physics));
    createCircleTexture(scene, eyesTextureKey(archetype), radius, (graphics) => {
      if (archetype !== "plant") drawEyes(graphics, radius);
    });
  }
}

/**
 * Add the body of a creature with its center at (`x`, `y`), at its size in the
 * world. Leave it upright as the creature turns, so that its shade stays at the
 * bottom, and draw the eyes right over it. Call {@link createCreatureTextures}
 * first.
 */
export function addBodyImage(scene: Scene, archetype: Archetype, x: number, y: number): Phaser.GameObjects.Image {
  return addCreatureImage(scene, archetype, bodyTextureKey(archetype), x, y);
}

/**
 * Add the eyes that go over an {@link addBodyImage}, facing right. Turn them to
 * the way the creature faces.
 */
export function addEyesImage(scene: Scene, archetype: Archetype, x: number, y: number): Phaser.GameObjects.Image {
  return addCreatureImage(scene, archetype, eyesTextureKey(archetype), x, y);
}

function addCreatureImage(scene: Scene, archetype: Archetype, key: string, x: number, y: number) {
  const { radius, scale } = ARCHETYPES[archetype].physics;
  return scene.add.image(x, y, key).setScale(circleTextureScale(radius, scale));
}
