import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import type {
  ModelProvider,
  ServerFault,
  SessionAccess,
  SessionConnection,
  SignInResult,
} from "@wendoo/assistant-providers";
import { ServerError } from "@wendoo/assistant-providers";
import type { KeptConnection, ProviderNews, ProviderStorage, StoredAccess } from "./provider-storage";

/** The app's own sign-in, as a provider that is reached with it needs it. */
export interface ListedSession {
  /** The sign-in as it stands. Reading it must not need the provider's code. */
  readonly access: SessionAccess;
  /** Sign the person out of the app, and so of the assistant. */
  readonly signOut: () => Promise<void>;
}

/** A provider an app offers, with what the person is told of it before its code is loaded. */
export interface ListedProvider {
  /** The {@link ModelProvider.id} of the provider. */
  readonly id: string;
  readonly displayName: string;
  /** What a request costs the person: it is billed to their account with the provider, or it is free. */
  readonly cost: "own-account" | "none";
  /** The sign-in the provider is reached with. Give it for a provider whose access is a session, and for no other. */
  readonly session?: ListedSession;
  /**
   * Loads the provider's code. Import its entry in here, so the page does not
   * load the vendor's code before it is wanted.
   */
  readonly load: () => Promise<ModelProvider>;
}

/** The access of a person who is signed in. One object stands for one sign-in, until they sign out. */
export interface SignedInAccess {
  readonly connection: SessionConnection;
}

/** A person's access to a provider: what the app keeps of theirs, or that they are signed in. */
export type ProviderAccess = StoredAccess | SignedInAccess;

/**
 * What is wrong with access that worked before: it was refused, the person's
 * server did not answer, their sign-in has expired, or it lacks the permission
 * the provider needs.
 */
export type AccessTrouble = "credential-rejected" | "unreachable" | "expired" | "needs-permission";

/**
 * A sign-in the person began in the assistant that has not brought them in: it
 * waits in its window, they seem to have left the window, or it failed. One whose
 * window was left can still be finished there.
 */
export type SignInStanding = "waiting" | "left" | "failed";

/** Where the person stands with one provider. A new object whenever anything in it changes. */
export interface ProviderStanding {
  readonly listed: ListedProvider;
  /** The provider's code; absent until it is loaded. */
  readonly provider?: ModelProvider | undefined;
  /** Whether the last try to load the code failed. */
  readonly didNotLoad: boolean;
  /** The person's access; absent while there is none. */
  readonly access?: ProviderAccess | undefined;
  /** What was wrong when the access was last used; absent while nothing is known to be. */
  readonly trouble?: AccessTrouble | undefined;
  /** How a sign-in to the provider begun in the assistant stands; absent while there is none to show. */
  readonly signIn?: SignInStanding | undefined;
}

/** Every provider of the app, in the order the app lists them, and the one the assistant runs on. */
export interface ProvidersState {
  readonly all: readonly ProviderStanding[];
  /**
   * The provider the person chose, while they have access to it. One reached with
   * a sign-in stays in use, without access, while the person is signed out.
   */
  readonly inUse: ProviderStanding | undefined;
}

/** Why access was not taken: a key without the form of one, what the provider said, or what is wrong with a server. */
export type AccessProblem = "not-a-key" | ProviderErrorCode | ServerFault;

/** What came of a check: the access is good, the check was aborted, or why the access is not taken. */
export type CheckOutcome = "connected" | "abandoned" | AccessProblem;

/** How new access is taken up. */
export interface ConnectOptions {
  /** Whether it is to outlast the tab. */
  readonly remembered: boolean;
  /** Whether to put the provider in use where another already is. With none in use it is put in use anyway. */
  readonly use: boolean;
  /** Stops the check. */
  readonly signal: AbortSignal;
}

/** The problem `cause` stands for, as closely as it is known. */
export function accessProblemOf(cause: unknown): AccessProblem {
  if (cause instanceof ServerError) return cause.fault;
  return cause instanceof ProviderError ? cause.code : ProviderErrorCode.Unreachable;
}

/**
 * Whether `problem`, met while checking `connection`, is a reason not to take it.
 * A key is turned down only when the provider refused it or could not be asked:
 * any other answer is about the account, which the person can put right later. A
 * server has to run the model.
 */
function isAgainst({ kind }: KeptConnection, problem: AccessProblem): boolean {
  return (
    kind === "server" || problem === ProviderErrorCode.CredentialRejected || problem === ProviderErrorCode.Unreachable
  );
}

