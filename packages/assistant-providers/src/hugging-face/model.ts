import type { ModelEffort } from "@wendoo/assistant-harness";

/** A model of Hugging Face's router, with what the transport has to know of it. */
export interface RouterModel {
  /**
   * Its id at Hugging Face. A suffix, as in `maker/model:company`, names the
   * company that serves it; without one the router chooses.
   */
  readonly id: string;
  /**
   * The companies to have it served by, as the router names them, each tried when
   * the one before it cannot serve a call. Give an `id` without a suffix with
   * them. Absent, the model is asked for by its `id` alone.
   */
  readonly companies?: readonly string[];
  /** The model's own name for each effort level of the harness. */
  readonly efforts: Readonly<Record<ModelEffort, string>>;
}

/**
 * The model the provider runs the assistant on. It knows the efforts none, low,
 * high and max. The guide names its companies to the person: change them there too.
 */
export const huggingFaceModel: RouterModel = {
  id: "moonshotai/Kimi-K3.1-Pro",
  companies: ["fireworks-ai", "baseten", "parasail", "deepinfra"],
  efforts: { low: "low", medium: "high", high: "high", xhigh: "max", max: "max" },
};
