# @wendoo/assistant-trials

Tries the Wendoo assistant on requests an app writes down, and records what came
of each: the brain before and after, the refused proposals, the final message
and the cost. It is how a prompt, a model and an effort are chosen. Private and
source-only: an app runs it from its own scripts with `tsx`.

## In an app

An app gives a `Trials`: its target's facts and starting brains (`BrainShelf`),
and its requests in named sets.

```ts
import { trialsCommand } from "@wendoo/assistant-trials";

trialsCommand(process.argv.slice(2), trials, resultsDir);
```

- Without `--live` nothing is called: every request is checked and the cost is
  estimated. `--help` lists the options.
- A live run on a vendor needs `--limit`, and `allowance.json` in `resultsDir`
  that allows as much: the dollars all live runs on each vendor may cost
  together, such as `{ "anthropic": 5 }`. A person writes it. Without it no live
  run starts.
- What is spent is counted in `resultsDir` too, so give each app its own, out of
  version control.
- `keyPageCommand(resultsDir)` serves the page that holds an Anthropic key, an
  OpenAI key or a Hugging Face token for live runs there, one at a time. No key
  passes through the runner.
- Write starting brains with `writeOnePage` and `writePages`, and test each
  request with `problemsOf`, which is empty for a sound one.

## License

MIT
