const assert = require("node:assert/strict");
const { describe, test } = require("node:test");
const { isPublished, placeholderManifest } = require("./publish-placeholder.js");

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

describe("isPublished", () => {
  test("a successful lookup means the name is taken", () => {
    assert.equal(isPublished({ status: 0, stdout: '"1.2.3"' }), true);
  });

  test("a 404 means the name is free", () => {
    assert.equal(isPublished({ status: 1, stdout: '{"error":{"code":"E404"}}' }), false);
  });

  // Any other failure leaves it unknown whether the name is taken.
  test("any other failure is an error", () => {
    assert.throws(() => isPublished({ status: 1, stdout: '{"error":{"code":"ECONNREFUSED"}}' }));
    assert.throws(() => isPublished({ status: 1, stdout: "" }));
    assert.throws(() => isPublished({ status: null, stdout: null }));
  });
});
