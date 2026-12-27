import { createHash } from "node:crypto";
import type { SignInAnswer } from "./messages.js";

/** A person with an account at the {@link TestHub}. */
export interface HubPerson {
  readonly sub: string;
  readonly name?: string;
  readonly preferred_username?: string;
  readonly picture?: string;
}

/** The seconds a token of the hub lasts, as Hugging Face gives them. */
export const tokenLastsSeconds = 28_799;

/** One sign-in the hub knows, with the tokens that are good for it. */
interface HubSignIn {
  person: HubPerson;
  readonly scope: string;
  readonly accessTokens: Set<string>;
  refreshToken: string;
  hasEnded: boolean;
}

/** A request for tokens that the hub has not answered yet. */
export interface UnansweredRequest {
  /** Resolves once the request has reached the hub. */
  readonly reached: Promise<void>;
  answer(): void;
}

/**
 * Hugging Face's sign-in endpoints, as a real sign-in found them to answer: a
 * refresh token is replaced each time it is used, only the ID token of a code
 * exchange carries the nonce, and revoking either token ends the sign-in.
 */
export interface TestHub {
  readonly fetch: typeof fetch;
  /** What was asked of the token endpoint, by grant type. */
  readonly tokenRequests: string[];
  /** Who is signed in with tokens that are still good, one entry for each sign-in. */
  standing(): string[];
  /** Whether `accessToken` is still good. */
  knows(accessToken: string | undefined): boolean;
  /** What the sign-in window at `address` comes back with once `person` has said yes. */
  approve(address: URL, person: HubPerson, changes?: { readonly nonce?: string }): SignInAnswer;
  /** Answers every later request for tokens this way, or as usual when given nothing. Rejects for `offline`. */
  answerTokensWith(answer?: "offline" | (() => Response)): void;
  /** Leaves the next request for tokens without its answer. The hub acts on it as it arrives. */
  leaveNextUnanswered(): UnansweredRequest;
  /** Ends every sign-in made until now, so that none is renewed. */
  endAll(): void;
  /** Gives the sign-ins of `from` over to `to`. */
  changePerson(from: HubPerson, to: HubPerson): void;
}

/** Creates a hub that knows no sign-in. Every token it gives starts with `secret-`. */
export function testHub(clientId: string): TestHub {
  const codes = new Map<string, { person: HubPerson; nonce: string; challenge: string; scope: string }>();
  const signIns: HubSignIn[] = [];
  const tokenRequests: string[] = [];
  let count = 0;
  let set: "offline" | (() => Response) | undefined;
  let next: { reach(): void; readonly answered: Promise<void> } | undefined;

  const newToken = (): string => {
    count += 1;
    return `secret-${count}`;
  };
  const idToken = (claims: object): string =>
    `secret-head.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.secret-signature`;
  const refuse = (): Response => Response.json({ error: "invalid_grant" }, { status: 400 });

  const grant = (signIn: HubSignIn, nonce?: string): Response => {
    const access_token = newToken();
    signIn.accessTokens.add(access_token);
    signIn.refreshToken = newToken();
    return Response.json({
      access_token,
      token_type: "bearer",
      expires_in: tokenLastsSeconds,
      scope: signIn.scope,
      refresh_token: signIn.refreshToken,
      id_token: idToken({ ...signIn.person, nonce }),
    });
  };

  const giveTokens = (fields: URLSearchParams): Response => {
    if (fields.get("grant_type") === "refresh_token") {
      const signIn = signIns.find((each) => !each.hasEnded && each.refreshToken === fields.get("refresh_token"));
      return signIn ? grant(signIn) : refuse();
    }
    const code = fields.get("code") ?? "";
    const asked = codes.get(code);
    codes.delete(code);
    const proof = createHash("sha256")
      .update(fields.get("code_verifier") ?? "")
      .digest("base64url");
    if (asked?.challenge !== proof) return refuse();
    const { person, scope, nonce } = asked;
    const signIn = { person, scope, accessTokens: new Set<string>(), refreshToken: "", hasEnded: false };
    signIns.push(signIn);
    return grant(signIn, nonce);
  };

  return {
    tokenRequests,
    fetch: async (input, init) => {
      const { pathname } = new URL(String(input));
      const fields = new URLSearchParams(String(init?.body));
      if (fields.get("client_id") !== clientId) return Response.json({ error: "invalid_client" }, { status: 401 });
      if (pathname === "/oauth/revoke") {
        const token = fields.get("token") ?? "";
        for (const each of signIns) {
          if (each.refreshToken === token || each.accessTokens.has(token)) each.hasEnded = true;
        }
        return new Response();
      }
      tokenRequests.push(fields.get("grant_type") ?? "");
      if (set === "offline") throw new TypeError("Failed to fetch");
      const response = set ? set() : giveTokens(fields);
      const unanswered = next;
      next = undefined;
      unanswered?.reach();
      await unanswered?.answered;
      return response;
    },
    standing: () => signIns.filter(({ hasEnded }) => !hasEnded).map(({ person }) => person.sub),
    knows: (accessToken) =>
      accessToken !== undefined && signIns.some((each) => !each.hasEnded && each.accessTokens.has(accessToken)),
    approve: (address, person, changes) => {
      const asked = (name: string): string => address.searchParams.get(name) ?? "";
      const code = `code-${newToken()}`;
      codes.set(code, {
        person,
        nonce: changes?.nonce ?? asked("nonce"),
        challenge: asked("code_challenge"),
        scope: asked("scope"),
      });
      return { kind: "answer", state: asked("state"), code };
    },
    answerTokensWith: (answer) => {
      set = answer;
    },
    leaveNextUnanswered: () => {
      let reach = (): void => {};
      let answer = (): void => {};
      const reached = new Promise<void>((resolve) => {
        reach = resolve;
      });
      const answered = new Promise<void>((resolve) => {
        answer = resolve;
      });
      next = { reach, answered };
      return { reached, answer };
    },
    endAll: () => {
      for (const each of signIns) each.hasEnded = true;
    },
    changePerson: (from, to) => {
      for (const each of signIns) if (each.person.sub === from.sub) each.person = to;
    },
  };
}
