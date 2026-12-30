// Generated from src/brain/sounds.ts by `npm run generate:ambient`. Do not edit.

import type { Sound } from "wendoo";

function soundOf(name: string): Sound {
  return { name };
}

/** The sounds a creature can make, by name, as in `ctx.self.playSound(sounds.happy)`. */
export const sounds = {
  happy: soundOf("happy"),
  sad: soundOf("sad"),
  angry: soundOf("angry"),
  scared: soundOf("scared"),
  surprise: soundOf("surprise"),
  bored: soundOf("bored"),
  hello: soundOf("hello"),
  goodbye: soundOf("goodbye"),
  laugh: soundOf("laugh"),
  win: soundOf("win"),
  lose: soundOf("lose"),
  yum: soundOf("yum"),
  ouch: soundOf("ouch"),
  zoom: soundOf("zoom"),
  soar: soundOf("soar"),
  sparkle: soundOf("sparkle"),
  pew: soundOf("pew"),
} as const;