function isSame(a: KeptConnection, b: KeptConnection): boolean {
  if (a.kind === "key") return b.kind === "key" && a.key === b.key;
  return b.kind === "server" && a.address === b.address && a.model === b.model && a.token === b.token;
}

/** The access of `standing` as the app keeps it; `undefined` where there is none, or it is a sign-in. */
export function keptAccess({ access }: ProviderStanding): StoredAccess | undefined {
  return access && "remembered" in access ? access : undefined;
}

/** Whether `standing` has access that nothing is known to be wrong with. */
export function isReady({ access, trouble }: ProviderStanding): boolean {
  return access !== undefined && trouble === undefined;
}

/** Where the person stands with the sign-in `access`, given how they stood `before`. */
function signInStanding(
  { access }: ListedSession,
  before: Pick<ProviderStanding, "access" | "trouble">
): Pick<ProviderStanding, "access" | "trouble"> {
  const state = access.state();
  if (state === "signed-out") return { access: undefined, trouble: undefined };
  const held = before.access ?? { connection: { kind: "session" } };
  if (state !== "ready") return { access: held, trouble: state };
  return {
    access: held,
    trouble: before.trouble === ProviderErrorCode.CredentialRejected ? before.trouble : undefined,
  };
}

/**
 * The providers an app offers, the person's access to each, and which one the
 * assistant runs on. The one place that knows any of it: the panel, the dialog
 * and the settings draw its state. It follows what other tabs do for as long as
 * the page lives, contacts a provider only to check access, and never puts a
 * credential in an error or a log.
 */
export class Providers {
  private state: ProvidersState;
  private chosenId: string | undefined;
  private readonly loading = new Map<string, Promise<ModelProvider | undefined>>();
  private readonly listeners = new Set<() => void>();
  private readonly goneListeners = new Set<(providerId: string) => void>();
  private readonly signInListeners = new Set<(result: SignInResult) => void>();
  private readonly spendingTold = new Set<string>();
  /** The sign-in begun last, until it is over. */
  private attempt?: { readonly id: string; readonly stopper: AbortController } | undefined;

  /**
   * @param listed The providers, in the order the person sees them.
   * @param storage Where the app keeps the access and the choice.
   */
  constructor(
    listed: readonly ListedProvider[],
    private readonly storage: ProviderStorage
  ) {
    const all = listed.map(
      (each): ProviderStanding => ({
        listed: each,
        didNotLoad: false,
        ...(each.session ? signInStanding(each.session, {}) : { access: storage.load(each.id) }),
      })
    );
    const choice = storage.loadChoice();
    this.chosenId = choice ?? undefined;
    if (choice === undefined) {
      const first = all.find((standing) => standing.access && !standing.listed.session)?.listed.id;
      if (first !== undefined) this.choose(first);
    }
    this.state = this.stateOver(all);
    for (const { id, session } of listed) session?.access.subscribe(() => this.followSignIn(id));
    storage.subscribe((news) => this.hear(news));
  }

  readonly getState = (): ProvidersState => this.state;

  /** Call `listener` whenever {@link getState} answers with something new. Returns the unsubscribe function. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Call `listener` with a provider's id each time the access to it goes, whichever tab removed it. */
  onAccessGone(listener: (providerId: string) => void): void {
    this.goneListeners.add(listener);
  }

  /** Call `listener` as each sign-in begun with {@link signIn} ends, except one that another took the place of. */
  onSignInEnd(listener: (result: SignInResult) => void): void {
    this.signInListeners.add(listener);
  }

  /** Where the person stands with the provider `id`, which the app has to list. */
  standing(id: string): ProviderStanding {
    const standing = this.state.all.find(({ listed }) => listed.id === id);
    if (!standing) throw new Error(`no provider ${id} is listed`);
    return standing;
  }

  /**
   * Load the code of the provider `id`, once, and answer with it. Answers
   * `undefined` where it could not be loaded; the next call tries again.
   */
  load(id: string): Promise<ModelProvider | undefined> {
    const { didNotLoad, listed, provider } = this.standing(id);
    if (provider) return Promise.resolve(provider);
    const underWay = this.loading.get(id);
    if (underWay) return underWay;
    if (didNotLoad) this.change(id, { didNotLoad: false });
    const loaded = listed
      .load()
      .then(
        (code) => {
          this.change(id, { provider: code });
          return code;
        },
        () => {
          this.change(id, { didNotLoad: true });
          return undefined;
        }
      )
      .finally(() => this.loading.delete(id));
    this.loading.set(id, loaded);
    return loaded;
  }

