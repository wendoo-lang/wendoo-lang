import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { after, describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import { PackagedVersionCheckCode, TARGET_PACKAGE_DIR_NAME } from "@wendoo/app-host/tooling";
import { listRemoteTags } from "./git.js";
import type { ReleaseCommandEffects } from "./release-command.js";
import { ReleaseCommandErrorCode, runReleaseCommand } from "./release-command.js";
import {
  githubRewriteEnv,
  initBareRemote,
  initCheckoutProject,
  makeScratchDir,
  runCliBin,
  runCliBinWithEnv,
  runGit,
  writeProjectFiles,
} from "./test-support/publish-fixtures.js";

const scratchDirs: string[] = [];

async function scratch(): Promise<string> {
  const dir = await makeScratchDir();
  scratchDirs.push(dir);
  return dir;
}

after(async () => {
  for (const dir of scratchDirs) {
    await rm(dir, { recursive: true, force: true });
  }
});

/** What a stage asked of the world outside the project directory, in call order. */
interface RecordedEffects extends ReleaseCommandEffects {
  /** One entry per app script run, as `<script>@<version the source manifest carried at the time>`. */
  readonly scripts: string[];
  /** One entry per package publish, holding the directory it was given. */
  readonly published: string[];
  /** One entry per tag listing, holding the remote it was asked for. */
  readonly listedRemotes: string[];
}

/** What the recorded effects report back to the stage. */
interface EffectOutcomes {
  /** Exit status of the app script; default 0. */
  readonly status?: number;
  /** Exit code of the publish; default 0. */
  readonly publishCode?: number;
  /** Tag names the package's repository lists, or the error listing them rejects with; default none. */
  readonly tags?: readonly string[] | Error;
}

/**
 * Effects that record what they were asked to do and report the given
 * outcomes. They reach no build and no remote.
 */
function recordEffects(appDir: string, outcomes: EffectOutcomes = {}): RecordedEffects {
  const { status = 0, publishCode = 0, tags = [] } = outcomes;
  const scripts: string[] = [];
  const published: string[] = [];
  const listedRemotes: string[] = [];
  return {
    scripts,
    published,
    listedRemotes,
    runAppScript: (dir, script) => {
      assert.equal(dir, appDir);
      const manifest = JSON.parse(readFileSync(path.join(dir, "wendoo.json"), "utf8")) as { version: string };
      scripts.push(`${script}@${manifest.version}`);
      return status;
    },
    publishPackage: async (packageDir) => {
      published.push(packageDir);
      return publishCode;
    },
    listRemoteTags: async (dir, remote) => {
      assert.equal(dir, appDir);
      listedRemotes.push(remote);
      if (tags instanceof Error) throw tags;
      return tags;
    },
  };
}

/** The repository the example app's identity publishes its package to. */
const EXAMPLE_REMOTE = "https://github.com/example-org/trg-example.git";

const DECLARATION = {
  packageScript: "package",
  hostApp: { path: "dist", script: "build" },
  rehearsalAdapter: { path: "dist-headless/rehearsal/adapter.js", script: "build:headless" },
};

/** Write a target app directory at `version`, with an assembled package at `packagedVersion` when given. */
async function writeApp(dir: string, version: string, packagedVersion?: string): Promise<void> {
  await writeProjectFiles(dir, {
    "package.json": JSON.stringify({ name: "@wendoo/example", version: "1.0.0", wendooTarget: DECLARATION }, null, 2),
    "wendoo.json": JSON.stringify({ name: "Example", version, identity: "example-org/trg-example" }, null, 2),
    ...(packagedVersion === undefined
      ? {}
      : {
          [`${TARGET_PACKAGE_DIR_NAME}/wendoo.json`]: JSON.stringify({
            name: "Example",
            version: packagedVersion,
            identity: "example-org/trg-example",
            buildVersion: packagedVersion,
          }),
        }),
  });
}

async function readVersion(dir: string): Promise<string> {
  return (JSON.parse(await readFile(path.join(dir, "wendoo.json"), "utf8")) as { version: string }).version;
}

describe("wendoo release argument handling", () => {
  it("refuses a missing or unknown stage", async () => {
    const app = await scratch();
    for (const args of [[], ["ship"]]) {
      const result = await runCliBin(app, "release", ...args);
      assert.equal(result.code, 1);
      assert.match(result.stderr, /wendoo release/);
    }
  });

  it("refuses prepare without a version component", async () => {
    const app = await scratch();
    const result = await runCliBin(app, "release", "prepare");
    assert.equal(result.code, 1);
    assert.match(result.stderr, /patch, minor, or major/);
  });

  it("refuses an argument the publish stage does not take", async () => {
    const app = await scratch();
    const result = await runCliBin(app, "release", "publish", "patch");
    assert.equal(result.code, 1);
    assert.match(result.stderr, /unexpected argument/);
  });
});

describe("wendoo release prepare", () => {
  it("bumps the source manifest, then runs the declared package script at the new version", async () => {
    const app = await scratch();
    await writeApp(app, "0.1.7");
    const effects = recordEffects(app);

    const code = await runReleaseCommand(["prepare", "minor", "--dir", app], effects);

    assert.equal(code, 0);
    assert.equal(await readVersion(app), "0.2.0");
    // The recorded version pins the ordering: the bump landed before the script ran.
    assert.deepEqual(effects.scripts, ["package@0.2.0"]);
  });

  it("runs the package script the app declares", async () => {
    const app = await scratch();
    await writeApp(app, "0.1.7");
    await writeProjectFiles(app, {
      "package.json": JSON.stringify(
        { name: "@wendoo/example", wendooTarget: { ...DECLARATION, packageScript: "bundle:target" } },
        null,
        2
      ),
    });
    const effects = recordEffects(app);

    const code = await runReleaseCommand(["prepare", "patch", "--dir", app], effects);

    assert.equal(code, 0);
    assert.deepEqual(effects.scripts, ["bundle:target@0.1.8"]);
  });

  it("reports the package script's exit code when it fails", async () => {
    const app = await scratch();
    await writeApp(app, "0.1.7");
    const effects = recordEffects(app, { status: 3 });

    const code = await runReleaseCommand(["prepare", "patch", "--dir", app], effects);

    assert.equal(code, 3);
  });

  it("refuses an app that declares no wendooTarget, leaving the version alone", async () => {
    const app = await scratch();
    await writeProjectFiles(app, {
      "package.json": JSON.stringify({ name: "@wendoo/example" }),
      "wendoo.json": JSON.stringify({ name: "Example", version: "0.1.7" }),
    });
    const result = await runCliBin(app, "release", "prepare", "patch");
    assert.equal(result.code, 1);
    assert.match(result.stderr, new RegExp(ReleaseCommandErrorCode.DECLARATION_UNUSABLE));
    assert.equal(await readVersion(app), "0.1.7");
  });
});

describe("wendoo release prepare against published versions", () => {
  /** Prepare `bump` for an app at `version` whose package repository lists `tags`; returns the version written. */
  async function prepareWithTags(version: string, bump: string, tags: readonly string[]): Promise<string> {
    const app = await scratch();
    await writeApp(app, version);
    const effects = recordEffects(app, { tags });

    const code = await runReleaseCommand(["prepare", bump, "--dir", app], effects);

    assert.equal(code, 0);
    assert.deepEqual(effects.listedRemotes, [EXAMPLE_REMOTE]);
    const written = await readVersion(app);
    assert.deepEqual(effects.scripts, [`package@${written}`]);
    return written;
  }

  it("bumps the source manifest's version when it is ahead of every published tag", async () => {
    assert.equal(await prepareWithTags("0.1.12", "patch", ["v0.1.10", "v0.1.11"]), "0.1.13");
  });

  it("bumps the highest published version when it is ahead of the source manifest", async () => {
    assert.equal(await prepareWithTags("0.1.8", "patch", ["v0.1.7", "v0.1.10", "v0.1.8"]), "0.1.11");
  });

  it("bumps the source manifest's version when nothing is published", async () => {
    assert.equal(await prepareWithTags("0.1.8", "patch", []), "0.1.9");
  });

  it("bumps the source manifest's version when it equals the highest published version", async () => {
    assert.equal(await prepareWithTags("0.1.10", "patch", ["v0.1.10"]), "0.1.11");
  });

  it("ignores every tag that is not exactly v<x>.<y>.<z>", async () => {
    const others = ["latest", "v1.2", "v1.2.3-beta", "ecosim-v1.2.20"];
    assert.equal(await prepareWithTags("0.1.8", "patch", others), "0.1.9");
    assert.equal(await prepareWithTags("0.1.8", "patch", [...others, "v0.1.10"]), "0.1.11");
  });

  it("applies a minor or major bump to the higher version", async () => {
    assert.equal(await prepareWithTags("0.1.8", "minor", ["v0.4.2"]), "0.5.0");
    assert.equal(await prepareWithTags("0.1.8", "major", ["v2.0.1"]), "3.0.0");
    assert.equal(await prepareWithTags("1.0.0", "minor", ["v0.9.9"]), "1.1.0");
  });

  it("orders versions by numeric component, not as text", async () => {
    assert.equal(await prepareWithTags("0.1.9", "patch", ["v0.1.10"]), "0.1.11");
    assert.equal(await prepareWithTags("0.1.10", "patch", ["v0.1.9"]), "0.1.11");
  });

  it("refuses without touching the manifest or running the script when the repository cannot be read", async () => {
    const app = await scratch();
    await writeApp(app, "0.1.8");
    const before = await readFile(path.join(app, "wendoo.json"));
    const effects = recordEffects(app, { tags: new Error("repository not found") });

    const code = await runReleaseCommand(["prepare", "patch", "--dir", app], effects);

    assert.equal(code, 1);
    assert.deepEqual(await readFile(path.join(app, "wendoo.json")), before);
    assert.deepEqual(effects.scripts, []);
  });

  it("refuses without touching the manifest when the source manifest records no identity", async () => {
    const app = await scratch();
    await writeProjectFiles(app, {
      "package.json": JSON.stringify({ name: "@wendoo/example", wendooTarget: DECLARATION }),
      "wendoo.json": JSON.stringify({ name: "Example", version: "0.1.8" }),
    });
    const before = await readFile(path.join(app, "wendoo.json"));
    const effects = recordEffects(app);

    assert.equal(await runReleaseCommand(["prepare", "patch", "--dir", app], effects), 1);
    assert.deepEqual(effects.listedRemotes, []);
    assert.deepEqual(effects.scripts, []);

    const viaBin = await runCliBin(app, "release", "prepare", "patch");
    assert.equal(viaBin.code, 1);
    assert.match(viaBin.stderr, new RegExp(ReleaseCommandErrorCode.PUBLISHED_VERSIONS_UNREADABLE));
    assert.deepEqual(await readFile(path.join(app, "wendoo.json")), before);
  });
});

describe("wendoo release prepare with its real effects", () => {
  /**
   * A bare repository under `root` at the path the example identity's GitHub
   * remote rewrites to, holding lightweight tags `tags` and annotated tags
   * `annotated` on one commit.
   */
  async function publishedRepository(root: string, tags: readonly string[], annotated: readonly string[]) {
    const owner = path.join(root, "example-org");
    await mkdir(owner, { recursive: true });
    const remote = await initBareRemote(owner, "trg-example.git");
    const checkout = await initCheckoutProject(root, remote, { "wendoo.json": "{}" });
    for (const tag of tags) await runGit(checkout, "tag", tag);
    for (const tag of annotated) await runGit(checkout, "tag", "-a", "-m", tag, tag);
    await runGit(checkout, "push", "--quiet", "origin", "--tags");
    return remote;
  }

  it("lists a repository's tag names, annotated ones once and unpeeled", async () => {
    const root = await scratch();
    const remote = await publishedRepository(root, ["v0.1.9", "latest"], ["v0.1.10"]);

    const tags = await listRemoteTags(root, pathToFileURL(remote).href);

    assert.deepEqual([...tags].sort(), ["latest", "v0.1.10", "v0.1.9"]);
  });

  it("rejects when the repository cannot be read", async () => {
    const root = await scratch();
    await assert.rejects(listRemoteTags(root, pathToFileURL(path.join(root, "absent.git")).href));
  });

  it("reads the published versions from the repository the identity names", async () => {
    const root = await scratch();
    await publishedRepository(root, ["v0.1.9"], ["v0.1.10"]);
    const app = path.join(root, "app");
    await writeApp(app, "0.1.8");
    await writeProjectFiles(app, {
      "package.json": JSON.stringify({
        name: "@wendoo/example",
        scripts: { package: "node -e 0" },
        wendooTarget: DECLARATION,
      }),
    });

    const result = await runCliBinWithEnv(app, githubRewriteEnv(root), "release", "prepare", "patch");

    assert.equal(result.code, 0, result.stderr);
    assert.equal(await readVersion(app), "0.1.11");
  });

  it("refuses with the unreadable code when the identity's repository does not exist", async () => {
    const root = await scratch();
    const app = path.join(root, "app");
    await writeApp(app, "0.1.8");
    const before = await readFile(path.join(app, "wendoo.json"));

    const result = await runCliBinWithEnv(app, githubRewriteEnv(root), "release", "prepare", "patch");

    assert.equal(result.code, 1);
    assert.match(result.stderr, new RegExp(ReleaseCommandErrorCode.PUBLISHED_VERSIONS_UNREADABLE));
    assert.deepEqual(await readFile(path.join(app, "wendoo.json")), before);
  });
});

describe("wendoo release publish", () => {
  it("publishes the assembled package directory once it carries the source version", async () => {
    const app = await scratch();
    await writeApp(app, "0.1.7", "0.1.7");
    const effects = recordEffects(app);

    const code = await runReleaseCommand(["publish", "--dir", app], effects);

    assert.equal(code, 0);
    assert.deepEqual(effects.published, [path.join(app, TARGET_PACKAGE_DIR_NAME)]);
  });

  it("reports the publish's exit code", async () => {
    const app = await scratch();
    await writeApp(app, "0.1.7", "0.1.7");
    const effects = recordEffects(app, { publishCode: 1 });

    assert.equal(await runReleaseCommand(["publish", "--dir", app], effects), 1);
  });

  it("refuses and publishes nothing when the assembled package is stale", async () => {
    const app = await scratch();
    await writeApp(app, "0.1.8", "0.1.7");
    const effects = recordEffects(app);

    const code = await runReleaseCommand(["publish", "--dir", app], effects);

    assert.equal(code, 1);
    assert.deepEqual(effects.published, []);

    const viaBin = await runCliBin(app, "release", "publish");
    assert.equal(viaBin.code, 1);
    assert.match(viaBin.stderr, new RegExp(PackagedVersionCheckCode.VERSION_STALE));
  });

  it("refuses and publishes nothing when no package is assembled", async () => {
    const app = await scratch();
    await writeApp(app, "0.1.7");
    const effects = recordEffects(app);

    const code = await runReleaseCommand(["publish", "--dir", app], effects);

    assert.equal(code, 1);
    assert.deepEqual(effects.published, []);

    const viaBin = await runCliBin(app, "release", "publish");
    assert.equal(viaBin.code, 1);
    assert.match(viaBin.stderr, new RegExp(PackagedVersionCheckCode.PACKAGE_MISSING));
  });
});
