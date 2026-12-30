# The AI Assistant

The assistant is a helper in the brain editor. Ask it in your own words:

- "Make it hide from carnivores."
- "What does this brain do?"
- "What could I add?"
- "Why does it never eat?"

## Ask It

1. **Open the brain** of the creature you want to change, and select the speech bubble at the top of the editor if the assistant is not showing.
2. **Write what you want**, and send it.
3. **Read the answer.** Under it is a list of the rules it added, changed or removed.

**Undo** takes back its changes as it does yours. The creatures follow the changed brain once the assistant has finished. It stops when you go to another creature.

The assistant can be wrong, so watch what the creatures do.

## Set It Up

The assistant runs on an AI provider you choose, in its panel or in **Settings**.

| Provider     | What it needs                        | Who is billed             |
| ------------ | ------------------------------------ | ------------------------- |
| Hugging Face | Your sign-in                         | Your Hugging Face account |
| Anthropic    | A key from the Claude Console        | Your Anthropic account    |
| OpenAI       | A key from the OpenAI Platform       | Your OpenAI account       |
| Local model  | LM Studio or Ollama, on your network | No charge                 |

Inside VS Code, choose Anthropic or OpenAI.

## Your Privacy

- **What is sent.** A request goes from the app straight to your provider. It holds what you write, the conversation so far, the open brain, and descriptions of tiles and libraries. Hugging Face passes it on to a company that runs the model.
- **Your key.** It is kept on this device and sent only to its provider. It stays until you remove it, or until you close the tab if **Remember on this device** is off. A key you add while signed out works for anyone who uses this browser.
- **Usage reports.** The published app reports visits and how it is used, such as that a request was sent and to which provider, to Umami, an analytics service. It never reports what you ask, the answers, or your brains. Inside VS Code, this follows VS Code's telemetry setting.

## See Also

`concept:about`
`concept:rule-evaluation`
