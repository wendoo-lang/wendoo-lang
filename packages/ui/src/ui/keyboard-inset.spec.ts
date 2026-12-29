/**
 * Pins the two edges of what is in sight, which a dialog keeps inside: the height
 * the soft keyboard covers at the bottom, and the height panned out of sight at
 * the top. Pins also where the publisher writes them.
 *
 * The viewport reports its metrics for far more than a keyboard, so the cases
 * here cover the movements that must read as no occlusion at all: a pinch-zoom,
 * which shrinks the visual viewport without covering anything, and a panned
 * visual viewport, which moves it without covering anything either.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  attachKeyboardInsetPublisher,
  keyboardInsetPx,
  kKeyboardInsetVar,
  kViewportPanVar,
  viewportPanPx,
} from "./keyboard-inset";
import { attachInsetSurface, type InsetSurface } from "./surface-insets";

/** A 768px-tall layout viewport with nothing covering it and no zoom. */
const unoccluded = { layoutHeight: 768, visualHeight: 768, offsetTop: 0, scale: 1 };

describe("keyboardInsetPx", () => {
  test("reads zero when the whole layout viewport is reachable", () => {
    assert.equal(keyboardInsetPx(unoccluded), 0);
  });

  test("reads the covered height when a keyboard takes the bottom of the viewport", () => {
    assert.equal(keyboardInsetPx({ ...unoccluded, visualHeight: 768 - 336 }), 336);
  });

  test("reads zero under a pinch-zoom, which shrinks the visual viewport without covering anything", () => {
    assert.equal(keyboardInsetPx({ ...unoccluded, visualHeight: 384, scale: 2 }), 0);
  });

  test("reads the covered height under a pinch-zoom with the keyboard also up", () => {
    assert.equal(keyboardInsetPx({ layoutHeight: 768, visualHeight: (768 - 336) / 2, offsetTop: 0, scale: 2 }), 336);
  });

  test("reads zero once the visual viewport has been scrolled onto the layout viewport's bottom edge", () => {
    assert.equal(keyboardInsetPx({ layoutHeight: 768, visualHeight: 384, offsetTop: 384, scale: 1 }), 0);
  });

  test("clamps to zero when the reachable height exceeds the layout viewport", () => {
    assert.equal(keyboardInsetPx({ ...unoccluded, visualHeight: 820 }), 0);
  });
});

describe("viewportPanPx", () => {
  const keyboardUp = { ...unoccluded, visualHeight: 768 - 336 };

  test("reads zero while nothing is panned, with and without a keyboard", () => {
    assert.equal(viewportPanPx(unoccluded), 0);
    assert.equal(viewportPanPx(keyboardUp), 0);
  });

  test("reads the pan of a viewport the keyboard shortened, and with the inset leaves the visible height", () => {
    for (const offsetTop of [250, 336]) {
      const metrics = { ...keyboardUp, offsetTop };
      assert.equal(viewportPanPx(metrics), offsetTop);
      assert.equal(768 - keyboardInsetPx(metrics) - viewportPanPx(metrics), 768 - 336);
    }
  });

  test("reads zero for a pan within a pinch-zoom, which no keyboard caused", () => {
    assert.equal(viewportPanPx({ layoutHeight: 768, visualHeight: 384, offsetTop: 200, scale: 2 }), 0);
  });

  test("reads zero for an offset still reported once the whole height is back in sight", () => {
    assert.equal(viewportPanPx({ ...unoccluded, offsetTop: 24 }), 0);
  });
});

/** A surface recording the inset writes it receives. */
function recordingSurface(): InsetSurface & { readonly written: Map<string, string> } {
  const written = new Map<string, string>();
  return {
    written,
    style: {
      setProperty: (property, value) => void written.set(property, value),
      removeProperty: (property) => {
        const previous = written.get(property) ?? "";
        written.delete(property);
        return previous;
      },
    },
  };
}

/**
 * Runs `body` with a window reporting a keyboard hiding 336px of a 768px
 * layout viewport panned by 100px, and a document root that records any write reaching it.
 */
function withStubbedViewport(body: (documentRootWrites: string[]) => void): void {
  const documentRootWrites: string[] = [];
  const globals = globalThis as Record<string, unknown>;
  const priorWindow = globals.window;
  const priorDocument = globals.document;
  globals.window = {
    innerHeight: 768,
    visualViewport: {
      height: 432,
      offsetTop: 100,
      scale: 1,
      addEventListener: () => {},
      removeEventListener: () => {},
    },
  };
  globals.document = {
    documentElement: {
      style: {
        setProperty: (property: string, value: string) => void documentRootWrites.push(`set ${property}=${value}`),
        removeProperty: (property: string) => void documentRootWrites.push(`remove ${property}`),
      },
    },
  };
  try {
    body(documentRootWrites);
  } finally {
    globals.window = priorWindow;
    globals.document = priorDocument;
  }
}

describe("the soft keyboard inset publisher", () => {
  test("writes both edges onto attached surfaces and nothing onto the document root", () => {
    withStubbedViewport((documentRootWrites) => {
      const surface = recordingSurface();
      const releaseSurface = attachInsetSurface(surface);

      const releasePublisher = attachKeyboardInsetPublisher();
      assert.equal(surface.written.get(kKeyboardInsetVar), "236px");
      assert.equal(surface.written.get(kViewportPanVar), "100px");
      assert.deepEqual(documentRootWrites, []);

      releasePublisher();
      assert.equal(surface.written.get(kKeyboardInsetVar), undefined);
      assert.equal(surface.written.get(kViewportPanVar), undefined);
      assert.deepEqual(documentRootWrites, []);

      releaseSurface();
    });
  });
});
