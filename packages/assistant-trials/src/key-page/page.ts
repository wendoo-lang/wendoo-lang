/** The key page's own script: draws the state of a {@link KeyHolder} and hands it what the person does. */

import { credentials } from "./credentials";
import type { HolderState } from "./key-holder";
import { KeyHolder } from "./key-holder";

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const form = byId<HTMLFormElement>("give");
const field = byId<HTMLInputElement>("key");
const use = byId<HTMLButtonElement>("use");
const forget = byId<HTMLButtonElement>("forget");
const problem = byId("problem");

const standing = ({ connection, holds }: HolderState): string => {
  if (connection === "gone") {
    return "Disconnected, and the key is forgotten. Close this tab. To go on, use the address the terminal printed last.";
  }
  if (connection === "opening") return "Connecting to the terminal...";
  if (!holds) return "This page holds no key.";
  return `This page holds ${credentials[holds].name}. Leave the tab open while the runner is used.`;
};

function draw(state: HolderState): void {
  byId("standing").textContent = standing(state);
  byId("made").textContent = String(state.made);
  byId("under-way").textContent = String(state.underWay);
  byId("failure").textContent = state.lastFailure ?? "none";
  forget.disabled = !state.holds;
  use.disabled = field.disabled = state.connection !== "open";
}

const holder = new KeyHolder({
  server: location.origin,
  token: location.hash.slice(1),
  fetch: (input, init) => fetch(input, init),
  onChange: draw,
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const taken = await holder.give(field.value);
  if (taken) field.value = "";
  problem.textContent = taken
    ? ""
    : "That is no Anthropic key, OpenAI key or Hugging Face token. Check that you copied all of it.";
});
field.addEventListener("input", () => {
  problem.textContent = "";
});
forget.addEventListener("click", () => holder.forget());

// A browser does not put a tab to sleep in the background while it holds a lock, which no other tab waits for.
void navigator.locks.request(crypto.randomUUID(), () => holder.serve());
