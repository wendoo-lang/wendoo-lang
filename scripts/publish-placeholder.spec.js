const assert = require("node:assert/strict");
const { describe, test } = require("node:test");
const { placeholderManifest } = require("./publish-placeholder.js");

describe("placeholderManifest", () => {
  const repository = { type: "git", url: "https://example.com/repo.git", directory: "packages/sample" };
  const pkg = {
    name: "@scope/sample",
    version: "1.2.3",
    description: "A sample",
    license: "MIT",
    repository,
    main: "dist/index.js",
    scripts: { prepublishOnly: "exit 1" },
    dependencies: { "@scope/other": "file:../other" },
  };

  test("keeps what identifies the package and nothing of its code", () => {
    assert.deepEqual(placeholderManifest(pkg), {
      name: "@scope/sample",
      version: "0.0.0",
      description: "A sample",
      license: "MIT",
      repository,
      publishConfig: { access: "public" },
    });
  });

  test("refuses a private package", () => {
    assert.throws(() => placeholderManifest({ ...pkg, private: true }));
  });
});
