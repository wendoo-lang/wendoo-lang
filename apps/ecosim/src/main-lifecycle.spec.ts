import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const mainSource = readFileSync(fileURLToPath(new URL("./main.tsx", import.meta.url)), "utf8");
const storeSource = readFileSync(
  fileURLToPath(new URL("./services/ecosim-environment-store.ts", import.meta.url)),
  "utf8"
);

describe("the app commits pending project writes before the page goes away", () => {
  test("page hide disposes the store, which flushes the pending project save", () => {
    assert.match(mainSource, /window\.addEventListener\("pagehide", disposeSimStore, \{ once: true \}\)/);
    assert.match(mainSource, /disposed = true;\s*ecosimStore\.dispose\(\);/);
  });

  test("a page about to unload flushes the pending project saves while it can still write", () => {
    assert.match(mainSource, /addEventListener\("beforeunload", \(\) => void ecosimStore\.flushPendingSaves\(\)\)/);
  });

  test("a document that goes hidden flushes the pending project save without disposing", () => {
    const listener = mainSource.match(
      /document\.addEventListener\("visibilitychange", \(\) => \{([\s\S]*?)\n {2}\}\);/
    );
    assert.ok(listener, "the app listens for visibilitychange");
    assert.match(listener[1], /document\.visibilityState === "hidden"/);
    assert.match(listener[1], /ecosimStore\.flushPendingSaves\(\)/);
    assert.match(listener[1], /ecosimStore\.saveProjectPicture\(\)/);
    assert.doesNotMatch(listener[1], /dispose/);
  });

  test("the store flushes population counts with the project files, and both before it is disposed", () => {
    const flush = storeSource.match(/async flushPendingSaves\(\)[^{]*\{([\s\S]*?)\n {2}\}/);
    assert.ok(flush);
    assert.match(flush[1], /_desiredCounts\.flush\(\)/);
    assert.match(flush[1], /projectManager\.flushAutoSave\(\)/);
    assert.match(
      storeSource,
      /dispose\(\): void \{\s*void this\._desiredCounts\.flush\(\);[\s\S]*?this\.host\.dispose\(\);/
    );
  });
});

describe("the app hands its environment store what the page has one of", () => {
  test("the store gets the telemetry provider main creates and the page's identity", () => {
    assert.match(mainSource, /const telemetry = createUmamiTelemetryProvider\(\);/);
    assert.match(mainSource, /EcosimEnvironmentStore\.create\(\{ telemetry, identity: pageIdentity\?\.current \}\)/);
  });
});
