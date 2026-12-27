import { Input } from "@wendoo/ui/ui/input";
import { Switch } from "@wendoo/ui/ui/switch";
import { type ComponentProps, type ReactNode, useId } from "react";
import type { AccessOwner } from "./providers";
import { keptText, newOwnerText } from "./words";

/** How a link in the setup is drawn. */
export const linkClasses = "text-primary underline underline-offset-2 hover:text-primary/80";

/** A one-line field no browser or password manager corrects, completes or offers to save. */
export function PlainField({ className, ...input }: ComponentProps<typeof Input>) {
  return (
    <Input
      type="text"
      className={className}
      autoComplete="off"
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      data-1p-ignore
      data-lpignore="true"
      data-bwignore
      {...input}
    />
  );
}

/** A {@link PlainField} for a credential, whose characters are not shown. It is no password field, which browsers offer to save. */
export function SecretField(input: Omit<ComponentProps<typeof Input>, "className">) {
  return <PlainField className="[-webkit-text-security:disc]" {...input} />;
}

/** What went wrong with the last try, announced as it appears. Keep it mounted whether or not there is anything to say. */
export function ProblemNote({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <div id={id} role="alert" className="text-sm text-destructive empty:hidden">
      {children}
    </div>
  );
}

/** Whether something outlasts the tab: `label` names it, and `note` says how long it lasts as the switch stands. */
export function DeviceSwitch({
  label,
  note,
  isOn,
  disabled = false,
  onChange,
}: {
  label: string;
  note: string;
  isOn: boolean;
  disabled?: boolean;
  onChange: (isOn: boolean) => void;
}) {
  const id = useId();
  const noteId = `${id}-note`;
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm font-medium text-foreground">
          {label}
        </label>
        <p id={noteId} className="text-xs text-muted-foreground">
          {note}
        </p>
      </div>
      <Switch id={id} aria-describedby={noteId} checked={isOn} disabled={disabled} onCheckedChange={onChange} />
    </div>
  );
}

/** Who will be able to use the key or connection given here; nothing in an app without a sign-in. */
export function NewOwnerNote({
  owner,
  ...access
}: {
  owner: AccessOwner | undefined;
  remembered: boolean;
  what: "key" | "connection";
}) {
  if (owner === undefined) return null;
  return (
    <p data-assistant-new-owner={owner} className="text-xs text-muted-foreground">
      {newOwnerText(owner, access.remembered, access.what)}
    </p>
  );
}

/** Whether the access given here outlasts the tab. */
export function RememberSwitch({
  remembered,
  ...more
}: {
  remembered: boolean;
  disabled: boolean;
  onChange: (remembered: boolean) => void;
}) {
  return <DeviceSwitch label="Remember on this device" note={keptText(remembered)} isOn={remembered} {...more} />;
}
