import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ExtensionBrowserList,
  type ExtensionBrowserListProps,
  ExtensionBrowserUpdateBar,
} from "./ExtensionBrowserDialog";
import {
  type CheckedExtensionUpdate,
  checkedExtensionUpdates,
  DEFAULT_EXTENSION_THUMBNAIL,
  type ExtensionBrowserEntry,
  type ExtensionCatalogOffer,
  type ExtensionUpdateOffer,
  type ExtensionUpdateStatus,
  extensionBrowserItemCoordinate,
  extensionBrowserShowsCheckAllUpdates,
  extensionBrowserShowsNoMatch,
  extensionCardMenuItems,
  extensionCardShowsInstall,
  extensionCardShowsRetry,
  extensionUpdateOfferLabel,
  extensionUpdateTotals,
  filterExtensionEntries,
  filterExtensionOffers,
  orderExtensionBrowserItems,
  runExtensionCardAction,
  standingExtensionUpdates,
  updatableExtensionCoordinates,
} from "./extension-browser-model";

function entry(
  overrides: Partial<ExtensionBrowserEntry> & Pick<ExtensionBrowserEntry, "coordinate">
): ExtensionBrowserEntry {
  return {
    name: overrides.coordinate,
    version: "1.0.0",
    installed: false,
    ...overrides,
  };
}

const installedAddon = entry({
  coordinate: "wendoo-lang/microbit-position",
  name: "Position",
  version: "1.3.0",
  installed: true,
  thumbnailUrl: "https://example.test/pos.png",
});
const availableAddon = entry({
  coordinate: "wendoo-lang/shared-math",
  name: "Shared Math",
  version: "2.0.0",
  installed: false,
});
const updatableDependency = entry({
  coordinate: "example-org/position-ext",
  name: "Position",
  version: "0.1.0",
  installed: true,
  updatable: true,
});
const remoteDependency = entry({
  coordinate: "example-org/remote-ext",
  name: "Remote",
  version: "0.1.0",
  installed: true,
  repoUrl: "https://github.com/example-org/remote-ext",
});
const brokenDependency = entry({
  coordinate: "example-org/ghost-ext",
  name: "example-org/ghost-ext",
  version: "0.0.0",
  installed: false,
  broken: { code: "EXTENSION_FETCH_UNREACHABLE", message: "The source is unreachable: refused" },
});
const forkedDependency = entry({
  coordinate: "fork-org/position-ext",
  name: "Position",
  version: "0.1.0",
  installed: true,
  updatable: true,
  identityMismatch: { declaredIdentity: "upstream-org/position-ext" },
});

function renderList(entries: readonly ExtensionBrowserEntry[]): string {
  return renderToStaticMarkup(
    createElement(ExtensionBrowserList, {
      items: entries.map((item) => ({ kind: "entry" as const, entry: item })),
      onInstall: async () => {},
      onUninstall: async () => {},
      onCheckUpdate: async () => {},
      onRetry: async () => {},
    })
  );
}

describe("filterExtensionEntries", () => {
  const all = [installedAddon, availableAddon];

  test("a blank query returns every entry", () => {
    assert.deepEqual(
      filterExtensionEntries(all, "").map((e) => e.coordinate),
      all.map((e) => e.coordinate)
    );
    assert.deepEqual(filterExtensionEntries(all, "   ").length, all.length);
  });

  test("filters case-insensitively by name", () => {
    const result = filterExtensionEntries(all, "position");
    assert.deepEqual(
      result.map((e) => e.coordinate),
      ["wendoo-lang/microbit-position"]
    );
  });

  test("filters by coordinate", () => {
    const result = filterExtensionEntries(all, "shared-math");
    assert.deepEqual(
      result.map((e) => e.coordinate),
      ["wendoo-lang/shared-math"]
    );
  });
});

