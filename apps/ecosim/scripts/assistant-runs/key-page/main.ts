import { resultsDir } from "../results-dir";
import { startKeyPage } from "./server";

async function main(): Promise<void> {
  const server = await startKeyPage(resultsDir);
  console.log(`Open this address, paste your OpenAI key there and leave the tab open:

  ${server.pageAddress}

The key stays in that tab. Press Ctrl-C here to stop.`);
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(signal, () => void server.stop());
}

main().catch((cause: unknown) => {
  console.error(cause instanceof Error ? cause.message : String(cause));
  process.exitCode = 1;
});
