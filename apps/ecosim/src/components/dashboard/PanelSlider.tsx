import { cn, Slider } from "@wendoo/ui";
import type { ComponentProps } from "react";

/** The shared slider as the dashboard draws it: a track that shows on a card, in a row high enough to press. */
export function PanelSlider({ className, ...props }: ComponentProps<typeof Slider>) {
  return (
    <Slider
      className={cn(
        "h-9 w-auto min-w-14 flex-1 cursor-pointer pointer-coarse:h-11 [&_[role=slider]]:bg-primary [&>span:first-child]:bg-foreground/25",
        className
      )}
      {...props}
    />
  );
}
