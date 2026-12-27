import { neededContextLength } from "@wendoo/assistant-harness";
import type { ProviderGuide } from "../contract/model-provider.js";

const contextLength = neededContextLength.toLocaleString("en-US");

const english = (page: string): string => `
A local model runs on this computer or on another one of your network, in LM
Studio or Ollama. It costs nothing, and what you ask goes nowhere else.

How well it works depends on the model. Small models make mistakes, and some do
not finish. The model has to be able to call tools, and it needs a context length
of at least ${contextLength} tokens, which takes a lot of memory.

### LM Studio

1. Download a model. When you load it, set **Context Length** to ${contextLength} or more. LM
   Studio also loads a model by itself when it is asked for one, with the
   context length set for that model under **My Models**.
2. In the **Developer** tab, open **Server Settings** and turn on **Enable CORS**.
   While it is on, any website you visit can use the server, unless you also turn
   on **Require Authentication** and create a token.
3. For a model on another computer, turn on **Serve on Local Network** there, and
   require a token.
4. Start the server.

### Ollama

1. Download a model that can use tools, for example with \`ollama pull\`.
2. Set the context length to ${contextLength} or more in the settings of the Ollama app, or
   with the environment variable \`OLLAMA_CONTEXT_LENGTH=${neededContextLength}\`.
3. Set the environment variable \`OLLAMA_ORIGINS=${page}\`, so that this page may
   call Ollama.
4. For a model on another computer, set \`OLLAMA_HOST=0.0.0.0\` there. Ollama asks
   for no token, so everyone on the network can use it.
5. Quit Ollama and start it again.

Your browser may ask whether this page may reach devices on your network. Allow it.
`;

const englishChecks = (page: string): string => `
- **It is running.** LM Studio's server has to be started in its **Developer** tab.
- **It allows this page.** In LM Studio, **Enable CORS** is on. Ollama was started
  with \`OLLAMA_ORIGINS=${page}\`.
- **The address and port are right.** LM Studio uses port 1234 and Ollama 11434,
  unless you changed them.
- **On another computer, it serves the network.** In LM Studio, **Serve on Local
  Network** is on. Ollama was started with \`OLLAMA_HOST=0.0.0.0\`. The firewall there
  has to let the port through.
- **Your browser allows it.** Safari may block a page from reaching a local model, and
  Firefox may refuse to send LM Studio a token. Try Chrome or Edge.
`;

/** How a person sets up LM Studio or Ollama for the page at `origin`, and what to check when it does not answer. */
export function localGuide(origin: string): ProviderGuide {
  return {
    body: { en: english(origin).trim() },
    unreachable: { en: englishChecks(origin).trim() },
    links: [],
  };
}
