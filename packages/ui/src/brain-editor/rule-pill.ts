/** Surface, hover, ink, and border of the rule row's round pills: a rule's number and each side's add-tile button. */
export const kPillChromeClasses =
  "bg-brain-pill hover:bg-brain-pill-hover text-brain-pill-ink border-2 border-brain-pill-edge";

/**
 * The properties a round pill animates: its hover growth, its surface, its edge,
 * its ink, and the outward step its focus outline takes. The outline's colour is
 * not among them, so the focus mark paints at its own colour on the first frame.
 */
export const kPillTransitionClasses =
  "transition-[scale,background-color,border-color,color,outline-offset] duration-150";