describe("filterExtensionOffers", () => {
  const cutebot: ExtensionCatalogOffer = {
    coordinate: "elecfreaks/cutebot",
    name: "Cutebot",
    version: "1.0.0",
    description: "Drive the Cutebot chassis.",
    ref: "embedded:elecfreaks/cutebot",
  };
  const yahboom: ExtensionCatalogOffer = {
    coordinate: "yahboom/gamepad",
    name: "Yahboom Gamepad",
    version: "1.0.0",
    description: "Read the GHBit gamepad buttons.",
    ref: "embedded:yahboom/gamepad",
  };
  const offers = [cutebot, yahboom];

  test("a blank query returns every offer", () => {
    assert.deepEqual(
      filterExtensionOffers(offers, "").map((o) => o.coordinate),
      offers.map((o) => o.coordinate)
    );
    assert.equal(filterExtensionOffers(offers, "   ").length, offers.length);
  });

  test("filters case-insensitively by name", () => {
    assert.deepEqual(
      filterExtensionOffers(offers, "CUTE").map((o) => o.coordinate),
      ["elecfreaks/cutebot"]
    );
  });

  test("filters by coordinate", () => {
    assert.deepEqual(
      filterExtensionOffers(offers, "yahboom/gamepad").map((o) => o.coordinate),
      ["yahboom/gamepad"]
    );
  });

  test("filters by description substring", () => {
    assert.deepEqual(
      filterExtensionOffers(offers, "ghbit").map((o) => o.coordinate),
      ["yahboom/gamepad"]
    );
  });

  test("a query matching nothing yields no offers", () => {
    assert.deepEqual(filterExtensionOffers(offers, "zzz"), []);
  });
});

describe("extensionBrowserShowsNoMatch", () => {
  test("a search matching nothing shows the no-match message", () => {
    assert.equal(extensionBrowserShowsNoMatch(0, true), true);
  });

  test("a search with surviving cards shows no no-match message", () => {
    assert.equal(extensionBrowserShowsNoMatch(1, true), false);
  });

  test("an empty browser with no active search shows no no-match message", () => {
    assert.equal(extensionBrowserShowsNoMatch(0, false), false);
  });
});

describe("extensionCardMenuItems and extensionCardShowsInstall", () => {
  test("an installed add-on offers Uninstall and no inline Add", () => {
    assert.deepEqual(extensionCardMenuItems(installedAddon), [{ action: "uninstall", label: "Uninstall" }]);
    assert.equal(extensionCardShowsInstall(installedAddon), false);
  });

  test("a not-installed add-on offers no menu and shows the inline Add", () => {
    assert.deepEqual(extensionCardMenuItems(availableAddon), []);
    assert.equal(extensionCardShowsInstall(availableAddon), true);
  });

  test("an updatable dependency offers Check for Update ahead of Uninstall", () => {
    assert.deepEqual(extensionCardMenuItems(updatableDependency), [
      { action: "check-update", label: "Check for Update" },
      { action: "uninstall", label: "Uninstall" },
    ]);
  });

  test("a broken dependency offers Uninstall and shows Retry instead of Add", () => {
    assert.deepEqual(extensionCardMenuItems(brokenDependency), [{ action: "uninstall", label: "Uninstall" }]);
    assert.equal(extensionCardShowsInstall(brokenDependency), false);
    assert.equal(extensionCardShowsRetry(brokenDependency), true);
    assert.equal(extensionCardShowsRetry(availableAddon), false);
  });

  test("an entry with a repoUrl offers Open Repository; one without omits it", () => {
    assert.deepEqual(extensionCardMenuItems(remoteDependency), [
      { action: "open-repo", label: "Open Repository" },
      { action: "uninstall", label: "Uninstall" },
    ]);
    assert.equal(
      extensionCardMenuItems(installedAddon).some((item) => item.action === "open-repo"),
      false
    );
  });
});

