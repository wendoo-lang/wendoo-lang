/** How long a rule glides to its place, and the dial out of view, in milliseconds. */
const kGlideMs = 200;

/** Where each rule card stands, by rule id, in the CSS pixels of the column the cards lay out in. */
export type RuleStands = ReadonlyMap<string, { readonly x: number; readonly y: number }>;

/** The name the animations of {@link glideRules} go by. */
const kGlideName = "rule-glide";

/** Whether the person asked for less motion. */
function motionIsReduced(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function ruleCards(scroller: Element): HTMLElement[] {
  return [...scroller.querySelectorAll<HTMLElement>("[data-rule-id]")];
}

/** Where the rule cards of `scroller` are seen right now, a glide under way included. */
export function ruleStands(scroller: Element): RuleStands {
  return new Map(
    ruleCards(scroller).map((card) => {
      const glide = new DOMMatrix(getComputedStyle(card).transform);
      return [card.dataset.ruleId ?? "", { x: card.offsetLeft + glide.m41, y: card.offsetTop + glide.m42 }];
    })
  );
}

/** End every glide of `scroller`, so that each card is seen where it is laid out. */
export function endRuleGlides(scroller: Element): void {
  for (const card of ruleCards(scroller)) {
    for (const animation of card.getAnimations()) if (animation.id === kGlideName) animation.cancel();
  }
}

/**
 * Glide each rule card of `scroller` from where it stood in `before` to where it
 * is laid out. Under reduced motion they stand there at once.
 */
export function glideRules(scroller: Element, before: RuleStands): void {
  endRuleGlides(scroller);
  if (motionIsReduced()) return;
  for (const card of ruleCards(scroller)) {
    const from = before.get(card.dataset.ruleId ?? "");
    if (from === undefined) continue;
    const x = from.x - card.offsetLeft;
    const y = from.y - card.offsetTop;
    if (Math.abs(x) < 1 && Math.abs(y) < 1) continue;
    card.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: "none" }], {
      id: kGlideName,
      duration: kGlideMs,
      easing: "ease-out",
    });
  }
}

/**
 * Drop the controls of `bar` from `height` pixels above to where they stand, at
 * once under reduced motion. The bar's own ground stays in its place.
 */
export function dropBar(bar: Element, height: number): void {
  if (height <= 0 || motionIsReduced()) return;
  for (const control of bar.children) {
    control.animate([{ transform: `translateY(${-height}px)` }, { transform: "none" }], {
      duration: kGlideMs,
      easing: "ease-out",
    });
  }
}

/**
 * Slide a likeness of the dial standing in `dock` down out of view, for the dial
 * itself to be taken away behind it. Does nothing without a dial, and under
 * reduced motion.
 */
export function slideDialAway(dock: Element): void {
  const dial = dock.querySelector("[data-tile-dial]");
  if (dial === null || motionIsReduced()) return;
  const likeness = dial.cloneNode(true) as HTMLElement;
  // The gradients keep their ids, which the likeness is painted by.
  for (const element of likeness.querySelectorAll("[id]:not(svg *)")) element.removeAttribute("id");
  delete likeness.dataset.tileDial;
  likeness.inert = true;
  likeness.style.cssText += "position: absolute; inset: auto 0 0;";
  dock.prepend(likeness);
  const slide = likeness.animate([{ transform: "none" }, { transform: "translateY(100%)" }], {
    duration: kGlideMs,
    easing: "ease-in",
  });
  slide.onfinish = () => likeness.remove();
  slide.oncancel = () => likeness.remove();
}
