import type { SignInEnvironment } from "./environment.js";

/** The address of Hugging Face's site. */
export const huggingFaceWebsite = "https://huggingface.co";

const authorizeAddress = `${huggingFaceWebsite}/oauth/authorize`;
const tokenAddress = `${huggingFaceWebsite}/oauth/token`;
const revokeAddress = `${huggingFaceWebsite}/oauth/revoke`;

/** How long to wait for an answer. A renewal holds up every tab that shares the sign-in. */
const answerWithinMs = 30_000;

/** The credentials of one sign-in. */
export interface Tokens {
  readonly accessToken: string;
  readonly refreshToken: string;
  /** When the access token ends, in milliseconds since the Unix epoch. */
  readonly expiresAt: number;
}

/** What an ID token says of the sign-in and the person. */
export interface IdClaims {
  readonly sub: string;
  readonly name?: string;
  readonly preferred_username?: string;
  readonly picture?: string;
  readonly nonce?: string;
}

/** What the token endpoint gave. */
export interface Grant {
  readonly tokens: Tokens;
  /** Absent when the answer names none, which means those that were asked for. */
  readonly scopes?: readonly string[];
  /** Absent when no readable ID token came. */
  readonly claims?: IdClaims;
}

/** The one-time values of an attempt to sign in. */
export interface OneTimeValues {
  readonly state: string;
  readonly nonce: string;
  /** The PKCE secret, which shows that the page trading the code is the one that asked for it. */
  readonly verifier: string;
}

/** Hugging Face's sign-in endpoints, as one registered app without a secret calls them. */
export interface OAuthClient {
  oneTimeValues(): OneTimeValues;
  /**
   * The address a sign-in window opens. `asksForApproval` asks Hugging Face to
   * show whose account it is about to use, even one that has approved the app. Its
   * documentation does not name the setting, so it may pass the person through.
   */
  authorizeUrl(values: OneTimeValues, scopes: readonly string[], asksForApproval: boolean): Promise<string>;
  /** Trade a code for tokens. `refused` when the code is not good; rejects when no usable answer comes. */
  exchange(code: string, verifier: string): Promise<Grant | "refused">;
  /** Trade a refresh token for new tokens. `refused` when it is not good; rejects when no usable answer comes. */
  renew(refreshToken: string): Promise<Grant | "refused">;
  /** End `tokens` at Hugging Face. Does not wait for the answer, and may outlive the page. */
  revoke(tokens: Tokens): void;
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

/** The claims of an ID token that came from the token endpoint itself, whose signature therefore needs no check. */
function claimsOf(idToken: unknown): IdClaims | undefined {
  if (typeof idToken !== "string") return undefined;
  try {
    const payload = idToken.split(".")[1].replaceAll("-", "+").replaceAll("_", "/");
    const claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(payload), (c) => c.charCodeAt(0))));
    return typeof claims.sub === "string" && claims.sub !== "" ? claims : undefined;
  } catch {
    return undefined;
  }
}

/** Creates the client for the app registered as `clientId`, whose sign-in windows return to `redirectUri`. */
export function createOAuthClient(options: {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly environment: Pick<SignInEnvironment, "fetch" | "now" | "randomBytes">;
}): OAuthClient {
  const { clientId, redirectUri, environment } = options;
  const oneTimeValue = (): string => base64Url(environment.randomBytes(32));

  const postForm = (address: string, fields: Record<string, string>, init: RequestInit): Promise<Response> =>
    environment.fetch(address, {
      method: "POST",
      body: new URLSearchParams({ ...fields, client_id: clientId }),
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      ...init,
    });

  /** `refreshToken` is the one still good when the answer brings no other. */
  const askForTokens = async (fields: Record<string, string>, refreshToken?: string): Promise<Grant | "refused"> => {
    let status: number;
    let body: Record<string, unknown>;
    try {
      const response = await postForm(tokenAddress, fields, { signal: AbortSignal.timeout(answerWithinMs) });
      status = response.status;
      body = Object(await response.json());
    } catch {
      // The cause is left out: a parse error quotes the body, which may hold a token.
      throw new Error("Hugging Face could not be reached.");
    }
    // Any other failure, such as a busy server's, says nothing of the code or token that was sent.
    if ((status === 400 || status === 401) && typeof body.error === "string") return "refused";
    const newRefreshToken = body.refresh_token ?? refreshToken;
    if (
      status !== 200 ||
      typeof body.access_token !== "string" ||
      typeof newRefreshToken !== "string" ||
      typeof body.expires_in !== "number"
    ) {
      throw new Error(`Hugging Face gave no usable answer (status ${status}).`);
    }
    return {
      tokens: {
        accessToken: body.access_token,
        refreshToken: newRefreshToken,
        expiresAt: environment.now() + body.expires_in * 1000,
      },
      scopes: typeof body.scope === "string" ? body.scope.split(" ").filter(Boolean) : undefined,
      claims: claimsOf(body.id_token),
    };
  };

  return {
    oneTimeValues: () => ({ state: oneTimeValue(), nonce: oneTimeValue(), verifier: oneTimeValue() }),
    authorizeUrl: async ({ state, nonce, verifier }, scopes, asksForApproval) => {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
      const query = new URLSearchParams({
        response_type: "code",
        client_id: clientId,
        redirect_uri: redirectUri,
        scope: scopes.join(" "),
        state,
        nonce,
        code_challenge: base64Url(new Uint8Array(digest)),
        code_challenge_method: "S256",
      });
      if (asksForApproval) query.set("prompt", "consent");
      return `${authorizeAddress}?${query}`;
    },
    exchange: (code, verifier) =>
      askForTokens({ grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifier }),
    renew: (refreshToken) => askForTokens({ grant_type: "refresh_token", refresh_token: refreshToken }, refreshToken),
    revoke: ({ accessToken, refreshToken }) => {
      // Both, because an access token that has run out may no longer end its refresh token.
      const each = { access_token: accessToken, refresh_token: refreshToken };
      for (const [token_type_hint, token] of Object.entries(each)) {
        postForm(revokeAddress, { token, token_type_hint }, { keepalive: true }).catch(() => {});
      }
    },
  };
}
