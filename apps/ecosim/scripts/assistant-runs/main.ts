import { trialsCommand } from "@wendoo/assistant-trials";
import { resultsDir } from "./results-dir";
import { ecosimTrials } from "./trials";

trialsCommand(process.argv.slice(2), ecosimTrials, resultsDir);
