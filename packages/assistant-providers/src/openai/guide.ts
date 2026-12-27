import type { ProviderGuide } from "../contract/model-provider.js";

const keysPage = "https://platform.openai.com/api-keys";
const billingPage = "https://platform.openai.com/settings/organization/billing/";

const english = `
To use OpenAI's models here you need a key from the OpenAI Platform, which is
OpenAI's site for developers. A ChatGPT subscription does not pay for this: what
you use through a key is billed separately.

1. Sign in to the [OpenAI Platform](${keysPage}), or create an account.
2. Add credit on the [billing](${billingPage}) page. You pay in advance, at least
   $5, and credit you buy expires after a year. Automatic reload is switched on by
   default when you set up payment, and it buys more credit when yours runs low.
   Switch it off if you do not want that.
3. On the [API keys](${keysPage}) page, make a new key, and use it only here. For
   your first key you are asked for a phone number to verify. We recommend that
   you give the key:
   - a name you will recognize;
   - an expiry date. Once a key has expired it stops working, and you need to make
     a new one;
   - a monthly hard limit, which is the most the key may spend in a month. What
     you are charged can go slightly over it.
4. Copy the key and paste it here. It starts with \`sk-\`.

Treat the key like a password: anyone who has it can spend your credit. It is
sent only to OpenAI. You can delete or replace it at any time on the
[API keys](${keysPage}) page.

By default OpenAI does not train its models on what the assistant sends. OpenAI
keeps what is sent for up to 30 days, to watch for abuse.
`;

/** How a person gets an OpenAI key, pays for it and takes it back. */
export const openaiGuide: ProviderGuide = {
  body: { en: english.trim() },
  links: [
    { purpose: "get-access", url: keysPage },
    { purpose: "billing", url: billingPage },
    { purpose: "revoke", url: keysPage },
  ],
};
