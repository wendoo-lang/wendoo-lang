/** The name a slider is given stands on its thumb, the element assistive technology reads, and nowhere else. */

import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Slider } from "./slider";

for (const attribute of ["aria-label", "aria-labelledby"] as const) {
  test(`${attribute} names the thumb alone`, () => {
    const html = renderToStaticMarkup(<Slider value={[1]} {...{ [attribute]: "given-name" }} />);
    const named = [...html.matchAll(/<[^>]*given-name[^>]*>/g)].map(([tag]) => tag);
    assert.equal(named.length, 1, html);
    assert.ok(named[0].includes('role="slider"'), named[0]);
    assert.ok(named[0].includes(`${attribute}="given-name"`), named[0]);
  });
}
