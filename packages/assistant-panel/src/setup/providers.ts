import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import type {
  ModelProvider,
  ServedModel,
  ServerAccess,
  ServerFault,
  SessionAccess,
  SessionConnection,
  SignInResult,
} from "@wendoo/assistant-providers";
import { ServerError } from "@wendoo/assistant-providers";
import type { TelemetryProvider } from "@wendoo/core/telemetry";
import { createDefaultTelemetryProvider } from "@wendoo/core/telemetry";
import type { AccessFailure } from "../assistant-events";
import { trackAssistantEvent } from "../assistant-events";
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
  /** Whether the access is shared by everyone who uses the browser. Set only while somebody is signed in. */
  readonly isShared?: boolean | undefined;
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

/** Whose access is: the person's who is signed in, or everyone's who uses the browser. */
export type AccessOwner = "person" | "everyone";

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

/** Whether `a` and `b` are one connection, kept for as long. */
function isSameAccess(a: StoredAccess | undefined, b: StoredAccess | undefined): boolean {
  if (!a || !b) return a === b;
  return a.remembered === b.remembered && isSame(a.connection, b.connection);
}

/** The access of `standing` as the app keeps it; `undefined` where there is none, or it is a sign-in. */
export function keptAccess({ access }: ProviderStanding): StoredAccess | undefined {
  return access && "remembered" in access ? access : undefined;
}

/** Whether `standing` has access that nothing is known to be wrong with. */
export function isReady({ access, trouble }: ProviderStanding): boolean {
  return access !== undefined && trouble === undefined;
}

