import { huggingFaceAccess } from "./hugging-face-access";
import type { ModelAccess } from "./model-access";
import { anthropicAccess, openaiAccess } from "./model-access";
import { readOptions, usage } from "./options";
import { resultsDir } from "./results-dir";
import { readRouterModels } from "./router-models";
import { runInvocation } from "./runner";
import type { Vendor } from "./vendors";

const access: Readonly<Record<Vendor, () => Promise<ModelAccess>>> = {
  anthropic: async () => anthropicAccess(),
  openai: () => openaiAccess(resultsDir),
  huggingface: () => huggingFaceAccess(resultsDir),
};

async function main(argv: readonly string[]): Promise<void> {
  if (argv.includes("--help")) {
    console.log(usage);
    return;
  }
  await runInvocation(readOptions(argv), {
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
  });
}

main(process.argv.slice(2)).catch((cause: unknown) => {
  console.error(cause instanceof Error ? cause.message : String(cause));
  process.exitCode = 1;
});
