import type { ExtractedArgSpec, ExtractedModifier, ExtractedParam } from "./types.js";

/** A single positional slot derived from an arg spec tree, carrying the originating param/modifier and a `repeated` marker. */
export interface ArgSlot {
  slotId: number;
  spec: ExtractedParam | ExtractedModifier;
  repeated?: boolean;
}

/**
 * The name of the `args` property through which `onExecute` reads the argument
 * `spec` declares: the last dot-separated segment of a param's name or a
 * modifier's id (`parameter.count` is `args.count`, `modifier.turn.left` is
 * `args.left`). A tile's identity keeps the whole name or id.
 */
export function argPropertyName(spec: ExtractedParam | ExtractedModifier): string {
  const declared = spec.kind === "param" ? spec.name : spec.id;
  return declared.slice(declared.lastIndexOf(".") + 1);
}

/**
 * Flatten an arg spec tree into the ordered list of positional {@link ArgSlot}s,
 * numbering the first `firstSlotId` (see `firstDeclaredSlotId`).
 */
export function collectArgSlots(args: readonly ExtractedArgSpec[], firstSlotId: number): ArgSlot[] {
  const result: ArgSlot[] = [];
  const counter = { value: firstSlotId };
  for (const spec of args) collectArgSlotsFromSpec(spec, result, counter);
  return result;
}

function collectArgSlotsFromSpec(
  spec: ExtractedArgSpec,
  out: ArgSlot[],
  counter: { value: number },
  repeated?: boolean
): void {
  switch (spec.kind) {
    case "param":
    case "modifier":
      out.push({ slotId: counter.value++, spec, repeated });
      break;
    case "choice":
      for (const item of spec.items) collectArgSlotsFromSpec(item, out, counter, repeated);
      break;
    case "optional":
      collectArgSlotsFromSpec(spec.item, out, counter, repeated);
      break;
    case "repeated":
      collectArgSlotsFromSpec(spec.item, out, counter, true);
      break;
    case "conditional":
      collectArgSlotsFromSpec(spec.thenItem, out, counter, repeated);
      if (spec.elseItem) collectArgSlotsFromSpec(spec.elseItem, out, counter, repeated);
      break;
    case "seq":
      for (const item of spec.items) collectArgSlotsFromSpec(item, out, counter, repeated);
      break;
  }
}

/** Flatten an arg spec tree into the list of {@link ExtractedParam}s, in slot order. */
export function collectParams(args: readonly ExtractedArgSpec[]): ExtractedParam[] {
  const result: ExtractedParam[] = [];
  for (const spec of args) collectParamsFromSpec(spec, result);
  return result;
}

/** Flatten an arg spec tree into the list of {@link ExtractedModifier}s, in slot order. */
export function collectModifiers(args: readonly ExtractedArgSpec[]): ExtractedModifier[] {
  const result: ExtractedModifier[] = [];
  for (const spec of args) collectModifiersFromSpec(spec, result);
  return result;
}

function collectModifiersFromSpec(spec: ExtractedArgSpec, out: ExtractedModifier[]): void {
  switch (spec.kind) {
    case "modifier":
      out.push(spec);
      break;
    case "param":
      break;
    case "choice":
      for (const item of spec.items) collectModifiersFromSpec(item, out);
      break;
    case "optional":
      collectModifiersFromSpec(spec.item, out);
      break;
    case "repeated":
      collectModifiersFromSpec(spec.item, out);
      break;
    case "conditional":
      collectModifiersFromSpec(spec.thenItem, out);
      if (spec.elseItem) collectModifiersFromSpec(spec.elseItem, out);
      break;
    case "seq":
      for (const item of spec.items) collectModifiersFromSpec(item, out);
      break;
  }
}

function collectParamsFromSpec(spec: ExtractedArgSpec, out: ExtractedParam[]): void {
  switch (spec.kind) {
    case "param":
      out.push(spec);
      break;
    case "modifier":
      break;
    case "choice":
      for (const item of spec.items) collectParamsFromSpec(item, out);
      break;
    case "optional":
      collectParamsFromSpec(spec.item, out);
      break;
    case "repeated":
      collectParamsFromSpec(spec.item, out);
      break;
    case "conditional":
      collectParamsFromSpec(spec.thenItem, out);
      if (spec.elseItem) collectParamsFromSpec(spec.elseItem, out);
      break;
    case "seq":
      for (const item of spec.items) collectParamsFromSpec(item, out);
      break;
  }
}