describe("runExtensionCardAction", () => {
  test("install and uninstall fire their callbacks with the coordinate", () => {
    const installed: string[] = [];
    const uninstalled: string[] = [];
    const callbacks = {
      onInstall: async (c: string) => {
        installed.push(c);
      },
      onUninstall: async (c: string) => {
        uninstalled.push(c);
      },
    };

    void runExtensionCardAction(availableAddon, "install", callbacks);
    void runExtensionCardAction(installedAddon, "uninstall", callbacks);

    assert.deepEqual(installed, ["wendoo-lang/shared-math"]);
    assert.deepEqual(uninstalled, ["wendoo-lang/microbit-position"]);
  });

  test("open-repo opens the entry's repoUrl", () => {
    const opened: string[] = [];
    runExtensionCardAction(remoteDependency, "open-repo", {
      onInstall: async () => {},
      onUninstall: async () => {},
      onOpenRepo: (url) => opened.push(url),
    });
    assert.deepEqual(opened, ["https://github.com/example-org/remote-ext"]);
  });

  test("open-repo on an entry without a repoUrl does nothing", () => {
    let called = false;
    runExtensionCardAction(entry({ coordinate: "x/y" }), "open-repo", {
      onInstall: async () => {},
      onUninstall: async () => {},
      onOpenRepo: () => {
        called = true;
      },
    });
    assert.equal(called, false);
  });

  test("open-repo with an absent callback is a no-op", () => {
    runExtensionCardAction(remoteDependency, "open-repo", { onInstall: async () => {}, onUninstall: async () => {} });
  });

  test("install awaits onInstall's promise before the returned promise settles", async () => {
    let settled = false;
    const installPromise = new Promise<void>((resolve) => {
      setTimeout(() => {
        settled = true;
        resolve();
      }, 0);
    });
    const resultPromise = runExtensionCardAction(availableAddon, "install", {
      onInstall: () => installPromise,
      onUninstall: async () => {},
    });

    assert.equal(settled, false, "the promise has not settled synchronously");
    await resultPromise;
    assert.equal(settled, true, "awaiting the returned promise waits for the install to settle");
  });

  test("install resolves to undefined once onInstall settles", async () => {
    const result = await runExtensionCardAction(availableAddon, "install", {
      onInstall: async () => {},
      onUninstall: async () => {},
    });
    assert.equal(result, undefined);
  });

  test("uninstall awaits onUninstall's promise before the returned promise settles", async () => {
    let settled = false;
    const uninstallPromise = new Promise<void>((resolve) => {
      setTimeout(() => {
        settled = true;
        resolve();
      }, 0);
    });
    const resultPromise = runExtensionCardAction(installedAddon, "uninstall", {
      onInstall: async () => {},
      onUninstall: () => uninstallPromise,
    });

    assert.equal(settled, false, "the promise has not settled synchronously");
    await resultPromise;
    assert.equal(settled, true, "awaiting the returned promise waits for the uninstall to settle");
  });

  test("check-update and retry fire their callbacks with the coordinate, and do nothing when absent", () => {
    const checked: string[] = [];
    const retried: string[] = [];
    const callbacks = {
      onInstall: async () => {},
      onUninstall: async () => {},
      onCheckUpdate: async (c: string) => {
        checked.push(c);
      },
      onRetry: async (c: string) => {
        retried.push(c);
      },
    };

    void runExtensionCardAction(updatableDependency, "check-update", callbacks);
    void runExtensionCardAction(brokenDependency, "retry", callbacks);
    assert.deepEqual(checked, ["example-org/position-ext"]);
    assert.deepEqual(retried, ["example-org/ghost-ext"]);

    // Absent optional callbacks make the actions no-ops.
    void runExtensionCardAction(updatableDependency, "check-update", {
      onInstall: async () => {},
      onUninstall: async () => {},
    });
    void runExtensionCardAction(brokenDependency, "retry", { onInstall: async () => {}, onUninstall: async () => {} });
  });
});

