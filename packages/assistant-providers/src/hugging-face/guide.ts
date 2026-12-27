import type { ProviderGuide } from "../contract/model-provider.js";

const billingPage = "https://huggingface.co/settings/billing";
const appsPage = "https://huggingface.co/settings/connected-applications";

const english = `
Hugging Face is a site where people share AI models. When you sign in with your
Hugging Face account, the assistant can use one of those models. There is no key to
copy. If you have no account yet, you can create one in the window that opens.

**What it costs.** What the assistant uses is paid from the credit of your Hugging
Face account.

- A free account has no credit included. Buy some on the [billing](${billingPage})
  page before you use the assistant.
- A PRO account includes a small amount each month. Once that is used up, you need
  to buy more.

The billing page also shows what you have spent.

**Where your requests go.** Hugging Face passes each request to a company that runs
the model. A request holds what you write and the brain you are working on. We ask
for companies that do not keep requests or train on them.

**Stopping.** You can sign out here at any time. To take back the permission you
gave this app, remove it on your
[connected applications](${appsPage}) page at Hugging Face.
`;

/** What signing in with Hugging Face gives a person, what it costs them, and how they take it back. */
export const huggingFaceGuide: ProviderGuide = {
  body: { en: english.trim() },
  links: [
    { purpose: "billing", url: billingPage },
    { purpose: "revoke", url: appsPage },
  ],
};