/** Whether the person is signed in to the provider of `standing`, with the permission it needs. */
function isSignedIn({ access, trouble }: ProviderStanding): boolean {
  return access !== undefined && trouble !== "expired" && trouble !== "needs-permission";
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

/** A sign-in begun in the assistant. */
interface SignInAttempt {
  readonly id: string;
  readonly stopper: AbortController;
  /** Whether the provider is to be in use once the person is signed in. */
  readonly use: boolean;
  /** The provider chosen as it began. Another choice made meanwhile stands. */
  readonly chosenId: string | undefined;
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
  /** The providers the person was told of since the page loaded, or since they signed in. */
  private readonly spendingTold = new Set<string>();
  /** The sign-in begun last, until it is over. */
  private attempt?: SignInAttempt | undefined;
  /** Whose access and choice the state holds, as the storage names them. */
  private person: string | undefined;

  /**
   * @param listed The providers, in the order the person sees them.
   * @param storage Where the app keeps the access and the choice.
   * @param telemetry Where the person's choices and what became of access they gave are reported.
   */
  constructor(
    private readonly listed: readonly ListedProvider[],
    private readonly storage: ProviderStorage,
    private readonly telemetry: TelemetryProvider = createDefaultTelemetryProvider()
  ) {
    this.person = storage.person();
    const all = listed.map(
      (each): ProviderStanding => ({
        listed: each,
        didNotLoad: false,
        ...(each.session ? signInStanding(each.session, {}) : this.kept(each.id)),
      })
    );
    const choice = storage.loadChoice();
    this.chosenId = choice ?? undefined;
    if (choice === undefined) {
      const first = all.find((standing) => standing.access && !standing.listed.session)?.listed.id;
      if (first !== undefined) this.choose(first);
    }
    this.state = this.stateOver(all);
    for (const { session } of listed) session?.access.subscribe(() => this.followSignIns());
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

  /** Whose the access of `standing` is; `undefined` in an app without a sign-in. */
  ownerOf({ isShared }: ProviderStanding): AccessOwner | undefined {
    return isShared ? "everyone" : this.ownerOfNew();
  }

  /** Whose access given now will be; `undefined` in an app without a sign-in. */
  ownerOfNew(): AccessOwner | undefined {
    if (this.person !== undefined) return "person";
    return this.storage.savesShared() ? "everyone" : undefined;
  }

  /** Names who is signed in, the same for as long as they are; `undefined` while nobody is. */
  signedInAs(): string | undefined {
    return this.person;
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
    this.select(id);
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
   * a sign-in begun here before. Call it directly from a click. With `use`, or when
   * the provider is the one in use, it is in use for whoever signs in, in place of
   * what they chose before.
   */
  async signIn(id: string, use = false): Promise<SignInResult> {
    const { session } = this.standing(id).listed;
    if (!session) throw new Error(`the provider ${id} is not reached with a sign-in`);
    this.attempt?.stopper.abort();
    const attempt: SignInAttempt = {
      id,
      stopper: new AbortController(),
      use: use || this.state.inUse?.listed.id === id,
      chosenId: this.chosenId,
    };
    this.attempt = attempt;
    const asked = session.access.request(attempt.stopper.signal);
    this.change(id, { signIn: "waiting" });
    const result = await asked;
    if (this.attempt !== attempt) return "cancelled";
    if (result === "failed") this.reportFailure(id, "sign-in-failed");
    // Signing in again after the provider refused the sign-in changes nothing the session tells of.
    if (result === "signed-in" && session.access.state() === "ready" && this.isToBeUsed(attempt)) this.use(id);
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
   * their account. Answers `true` once for a person on a device, and takes it as told.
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
   * `connected` leaves everything as it was. A change of person before it is over
   * abandons it.
   */
  async connect(id: string, connection: KeptConnection, options: ConnectOptions): Promise<CheckOutcome> {
    const { signal } = options;
    const { person } = this;
    const provider = await this.load(id);
    if (!provider) return this.turnedAway(id, ProviderErrorCode.Unreachable, signal);
    if (connection.kind === "key" && provider.access.kind === "key" && !provider.access.looksValid(connection.key)) {
      return "not-a-key";
    }
    const outcome = await this.check(provider, connection, signal);
    if (outcome !== "connected") return this.turnedAway(id, outcome, signal);
    if (this.person !== person) return "abandoned";
    this.storage.save(id, { connection, remembered: options.remembered });
    // A browser that refuses the page its storage leaves the access to this tab alone.
    const remembered = this.storage.load(id)?.remembered === true;
    if (options.use || !this.state.inUse?.access) this.select(id);
    this.change(id, { access: { connection, remembered }, isShared: false, trouble: undefined });
    return outcome;
  }

  /**
   * The models the assistant can be offered of the server at `address`, which the
   * person gave for the provider `id`, or why it is not taken.
   */
  async findModels(
    id: string,
    server: ServerAccess,
    { address, token }: { readonly address: string; readonly token: string | undefined },
    signal: AbortSignal
  ): Promise<readonly ServedModel[] | Exclude<CheckOutcome, "connected">> {
    try {
      const models = await server.models(address, token, signal);
      return signal.aborted ? "abandoned" : models;
    } catch (cause) {
      return this.turnedAway(id, accessProblemOf(cause), signal);
    }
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

  /**
   * Forget the access to the provider `id`, delete this device's copy of it, and
   * take the provider out of use. No other takes its place. Shared access that
   * stood behind the person's own is ready from then on.
   */
  remove(id: string): void {
    if (!this.standing(id).access) return;
    this.storage.clear(id);
    if (this.chosenId === id) {
      this.chosenId = undefined;
      this.storage.clearChoice(id);
    }
    this.readAgain(id, false);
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

  /**
   * What came of access that was given for the provider `id` and is not taken for
   * `problem`, reported unless the person left before it was known.
   */
  private turnedAway(
    id: string,
    problem: Exclude<CheckOutcome, "connected">,
    signal: AbortSignal
  ): Exclude<CheckOutcome, "connected"> {
    if (signal.aborted || problem === "abandoned") return "abandoned";
    // What does not have the form of a key or of an address was never tried.
    if (problem !== "not-a-key" && problem !== "not-an-address") this.reportFailure(id, problem);
    return problem;
  }

  private reportFailure(id: string, code: AccessFailure): void {
    trackAssistantEvent(this.telemetry, "assistant.provider.fail", { provider: id, code });
  }

  /** Take up what another tab did. Access this tab alone holds outlasts access saved elsewhere. */
  private hear(news: ProviderNews): void {
    if (news.change === "person") {
      this.followSignIns();
      return;
    }
    const { change, providerId } = news;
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
    if (!standing.listed.session) this.readAgain(providerId, change === "saved");
  }

  /** The access the storage has for the provider `id`, and whether it is shared. */
  private kept(id: string): { readonly access: StoredAccess | undefined; readonly isShared: boolean } {
    return { access: this.storage.load(id), isShared: this.storage.isShared(id) };
  }

  /**
   * Take up the access the storage has for the provider `id` since it changed
   * there. Access given again, as `isGivenAgain` says, is no longer in trouble. A
   * person's own that gave way to shared access is gone, and the shared is not in
   * use until they choose it.
   */
  private readAgain(id: string, isGivenAgain: boolean): void {
    const before = this.standing(id);
    const access = keptAccess(before);
    const next = this.kept(id);
    const gaveWay = access !== undefined && next.isShared && !before.isShared;
    if (gaveWay && this.chosenId === id) this.chosenId = undefined;
    const isRenewed = isGivenAgain && access?.remembered === true && before.trouble !== undefined;
    const stands = isSameAccess(access, next.access) && !isRenewed;
    this.change(id, stands ? { isShared: next.isShared } : { ...next, trouble: undefined });
    if (gaveWay) for (const listener of this.goneListeners) listener(id);
  }

  /** Whether the provider of `attempt` is to be put in use as the person is signed in. */
  private isToBeUsed(attempt: SignInAttempt): boolean {
    return attempt.use && attempt.chosenId === this.chosenId;
  }

  /**
   * Take up what became of the sign-ins and of who is signed in, in one step.
   * Another person brings their own access and choice. A provider signed in to in
   * order to use it is then put in use, and so is one that comes to be ready where
   * no other is in use, unless the person stopped using theirs.
   */
  private followSignIns(): void {
    const before = this.state.all;
    const person = this.storage.person();
    const isOther = person !== this.person;
    const { attempt } = this;
    const isAsked = attempt !== undefined && this.isToBeUsed(attempt);
    const all = before.map((standing) => {
      if (standing.listed.session) return this.signedInNow(standing, standing.listed.session, isOther);
      return isOther ? this.keptByNow(standing) : standing;
    });
    if (!isOther && all.every((standing, at) => standing === before[at])) return;
    if (isOther) {
      this.person = person;
      this.spendingTold.clear();
      this.chosenId = this.storage.loadChoice() ?? undefined;
    }
    for (const [at, { access, listed }] of all.entries()) {
      if (!listed.session || !access) continue;
      const isNew = listed.session.access.state() === "ready" && !isSignedIn(before[at]!);
      const isWanted = isAsked && attempt.id === listed.id && (isNew || isOther);
      const comesIntoUse = isNew && !this.stateOver(all).inUse && !this.storage.hasStopped();
      // Where the choice is made already, another tab made it as the person signed in there.
      if (isWanted || (comesIntoUse && this.storage.loadChoice() !== listed.id)) this.select(listed.id);
      else if (comesIntoUse) this.choose(listed.id);
    }
    this.become(all);
    for (const [at, { access, listed }] of all.entries()) {
      if (before[at]!.access && !access) for (const listener of this.goneListeners) listener(listed.id);
    }
  }

  /** `standing` with the sign-in `session` as it is now: the same object where nothing changed. */
  private signedInNow(standing: ProviderStanding, session: ListedSession, isOther: boolean): ProviderStanding {
    const { access, trouble } = signInStanding(session, isOther ? {} : standing);
    const state = session.access.state();
    const isUnderWay = this.attempt?.id === standing.listed.id && state !== "ready";
    const shown = isUnderWay ? (session.access.isWaiting() ? "waiting" : "left") : standing.signIn;
    const signIn = state === "ready" ? undefined : shown;
    if (access === standing.access && trouble === standing.trouble && signIn === standing.signIn) return standing;
    return { ...standing, access, trouble, signIn };
  }

  /** `standing` with the access the storage has for whoever is signed in now. Access that is the same stays the same object. */
  private keptByNow(standing: ProviderStanding): ProviderStanding {
    const { access, isShared } = this.kept(standing.listed.id);
    if (isSameAccess(keptAccess(standing), access)) return { ...standing, isShared };
    return { ...standing, access, isShared, trouble: undefined };
  }

  /** Choose the provider `id` for what the person did here, reported where another or none was in use. Call it before the state changes. */
  private select(id: string): void {
    if (this.state.inUse?.listed.id !== id)
      trackAssistantEvent(this.telemetry, "assistant.provider.select", { provider: id });
    this.choose(id);
  }

  private choose(id: string): void {
    this.chosenId = id;
    this.storage.saveChoice(
      id,
      this.listed.some((each) => each.id === id && each.session !== undefined)
    );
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
