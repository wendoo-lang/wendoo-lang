import { createIdbProjectStore, createWebLocksProjectLock, ProjectManager } from "@wendoo/app-host";
import { AppEnvironmentHost } from "@wendoo/bridge-app";
import { coreModule } from "@wendoo/core/app";
import coreDeclarations from "@wendoo/core/lib/wendoo.core.d.ts?raw";
import { declarationMount, isCompilerControlledPath } from "@wendoo/ts-compiler";
import { lampModule } from "../lamp";

const STORAGE_PREFIX = "lamp";
const BINDING_TOKEN_KEY = `${STORAGE_PREFIX}:bridge-token`;

const mounts = [declarationMount([{ path: "wendoo.core.d.ts", content: coreDeclarations }])];

/** Creates the host and opens the stored project, or a new one. `host.env` is the environment to run brains in. */
export async function createLampHost(): Promise<AppEnvironmentHost> {
  const store = await createIdbProjectStore(STORAGE_PREFIX);
  const host = new AppEnvironmentHost({
    projectManager: new ProjectManager(store, {
      filesystemOptions: { shouldExclude: (path) => isCompilerControlledPath(path, mounts) },
      lock: createWebLocksProjectLock(STORAGE_PREFIX),
    }),
    modules: [coreModule(), lampModule()],
    mounts,
    bridgeUrl: "localhost:6464",
    loadBindingToken: () => localStorage.getItem(BINDING_TOKEN_KEY) ?? undefined,
    saveBindingToken: (token) => localStorage.setItem(BINDING_TOKEN_KEY, token),
  });
  await host.initialize("Lamp");
  return host;
}
