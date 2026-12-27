import { Button } from "@wendoo/ui/ui/button";
import { type ReactNode, useId } from "react";
import type { ProviderStanding, ProvidersState } from "./providers";
import { isReady } from "./providers";
import { accessText, costText, hindranceText, sharedLabel } from "./words";

/** What the list of providers lets the person do. */
export interface ProviderListProps {
  state: ProvidersState;
  /** Put the provider `id` in use. */
  onUse: (id: string) => void;
  /** Open the view of the provider `id`. */
  onOpen: (id: string) => void;
}

/** One group of the list under its heading; nothing at all when it holds no provider. */
function Group({
  name,
  heading,
  standings,
  children,
}: {
  /** Names the group; stable, and never shown. */
  name: string;
  heading: string;
  standings: readonly ProviderStanding[];
  children: (standing: ProviderStanding) => ReactNode;
}) {
  const headingId = useId();
  if (standings.length === 0) return null;
  return (
    <section data-assistant-providers={name} aria-labelledby={headingId} className="flex flex-col gap-2">
      <h3 id={headingId} className="text-sm font-semibold text-foreground">
        {heading}
      </h3>
      <ul className="flex flex-col gap-2">
        {standings.map((standing) => (
          <li
            key={standing.listed.id}
            data-assistant-provider={standing.listed.id}
            className="flex items-stretch gap-2 rounded-lg border border-border bg-card text-card-foreground"
          >
            {children(standing)}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A provider by its name, with who pays and whatever else there is to tell. */
function Description({ standing, isInUse }: { standing: ProviderStanding; isInUse: boolean }) {
  const { access, isShared, listed } = standing;
  const hindrance = (access || isInUse) && hindranceText(standing);
  const reached = access && accessText(access);
  return (
    <span className="flex min-w-0 grow flex-col px-3 py-2 text-left">
      <span className="flex flex-wrap items-center gap-x-2 text-sm font-medium">
        {listed.displayName}
        {isInUse && <span className="rounded-full bg-primary px-2 text-primary-foreground text-xs">In use</span>}
      </span>
      {isShared && (
        <span data-assistant-shared className="text-xs text-muted-foreground">
          {sharedLabel}
        </span>
      )}
      {reached && <span className="break-words text-xs text-muted-foreground">{reached}</span>}
      <span className="text-xs text-muted-foreground">{costText(standing)}</span>
      {hindrance && <span className="text-xs text-destructive">{hindrance}</span>}
    </span>
  );
}

/**
 * The providers of the app by what the person can do with them: the ready ones,
 * one of which is in use, those whose access needs attention, and the rest. It
 * shows what is already known and asks no provider for anything.
 */
export function ProviderList({ state, onUse, onOpen }: ProviderListProps) {
  const isInUse = ({ listed }: ProviderStanding): boolean => state.inUse?.listed.id === listed.id;
  const opener = ({ listed }: ProviderStanding, label: string): ReactNode => (
    <Button
      type="button"
      variant="outline"
      size="sm"
      data-assistant-provider-open={listed.id}
      aria-label={`${label} ${listed.displayName}`}
      className="mr-3 shrink-0 self-center"
      onClick={() => onOpen(listed.id)}
    >
      {label}
    </Button>
  );
  return (
    <div className="flex flex-col gap-5 px-4 py-4">
      <Group name="ready" heading="Ready to use" standings={state.all.filter(isReady)}>
        {(standing) => (
          <>
            <button
              type="button"
              data-assistant-provider-use={standing.listed.id}
              aria-pressed={isInUse(standing)}
              onClick={() => onUse(standing.listed.id)}
              className="flex min-w-0 grow cursor-pointer rounded-lg hover:bg-muted"
            >
              <Description standing={standing} isInUse={isInUse(standing)} />
            </button>
            {opener(standing, "Manage")}
          </>
        )}
      </Group>
      <Group
        name="attention"
        heading="Needs attention"
        standings={state.all.filter((standing) => standing.access && !isReady(standing))}
      >
        {(standing) => (
          <>
            <Description standing={standing} isInUse={isInUse(standing)} />
            {opener(standing, "Fix")}
          </>
        )}
      </Group>
      <Group
        name="add"
        heading={state.all.some(({ access }) => access) ? "Add another" : "Set up one of these"}
        standings={state.all.filter(({ access }) => !access)}
      >
        {(standing) => (
          <>
            <Description standing={standing} isInUse={isInUse(standing)} />
            {opener(standing, "Set up")}
          </>
        )}
      </Group>
    </div>
  );
}
