import type { ModelProvider } from "@wendoo/assistant-providers";
import { Button } from "@wendoo/ui/ui/button";
import { Input } from "@wendoo/ui/ui/input";
import { Switch } from "@wendoo/ui/ui/switch";
import { type FormEvent, type ReactNode, type RefObject, useEffect, useId, useRef, useState } from "react";
import type { KeyProblem, LoadedAccessState, ProviderAccess } from "./provider-access";
import { billingLink, keyProblemText, providerPage, setupTitle, standingKeyText } from "./words";

const linkClasses = "text-primary underline underline-offset-2 hover:text-primary/80";

/** What the person is given to connect the assistant with. */
export interface KeySetupProps {
  access: ProviderAccess;
  /** Where `access` stands. A key standing already is one the person can replace or remove here. */
  state: LoadedAccessState;
  /** Set to the heading, which can hold the keyboard. */
  heading: RefObject<HTMLHeadingElement | null>;
  /** Draws the provider's guide, which is markdown the provider's package holds. */
  renderGuide: (markdown: string) => ReactNode;
  /** Called once a key has been checked and kept. */
  onConnected: () => void;
}

/**
 * The provider's guide, and the form its key is pasted into. With a key
 * standing it is where that key is replaced or removed. Leaving it stops a
 * check that is under way.
 */
export function KeySetup({ access, state, heading, renderGuide, onConnected }: KeySetupProps) {
  const { kind, provider } = state;
  return (
    <>
      <h2
        ref={heading}
        tabIndex={-1}
        className="shrink-0 px-3 pt-4 pb-2 text-sm font-semibold text-foreground outline-none"
      >
        {setupTitle(state)}
      </h2>
      {/* On a tall column the guide scrolls and the form stays in view under it; a short one scrolls as a whole. */}
      <div key={kind} data-assistant-setup className="flex min-h-0 grow flex-col overflow-y-auto lg:overflow-hidden">
        <div className="grow px-3 pb-4 lg:min-h-0 lg:overflow-y-auto">
          {kind === "ready" && (
            <div className="mb-2 flex flex-col items-start gap-2 text-sm text-foreground">
              <p>{standingKeyText(provider, state.remembered)}</p>
              <RemoveKeyButton access={access} />
              <RemovalNote provider={provider} />
              <h3 className="mt-2 font-semibold">Getting a new key</h3>
            </div>
          )}
          {renderGuide(provider.guide.body.en!)}
        </div>
        <KeyForm
          provider={provider}
          access={access}
          standing={kind === "ready" ? state : undefined}
          onConnected={onConnected}
        />
      </div>
    </>
  );
}

/** Removes the key that stands, at once. */
export function RemoveKeyButton({ access }: { access: ProviderAccess }) {
  return (
    <Button type="button" variant="outline" size="sm" data-assistant-key-remove onClick={() => access.disconnect()}>
      Remove key
    </Button>
  );
}

/** That removing the key here leaves it working at the provider, with the way to end it there. */
export function RemovalNote({ provider }: { provider: ModelProvider }) {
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
function KeyForm({
  provider,
  access,
  standing,
  onConnected,
}: Pick<KeySetupProps, "access" | "onConnected"> & {
  provider: ModelProvider;
  /** The key the pasted one replaces; absent while there is none. */
  standing: { readonly remembered: boolean } | undefined;
}) {
  const [key, setKey] = useState("");
  const [remembered, setRemembered] = useState(standing?.remembered ?? true);
  const [problem, setProblem] = useState<KeyProblem | undefined>(undefined);
  const [checking, setChecking] = useState<AbortController | undefined>(undefined);
  const field = useRef<HTMLInputElement>(null);
  const id = useId();
  const fieldId = `${id}-key`;
  const problemId = `${id}-problem`;
  const rememberId = `${id}-remember`;
  const rememberNoteId = `${id}-remember-note`;
  const billing = problem === "out-of-credit" ? billingLink(provider) : undefined;

  useEffect(() => () => checking?.abort(), [checking]);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (checking || key.trim().length === 0) return;
    const check = new AbortController();
    setChecking(check);
    setProblem(undefined);
    const outcome = await access.connect(key, remembered, check.signal);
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
    <form onSubmit={submit} className="flex shrink-0 flex-col gap-3 border-t border-border px-3 py-3">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={fieldId} className="text-sm font-medium text-foreground">
          {standing ? `New ${provider.displayName} key` : `${provider.displayName} key`}
        </label>
        <Input
          ref={field}
          id={fieldId}
          data-assistant-key
          // Not a password field: browsers offer to save what is typed in one.
          type="text"
          className="[-webkit-text-security:disc]"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          data-1p-ignore
          data-lpignore="true"
          data-bwignore
          value={key}
          readOnly={checking !== undefined}
          onChange={(event) => {
            setKey(event.target.value);
            setProblem(undefined);
          }}
          aria-invalid={problem !== undefined}
          aria-describedby={problem === undefined ? undefined : problemId}
        />
        <div id={problemId} role="alert" className="text-sm text-destructive empty:hidden">
          {problem !== undefined && (
            <p data-assistant-key-problem={problem}>
              {keyProblemText(problem, provider)}
              {billing && (
                <>
                  {" "}
                  <a href={billing.url} target="_blank" rel="noopener noreferrer" className={linkClasses}>
                    {billing.label}
                  </a>
                </>
              )}
            </p>
          )}
        </div>
      </div>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <label htmlFor={rememberId} className="text-sm font-medium text-foreground">
            Remember on this device
          </label>
          <p id={rememberNoteId} className="text-xs text-muted-foreground">
            {remembered ? "Kept in this browser until you remove it." : "Forgotten when you close this tab."}
          </p>
        </div>
        <Switch
          id={rememberId}
          aria-describedby={rememberNoteId}
          checked={remembered}
          disabled={checking !== undefined}
          onCheckedChange={setRemembered}
        />
      </div>
      <Button
        type="submit"
        data-assistant-connect
        aria-disabled={checking !== undefined}
        disabled={key.trim().length === 0}
      >
        {checking ? "Checking the key..." : standing ? "Use this key" : "Connect"}
      </Button>
      <output className="sr-only">{checking && "Checking the key"}</output>
    </form>
  );
}
