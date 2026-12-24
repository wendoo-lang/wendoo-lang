/**
 * Importing this module installs the stack verifier as the check of every
 * lowered function a project compile emits in this process. `npm test` loads
 * it into each spec process with `--import`. A function with a problem makes
 * its compile throw, and the process exits with a failure also where a
 * harness catches that throw (`runRow` records a compiler that throws as an
 * outcome).
 */

import { setLoweredFunctionCheck } from "../compiler/emit.js";
import { describeProblem, verifyStack } from "./stack-verifier.js";

/** The message of each function that had a problem, printed when the process exits. */
const failures: string[] = [];

setLoweredFunctionCheck((ir, name) => {
  const problems = verifyStack(ir);
  if (problems.length === 0) return;
  const message = `Stack verifier: function "${name}" is inconsistent:\n  ${problems.map(describeProblem).join("\n  ")}`;
  failures.push(message);
  throw new Error(message);
});

process.on("exit", () => {
  if (failures.length === 0) return;
  process.exitCode = 1;
  console.error(`${failures.length} lowered function(s) failed the stack verifier:\n${failures.join("\n")}`);
});