describe("ExtensionBrowserList rendering", () => {
  test("renders name, version, and a thumbnail per entry", () => {
    const markup = renderList([installedAddon]);
    assert.match(markup, /Position/);
    assert.match(markup, /v1\.3\.0/);
    assert.ok(markup.includes("https://example.test/pos.png"), "uses the entry thumbnail when present");
  });

  test("falls back to the bundled default thumbnail when the entry has none", () => {
    const markup = renderList([availableAddon]);
    assert.ok(markup.includes(DEFAULT_EXTENSION_THUMBNAIL), "renders the default thumbnail data URI");
  });

  test("shows an Installed indicator only for installed entries", () => {
    assert.match(renderList([installedAddon]), /Installed/);
    assert.doesNotMatch(renderList([availableAddon]), /Installed/);
  });

  test("a not-installed add-on renders an inline Add and no kebab", () => {
    const markup = renderList([availableAddon]);
    assert.match(markup, />Add</);
    assert.doesNotMatch(markup, /Shared Math actions/);
  });

  // The render-to-markup harness has no event loop, so clicking Add and
  // observing the pending spinner cannot be exercised here; the awaitable
  // contract that drives the pending state is pinned at the model level
  // above (runExtensionCardAction returns onInstall's promise). This only
  // pins the button's initial, not-yet-clicked state.
  test("a not-installed add-on's Add button starts enabled and not busy", () => {
    const markup = renderList([availableAddon]);
    assert.doesNotMatch(markup, /disabled=""/);
    assert.match(markup, /aria-busy="false"/);
  });

  test("installed add-ons render a kebab and no inline Add", () => {
    const markup = renderList([installedAddon, updatableDependency]);
    assert.match(markup, /Position actions/);
    assert.doesNotMatch(markup, />Add</);
  });

  // Same render-harness limitation as the Add button above: only the
  // initial, not-yet-clicked state is pinned here. The kebab trigger is the
  // busy affordance for the menu's own async actions (uninstall,
  // check-update), since the menu itself unmounts on click.
  test("the kebab trigger starts enabled and not busy", () => {
    const markup = renderList([installedAddon, updatableDependency]);
    assert.doesNotMatch(markup, /disabled=""/);
    assert.match(markup, /aria-busy="false"/);
  });

  test("a broken dependency renders its failure code and reason with a Retry affordance and no Add", () => {
    const markup = renderList([brokenDependency]);
    assert.match(markup, /EXTENSION_FETCH_UNREACHABLE/);
    assert.match(markup, /The source is unreachable: refused/);
    assert.match(markup, />Retry</);
    assert.doesNotMatch(markup, />Add</);
  });

  // Same render-harness limitation as the Add button above: only the
  // initial, not-yet-clicked state is pinned here.
  test("the Retry button starts enabled and not busy", () => {
    const markup = renderList([brokenDependency]);
    assert.doesNotMatch(markup, /disabled=""/);
    assert.match(markup, /aria-busy="false"/);
  });

  test("an identity mismatch renders the declared identity on the card", () => {
    const markup = renderList([forkedDependency]);
    assert.match(markup, /Publishes as upstream-org\/position-ext/);
  });
});

describe("catalog offer cards in the unified list", () => {
  const offers: ExtensionCatalogOffer[] = [
    {
      coordinate: "wendoo-lang/lib-codal-position",
      name: "Position",
      version: "0.1.0",
      description: "Position sensing.",
      ref: "gh:wendoo-lang/lib-codal-position@b19b80b029a77303ee575d3ff9b29adbf7021b23",
    },
    {
      coordinate: "wendoo-lang/lib-ecosim-teleport",
      name: "Teleport",
      version: "0.2.0",
      description: "Teleport actuator.",
      ref: "gh:wendoo-lang/lib-ecosim-teleport@89abcdef0123456789abcdef0123456789abcdef",
    },
  ];

  test("renders each offer's display metadata with an Add affordance", () => {
    const markup = renderToStaticMarkup(
      createElement(ExtensionBrowserList, {
        items: offers.map((offer) => ({ kind: "offer" as const, offer })),
        onInstall: async () => {},
        onUninstall: async () => {},
        onInstallReference: async () => {},
      })
    );
    assert.match(markup, /Position sensing\./);
    assert.match(markup, /Teleport actuator\./);
    assert.match(markup, /v0\.1\.0/);
    assert.equal(markup.split(">Add<").length - 1, 2, "one Add affordance per offer");
    // Same render-harness limitation as the entry-card Add button above:
    // only the initial, not-yet-clicked state is pinned here.
    assert.equal(markup.split('aria-busy="false"').length - 1, 2, "each offer's Add button starts not busy");
  });
});

