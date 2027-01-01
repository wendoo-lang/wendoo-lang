export interface WendooLogoProps {
  /**
   * `on-dark` draws white letters with pink pupils, for a dark or grape background. `one-color` draws the whole logo
   * in `currentColor`.
   */
  variant: "on-dark" | "one-color";
  /** Classes of the root `<svg>`. Size it with a height and `w-auto`, at least 80px wide. */
  className?: string;
}

/** Outlines of every letter but the e. The geometry of `branding/logo/wendoo-logo.svg`. */
const LETTER_PATHS = [
  "M0 0H15V60.25A24.75 24.75 0 0 0 64.5 60.25V0H79.5V60.25A39.75 39.75 0 0 1 0 60.25zM64.5 0H79.5V60.25A24.75 24.75 0 0 0 129 60.25V0H144V60.25A39.75 39.75 0 0 1 64.5 60.25z",
  "M264 0H279V12.01A46 46 0 0 1 356 46V100H341V46A31 31 0 0 0 279 46V100H264z",
  "M366 50a50 50 0 1 1 100 0a50 50 0 1 1 -100 0zM381 50a35 35 0 1 0 70 0a35 35 0 1 0 -70 0zM451 -46H466V100H451z",
  "M476 50a50 50 0 1 1 100 0a50 50 0 1 1 -100 0zM491 50a35 35 0 1 0 70 0a35 35 0 1 0 -70 0z",
  "M584 50a50 50 0 1 1 100 0a50 50 0 1 1 -100 0zM599 50a35 35 0 1 0 70 0a35 35 0 1 0 -70 0z",
];

/** The outline of the e, whose opening is cut out by the even-odd fill rule. */
const E_PATH =
  "M253.43 57.5A50 50 0 1 0 238.73 85.97L228.31 75.18A35 35 0 0 1 169.81 57.5zM169.81 42.5A35 35 0 0 1 238.19 42.5z";

/** The pupils in the two o's. */
const PUPILS_PATH = "M525.1 44.9a15 15 0 1 1 30 0a15 15 0 1 1 -30 0zM633.1 44.9a15 15 0 1 1 30 0a15 15 0 1 1 -30 0z";

/** The Wendoo logo as inline SVG, 684 x 146 units: 112px wide at 24px tall. Hidden from screen readers; label its parent. */
export function WendooLogo({ variant, className }: WendooLogoProps) {
  const letterColor = variant === "on-dark" ? "#FFFFFF" : "currentColor";
  const pupilColor = variant === "on-dark" ? "#FFB9DE" : "currentColor";
  return (
    <svg viewBox="0 -46 684 146" aria-hidden="true" className={className}>
      <path fill={letterColor} d={LETTER_PATHS.join("")} />
      <path fill={letterColor} fillRule="evenodd" d={E_PATH} />
      <path fill={pupilColor} d={PUPILS_PATH} />
    </svg>
  );
}
