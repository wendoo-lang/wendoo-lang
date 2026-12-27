import { Button } from "@wendoo/ui/ui/button";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { linkClasses, NewOwnerNote, ProblemNote, RememberSwitch, SecretField } from "./fields";
import type { ProviderViewProps } from "./provider-view";
import type { AccessProblem } from "./providers";
import { keptAccess } from "./providers";
import { keptText, keyProblemText, providerPage, standingOwnerText } from "./words";

/**
 * The view of a provider reached with a key: its guide, and the form the key is
 * pasted into. With a key standing it is where that key is replaced or removed.
 * Leaving it stops a check that is under way.
 */
export function KeyView(props: ProviderViewProps) {
  const { onRemoved, provider, providers, renderGuide, standing } = props;
  const kept = keptAccess(standing);
  const owner = providers.ownerOf(standing);
  return (
    <>
      {/* On a tall column the guide scrolls and the form stays in view under it; a short one scrolls as a whole. */}
      <div className="grow px-4 pb-4 lg:min-h-0 lg:overflow-y-auto">
        {kept && (
          <div className="mb-2 flex flex-col items-start gap-2 text-sm text-foreground">
            <p>A key is set. {keptText(kept.remembered)}</p>
            {owner && <p data-assistant-owner={owner}>{standingOwnerText(owner, kept.remembered, "key")}</p>}
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-assistant-access-remove
              onClick={() => {
                providers.remove(standing.listed.id);
                onRemoved();
              }}
            >
              Remove key
            </Button>
            <RemovalNote {...props} />
            <h3 className="mt-2 font-semibold">Getting a new key</h3>
          </div>
        )}
        {renderGuide(provider.guide.body.en!)}
      </div>
      <KeyForm {...props} />
    </>
  );
}

/** That removing the key here leaves it working at the provider, with the way to end it there. */
function RemovalNote({ provider }: ProviderViewProps) {
  const name = provider.displayName;
  const revokePage = providerPage(provider, "revoke");
  return (
    <p className="text-muted-foreground">
      Removing it here does not disable it at {name}.
      {revokePage !== undefined && (
        <>
          {" "}
          <a href={revokePage} target="_blank" rel="noopener noreferrer" className={linkClasses}>
            Disable or delete it at {name}
          </a>
        </>
      )}
    </p>
  );
}

/** The field a key is pasted into, whether to remember it, and what became of the last try. */
function KeyForm({ onConnected, provider, providers, standing, use }: ProviderViewProps) {
  const { listed } = standing;
  const access = keptAccess(standing);
  const [key, setKey] = useState("");
  const [remembered, setRemembered] = useState(access?.remembered ?? true);
  const [problem, setProblem] = useState<AccessProblem | undefined>(undefined);
  const [checking, setChecking] = useState<AbortController | undefined>(undefined);
  const field = useRef<HTMLInputElement>(null);
  const id = useId();
  const fieldId = `${id}-key`;
  const problemId = `${id}-problem`;

  useEffect(() => () => checking?.abort(), [checking]);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (checking || key.trim().length === 0) return;
    const check = new AbortController();
    setChecking(check);
    setProblem(undefined);
    const connection = { kind: "key", key: key.trim() } as const;
    const outcome = await providers.connect(listed.id, connection, { remembered, use, signal: check.signal });
    if (outcome === "abandoned") return;
    if (outcome === "connected") {
      onConnected();
      return;
    }
    setChecking(undefined);
    setProblem(outcome);
    field.current?.focus();
  };

  return (
    <form onSubmit={submit} className="flex shrink-0 flex-col gap-3 border-t border-border px-4 py-3">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={fieldId} className="text-sm font-medium text-foreground">
          {access ? `New ${provider.displayName} key` : `${provider.displayName} key`}
        </label>
        <SecretField
          ref={field}
          id={fieldId}
          data-assistant-key
          value={key}
          readOnly={checking !== undefined}
          onChange={(event) => {
            setKey(event.target.value);
            setProblem(undefined);
          }}
          aria-invalid={problem !== undefined}
          aria-describedby={problem === undefined ? undefined : problemId}
        />
        <ProblemNote id={problemId}>
          {problem !== undefined && <p data-assistant-access-problem={problem}>{keyProblemText(problem, provider)}</p>}
        </ProblemNote>
      </div>
      <RememberSwitch remembered={remembered} disabled={checking !== undefined} onChange={setRemembered} />
      <NewOwnerNote owner={providers.ownerOfNew()} remembered={remembered} what="key" />
      <Button
        type="submit"
        data-assistant-connect
        aria-disabled={checking !== undefined}
        disabled={key.trim().length === 0}
        className="aria-disabled:opacity-50"
      >
        {checking ? "Checking the key..." : access ? "Use this key" : "Connect"}
      </Button>
      <output className="sr-only">{checking && "Checking the key"}</output>
    </form>
  );
}
