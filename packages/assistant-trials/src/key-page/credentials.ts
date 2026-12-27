/** The credentials the key page can hold, and the only addresses each may go to. */

import type { Vendor } from "../vendors";

/** Whose credential it is. */
export type CredentialKind = Vendor;

interface CredentialRules {
  /** What a person calls it, with its article. */
  readonly name: string;
  /** Whose it is. */
  readonly vendor: string;
  readonly form: RegExp;
  /** Headers the vendor needs on a call from a page, beside the credential and the body's type. */
  readonly headers?: Readonly<Record<string, string>>;
  /** Whether a call with it may go to `url`. */
  allows(method: string, url: string): boolean;
}

export const credentials: Readonly<Record<CredentialKind, CredentialRules>> = {
  anthropic: {
    name: "an Anthropic key",
    vendor: "Anthropic",
    form: /^sk-ant-(?!admin|oat)[\w-]{20,}$/,
    headers: {
      "anthropic-dangerous-direct-browser-access": "true",
      "anthropic-version": "2026-10-21",
    },
    allows: (method, url) =>
      method === "POST"
        ? url === "https://api.anthropic.com/v1/messages"
        : method === "GET" && /^https:\/\/api\.anthropic\.com\/v1\/models\/\w[\w.-]*$/.test(url),
  },
  openai: {
    name: "an OpenAI key",
    vendor: "OpenAI",
    form: /^sk-(?!admin-|ant-)[\w-]{20,}$/,
    allows: (method, url) =>
      method === "POST"
        ? url === "https://api.openai.com/v1/responses"
        : method === "GET" && /^https:\/\/api\.openai\.com\/v1\/models\/\w[\w.-]*$/.test(url),
  },
  huggingface: {
    name: "a Hugging Face token",
    vendor: "Hugging Face",
    form: /^hf_[A-Za-z0-9]{20,}$/,
    allows: (method, url) => method === "POST" && url === "https://router.huggingface.co/v1/chat/completions",
  },
};

/** Whose credential `text` is by its form, blanks around it aside; `undefined` when it is none the page can hold. */
export function kindOf(text: string): CredentialKind | undefined {
  const kinds = Object.keys(credentials) as CredentialKind[];
  return kinds.find((kind) => credentials[kind].form.test(text.trim()));
}

/** `text` without `credential`, and without anything shaped like one, the partly masked form OpenAI quotes included. */
export function withoutCredential(text: string, credential?: string): string {
  const clean = credential === undefined ? text : text.split(credential).join("[key]");
  return clean.replace(/\b(?:sk-[\w*-]+|hf_[\w.*-]+)/g, "[key]");
}
