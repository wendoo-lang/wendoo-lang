import type { ProviderGuide } from "../contract/model-provider.js";

const keysPage = "https://platform.claude.com/keys/api-keys";
const billingPage = "https://platform.claude.com/spending/billing";

const english = `
To use Claude here you need a key from the Claude Console, which is Anthropic's
site for developers. The Console account is separate from a claude.ai account,
and what you use is billed to it.

1. Sign in to the [Claude Console](${keysPage}), or create an account.
2. Add credit on the [Billing](${billingPage}) page. A key does not work without it.
3. On the [API keys](${keysPage}) page, choose **Create key**. If you are first
   offered other ways to connect, choose **Somewhere else**. Then fill in:
   - a name you will recognize;
   - **Expires**: how long the key lasts. You cannot change this later. Once a
     key has expired it stops working, and you need to create a new one;
   - **Linked account**: your own name, marked **(you)**;
   - **Scope**: one workspace, not the whole organization.
4. Copy the key and paste it here. The Console shows it only once. It starts
   with \`sk-ant-\`.

Treat the key like a password: anyone who has it can spend your credit. It is
sent only to Anthropic. You can set a monthly limit on the
[Spend limits](https://platform.claude.com/spending/spend-limits) page, and you
can disable or delete the key at any time on the [API keys](${keysPage}) page.
`;

/** How a person gets an Anthropic key, pays for it and takes it back. */
export const anthropicGuide: ProviderGuide = {
  body: { en: english.trim() },
  links: [
    { purpose: "get-access", url: keysPage },
    { purpose: "billing", url: billingPage },
    { purpose: "revoke", url: keysPage },
  ],
};