describe("ExtensionReferenceInstallRow", () => {
  test("renders the add-from-GitHub input inviting a pasted GitHub URL", async () => {
    const { ExtensionReferenceInstallRow } = await import("./ExtensionBrowserDialog");
    const markup = renderToStaticMarkup(
      createElement(ExtensionReferenceInstallRow, { onInstallReference: async () => {} })
    );
    assert.match(markup, /aria-label="Add from GitHub"/);
    assert.match(markup, /Paste GitHub URL/);
    // The Add affordance starts disabled until a reference is entered.
    assert.match(markup, /disabled/);
    // Same render-harness limitation as the entry-card Add button above:
    // only the initial, not-yet-clicked state is pinned here.
    assert.match(markup, /aria-busy="false"/);
  });
});

describe("orderExtensionBrowserItems -- stable catalog order", () => {
  // The catalog document's order: three catalog libraries. The browser list
  // must present catalog items at their catalog positions regardless of
  // install status; a directly-installed unlisted library follows the catalog
  // block in coordinate order.
  const catalogCoordinates = ["elecfreaks/cutebot", "yahboom/gamepad", "wendoo-lang/microbit-position"];

  function offerFor(coordinate: string): ExtensionCatalogOffer {
    return {
      coordinate,
      name: coordinate,
      version: "1.0.0",
      description: `${coordinate} library`,
      ref: `embedded:${coordinate}`,
    };
  }

  function installedEntryFor(coordinate: string): ExtensionBrowserEntry {
    return entry({ coordinate, name: coordinate, installed: true });
  }

  /** The browser's list state, derived exactly as the app builders derive it: installed coordinates are entry cards, catalog coordinates not installed are offers, unlisted installed libraries are entry cards. */
  function browserItems(installed: readonly string[], search = ""): string[] {
    const unlisted = installed.filter((coordinate) => !catalogCoordinates.includes(coordinate));
    const entries = [...installed.filter((c) => catalogCoordinates.includes(c)), ...unlisted].map(installedEntryFor);
    const offers = catalogCoordinates.filter((coordinate) => !installed.includes(coordinate)).map(offerFor);
    return orderExtensionBrowserItems(
      filterExtensionEntries(entries, search),
      filterExtensionOffers(offers, search),
      catalogCoordinates
    ).map(extensionBrowserItemCoordinate);
  }

  test("installing a catalog library never changes the list order", () => {
    const before = browserItems([]);
    const after = browserItems(["yahboom/gamepad"]);
    assert.deepEqual(after, before, "the sequence is unchanged; only the item's status changed");
  });

  test("uninstalling a catalog library never changes the list order", () => {
    const before = browserItems(["elecfreaks/cutebot", "yahboom/gamepad"]);
    const after = browserItems(["elecfreaks/cutebot"]);
    assert.deepEqual(after, before, "the sequence is unchanged; only the item's status changed");
  });

  test("an active search filters the sequence without reordering it", () => {
    const installed = ["yahboom/gamepad"];
    const unfiltered = browserItems(installed);
    const filtered = browserItems(installed, "e");
    assert.deepEqual(
      filtered,
      unfiltered.filter((coordinate) => filtered.includes(coordinate)),
      "the filtered list is a subsequence of the unfiltered list"
    );
    const afterInstall = browserItems([...installed, "elecfreaks/cutebot"], "e");
    assert.deepEqual(afterInstall, filtered, "an install under an active search changes no positions");
  });

  test("unlisted installed libraries follow the catalog block in coordinate order", () => {
    const items = browserItems(["example-org/zeta-lib", "example-org/alpha-lib", "yahboom/gamepad"]);
    assert.deepEqual(items, [
      "elecfreaks/cutebot",
      "yahboom/gamepad",
      "wendoo-lang/microbit-position",
      "example-org/alpha-lib",
      "example-org/zeta-lib",
    ]);
  });
});

