import type { WrittenPage } from "@wendoo/assistant-trials";
import { number, text } from "@wendoo/assistant-trials";
import { tile } from "./tile-names";

const seconds = "time_seconds";

/**
 * A brain as a person grows one over weeks. It works, with a few habits a tidy
 * author would not have: "Awake" goes to plants in two rules, and on "Panic"
 * the way back to "Awake" hangs under a rule that talks. "Asleep" does nothing
 * about a carnivore that touches it.
 */
export const dailyLife: readonly WrittenPage[] = [
  {
    name: "Awake",
    rules: [
      { when: [tile.bump, tile.carnivore], do: [tile.goToPage, { page: "Panic" }] },
      { when: [tile.see, tile.carnivore, tile.nearby], do: [tile.move, tile.awayFrom, tile.quickly] },
      {
        when: [tile.bump, tile.plant],
        do: [tile.eat],
        children: [
          { do: [tile.say, text("yum"), tile.duration, number(1, seconds)] },
          {
            when: [tile.me, tile.energy, tile.greaterThan, number(0.9, "percent")],
            do: [tile.goToPage, { page: "Asleep" }],
          },
        ],
      },
      {
        when: [tile.me, tile.energy, tile.lessThan, number(0.5, "percent")],
        children: [{ when: [tile.see, tile.plant], do: [tile.move, tile.toward, tile.quickly] }],
      },
      { when: [tile.see, tile.plant, tile.nearby], do: [tile.move, tile.toward] },
      { do: [tile.move, tile.wander, tile.slowly] },
      { when: [tile.timer, number(15, seconds)], do: [tile.say, text("la la la")] },
    ],
  },
  {
    name: "Asleep",
    rules: [
      { when: [tile.pageStarts], do: [tile.say, text("zzz"), tile.duration, number(6, seconds)] },
      { when: [tile.timer, number(6, seconds)], do: [tile.goToPage, { page: "Awake" }] },
      { when: [tile.bump, tile.herbivore], do: [tile.goToPage, { page: "Awake" }] },
    ],
  },
  {
    name: "Panic",
    rules: [
      { when: [tile.pageStarts], do: [tile.say, text("AAAAH!!")] },
      { when: [tile.see, tile.carnivore], do: [tile.move, tile.awayFrom, tile.quickly, tile.quickly, tile.quickly] },
      { do: [tile.move, tile.wander, tile.quickly, tile.quickly] },
      {
        when: [tile.timer, number(4, seconds)],
        do: [tile.say, text("phew"), tile.duration, number(1, seconds)],
        children: [{ do: [tile.goToPage, { page: "Awake" }] }],
      },
    ],
  },
];
