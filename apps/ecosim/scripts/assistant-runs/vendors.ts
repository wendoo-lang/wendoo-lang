/** A company a run is paid to. */
export type Vendor = "anthropic" | "openai" | "huggingface";

/** What the runner knows of a {@link Vendor}. */
export interface VendorFacts {
  readonly name: string;
  /** The file in the results folder that remembers what was spent with it. */
  readonly spendingFile: string;
  /** Dollars the owner has approved for all its live invocations together. No `--limit` may pass it. */
  readonly approvedTotal: number;
  /** Runs made at the same time unless `--parallel` says otherwise. */
  readonly parallel: number;
  /** Whether a run finds the system prompt in the cache where the first run of its model left it. */
  readonly sharesCache: boolean;
}

export const vendors: Readonly<Record<Vendor, VendorFacts>> = {
  anthropic: { name: "Claude", spendingFile: "spending.jsonl", approvedTotal: 50, parallel: 4, sharesCache: true },
  // OpenAI allows this account 1,000,000 tokens a minute on a model, cached ones included: about 45 calls.
  openai: {
    name: "OpenAI",
    spendingFile: "spending-openai.jsonl",
    approvedTotal: 20,
    parallel: 1,
    sharesCache: true,
  },
  // Unless a model is pinned, each run may be served by another company, which has a cache of its own.
  huggingface: {
    name: "Hugging Face",
    spendingFile: "spending-hugging-face.jsonl",
    approvedTotal: 10,
    parallel: 2,
    sharesCache: false,
  },
};