  /** Put the provider `id` in use, here and in the app's other tabs. Does nothing without access to it. */
  use(id: string): void {
    if (!this.standing(id).access || this.state.inUse?.listed.id === id) return;
    this.choose(id);
    this.become(this.state.all);
  }

  /** Take the provider `id` out of use, here and in the app's other tabs, leaving the access to it as it is. */
  stopUsing(id: string): void {
    if (this.chosenId !== id) return;
    this.chosenId = undefined;
    this.storage.clearChoice(id);
    this.become(this.state.all);
  }

  /** Whether the provider in use is one the person has to sign in to before it can serve a turn. */
  needsSignIn(): boolean {
    const session = this.state.inUse?.listed.session;
    return session !== undefined && session.access.state() !== "ready";
  }

  /** Whether a sign-in to the provider in use, begun with {@link signIn}, is not over yet. */
  isSigningIn(): boolean {
    return this.attempt !== undefined && this.attempt.id === this.state.inUse?.listed.id;
  }

  /**
   * Sign in to the provider `id`, or ask for the permission it lacks, in place of
   * a sign-in begun here before. Call it directly from a click.
   */
  async signIn(id: string): Promise<SignInResult> {
    const { session } = this.standing(id).listed;
    if (!session) throw new Error(`the provider ${id} is not reached with a sign-in`);
    this.attempt?.stopper.abort();
    const attempt = { id, stopper: new AbortController() };
    this.attempt = attempt;
    const asked = session.access.request(attempt.stopper.signal);
    this.change(id, { signIn: "waiting" });
    const result = await asked;
    if (this.attempt !== attempt) return "cancelled";
    this.attempt = undefined;
    for (const listener of this.signInListeners) listener(result);
    const { access, trouble } = this.standing(id);
    this.change(id, {
      signIn: result === "failed" ? "failed" : undefined,
      ...signInStanding(session, { access, trouble: result === "signed-in" ? undefined : trouble }),
    });
    return result;
  }

  /** End the wait for a sign-in begun with {@link signIn}. */
  cancelSignIn(): void {
    this.attempt?.stopper.abort();
  }

  /** Stop showing that a sign-in to the provider `id` failed. */
  dismissFailedSignIn(id: string): void {
    if (this.standing(id).signIn === "failed") this.change(id, { signIn: undefined });
  }

  /**
   * Whether the person is to be told now that the provider `id` spends what is in
   * their account. Answers `true` once on a device, and takes it as told.
   */
  takeSpendingNote(id: string): boolean {
    if (this.spendingTold.has(id) || this.storage.wasSpendingTold(id)) return false;
    this.spendingTold.add(id);
    this.storage.noteSpendingTold(id);
    return true;
  }

  /**
   * Check `connection` with the provider `id`, and keep it unless the check speaks
   * against it: a key whose account cannot pay yet is kept. Any outcome but
   * `connected` leaves everything as it was.
   */
  async connect(id: string, connection: KeptConnection, options: ConnectOptions): Promise<CheckOutcome> {
    const { signal } = options;
    const provider = await this.load(id);
    if (!provider) return ProviderErrorCode.Unreachable;
    if (connection.kind === "key" && provider.access.kind === "key" && !provider.access.looksValid(connection.key)) {
      return "not-a-key";
    }
    const outcome = await this.check(provider, connection, signal);
    if (outcome !== "connected") return outcome;
    this.storage.save(id, { connection, remembered: options.remembered });
    // A browser that refuses the page its storage leaves the access to this tab alone.
    const remembered = this.storage.load(id)?.remembered === true;
    if (options.use || !this.state.inUse?.access) this.choose(id);
    this.change(id, { access: { connection, remembered }, trouble: undefined });
    return outcome;
  }

  /** Check the access that stands for the provider `id`, and note what is wrong with it. */
  async test(id: string, signal: AbortSignal): Promise<CheckOutcome> {
    const access = keptAccess(this.standing(id));
    const provider = await this.load(id);
    if (!access || !provider) return ProviderErrorCode.Unreachable;
    const outcome = await this.check(provider, access.connection, signal);
    if (outcome === "connected") this.noteUse(id, access);
    else if (outcome === ProviderErrorCode.CredentialRejected) this.noteUse(id, access, outcome);
    else if (outcome !== "abandoned") this.noteUse(id, access, ProviderErrorCode.Unreachable);
    return outcome;
  }

