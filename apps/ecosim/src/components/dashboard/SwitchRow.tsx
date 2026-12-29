import { Switch } from "@wendoo/ui";
import type { KeyboardEvent, ReactNode } from "react";

interface SwitchRowProps {
  id: string;
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  /** Called as a press on the switch or its label begins, by pointer or key. A key held down is one press. */
  onPressStart?: () => void;
  /** Turning it true draws the eye to the row once. */
  isNudged?: boolean;
  /** What stands right after the label. */
  children?: ReactNode;
}

/** A switch of the dashboard, at the right of its label. */
export function SwitchRow({
  id,
  label,
  checked,
  onCheckedChange,
  onPressStart,
  isNudged = false,
  children,
}: SwitchRowProps) {
  const startKeyPress = (event: KeyboardEvent) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    if (!event.repeat) onPressStart?.();
    // Each repeat of a held Enter would click again.
    else if (event.key === "Enter") event.preventDefault();
  };
  return (
    <div
      data-nudged={isNudged || undefined}
      className="flex min-h-9 flex-wrap items-center gap-x-1 rounded-lg pointer-coarse:min-h-11 motion-safe:data-nudged:animate-nudge"
    >
      <label htmlFor={id} onPointerDown={onPressStart} className="cursor-pointer text-sm font-medium">
        {label}
      </label>
      {children}
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onCheckedChange}
        onPointerDown={onPressStart}
        onKeyDown={onPressStart && startKeyPress}
        className="ml-auto data-[state=unchecked]:bg-foreground/25"
      />
    </div>
  );
}
