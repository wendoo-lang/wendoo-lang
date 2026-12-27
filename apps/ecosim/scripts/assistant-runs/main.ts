import { anthropicAccess, openaiAccess } from "./model-access";
import { readOptions, usage } from "./options";
import { resultsDir } from "./results-dir";
import { runInvocation } from "./runner";

async function main(argv: readonly string[]): Promise<void> {
  if (argv.includes("--help")) {
    console.log(usage);
    return;
  }
  await runInvocation(readOptions(argv), {
    resultsDir,
    print: (line) => console.log(line),
    connect: async (vendor) => (vendor === "openai" ? openaiAccess(resultsDir) : anthropicAccess()),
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
