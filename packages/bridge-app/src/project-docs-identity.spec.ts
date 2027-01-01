/**
 * The docs of a library open as the project. Its `wendoo.json` declares the
 * coordinate it is published as (`identity`), its pages name its own tiles
 * under that coordinate, and the host serves them with the ids the tiles have
 * under the project's private id. Each case drives a real host over a
 * workspace-folder store.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, describe, it } from "node:test";
import { type ProjectFileChange, ProjectManager, WENDOO_JSON_PATH } from "@wendoo/app-host";
import { AppEnvironmentHost, WorkspaceFolderProjectStore } from "@wendoo/bridge-app";
import { coreModule } from "@wendoo/core/app";
import { declarationMount, isCompilerControlledPath, type Mount } from "@wendoo/ts-compiler";

const MOUNTS: readonly Mount[] = [
  declarationMount([
    {
      path: "wendoo.core.d.ts",
      content: readFileSync(new URL("../../core/lib/wendoo.core.d.ts", import.meta.url), "utf8"),
    },
  ]),
];

const PROJECT_ID = "private-folder-id";
const IDENTITY = "acme/lib-pad";
const EMPTY_LIBRARY = "acme/lib-empty";

const sensorSource = (id: string, config = ""): string => `import { Sensor, type Context } from "wendoo";

export default Sensor({
  id: "${id}",
  name: "${id}",
  ${config}
  onExecute(ctx: Context): boolean {
    return true;
  },
});
`;

const pageUnder = (namespace: string): string => `# Button\n\n- \`tile:tile.sensor->${namespace}:user.sensor.stick\`\n`;

const FILES: Readonly<Record<string, string>> = {
  "button.ts": sensorSource("button", 'docs: "./button.md",'),
  "button.md": pageUnder(IDENTITY),
  "stick.ts": sensorSource("stick"),
};

function manifestText(fields: Record<string, unknown>): string {
  return JSON.stringify({ name: "Pad", version: "0.1.0", description: "", ...fields });
}

let host: AppEnvironmentHost;
let store: WorkspaceFolderProjectStore;
/** The `wendoo.json` of the folder as it was last written, by the host or from outside. */
let manifestOnDisk: string;

async function openFolder(manifestContent: string): Promise<void> {
  manifestOnDisk = manifestContent;
  store = new WorkspaceFolderProjectStore({
    projectId: PROJECT_ID,
    manifestContent,
    appName: "test-app",
    rpc: {
      async sendChange() {},
      async writeManifest(content) {
        manifestOnDisk = content;
      },
      async loadFiles() {
        return new Map(
          Object.entries(FILES).map(([path, content]) => [
            path,
            { kind: "file", content, etag: path, isReadonly: false },
          ])
        );
      },
    },
  });
  host = new AppEnvironmentHost({
    projectManager: new ProjectManager(store, {
      filesystemOptions: { shouldExclude: (path) => isCompilerControlledPath(path, MOUNTS) },
    }),
    modules: [coreModule()],
    mounts: MOUNTS,
    embeddedExtensions: [{ canonicalOrigin: EMPTY_LIBRARY, files: [{ path: "index.ts", content: "export {};\n" }] }],
  });
  await host.initialize("Pad");
}

/** An edit of the folder's `wendoo.json` from outside the app, as the folder session delivers it. */
function editManifest(content: string): void {
  manifestOnDisk = content;
  const change: ProjectFileChange = store.absorbExternalChange({
    action: "write",
    path: WENDOO_JSON_PATH,
    content,
    newEtag: "edited",
  });
  host.applyExternalProjectFileChange(change);
}

function buttonDocs(): string | undefined {
  return host.lastUserTileMetadata?.find((tile) => tile.id === "button")?.docsMarkdown;
}

const identityOnDisk = (): unknown => JSON.parse(manifestOnDisk).identity;

afterEach(() => host.dispose());

describe("the docs of a library open as the project", () => {
  it("name the project's own tiles from the first compile, and after a rename and a change of libraries", async () => {
    await openFolder(manifestText({ identity: IDENTITY }));
    assert.equal(buttonDocs(), pageUnder(PROJECT_ID));

    await host.updateProjectMetadata({ name: "Renamed" });
    const result = await host.updateProjectExtensions({ [EMPTY_LIBRARY]: `embedded:${EMPTY_LIBRARY}` });
    assert.equal(result.committed, true);

    assert.equal(buttonDocs(), pageUnder(PROJECT_ID));
    assert.equal(identityOnDisk(), IDENTITY);
  });

  it("follow an edit of the identity from outside, which the host keeps when it writes the file", async () => {
    await openFolder(manifestText({}));
    assert.equal(buttonDocs(), pageUnder(IDENTITY), "without an identity the page stays as written");

    editManifest(manifestText({ identity: IDENTITY }));
    assert.equal(buttonDocs(), pageUnder(PROJECT_ID));

    await host.updateProjectMetadata({ name: "Renamed" });
    assert.equal(identityOnDisk(), IDENTITY);

    editManifest('{ "name": ');
    assert.equal(buttonDocs(), pageUnder(PROJECT_ID), "a file that does not parse leaves the identity as it was");

    editManifest(manifestText({ identity: "acme/lib-pad-two" }));
    assert.equal(buttonDocs(), pageUnder(IDENTITY), "ids under the former identity are another library's");
  });
});
