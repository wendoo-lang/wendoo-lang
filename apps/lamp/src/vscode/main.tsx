import type { BrainDef } from "@wendoo/core/app";
import { createRoot } from "react-dom/client";
import "../globals.css";
import { LampApp } from "../LampApp";
import { starterBrain } from "../lamp";
import { BridgePanel } from "./BridgePanel";
import { createLampHost } from "./host";

const BRAIN_KEY = "lamp";

const host = await createLampHost();
const initialBrain = (await host.loadBrainFromProject(BRAIN_KEY)) as BrainDef | undefined;

createRoot(document.getElementById("root")!).render(
  <LampApp
    environment={host.env}
    initialBrain={initialBrain ?? starterBrain(host.env)}
    onBrainChange={(brainDef) => void host.saveBrainForKey(BRAIN_KEY, brainDef)}
    beforeTick={flushBrainRebuilds}
  >
    <BridgePanel host={host} />
  </LampApp>
);

function flushBrainRebuilds(): void {
  host.flushPendingBrainRebuilds();
}
