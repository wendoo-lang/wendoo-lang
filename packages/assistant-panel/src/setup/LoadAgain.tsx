import type { ProviderAccess } from "./provider-access";

/** What the person can do about a provider whose code did not load. */
export function LoadAgain({ access }: { access: ProviderAccess }) {
  return (
    <div className="flex flex-col items-start gap-3 text-sm text-foreground">
      <p>Check your connection, then try again. If that does not help, save your work and reload the page.</p>
      <button
        type="button"
        data-assistant-load-again
        onClick={() => access.open()}
        className="rounded-md border border-border px-2 py-1 text-xs text-card-foreground pointer-coarse:min-h-11 pointer-coarse:min-w-11"
      >
        Try again
      </button>
    </div>
  );
}