describe("extensionBrowserShowsCheckAllUpdates", () => {
  const installedUpdatable = entry({
    coordinate: "example-org/fetched-lib",
    installed: true,
    updatable: true,
    repoUrl: "https://github.com/example-org/fetched-lib",
  });
  const installedEmbedded = entry({ coordinate: "example-org/embedded-lib", installed: true });
  const uninstalledOffer = entry({ coordinate: "example-org/offered-lib", installed: false });

  test("visible with one installed library even when uninstalled libraries are also listed", () => {
    assert.equal(extensionBrowserShowsCheckAllUpdates([installedUpdatable, uninstalledOffer]), true);
  });

  test("visible with one installed embedded library and no updatable dependency", () => {
    assert.equal(extensionBrowserShowsCheckAllUpdates([installedEmbedded, uninstalledOffer]), true);
  });

  test("visible when every listed library is installed", () => {
    assert.equal(
      extensionBrowserShowsCheckAllUpdates([
        installedUpdatable,
        entry({ coordinate: "example-org/other-lib", installed: true, updatable: true }),
      ]),
      true
    );
  });

  test("hidden when no listed library is installed", () => {
    assert.equal(extensionBrowserShowsCheckAllUpdates([uninstalledOffer]), false);
    assert.equal(extensionBrowserShowsCheckAllUpdates([]), false);
  });
});

describe("entry-card descriptions", () => {
  test("an installed library's card carries its description", () => {
    const markup = renderList([
      entry({
        coordinate: "example-org/described-lib",
        name: "Described",
        installed: true,
        description: "Drives the described chassis.",
      }),
    ]);
    assert.match(markup, /Drives the described chassis\./);
  });

  test("a library without a description renders no description paragraph", () => {
    const markup = renderList([entry({ coordinate: "example-org/bare-lib", name: "Bare", installed: true })]);
    assert.doesNotMatch(markup, /Drives the described chassis\./);
  });
});

const versionUpdate: ExtensionUpdateOffer = {
  coordinate: updatableDependency.coordinate,
  reference: "gh:example-org/position-ext@0.2.0",
  latestVersion: "0.2.0",
};
const branchUpdate: ExtensionUpdateOffer = {
  coordinate: updatableDependency.coordinate,
  reference: "gh:example-org/position-ext#main",
  resolvedSha: "0123456789abcdef0123456789abcdef01234567",
};
const secondDependency = entry({
  coordinate: "example-org/second-ext",
  version: "2.0.0",
  installed: true,
  updatable: true,
});
const thirdDependency = entry({
  coordinate: "example-org/third-ext",
  version: "3.0.0",
  installed: true,
  updatable: true,
});

