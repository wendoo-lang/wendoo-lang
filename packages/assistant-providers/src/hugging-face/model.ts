import type { ModelEffort } from "@wendoo/assistant-harness";

/** A model of Hugging Face's router, with what the transport has to know of it. */
export interface RouterModel {
  /** Its id at Hugging Face. Without a suffix, the router chooses the company that serves it. */
  readonly id: string;
  /** The model's own name for each effort level of the harness. */
  readonly efforts: Readonly<Record<ModelEffort, string>>;
}

/** The model the provider runs the assistant on. It knows the efforts low, high and max. */
export const huggingFaceModel: RouterModel = {
  id: "zai-org/GLM-5.4",
  efforts: { low: "low", medium: "high", high: "high", xhigh: "max", max: "max" },
};
