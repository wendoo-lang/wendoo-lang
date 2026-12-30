/** `color` as solid as `--brain-rules-area-ground` asks, which is unset where the rules area is not see-through. */
const areaStop = (color: string) => `color-mix(in srgb, ${color} var(--brain-rules-area-ground, 100%), transparent)`;

/**
 * Fill the editor's page desk is laid on, as a CSS `background` value built
 * from the `--color-brain-desk-*` stops. Put it on any surface that has to read
 * as the same desk. It is solid but in a see-through rules area.
 */
export const kBrainDeskFill = `linear-gradient(160deg, ${areaStop("var(--color-brain-desk-from)")} 0%, ${areaStop("var(--color-brain-desk-to)")} 100%)`;

/** The fill of the tile picker's controls and of its wells below the band of tiles: the panel's color, deepened. */
export const kPickerWellFill = "color-mix(in srgb, var(--color-brain-panel) 50%, var(--color-brain-recess))";

/** The colors of the dial's band of tiles, from the crown of its arc down its shoulders: the panel's, lit and then deepened. */
export const kDialBandFills = {
  crown: "color-mix(in srgb, var(--color-brain-accent) 25%, var(--color-brain-panel))",
  middle: "color-mix(in srgb, var(--color-brain-recess) 18%, var(--color-brain-panel))",
  shoulder: "color-mix(in srgb, var(--color-brain-recess) 40%, var(--color-brain-panel))",
} as const;