describe("update checks in the model", () => {
  const entries = [updatableDependency, secondDependency, thirdDependency, installedAddon, availableAddon];

  test("a check covers the installed fetched dependencies alone", () => {
    assert.deepEqual(updatableExtensionCoordinates([...entries, brokenDependency]), [
      updatableDependency.coordinate,
      secondDependency.coordinate,
      thirdDependency.coordinate,
    ]);
  });

  test("a check result becomes one status per coordinate, tied to the version it was checked at", () => {
    const checked = checkedExtensionUpdates(
      {
        updates: [versionUpdate],
        current: [secondDependency.coordinate, "example-org/not-listed"],
        failures: [
          {
            coordinate: thirdDependency.coordinate,
            error: { code: "EXTENSION_FETCH_UNREACHABLE", message: "refused" },
          },
        ],
      },
      entries
    );
    assert.deepEqual(
      [...checked],
      [
        [
          updatableDependency.coordinate,
          { checkedVersion: "0.1.0", status: { kind: "available", update: versionUpdate } },
        ],
        [secondDependency.coordinate, { checkedVersion: "2.0.0", status: { kind: "current" } }],
        [
          thirdDependency.coordinate,
          {
            checkedVersion: "3.0.0",
            status: { kind: "failed", code: "EXTENSION_FETCH_UNREACHABLE", message: "refused" },
          },
        ],
      ]
    );
  });

  test("an offer stands only while its dependency is installed at the checked version", () => {
    const checked = new Map<string, CheckedExtensionUpdate>([
      [
        updatableDependency.coordinate,
        { checkedVersion: "0.1.0", status: { kind: "available", update: versionUpdate } },
      ],
    ]);
    const stands = (listed: readonly ExtensionBrowserEntry[]) =>
      standingExtensionUpdates(checked, listed).has(updatableDependency.coordinate);

    assert.equal(stands([updatableDependency]), true);
    assert.equal(stands([{ ...updatableDependency, version: "0.2.0" }]), false, "another version is installed");
    assert.equal(stands([]), false, "the dependency was removed");
    assert.equal(stands([{ ...updatableDependency, broken: { message: "gone" } }]), false, "its content is missing");
  });

  test("totals count offers, failures, and dependencies no check has reached", () => {
    const standing = new Map<string, ExtensionUpdateStatus>([
      [updatableDependency.coordinate, { kind: "available", update: versionUpdate }],
      [secondDependency.coordinate, { kind: "failed", message: "refused" }],
    ]);
    assert.deepEqual(extensionUpdateTotals(entries, standing), { available: 1, failed: 1, unchecked: 1 });
    assert.deepEqual(extensionUpdateTotals([installedAddon], new Map()), { available: 0, failed: 0, unchecked: 0 });
  });

  test("an offer is labeled by version, or by short commit id for a branch", () => {
    assert.equal(extensionUpdateOfferLabel(versionUpdate), "v0.2.0");
    assert.equal(extensionUpdateOfferLabel(branchUpdate), "0123456");
  });

  test("the update action calls onUpdate with the coordinate, and does nothing when absent", async () => {
    const updated: string[] = [];
    const required = { onInstall: async () => {}, onUninstall: async () => {} };
    await runExtensionCardAction(updatableDependency, "update", {
      ...required,
      onUpdate: async (coordinate) => {
        updated.push(coordinate);
      },
    });
    await runExtensionCardAction(updatableDependency, "update", required);
    assert.deepEqual(updated, [updatableDependency.coordinate]);
  });
});

