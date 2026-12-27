import type { ServedModel, ServerAccess, ServerConnection } from "@wendoo/assistant-providers";
import { Button } from "@wendoo/ui/ui/button";
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { PresenceDots } from "../conversation/bubbles";
import { NewOwnerNote, PlainField, ProblemNote, RememberSwitch, SecretField } from "./fields";
import type { ProviderViewProps } from "./provider-view";
import type { CheckOutcome } from "./providers";
import { accessProblemOf, keptAccess } from "./providers";
import { contextAdvice, offeredModels } from "./served-models";
import { contextAdviceText, keptText, serverProblemText, standingOwnerText, troubleText } from "./words";

/** What the server is being asked, and how to stop asking. */
interface Asking {
  readonly what: "models" | "connect" | "test";
  readonly stopper: AbortController;
}

/** What came of the last thing asked. */
interface Result {
  readonly of: Asking["what"];
  readonly outcome: Exclude<CheckOutcome, "abandoned">;
}

const askingText: Readonly<Record<Asking["what"], string>> = {
  models: "Looking for models...",
  connect: "Waiting for the model. If the server has to load it first, this can take a few minutes.",
  test: "Waiting for the model. If the server has to load it first, this can take a few minutes.",
};

/**
 * The view of a provider that is a server of the person's own, reached as
 * `server` says: its guide, and where its address, token and model are given.
 * With access standing it is where that is tested, changed or removed. Nothing
 * is asked of the server until the person asks for it, and leaving the view
 * stops whatever is.
 */
