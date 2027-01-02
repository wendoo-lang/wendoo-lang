import type { ITileCatalog } from "@wendoo/core/brain";
import { DocsPage as SharedDocsPage } from "@wendoo/docs";
import { Toaster } from "@wendoo/ui";
import { useMemo } from "react";
import { dataTypeIconMap, dataTypeNameMap } from "./brain/editor/data-type-icons";
import { genVisualForTile } from "./brain/editor/visual-provider";
import { useEcosimEnvironment } from "./contexts/ecosim-environment";
import { createDocsRegistry } from "./docs/docs-registry";
import { SITE_URL } from "./site";

/** The site the documentation page is served from, and the name that ends its page titles. */
const DOCS_SITE = { url: SITE_URL, name: "Wendoo Ecosystem docs" };

/** The standalone documentation page: the app's own documentation, with no project. */
export default function DocsPage() {
  const store = useEcosimEnvironment();
  const docsRegistry = useMemo(() => createDocsRegistry([]), []);
  const docsTileCatalog = useMemo<ITileCatalog>(() => {
    return {
      get: (tileId: string) => {
        for (const catalog of store.env.tileCatalogs()) {
          const def = catalog.get(tileId);
          if (def) return def;
        }
        return undefined;
      },
    } as ITileCatalog;
  }, [store]);

  return (
    <SharedDocsPage
      registry={docsRegistry}
      tileCatalog={docsTileCatalog}
      brainServices={store.env.brainServices}
      dataTypeNames={dataTypeNameMap}
      dataTypeIcons={dataTypeIconMap}
      resolveTileVisual={genVisualForTile}
      backLabel="Sim"
      backHref="/"
      site={DOCS_SITE}
    >
      <Toaster />
    </SharedDocsPage>
  );
}
