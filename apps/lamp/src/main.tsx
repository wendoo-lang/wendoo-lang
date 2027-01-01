import { type BrainDef, coreModule, createWendooEnvironment, encodePersistedBrainJson } from "@wendoo/core/app";
import { DocsPage } from "@wendoo/docs";
import { createRoot } from "react-dom/client";
import { docsRegistry } from "./docs";
import "./globals.css";
import { LampApp } from "./LampApp";
import { lampModule, starterBrain } from "./lamp";
import { tilePresentation } from "./tile-presentation";

/** Namespace of the one project this page has. Saved brains are decoded under the same one. */
const PROJECT_ID = "lamp-project";
const STORAGE_KEY = "lamp:brain";

const environment = createWendooEnvironment({ modules: [coreModule(), lampModule()] });

function loadBrain(): BrainDef {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved === null) return starterBrain(environment);
  return environment.deserializeBrainJsonFromPlain(JSON.parse(saved), PROJECT_ID) as BrainDef;
}

function saveBrain(brainDef: BrainDef): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(encodePersistedBrainJson(brainDef, PROJECT_ID)));
}

const [appTiles] = environment.tileCatalogs();

createRoot(document.getElementById("root")!).render(
  location.pathname.startsWith("/docs") ? (
    <DocsPage
      registry={docsRegistry}
      tileCatalog={appTiles}
      brainServices={environment.brainServices}
      {...tilePresentation}
      backLabel="Lamp"
      backHref="/"
    />
  ) : (
    <LampApp environment={environment} initialBrain={loadBrain()} onBrainChange={saveBrain} />
  )
);