  /**
   * Take note of how a use of `access` to the provider `id` went: well, or with
   * `failure`. Does nothing once other access stands in its place, and for a
   * failure that says nothing of the access. A sign-in that is not ready says
   * itself what is wrong with it.
   */
  noteUse(id: string, access: ProviderAccess, failure?: ProviderErrorCode): void {
    const standing = this.standing(id);
    const { session } = standing.listed;
    if (standing.access !== access || (session && session.access.state() !== "ready")) return;
    const isServerSilent = failure === ProviderErrorCode.Unreachable && access.connection.kind === "server";
    if (failure !== undefined && failure !== ProviderErrorCode.CredentialRejected && !isServerSilent) return;
    if (standing.trouble !== failure) this.change(id, { trouble: failure });
  }

  /** Forget the access to the provider `id` and delete this device's copy of it. No other provider takes its place. */
  remove(id: string): void {
    if (!this.standing(id).access) return;
    this.storage.clear(id);
    this.change(id, { access: undefined, trouble: undefined });
  }

  private async check(provider: ModelProvider, connection: KeptConnection, signal: AbortSignal): Promise<CheckOutcome> {
    try {
      await provider.check(connection, signal);
    } catch (cause) {
      if (signal.aborted) return "abandoned";
      const problem = accessProblemOf(cause);
      return isAgainst(connection, problem) ? problem : "connected";
    }
    return signal.aborted ? "abandoned" : "connected";
  }

  /** Take up what another tab did. Access this tab alone holds outlasts access saved elsewhere. */
  private hear({ change, providerId }: ProviderNews): void {
    const standing = this.state.all.find(({ listed }) => listed.id === providerId);
    if (!standing) return;
    if (change === "stopped") {
      if (this.chosenId !== providerId) return;
      this.chosenId = undefined;
      this.become(this.state.all);
      return;
    }
    if (change === "chosen") {
      // A provider only the other tab can reach is no choice for this one.
      if (!standing.access) return;
      this.chosenId = providerId;
      this.become(this.state.all);
      return;
    }
    if (standing.listed.session) return;
    const access = keptAccess(standing);
    if (change === "saved" && access && !access.remembered) return;
    const next = change === "cleared" ? undefined : this.storage.load(providerId);
    const isKnown = access && next ? isSame(access.connection, next.connection) && !standing.trouble : access === next;
    if (!isKnown) this.change(providerId, { access: next, trouble: undefined });
  }

  /**
   * Take up what became of the sign-in of the provider `id`. The moment it comes
   * to be ready puts it in use where no other is.
   */
  private followSignIn(id: string): void {
    const before = this.standing(id);
    const { session } = before.listed;
    if (!session) return;
    const now = signInStanding(session, before);
    const isSignedIn = session.access.state() === "ready";
    const wasSignedIn = before.access && before.trouble !== "expired" && before.trouble !== "needs-permission";
    const isUnderWay = this.attempt?.id === id && !isSignedIn;
    const signIn = isUnderWay
      ? session.access.isWaiting()
        ? "waiting"
        : "left"
      : isSignedIn
        ? undefined
        : before.signIn;
    if (isSignedIn && !wasSignedIn && !this.state.inUse) this.choose(id);
    if (now.access === before.access && now.trouble === before.trouble && signIn === before.signIn) return;
    this.change(id, { ...now, signIn });
  }

  private choose(id: string): void {
    this.chosenId = id;
    this.storage.saveChoice(id);
  }

  private change(id: string, change: Partial<ProviderStanding>): void {
    const before = this.standing(id);
    const after = { ...before, ...change };
    this.become(this.state.all.map((standing) => (standing === before ? after : standing)));
    if (before.access && !after.access) for (const listener of this.goneListeners) listener(id);
  }

  private stateOver(all: readonly ProviderStanding[]): ProvidersState {
    const isUsable = ({ access, listed }: ProviderStanding): boolean => access !== undefined || !!listed.session;
    return { all, inUse: all.find((standing) => standing.listed.id === this.chosenId && isUsable(standing)) };
  }

  private become(all: readonly ProviderStanding[]): void {
    this.state = this.stateOver(all);
    for (const listener of this.listeners) listener();
  }
}
