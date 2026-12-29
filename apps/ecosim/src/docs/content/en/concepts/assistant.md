# The AI Assistant

The assistant is a helper in the brain editor. Ask it in your own words:

- "Make it hide from carnivores."
- "What does this brain do?"
- "What could I add?"
- "Why does it never eat?"

## Ask It

1. **Open a brain.** The speech bubble at the top of the editor shows and hides the assistant. On a phone the assistant takes the place of the rules, and the button in the same spot brings them back.
2. **Write what you want**, and send it.
3. **Read the answer.** Under it is a list of the rules that were added, changed or removed.

The assistant works on the brain in the editor. **Undo** takes back its changes as it does yours. **OK** puts them into the world, and **Cancel** drops them.

## Set It Up

The assistant runs on an AI provider you choose, in its panel, in **Settings**, or under **AI assistant** on the home screen.

| Provider     | What it needs                        | Who is billed             |
| ------------ | ------------------------------------ | ------------------------- |
| Hugging Face | Your sign-in                         | Your Hugging Face account |
| Anthropic    | A key from the Claude Console        | Your Anthropic account    |
| OpenAI       | A key from the OpenAI Platform       | Your OpenAI account       |
| Local model  | LM Studio or Ollama, on your network | No charge                 |

Inside VS Code, choose Anthropic or OpenAI in the panel.

## What Is Sent and Kept

- A request goes from the app straight to your provider. It holds what you write, the open brain, the conversation so far, descriptions of the tiles you can use, and of libraries if the assistant looks them up.
- Hugging Face passes it on to a company that runs the model.
- A key is sent only to its provider. The app keeps it on this device until you remove it, or until you close the tab if **Remember on this device** is off.
- While it is kept, a key you add while signed out works for anyone who uses this browser.
- The app keeps a sign-in until you sign out, or until you close the tab if **Stay signed in on this device** is off.
- A conversation lasts until you reload or close the app, sign out, or start a new one.
- The published app also reports visits and how it is used to Umami, an analytics service: for example, that a request was sent, to which provider, or that it failed. It never reports what you ask, the answers, or your brains. Inside VS Code, it follows VS Code's telemetry setting.

The assistant can be wrong, so watch what the creatures do.

## See Also

`concept:about`
`concept:rule-evaluation`
