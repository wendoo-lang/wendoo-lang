import { Scene } from "phaser";
import { STORE_REGISTRY_KEY } from "@/game/main";
import { loadSoundPictures } from "@/game/sound-bubble";
import type { EcosimEnvironmentStore } from "@/services/ecosim-environment-store";

export class Boot extends Scene {
  constructor() {
    super("Boot");
  }

  preload() {
    loadSoundPictures(this);
  }

  create() {
    const store = this.game.registry.get(STORE_REGISTRY_KEY) as EcosimEnvironmentStore;
    // The game can boot after the project closed, in the moment before it is destroyed.
    if (store.activeProjectManifest) this.scene.start("Playground");
  }
}
