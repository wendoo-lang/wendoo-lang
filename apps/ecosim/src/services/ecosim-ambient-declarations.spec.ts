import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { coreModule, createWendooEnvironment } from "@wendoo/core/app";
import { buildCoreAmbientDeclarations, buildPlatformAmbientDeclarations } from "@wendoo/ts-compiler";
import { createEcosimModule } from "../brain";
import { buildLibrarySounds } from "../brain/library-sounds";

function readText(relativePath: string): string {
  return readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");
}

function readPackageText(specifier: string): string {
  return readFileSync(fileURLToPath(import.meta.resolve(specifier)), "utf8");
}

test("checked-in ambient declarations match generated core and sim declarations", () => {
  const coreEnvironment = createWendooEnvironment({ modules: [coreModule()] });
  const ecosimEnvironment = createWendooEnvironment({ modules: [coreModule(), createEcosimModule()] });

  const coreAmbient = buildCoreAmbientDeclarations(coreEnvironment.brainServices.runtime.types);
  const ecosimAmbient = buildPlatformAmbientDeclarations(
    coreEnvironment.brainServices.runtime.types,
    ecosimEnvironment.brainServices.runtime.types
  );

  assert.equal(readPackageText("@wendoo/core/lib/wendoo.core.d.ts"), coreAmbient);
  assert.equal(readText("../../lib/wendoo.ecosim.d.ts"), ecosimAmbient);
});

test("the checked-in library module of sounds matches the sounds of the app", () => {
  assert.equal(readText("../../lib/sounds.ts"), buildLibrarySounds());
});