export function ServerView({
  onConnected,
  onRemoved,
  provider,
  providers,
  renderGuide,
  server,
  standing,
  use,
}: ProviderViewProps & { server: ServerAccess }) {
  const { listed, trouble } = standing;
  const access = keptAccess(standing);
  const owner = providers.ownerOf(standing);
  const stands = access?.connection.kind === "server" ? access.connection : undefined;
  const [address, setAddress] = useState(stands?.address ?? "");
  const [typedToken, setTypedToken] = useState<string | undefined>(undefined);
  const [models, setModels] = useState<readonly ServedModel[] | undefined>(undefined);
  const [model, setModel] = useState(stands?.model ?? "");
  const [remembered, setRemembered] = useState(access?.remembered ?? true);
  const [asking, setAsking] = useState<Asking | undefined>(undefined);
  const [result, setResult] = useState<Result | undefined>(undefined);
  const field = useRef<HTMLInputElement>(null);
  const testButton = useRef<HTMLButtonElement>(null);
  const modelField = useRef<HTMLSelectElement>(null);
  const id = useId();

  // A token belongs to the server it was given for, and is offered to no other.
  const token = (typedToken ?? (stands?.address === address.trim() ? stands.token : undefined) ?? "").trim();
  /** Whether what is given here outlasts the tab. Only a token makes that a question. */
  const isKept = token === "" || remembered;
  const isBusy = asking !== undefined;
  const chosen = models?.find((each) => each.id === model);
  const advice = chosen && contextAdvice(chosen);

  useEffect(() => () => asking?.stopper.abort(), [asking]);

  useEffect(() => {
    if (models && models.length > 0) modelField.current?.focus();
  }, [models]);

  /** Ask `question` of the server, showing that it is under way and what came of it. */
  const ask = async (
    what: Asking["what"],
    question: (signal: AbortSignal) => Promise<CheckOutcome>
  ): Promise<CheckOutcome> => {
    const stopper = new AbortController();
    setAsking({ what, stopper });
    setResult(undefined);
    const outcome = await question(stopper.signal);
    setAsking((now) => (now?.stopper === stopper ? undefined : now));
    if (outcome !== "abandoned") setResult({ of: what, outcome });
    if (outcome !== "connected") (what === "test" ? testButton : field).current?.focus();
    return outcome;
  };

  const findModels = (event: FormEvent): void => {
    event.preventDefault();
    if (isBusy || address.trim().length === 0) return;
    setModels(undefined);
    void ask("models", async (signal) => {
      try {
        const found = offeredModels(await server.models(address, token || undefined, signal));
        if (signal.aborted) return "abandoned";
        setModels(found);
        setModel((now) => {
          const preferred = found.find((each) => each.id === now) ?? found.find((each) => each.contextLength);
          return (preferred ?? found[0])?.id ?? "";
        });
        return "connected";
      } catch (cause) {
        return signal.aborted ? "abandoned" : accessProblemOf(cause);
      }
    });
  };

  const connect = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (isBusy || !chosen) return;
    const connection: ServerConnection = {
      kind: "server",
      address: address.trim(),
      model: chosen.id,
      ...(token ? { token } : {}),
    };
    const options = { remembered: isKept, use };
    const outcome = await ask("connect", (signal) => providers.connect(listed.id, connection, { ...options, signal }));
    if (outcome === "connected") onConnected();
  };

  const changeServer = (change: () => void): void => {
    change();
    setModels(undefined);
    setResult(undefined);
  };

  /** What is under way for one of `whats`, or what came of it. */
  const stateOf = (...whats: Asking["what"][]): ReactNode => {
    const problem = result && whats.includes(result.of) && result.outcome !== "connected" ? result.outcome : undefined;
    const sentToken = result?.of === "test" ? stands?.token !== undefined : token !== "";
    return (
      <>
        {asking && whats.includes(asking.what) && (
          <div data-assistant-asking={asking.what} className="flex items-center justify-between gap-3 text-sm">
            <PresenceDots />
            <p className="grow text-muted-foreground">{askingText[asking.what]}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-assistant-asking-stop
              onClick={() => asking.stopper.abort()}
            >
              Stop
            </Button>
          </div>
        )}
        <ProblemNote id={`${id}-${whats[0]}-problem`}>
          {problem !== undefined && (
            <div data-assistant-access-problem={problem}>
              <p>{serverProblemText(problem, sentToken)}</p>
              {problem === "unreachable" && provider.guide.unreachable && (
                <div className="text-foreground">{renderGuide(provider.guide.unreachable.en!)}</div>
              )}
            </div>
          )}
        </ProblemNote>
      </>
    );
  };

  return (
    <>
      <div className="grow px-4 pb-4 lg:min-h-0 lg:overflow-y-auto">
        {stands && (
          <div className="mb-4 flex flex-col items-start gap-2 text-sm text-foreground">
            <p className="break-words">
              The assistant can use <strong>{stands.model}</strong> at {stands.address}.{" "}
              {stands.token !== undefined && keptText(access!.remembered)}
            </p>
            {owner && <p data-assistant-owner={owner}>{standingOwnerText(owner, access!.remembered, "connection")}</p>}
            {trouble && !result && <p>{troubleText(trouble, stands)}</p>}
            <div className="flex flex-wrap gap-2">
              <Button
                ref={testButton}
                type="button"
                variant="outline"
                size="sm"
                data-assistant-access-test
                aria-disabled={isBusy}
                className="aria-disabled:opacity-50"
                onClick={() => {
                  if (!isBusy) void ask("test", (signal) => providers.test(listed.id, signal));
                }}
              >
                Test connection
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-assistant-access-remove
                onClick={() => {
                  providers.remove(listed.id);
                  onRemoved();
                }}
              >
                Remove
              </Button>
            </div>
            {stateOf("test")}
            <output data-assistant-test-passed={result?.of === "test" && result.outcome === "connected"}>
              {result?.of === "test" && result.outcome === "connected" && "The model answered."}
            </output>
          </div>
        )}
        {renderGuide(provider.guide.body.en!)}
      </div>
      <form
        onSubmit={models && models.length > 0 ? connect : findModels}
        className="flex shrink-0 flex-col gap-3 border-t border-border px-4 py-3 lg:max-h-[60%] lg:overflow-y-auto"
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-address`} className="text-sm font-medium text-foreground">
            Address of the server
          </label>
          <PlainField
            ref={field}
            id={`${id}-address`}
            data-assistant-server-address
            inputMode="url"
            value={address}
            readOnly={isBusy}
            onChange={(event) => changeServer(() => setAddress(event.target.value))}
            aria-describedby={`${id}-models-problem`}
          />
          <div className="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
            On this computer:
            {server.suggestedAddresses.map((suggested) => (
              <button
                key={suggested.address}
                type="button"
                disabled={isBusy}
                data-assistant-server-suggested={suggested.address}
                onClick={() => changeServer(() => setAddress(suggested.address))}
                className="text-primary underline underline-offset-2 hover:text-primary/80"
              >
                {suggested.name}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-token`} className="text-sm font-medium text-foreground">
            Token, if the server requires one
          </label>
          <SecretField
            id={`${id}-token`}
            data-assistant-server-token
            value={typedToken ?? token}
            readOnly={isBusy}
            onChange={(event) => changeServer(() => setTypedToken(event.target.value))}
          />
        </div>
        {token !== "" && <RememberSwitch remembered={remembered} disabled={isBusy} onChange={setRemembered} />}
        <NewOwnerNote owner={providers.ownerOfNew()} remembered={isKept} what="connection" />
        {models && models.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-model`} className="text-sm font-medium text-foreground">
              Model
            </label>
            <select
              ref={modelField}
              id={`${id}-model`}
              data-assistant-server-model
              value={model}
              disabled={isBusy}
              onChange={(event) => setModel(event.target.value)}
              aria-describedby={advice && `${id}-advice`}
              className="h-10 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground"
            >
              {models.map((each) => (
                <option key={each.id} value={each.id}>
                  {each.id}
                </option>
              ))}
            </select>
            {advice && (
              <p id={`${id}-advice`} data-assistant-context-advice={advice} className="text-sm text-foreground">
                {contextAdviceText(advice, chosen)}
              </p>
            )}
          </div>
        )}
        {models?.length === 0 && (
          <p data-assistant-no-models role="alert" className="text-sm text-destructive">
            The server has no model that can call tools. Download one there, then look again.
          </p>
        )}
        {stateOf("models", "connect")}
        <Button
          type="submit"
          data-assistant-connect={models && models.length > 0 ? "connect" : "models"}
          aria-disabled={isBusy}
          disabled={address.trim().length === 0}
          className="aria-disabled:opacity-50"
        >
          {!models || models.length === 0 ? "Find models" : stands ? "Use this model" : "Connect"}
        </Button>
        <output className="sr-only">{asking && askingText[asking.what]}</output>
      </form>
    </>
  );
}
