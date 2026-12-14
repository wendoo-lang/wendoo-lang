#!/usr/bin/env node
/**
 * Dispatches this app's release workflow on a ref, then watches the run it
 * started and exits with that run's own status. The ref is the current branch,
 * which must exist on GitHub at the local HEAD commit; a detached HEAD, a
 * branch GitHub lacks, or a commit mismatch stops with exit code 1 before
 * dispatch. A `--ref` (or `-r`) argument names the ref instead and skips those
 * checks. Sends a random marker as the dispatch-id input, which the workflow
 * puts in its run name, to find the run. Extra arguments are passed to
 * `gh workflow run`, so `npm run release -- -f bump=minor` works.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const REPO = "wendoo-lang/wendoo-lang";
const WORKFLOW = "Release ecosim";

/** Seconds to keep polling for the dispatched run before giving up. */
const APPEAR_TIMEOUT_S = 90;
/** Seconds between polls. */
const POLL_INTERVAL_S = 3;

/**
 * Ref that `args` (arguments for `gh workflow run`) names with `--ref <x>`,
 * `--ref=<x>`, `-r <x>`, `-r=<x>`, or `-r<x>`, or `undefined` when they name none.
 * A ref flag with no value following it yields `""`.
 */
export function refFromArgs(args) {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--ref" || arg === "-r") return args[i + 1] ?? "";
    if (arg.startsWith("--ref=")) return arg.slice("--ref=".length);
    if (arg.startsWith("-r=")) return arg.slice("-r=".length);
    if (arg.startsWith("-r")) return arg.slice("-r".length);
  }
  return undefined;
}

/**
 * Decides whether the current branch can be released.
 *
 * `branch` is `git rev-parse --abbrev-ref HEAD` (`"HEAD"` when detached),
 * `localSha` the local HEAD commit, and `remoteSha` the branch's commit on
 * GitHub, or `null` when GitHub has no such branch. Returns `{ ok: true, ref, sha }`
 * to dispatch on, or `{ ok: false, reason, message }` where `reason` is
 * `"detached"`, `"missing"`, or `"diverged"` and `message` is one line for the user.
 */
export function decideRef({ branch, localSha, remoteSha }) {
  if (branch === "HEAD") {
    return {
      ok: false,
      reason: "detached",
      message:
        "HEAD is detached; check out the branch to release, or pass --ref <branch> to release it as GitHub has it.",
    };
  }
  if (remoteSha === null) {
    return {
      ok: false,
      reason: "missing",
      message: `branch ${branch} does not exist on ${REPO}; push it first, or pass --ref <branch> to release another branch.`,
    };
  }
  if (remoteSha !== localSha) {
    return {
      ok: false,
      reason: "diverged",
      message: `local ${branch} is at ${shortSha(localSha)} but ${REPO} has it at ${shortSha(remoteSha)}; push or pull until they match, or pass --ref ${branch} to release GitHub's commit.`,
    };
  }
  return { ok: true, ref: branch, sha: localSha };
}

/**
 * The line naming what a release dispatches: `ref`, the short form of `sha`
 * (or a note when `sha` is `undefined`), and whether `source` is `"current"`
 * (the current branch) or `"given"` (named by the caller's `--ref`).
 */
export function releaseLine(ref, sha, source) {
  const commit = sha === undefined ? "a commit GitHub did not resolve" : shortSha(sha);
  const origin = source === "current" ? "the current branch" : "given by --ref";
  return `releasing ${ref} at ${commit} (${origin})`;
}

/** Whether `argvPath` (the started script) is defined and equals `modulePath`. */
export function isEntryScript(argvPath, modulePath) {
  return argvPath !== undefined && argvPath === modulePath;
}

/** `path` with symlinks resolved, or `path` itself when it is `undefined` or cannot be resolved. */
function realPath(path) {
  if (path === undefined) return undefined;
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** First seven characters of a commit sha. */
function shortSha(sha) {
  return sha.slice(0, 7);
}

function ghJson(args) {
  return JSON.parse(execFileSync("gh", args, { encoding: "utf8" }));
}

/**
 * Value `gh api <path> --jq <jq>` prints, trimmed, or `null` when GitHub answers
 * HTTP 404. Throws an error carrying gh's message on any other failure.
 */
function ghApiValue(path, jq) {
  const result = spawnSync("gh", ["api", path, "--jq", jq], { encoding: "utf8" });
  if (result.status === 0) return result.stdout.trim();
  if (result.error) throw result.error;
  if (result.stderr.includes("(HTTP 404)")) return null;
  throw new Error(result.stderr.trim().split("\n")[0] || `gh api ${path} failed`);
}

function git(args) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

/** Id of the most recent run whose name carries `marker`, or `undefined` when none does yet. */
function findRunId(marker) {
  const runs = ghJson([
    "run",
    "list",
    "-R",
    REPO,
    "--workflow",
    WORKFLOW,
    "--limit",
    "20",
    "--json",
    "databaseId,displayTitle",
  ]);
  return runs.find((run) => run.displayTitle.includes(marker))?.databaseId;
}

/** Checks the ref, dispatches the workflow on it, and watches the run to its end. */
async function main() {
  const extraArgs = process.argv.slice(2);
  const givenRef = refFromArgs(extraArgs);
  const refArgs = [];

  if (givenRef === undefined) {
    const branch = git(["rev-parse", "--abbrev-ref", "HEAD"]);
    const localSha = git(["rev-parse", "HEAD"]);
    let remoteSha = null;
    if (branch !== "HEAD") {
      try {
        remoteSha = ghApiValue(`repos/${REPO}/branches/${encodeURIComponent(branch)}`, ".commit.sha");
      } catch (error) {
        console.error(`could not read branch ${branch} from ${REPO}: ${error.message}`);
        process.exit(1);
      }
    }
    const decision = decideRef({ branch, localSha, remoteSha });
    if (!decision.ok) {
      console.error(decision.message);
      process.exit(1);
    }
    console.log(releaseLine(decision.ref, decision.sha, "current"));
    refArgs.push("--ref", decision.ref);
  } else {
    let sha;
    try {
      sha = ghApiValue(`repos/${REPO}/commits/${encodeURIComponent(givenRef)}`, ".sha") ?? undefined;
    } catch {
      sha = undefined;
    }
    console.log(releaseLine(givenRef, sha, "given"));
  }

  const dispatchId = randomUUID();
  console.log(`dispatching "${WORKFLOW}" on ${REPO} (marker ${dispatchId})`);
  execFileSync(
    "gh",
    ["workflow", "run", WORKFLOW, "-R", REPO, "-f", `dispatch-id=${dispatchId}`, ...refArgs, ...extraArgs],
    { stdio: "inherit" }
  );

  let runId = findRunId(dispatchId);
  const deadline = Date.now() + APPEAR_TIMEOUT_S * 1000;
  while (runId === undefined) {
    if (Date.now() > deadline) {
      console.error(`no run carrying marker ${dispatchId} appeared within ${APPEAR_TIMEOUT_S}s.`);
      console.error(`check the Actions tab of ${REPO} for the run.`);
      process.exit(1);
    }
    await delay(POLL_INTERVAL_S * 1000);
    runId = findRunId(dispatchId);
  }

  console.log(`watching run ${runId}`);
  const watch = spawnSync("gh", ["run", "watch", String(runId), "-R", REPO, "--exit-status"], { stdio: "inherit" });
  process.exit(watch.status ?? 1);
}

if (isEntryScript(realPath(process.argv[1]), realPath(fileURLToPath(import.meta.url)))) await main();
