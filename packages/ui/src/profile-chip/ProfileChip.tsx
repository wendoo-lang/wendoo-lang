import { LoaderCircle, LogIn, LogOut, UserRound, X } from "lucide-react";
import { useId, useState } from "react";
import { cn } from "../lib/utils";
import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { Switch } from "../ui/switch";
import { initialsOf } from "./initials";

/** A way to sign in that the app offers. */
export interface SignInChoice {
  readonly id: string;
  /** What the person knows it as, for example "Hugging Face". */
  readonly name: string;
}

/** A sign-in the person began that has not brought them in. */
export interface SignInAttempt {
  /** The id of the {@link SignInChoice} it was begun with. */
  readonly choiceId: string;
  readonly state: "waiting" | "failed";
}

/** Props for {@link ProfileChip}. */
export interface ProfileChipProps {
  /** Who is signed in; absent when nobody is. */
  person?: { readonly name: string; readonly pictureUrl?: string };
  /** A line the menu shows under the name of the person who is signed in. */
  personNote?: string;
  choices: readonly SignInChoice[];
  /** The sign-in to show as under way, or the one that failed last. Shown while nobody is signed in. */
  attempt?: SignInAttempt;
  /** Whether a sign-in outlasts the tab. Absent where the person is not offered the setting. */
  staySignedIn?: boolean;
  /** Makes the menu unavailable. */
  disabled?: boolean;
  /** The end of its container's width the chip stands at, and its menu lines up with. Defaults to `start`. */
  align?: "start" | "end";
  /** Runs inside the click, so it may open a window. Also called to start over while a sign-in waits. */
  onSignIn: (choiceId: string) => void;
  /** Ends the wait for a sign-in. */
  onCancel: () => void;
  onSignOut: () => void;
  onStaySignedInChange?: (on: boolean) => void;
  /** Called when the person closes the menu that told them of a failed sign-in. */
  onFailureSeen: () => void;
}

/** The person's picture, or their initials where there is no picture or it does not load. */
function Avatar({ name, pictureUrl }: { name: string; pictureUrl?: string }) {
  const [brokenUrl, setBrokenUrl] = useState<string>();
  if (pictureUrl !== undefined && pictureUrl !== brokenUrl) {
    return (
      <img
        src={pictureUrl}
        alt=""
        referrerPolicy="no-referrer"
        onError={() => setBrokenUrl(pictureUrl)}
        className="h-5 w-5 shrink-0 rounded-full object-cover"
      />
    );
  }
  const initials = initialsOf(name);
  return (
    <span
      aria-hidden="true"
      data-profile-initials
      className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-secondary text-[0.625rem] font-semibold text-secondary-foreground"
    >
      {initials || <UserRound />}
    </span>
  );
}

/**
 * The app's sign-in control: a button that shows who is signed in, or how a
 * sign-in stands, and opens a menu to sign in and out. It takes the width its
 * container leaves it and drops its words where that is too narrow for them.
 */
export function ProfileChip({
  person,
  personNote,
  choices,
  attempt,
  staySignedIn,
  disabled = false,
  align = "start",
  onSignIn,
  onCancel,
  onSignOut,
  onStaySignedInChange,
  onFailureSeen,
}: ProfileChipProps) {
  const [isOpen, setIsOpen] = useState(false);
  const noteId = useId();
  const pending = person ? undefined : attempt;
  const isWaiting = pending?.state === "waiting";
  const hasFailed = pending?.state === "failed";
  const pendingName = choices.find(({ id }) => id === pending?.choiceId)?.name;

  const status = isWaiting ? `Waiting for ${pendingName}` : hasFailed ? "Sign-in failed" : "";
  const label = person?.name ?? (status || "Sign in");
  const note = isWaiting
    ? `Finish in the ${pendingName} window that opened.`
    : hasFailed
      ? `Could not sign in with ${pendingName}.`
      : undefined;

  return (
    <div className={cn("@container flex min-w-0 flex-1", align === "end" && "justify-end")}>
      <DropdownMenu
        open={isOpen && !disabled}
        onOpenChange={(open) => {
          setIsOpen(open);
          if (!open && hasFailed) onFailureSeen();
        }}
      >
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled}
            data-profile-chip={person ? "signed-in" : (pending?.state ?? "signed-out")}
            title={label}
            aria-label={person ? `Profile: ${label}` : label}
            className="h-7 min-w-0 max-w-full gap-1.5 px-1.5 text-[0.8125rem]"
          >
            {person ? (
              <Avatar name={person.name} pictureUrl={person.pictureUrl} />
            ) : isWaiting ? (
              <LoaderCircle className="animate-spin" aria-hidden="true" />
            ) : (
              <UserRound aria-hidden="true" />
            )}
            <span className="hidden truncate @min-[5rem]:block">{isWaiting ? "Waiting..." : label}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align={align} className="w-64" aria-describedby={note ? noteId : undefined}>
          {person && <DropdownMenuLabel className="truncate">{person.name}</DropdownMenuLabel>}
          {person && personNote && <p className="px-2 pb-1.5 text-sm text-muted-foreground">{personNote}</p>}
          {note && (
            <p id={noteId} className="px-2 py-1.5 text-sm text-muted-foreground">
              {note}
            </p>
          )}
          {isWaiting && (
            <DropdownMenuItem onSelect={onCancel}>
              <X aria-hidden="true" />
              Cancel
            </DropdownMenuItem>
          )}
          {!person &&
            choices.map(({ id, name }) => (
              <DropdownMenuItem key={id} onSelect={() => onSignIn(id)}>
                <LogIn aria-hidden="true" />
                {isWaiting ? `Start over with ${name}` : `Sign in with ${name}`}
              </DropdownMenuItem>
            ))}
          {staySignedIn !== undefined && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                role="menuitemcheckbox"
                aria-checked={staySignedIn}
                onSelect={(event) => {
                  // Selecting an entry closes the menu; a setting leaves it open.
                  event.preventDefault();
                  onStaySignedInChange?.(!staySignedIn);
                }}
              >
                Stay signed in on this device
                <Switch
                  checked={staySignedIn}
                  aria-hidden="true"
                  tabIndex={-1}
                  className="pointer-events-none ml-auto"
                />
              </DropdownMenuItem>
            </>
          )}
          {person && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={onSignOut}>
                <LogOut aria-hidden="true" />
                Sign out
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <output data-profile-announcement className="sr-only">
        {status}
      </output>
    </div>
  );
}
