/**
 * Pins what a host declares to a service at the handshake: the target it is, the
 * bridge tools it answers, and a catalog fingerprint that is the digest's own
 * hash of the tiles its adapter installs.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { catalogDigest } from "../catalog/digest.js";
import { CatalogScope } from "../catalog/scope.js";
import { createTargetAdapter } from "../testing/index.js";
import { catalogTiles, catalogTilesInScope, readCatalog } from "../tools/read-catalog.js";
import { toolDefinitions } from "../tools/tool-schemas.js";
import { createAuthoringWorkspace } from "../tools/workspace.js";
import { assistantToolManifest } from "./tool-manifest.js";

describe("the manifest a host opens a session with", () => {
  test("asks for the target its adapter is", () => {
    const adapter = createTargetAdapter();

    assert.equal(assistantToolManifest(adapter).target, adapter.targetIdentity);
    assert.equal(assistantToolManifest(adapter).morphology, false);
  });

  test("declares every bridge tool, in ascending order", () => {
    const declared = assistantToolManifest(createTargetAdapter()).tools;

    assert.deepEqual([...declared], [...declared].sort());
    assert.deepEqual(
      [...declared],
      toolDefinitions.map((tool) => tool.name)
    );
  });

  test("fingerprints the tiles its adapter installs, and nothing a document minted", () => {
    const adapter = createTargetAdapter();
    const view = readCatalog(createAuthoringWorkspace(adapter, "catalog"), {});
    const environment = catalogTilesInScope(view, CatalogScope.Environment);

    const declared = assistantToolManifest(adapter).catalogDigest;

    assert.ok(environment.length > 0, "the adapter installs tiles to fingerprint");
    assert.equal(declared, catalogDigest(environment).hash);
    assert.notEqual(
      catalogDigest(catalogTiles(view)).hash,
      declared,
      "a document's own tiles would have moved the fingerprint"
    );
  });

  test("declares the same fingerprint for every build of the same adapter", () => {
    const declared = assistantToolManifest(createTargetAdapter()).catalogDigest;

    assert.equal(assistantToolManifest(createTargetAdapter()).catalogDigest, declared);
    assert.equal(declared.length, 8);
  });
});
