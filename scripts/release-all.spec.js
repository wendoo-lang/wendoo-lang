const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { afterEach, beforeEach, describe, test } = require("node:test");
const { planRelease } = require("./release-all.js");

/**
 * Each case is a repository of two packages, `lib` and `app`, where `app`
 * depends on `lib`. Both start out released at 0.2.0, so `app` is published
 * with the range `^0.2.0`, which admits 0.2.1 and not 0.3.0.
 */
describe("planRelease", () => {
  let repo;
  let lib;
  let app;

  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", ...args], {
      cwd: repo,
      env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
    });

  const commit = () => {
    git("add", ".");
    git("commit", "--quiet", "-m", "change");
  };

  /** Commit the package at `dir` at `version` and tag it, as a release does. */
  const release = (dir, name, version, dependencies) => {
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: `@wendoo/${name}`, version, dependencies }));
    commit();
    git("tag", `${name}-v${version}`);
  };
  const releaseLib = (version) => release(lib, "lib", version);
  const releaseApp = (version) => release(app, "app", version, { "@wendoo/lib": "file:../lib" });

  /**
   * The action planned for each package. `unpublished` lists the versions npm
   * does not have, and `runs` the workflow run of each tag.
   */
  const actions = async (bump, { unpublished = [], runs = {} } = {}) => {
    const plan = await planRelease([lib, app], bump, repo, {
      isPublished: async (spec) => !unpublished.includes(spec),
      findRun: async (tag) => runs[tag],
    });
    return { lib: plan.get(lib).action, app: plan.get(app).action };
  };

  const failed = { databaseId: 1, attempt: 1, status: "completed", conclusion: "failure" };

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "release-all-"));
    lib = join(repo, "packages", "lib");
    app = join(repo, "packages", "app");
    mkdirSync(lib, { recursive: true });
    mkdirSync(app);
    git("init", "--quiet");
    releaseLib("0.2.0");
    releaseApp("0.2.0");
  });

  afterEach(() => {
    rmSync(repo, { recursive: true });
  });

  test("holds packages that are unchanged and on npm", async () => {
    assert.deepEqual(await actions("minor"), { lib: "hold", app: "hold" });
  });

  // npm does not publish the lockfile.
  test("bumps a changed package, unless only its lockfile changed", async () => {
    writeFileSync(join(app, "package-lock.json"), "{}");
    commit();
    assert.deepEqual(await actions("minor"), { lib: "hold", app: "hold" });

    writeFileSync(join(app, "index.js"), "");
    commit();
    assert.deepEqual(await actions("minor"), { lib: "hold", app: "bump" });
  });

  describe("a tagged version that npm does not have", () => {
    const unpublished = ["@wendoo/app@0.2.0"];
    const planFor = (run) => actions("minor", { unpublished, runs: { "app-v0.2.0": run } });

    test("is retried when its publish failed or was cancelled", async () => {
      assert.deepEqual(await planFor(failed), { lib: "hold", app: "retry" });
      assert.deepEqual(await planFor({ ...failed, conclusion: "cancelled" }), { lib: "hold", app: "retry" });
    });

    test("is waited for while its publish is queued or running", async () => {
      assert.deepEqual(await planFor({ ...failed, status: "queued", conclusion: "" }), { lib: "hold", app: "wait" });
      assert.deepEqual(await planFor({ ...failed, status: "in_progress", conclusion: "" }), {
        lib: "hold",
        app: "wait",
      });
    });

    test("is held when its publish succeeded", async () => {
      assert.deepEqual(await planFor({ ...failed, conclusion: "success" }), { lib: "hold", app: "hold" });
    });

    test("is an error when its tag has no workflow run", async () => {
      await assert.rejects(planFor(undefined));
    });

    // The tagged commit does not hold the change, so a retry would not publish it.
    test("is bumped when the package changed since the tag", async () => {
      writeFileSync(join(app, "index.js"), "");
      commit();
      assert.deepEqual(await planFor(failed), { lib: "hold", app: "bump" });
    });
  });

  describe("a dependency leaving the range published for it", () => {
    test("bumps the dependent only when the range does not admit the new version", async () => {
      writeFileSync(join(lib, "index.js"), "");
      commit();
      assert.deepEqual(await actions("patch"), { lib: "bump", app: "hold" });
      assert.deepEqual(await actions("minor"), { lib: "bump", app: "bump" });
    });

    test("bumps the dependent when an earlier run already released the dependency", async () => {
      releaseLib("0.3.0");
      assert.deepEqual(await actions("minor"), { lib: "hold", app: "bump" });
    });

    test("bumps the dependent when the dependency is retried", async () => {
      releaseLib("0.3.0");
      const state = { unpublished: ["@wendoo/lib@0.3.0"], runs: { "lib-v0.3.0": failed } };
      assert.deepEqual(await actions("minor", state), { lib: "retry", app: "bump" });
    });

    // A retry would publish a version whose range is out of date at once.
    test("bumps the dependent rather than retrying its failed publish", async () => {
      releaseLib("0.3.0");
      const state = { unpublished: ["@wendoo/app@0.2.0"], runs: { "app-v0.2.0": failed } };
      assert.deepEqual(await actions("minor", state), { lib: "hold", app: "bump" });
    });
  });

  test("a failed lookup is an error", async () => {
    const failure = new Error("lookup failed");
    const fail = async () => {
      throw failure;
    };
    const plan = (lookups) => planRelease([lib, app], "minor", repo, lookups);
    await assert.rejects(plan({ isPublished: fail, findRun: async () => undefined }), failure);
    await assert.rejects(plan({ isPublished: async () => false, findRun: fail }), failure);
  });
});
