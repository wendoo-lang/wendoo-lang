import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@wendoo/ui/ui/dropdown-menu";
import { type ButtonHTMLAttributes, type RefObject, useRef } from "react";
import type { ProviderStanding, ProvidersState } from "../setup/providers";
import { isReady } from "../setup/providers";
import { costText } from "../setup/words";
import { AssistantGlyph, ChevronGlyph } from "./glyphs";

function SwitcherButton({
  inUse,
  ...button
}: {
  inUse: ProviderStanding;
  ref?: RefObject<HTMLButtonElement | null>;
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  const { displayName } = inUse.listed;
  return (
    <button
      {...button}
      type="button"
      data-assistant-switcher={inUse.listed.id}
      aria-label={`Provider: ${displayName}`}
      title={`Provider: ${displayName}`}
      className="flex min-w-11 max-w-40 items-center gap-1 rounded-md border border-border px-2 py-1.5 [@container_assistant_(width<18rem)]:px-1.5 text-muted-foreground text-xs hover:text-foreground pointer-coarse:min-h-11 group-data-plain/assistant:mr-auto group-data-plain/assistant:min-h-10 group-data-plain/assistant:gap-2 group-data-plain/assistant:border-0 group-data-plain/assistant:text-foreground group-data-plain/assistant:text-sm"
    >
      <span className="hidden group-data-plain/assistant:block">
        <AssistantGlyph />
      </span>
      <span className="truncate">{displayName}</span>
      <ChevronGlyph />
    </button>
  );
}

/**
 * Names the provider in use in the panel's header. It opens a menu of the ready
 * ones, or the providers dialog directly when no other is ready.
 */
export function ProviderSwitcher({
  state,
  inUse,
  button,
  onUse,
  onManage,
}: {
  state: ProvidersState;
  inUse: ProviderStanding;
  /** Set to the control in the header. */
  button: RefObject<HTMLButtonElement | null>;
  /** Put the provider `id` in use. */
  onUse: (id: string) => void;
  /** Open the providers dialog. */
  onManage: () => void;
}) {
  const isLeaving = useRef(false);
  const offered = state.all.filter((standing) => standing === inUse || isReady(standing));
  if (offered.length === 1) {
    return <SwitcherButton ref={button} inUse={inUse} aria-haspopup="dialog" onClick={onManage} />;
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <SwitcherButton ref={button} inUse={inUse} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        // The dialog opens as the menu goes, and holds the keyboard from then on.
        onCloseAutoFocus={(event) => {
          if (isLeaving.current) event.preventDefault();
          isLeaving.current = false;
        }}
      >
        <DropdownMenuRadioGroup value={inUse.listed.id} onValueChange={onUse}>
          {offered.map((standing) => (
            <DropdownMenuRadioItem
              key={standing.listed.id}
              value={standing.listed.id}
              data-assistant-switch-to={standing.listed.id}
            >
              <span className="flex flex-col">
                {standing.listed.displayName}
                <span className="text-xs text-muted-foreground">{costText(standing)}</span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          data-assistant-manage-providers
          onSelect={() => {
            isLeaving.current = true;
            onManage();
          }}
        >
          Manage providers
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
