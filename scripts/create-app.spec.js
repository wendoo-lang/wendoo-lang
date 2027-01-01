const assert = require("node:assert/strict");
const { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { dirname, join, resolve } = require("node:path");
const { after, before, describe, test } = require("node:test");
const { createApp, packageName } = require("./create-app.js");

const repoRoot = resolve(__dirname, "..");

describe("createApp", () => {
  let parent;
  before(() => {
    parent = mkdtempSync(join(tmpdir(), "create-app-"));
  });
  after(() => {
    rmSync(parent, { recursive: true });
  });

  test("points every path into the repository at the repository", () => {
    const app = createApp(join(parent, "nested", "My App"));
    const read = (file) => readFileSync(join(app, file), "utf8");

    const manifest = JSON.parse(read("package.json"));
    assert.equal(manifest.name, "my-app");
    for (const specifier of Object.values(manifest.dependencies)) {
      if (!specifier.startsWith("file:")) continue;
      assert.ok(existsSync(join(app, specifier.slice("file:".length), "package.json")), specifier);
    }
    const buildScript = manifest.scripts["build:deps"].split(" ")[1];
    assert.equal(resolve(app, buildScript), join(repoRoot, "scripts", "build-packages.js"));

    const { paths } = JSON.parse(read("tsconfig.json")).compilerOptions;
    assert.equal(resolve(app, paths["@wendoo/ui"][0]), join(repoRoot, "packages", "ui", "src", "index.ts"));

    const [, plugin] = read("vite.config.ts").match(/from "([^"]+vite-plugin\.ts)"/);
    assert.ok(existsSync(join(app, plugin)), plugin);

    const styles = [...read("src/globals.css").matchAll(/^@(?:import|source) "(\.[^"]+)"/gm)];
    assert.equal(styles.length, 3);
    for (const [, path] of styles) assert.ok(existsSync(join(app, "src", path)), path);
  });

  test("leaves no path into the repository in any other file of the sample", () => {
    const app = createApp(join(parent, "complete"));
    const sources = readdirSync(app, { recursive: true, encoding: "utf8" }).filter((file) =>
      /\.(tsx?|html|js)$/.test(file)
    );

    assert.ok(sources.length > 0);
    for (const file of sources) {
      assert.doesNotMatch(readFileSync(join(app, file), "utf8"), /["'](?:\.\.\/)+(?:packages|scripts)\//, file);
    }
  });

  test("leaves out what belongs to this repository", () => {
    const app = createApp(join(parent, "omissions"));

    for (const name of ["README.md", "biome.json", "package-lock.json", "node_modules", "dist"]) {
      assert.equal(existsSync(join(app, name)), false, name);
    }
    const { scripts, devDependencies } = JSON.parse(readFileSync(join(app, "package.json"), "utf8"));
    assert.equal(scripts.check, undefined);
    assert.equal(devDependencies["@biomejs/biome"], undefined);
  });

  test("refuses a directory that is not empty, and leaves it alone", () => {
    const dir = join(parent, "occupied");
    mkdirSync(dir);
    writeFileSync(join(dir, "mine.txt"), "mine");

    assert.throws(() => createApp(dir));
    assert.deepEqual(readdirSync(dir), ["mine.txt"]);
  });

  test("refuses a directory inside the repository, and one that contains it", () => {
    const inside = join(repoRoot, "apps", "created-by-spec");

    assert.throws(() => createApp(inside));
    assert.equal(existsSync(inside), false);
    assert.throws(() => createApp(dirname(repoRoot)));
  });
});

test("packageName makes a valid npm name of a directory's", () => {
  assert.equal(packageName("My App"), "my-app");
  assert.equal(packageName("_lamp.v2"), "lamp.v2");
  assert.equal(packageName("???"), "wendoo-app");
});
