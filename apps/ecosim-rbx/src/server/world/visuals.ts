import { heatColor, packedToColor3 } from "./color";

const BAR_WIDTH_STUDS = 2.4;
const BAR_HEIGHT_STUDS = 0.32;
const BAR_BACKGROUND = Color3.fromRGB(34, 34, 34);
const BUBBLE_WIDTH_STUDS = 8;
const BUBBLE_HEIGHT_STUDS = 2.4;
const BUBBLE_COLOR = Color3.fromRGB(255, 255, 255);
const SOUND_WIDTH_STUDS = 2.8;
const SOUND_HEIGHT_STUDS = 0.8;
const SOUND_COLOR = Color3.fromRGB(255, 236, 160);

/** Clear space in studs between the sound label and what it stands beside or over. */
const SOUND_GAP_STUDS = 0.2;

/**
 * The floating widgets attached to one creature: a speech bubble fed by the
 * `say` actuator, a label with the sound it is making, and an energy bar fed by
 * the engine each tick.
 */
export interface CreatureVisuals {
  /**
   * Shows or hides the speech bubble.
   *
   * @param text - Text to display, or undefined to hide the bubble.
   */
  setSpeech(text: string | undefined): void;
  /**
   * Shows or hides the label of the sound the creature is making.
   *
   * @param name - Name of the sound, or undefined to hide the label.
   */
  setSound(name: string | undefined): void;
  /**
   * Updates the energy bar fill.
   *
   * @param ratio - Energy as a fraction of the maximum, clamped to 0-1.
   */
  setEnergy(ratio: number): void;
  /** Destroys the widgets. */
  destroy(): void;
}

function createEnergyBar(parent: BasePart, offsetStuds: number): { gui: BillboardGui; fill: Frame } {
  const gui = new Instance("BillboardGui");
  gui.Name = "EnergyBar";
  gui.Size = UDim2.fromScale(BAR_WIDTH_STUDS, BAR_HEIGHT_STUDS);
  gui.SizeOffset = new Vector2(0, 0);
  gui.StudsOffsetWorldSpace = new Vector3(0, offsetStuds, 0);
  gui.AlwaysOnTop = true;
  gui.MaxDistance = 250;

  const track = new Instance("Frame");
  track.Size = UDim2.fromScale(1, 1);
  track.BackgroundColor3 = BAR_BACKGROUND;
  track.BackgroundTransparency = 0.25;
  track.BorderSizePixel = 0;
  track.Parent = gui;

  const fill = new Instance("Frame");
  fill.Size = UDim2.fromScale(1, 1);
  fill.BackgroundColor3 = packedToColor3(heatColor(0));
  fill.BorderSizePixel = 0;
  fill.Parent = track;

  gui.Parent = parent;
  return { gui, fill };
}

/** A rounded box of text over `parent`, hidden until its `gui` is enabled. Sizes are in studs. */
function createTextBubble(
  parent: BasePart,
  name: string,
  width: number,
  height: number,
  color: Color3
): { gui: BillboardGui; label: TextLabel } {
  const gui = new Instance("BillboardGui");
  gui.Name = name;
  gui.Size = UDim2.fromScale(width, height);
  gui.AlwaysOnTop = true;
  gui.MaxDistance = 200;
  gui.Enabled = false;

  const label = new Instance("TextLabel");
  label.Size = UDim2.fromScale(1, 1);
  label.BackgroundColor3 = color;
  label.BackgroundTransparency = 0.05;
  label.BorderSizePixel = 0;
  label.TextColor3 = Color3.fromRGB(0, 0, 0);
  label.TextScaled = true;
  label.Font = Enum.Font.GothamMedium;
  label.Text = "";
  label.Parent = gui;

  const corner = new Instance("UICorner");
  corner.CornerRadius = new UDim(0.25, 0);
  corner.Parent = label;

  gui.Parent = parent;
  return { gui, label };
}

/**
 * Attaches an energy bar and a speech bubble above a creature part, and the
 * label of its sound beside it.
 *
 * @param part - The creature part the widgets follow.
 * @param visualRadiusStuds - Radius of the creature, used to clear the widgets
 *   of the body.
 * @returns The widget handle.
 */
export function createCreatureVisuals(part: BasePart, visualRadiusStuds: number): CreatureVisuals {
  const barOffset = visualRadiusStuds + 0.6;
  const bubbleOffset = barOffset + 1.4;
  const bar = createEnergyBar(part, barOffset);
  const bubble = createTextBubble(part, "SpeechBubble", BUBBLE_WIDTH_STUDS, BUBBLE_HEIGHT_STUDS, BUBBLE_COLOR);
  bubble.gui.StudsOffsetWorldSpace = new Vector3(0, bubbleOffset, 0);
  const sound = createTextBubble(part, "SoundLabel", SOUND_WIDTH_STUDS, SOUND_HEIGHT_STUDS, SOUND_COLOR);
  const soundRight = math.max(visualRadiusStuds, BAR_WIDTH_STUDS / 2) + SOUND_GAP_STUDS + SOUND_WIDTH_STUDS / 2;
  const soundOverBubble = (BUBBLE_HEIGHT_STUDS + SOUND_HEIGHT_STUDS) / 2 + SOUND_GAP_STUDS;

  /**
   * Stand the sound label to the right of the creature, or on top of its open
   * speech bubble. `StudsOffset` is measured along the screen, so there the two
   * share the bubble's anchor and stay clear of each other from every camera angle.
   */
  const placeSound = (isSpeaking: boolean): void => {
    sound.gui.StudsOffsetWorldSpace = new Vector3(0, isSpeaking ? bubbleOffset : 0, 0);
    sound.gui.StudsOffset = isSpeaking ? new Vector3(0, soundOverBubble, 0) : new Vector3(soundRight, 0, 0);
  };
  placeSound(false);

  return {
    setSpeech(text: string | undefined): void {
      placeSound(text !== undefined);
      if (text === undefined) {
        bubble.gui.Enabled = false;
        bubble.label.Text = "";
        return;
      }
      bubble.label.Text = text;
      bubble.gui.Enabled = true;
    },
    setSound(name: string | undefined): void {
      sound.label.Text = name ?? "";
      sound.gui.Enabled = name !== undefined;
    },
    setEnergy(ratio: number): void {
      const clamped = math.clamp(ratio, 0, 1);
      bar.fill.Size = UDim2.fromScale(clamped, 1);
      bar.fill.Visible = clamped > 0;
      bar.fill.BackgroundColor3 = packedToColor3(heatColor(1 - clamped));
    },
    destroy(): void {
      bar.gui.Destroy();
      bubble.gui.Destroy();
      sound.gui.Destroy();
    },
  };
}
