import { Switch } from "@wendoo/ui";
import type { ReactNode } from "react";

interface SwitchRowProps {
  id: string;
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  /** What stands right after the label. */
  children?: ReactNode;
}

/** A switch of the dashboard, at the right of its label. */
export function SwitchRow({ id, label, checked, onCheckedChange, children }: SwitchRowProps) {
  return (
    <div className="flex min-h-9 flex-wrap items-center gap-x-1 pointer-coarse:min-h-11">
      <label htmlFor={id} className="cursor-pointer text-sm font-medium">
        {label}
      </label>
      {children}
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onCheckedChange}
        className="ml-auto data-[state=unchecked]:bg-foreground/25"
      />
    </div>
  );
}