describe("update state on a card", () => {
  function renderCard(status: ExtensionUpdateStatus | undefined, props: Partial<ExtensionBrowserListProps> = {}) {
    return renderToStaticMarkup(
      createElement(ExtensionBrowserList, {
        items: [{ kind: "entry", entry: updatableDependency }],
        onInstall: async () => {},
        onUninstall: async () => {},
        onUpdate: async () => {},
        ...(status !== undefined ? { updateStatuses: new Map([[updatableDependency.coordinate, status]]) } : {}),
        ...props,
      })
    );
  }
  const updateButton = (markup: string) => /<button[^>]*data-testid="update-button"[^>]*>/.exec(markup)?.[0];

  test("an unchecked card shows no update state", () => {
    const markup = renderCard(undefined);
    assert.equal(updateButton(markup), undefined);
    assert.doesNotMatch(markup, /data-testid="(offered-update|update-current|update-check-failure)"/);
  });

  test("an offered update shows both versions and an enabled Update button", () => {
    const markup = renderCard({ kind: "available", update: versionUpdate });
    assert.ok(markup.includes("v0.1.0"));
    assert.ok(markup.includes("v0.2.0"));
    assert.match(markup, /data-testid="offered-update"/);
    const button = updateButton(markup);
    assert.ok(button);
    assert.doesNotMatch(button, /disabled=""/);
    assert.match(button, /aria-busy="false"/);
  });

  test("no Update button stands for a host that installs no updates", () => {
    const markup = renderCard({ kind: "available", update: versionUpdate }, { onUpdate: undefined });
    assert.equal(updateButton(markup), undefined);
  });

  test("a current dependency is marked, with no Update button", () => {
    const markup = renderCard({ kind: "current" });
    assert.match(markup, /data-testid="update-current"/);
    assert.equal(updateButton(markup), undefined);
  });

  test("a failed check shows its code on the card, with no Update button", () => {
    const markup = renderCard({ kind: "failed", code: "EXTENSION_FETCH_UNREACHABLE", message: "refused" });
    assert.match(markup, /data-testid="update-check-failure"/);
    assert.match(markup, /EXTENSION_FETCH_UNREACHABLE/);
    assert.equal(updateButton(markup), undefined);
  });

  // The installed version changes before the install finishes, which retires the
  // offer; the busy button stands on the updating coordinate alone.
  test("an installing update keeps a busy, disabled button after its offer is retired", () => {
    const button = updateButton(
      renderCard(undefined, { updatingCoordinates: new Set([updatableDependency.coordinate]) })
    );
    assert.ok(button);
    assert.match(button, /disabled=""/);
    assert.match(button, /aria-busy="true"/);
  });

  test("a locked list disables every button on every card", () => {
    const markup = renderToStaticMarkup(
      createElement(ExtensionBrowserList, {
        items: [
          { kind: "entry", entry: updatableDependency },
          { kind: "entry", entry: availableAddon },
          { kind: "entry", entry: brokenDependency },
          {
            kind: "offer",
            offer: {
              coordinate: "example-org/offered",
              name: "Offered",
              version: "1.0.0",
              description: "",
              ref: "gh:example-org/offered@1.0.0",
            },
          },
        ],
        updateStatuses: new Map<string, ExtensionUpdateStatus>([
          [updatableDependency.coordinate, { kind: "available", update: versionUpdate }],
        ]),
        locked: true,
        onInstall: async () => {},
        onUninstall: async () => {},
        onUpdate: async () => {},
        onRetry: async () => {},
        onInstallReference: async () => {},
      })
    );
    const buttons = markup.match(/<button[^>]*>/g) ?? [];
    // Update and the menu, Add, Retry and the menu, and the offer's Add.
    assert.equal(buttons.length, 6);
    assert.ok(buttons.every((button) => button.includes('disabled=""')));
  });
});

describe("ExtensionBrowserUpdateBar", () => {
  const idle = { checkPending: false, updateAllPending: false, locked: false, onCheckAll: () => {} };
  const render = (props: Partial<Parameters<typeof ExtensionBrowserUpdateBar>[0]>) =>
    renderToStaticMarkup(createElement(ExtensionBrowserUpdateBar, { ...idle, onUpdateAll: () => {}, ...props }));
  const totalsText = (markup: string) => /data-testid="update-totals"[^>]*>([^<]*)</.exec(markup)?.[1];
  const hasUpdateAll = (markup: string) => markup.includes('data-testid="update-all-button"');

  test("Update All is offered from two updates up", () => {
    assert.equal(hasUpdateAll(render({})), false);
    assert.equal(hasUpdateAll(render({ totals: { available: 1, failed: 0, unchecked: 0 } })), false);
    assert.equal(hasUpdateAll(render({ totals: { available: 2, failed: 0, unchecked: 0 } })), true);
  });

  test("totals are reported once a check has finished", () => {
    assert.equal(totalsText(render({})), "");
    assert.notEqual(totalsText(render({ totals: { available: 0, failed: 0, unchecked: 0 } })), "");
    assert.match(totalsText(render({ totals: { available: 2, failed: 3, unchecked: 0 } })) ?? "", /2.*3/);
    assert.equal(totalsText(render({ checkPending: true, totals: { available: 2, failed: 0, unchecked: 0 } })), "");
  });

  // Nothing is known about an unchecked dependency, so the row cannot call the
  // libraries current.
  test("an unchecked dependency leaves the row silent when nothing else is reported", () => {
    assert.equal(totalsText(render({ totals: { available: 0, failed: 0, unchecked: 1 } })), "");
  });

  test("a lock disables both buttons", () => {
    const buttons =
      render({ locked: true, totals: { available: 2, failed: 0, unchecked: 0 } }).match(/<button[^>]*>/g) ?? [];
    assert.equal(buttons.length, 2);
    assert.ok(buttons.every((button) => button.includes('disabled=""')));
  });
});
