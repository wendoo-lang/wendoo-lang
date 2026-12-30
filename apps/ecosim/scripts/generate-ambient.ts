import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { coreModule, createWendooEnvironment } from "@wendoo/core/app";
import { buildPlatformAmbientDeclarations } from "@wendoo/ts-compiler";
import { createEcosimModule } from "@/brain";
import { buildLibrarySounds } from "@/brain/library-sounds";

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ambientPath = resolve(appDir, "lib/wendoo.ecosim.d.ts");
const soundsPath = resolve(appDir, "lib/sounds.ts");

const coreEnvironment = createWendooEnvironment({ modules: [coreModule()] });
const ecosimEnvironment = createWendooEnvironment({ modules: [coreModule(), createEcosimModule()] });

const ambient = buildPlatformAmbientDeclarations(
  coreEnvironment.brainServices.runtime.types,
  ecosimEnvironment.brainServices.runtime.types
);

writeFileSync(ambientPath, ambient, "utf8");
writeFileSync(soundsPath, buildLibrarySounds(), "utf8");

console.log(`ambient: generated ${ambientPath}`);
console.log(`ambient: generated ${soundsPath}`);
