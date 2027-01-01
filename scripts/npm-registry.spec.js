const assert = require("node:assert/strict");
const { describe, test } = require("node:test");
const { readLookup } = require("./npm-registry.js");

describe("readLookup", () => {
  test("a successful lookup means the registry has it", () => {
    assert.equal(readLookup({ status: 0, stdout: '"1.2.3"' }), true);
  });

  test("a 404 means the registry does not have it", () => {
    assert.equal(readLookup({ status: 1, stdout: '{"error":{"code":"E404"}}' }), false);
  });

  // Any other failure leaves it unknown whether the registry has it.
  test("any other failure is an error", () => {
    assert.throws(() => readLookup({ status: 1, stdout: '{"error":{"code":"ECONNREFUSED"}}' }));
    assert.throws(() => readLookup({ status: 1, stdout: "" }));
    assert.throws(() => readLookup({ status: "ENOENT", stdout: "" }));
  });
});
