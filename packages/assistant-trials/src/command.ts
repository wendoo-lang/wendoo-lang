import type { AllowedTrials } from "./allowance";
import { readAllowance } from "./allowance";
import { huggingFaceAccess } from "./hugging-face-access";
import { startKeyPage } from "./key-page/server";
import type { ModelAccess } from "./model-access";
import { anthropicAccess, openaiAccess } from "./model-access";
import { readOptions, usageOf } from "./options";
import { readRouterModels } from "./router-models";
import { runInvocation } from "./runner";
import type { Trials } from "./trials";
import type { Vendor } from "./vendors";

/** Run `work` as a whole command: what it throws is printed, and the process then ends as failed. */
function asCommand(work: Promise<void>): void {
  work.catch((cause: unknown) => {
    console.error(cause instanceof Error ? cause.message : String(cause));
    process.exitCode = 1;
  });
}

/**
 * The command line an app tries its assistant with, over its own `trials`. Dry unless it is told `--live`.
 *
 * @param resultsDir Where results, spending files, the allowance and the key page's address stand. Keep it out of
 * version control, and one per app: what is spent is counted there.
 */
export function trialsCommand(argv: readonly string[], trials: Trials, resultsDir: string): void {
  const access: Readonly<Record<Vendor, () => Promise<ModelAccess>>> = {
    anthropic: () => anthropicAccess(resultsDir),
    openai: () => openaiAccess(resultsDir),
    huggingface: () => huggingFaceAccess(resultsDir),
  };
  const run = async (): Promise<void> => {
    const allowed: AllowedTrials = { ...trials, allowance: readAllowance(resultsDir) };
    if (argv.includes("--help")) {
      console.log(usageOf(allowed));
      return;
    }
    await runInvocation(
      readOptions(argv, allowed),
      {
        resultsDir,
        print: (line) => console.log(line),
        connect: (vendor) => access[vendor](),
        readRouterModels: (ids) => readRouterModels(ids),
        serverToken: process.env.LOCAL_MODEL_TOKEN?.trim() || undefined,
        onStop: (stop) => {
          process.once("SIGINT", () => {
            console.log("Stopping: calls under way finish and are counted. Press Ctrl-C again to leave at once.");
            stop();
          });
        },
      },
      trials.shelf
    );
  };
  asCommand(run());
}

/** The command that serves the page holding a person's key or token for live runs whose `resultsDir` is this one. */
export function keyPageCommand(resultsDir: string): void {
  const serve = async (): Promise<void> => {
    const server = await startKeyPage(resultsDir);
    console.log(`Open this address, paste your Anthropic key, OpenAI key or Hugging Face token there and leave the tab open:

  ${server.pageAddress}

It stays in that tab. Press Ctrl-C here to stop.`);
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(signal, () => void server.stop());
  };
  asCommand(serve());
}
