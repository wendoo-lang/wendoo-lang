import type { ModelEffort, ModelUsage } from "@wendoo/assistant-harness";
import type { ModelPricing } from "./prices";

const listAddress = "https://router.huggingface.co/v1/models";

/** What one company asks for a model, in dollars per million tokens. */
export interface CompanyPrice {
  /** Its name in the list and in a request, for example `inference-net`. */
  readonly company: string;
  /** Its name as an answer has it, for example `InferenceNet`. */
  readonly shownAs: string;
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
}

/** A model Hugging Face's router serves with tools. */
export interface RouterListing {
  /** As the runs name it and the router is sent it, with the `:company` it is pinned to. */
  readonly id: string;
  /** Whether one company alone may serve it. */
  readonly isPinned: boolean;
  /** The model's own names for its efforts. Empty when the router lists none. */
  readonly efforts: readonly string[];
  /** The companies the router may choose from: those that are live and support tools. At least one, and only that one for a pinned model. */
  readonly companies: readonly CompanyPrice[];
}

/** Suffixes that have the router choose a company anew for each call. */
const policies: readonly string[] = ["fastest", "cheapest", "preferred"];

/** The parts of the router's list that are read here. */
interface WrittenModel {
  readonly id: string;
  readonly reasoning?: { readonly supported_efforts?: readonly string[] | null } | null;
  readonly providers?: readonly {
    readonly provider: string;
    readonly provider_name?: string;
    readonly status?: string;
    readonly supports_tools?: boolean;
    readonly pricing?: Readonly<Record<string, unknown>> | null;
  }[];
}

/** The price a company's entry gives under `name`, or `otherwise` where it gives none. Throws for one that is no price. */
function priceIn(pricing: Readonly<Record<string, unknown>>, name: string, otherwise?: number): number {
  const price = pricing[name] ?? otherwise;
  if (typeof price === "number" && Number.isFinite(price) && price >= 0) return price;
  throw new Error(`no ${name} price`);
}

function companiesOf({ id, providers = [] }: WrittenModel): CompanyPrice[] {
  return providers
    .filter(({ status, supports_tools }) => status === "live" && supports_tools === true)
    .map(({ pricing, provider, provider_name }) => {
      try {
        const input = priceIn(pricing ?? {}, "input");
        return {
          company: provider,
          shownAs: provider_name ?? provider,
          input,
          output: priceIn(pricing ?? {}, "output"),
          // A company that names no price for its cache charges its tokens as any others.
          cacheRead: priceIn(pricing ?? {}, "input_cache_read", input),
          cacheWrite: priceIn(pricing ?? {}, "input_cache_write", input),
        };
      } catch (cause) {
        const what = cause instanceof Error ? cause.message : String(cause);
        throw new Error(`What ${id} may cost is not known: the router's list has ${what} for ${provider}.`);
      }
    });
}

/**
 * Read `ids` from the router's public list, which takes no credential. An id with
 * `:company` after it pins the model to that company, by its name in the list.
 * Throws, in words for the person, when the list cannot be read, has no model of an
 * id with tools, or not by that company, or leaves open what one may cost.
 */
export async function readRouterModels(
  ids: readonly string[],
  send: typeof fetch = fetch
): Promise<readonly RouterListing[]> {
  let written: readonly WrittenModel[];
  try {
    const answer = await send(listAddress, { signal: AbortSignal.timeout(30_000) });
    if (!answer.ok) throw new Error(String(answer.status));
    written = ((await answer.json()) as { readonly data: readonly WrittenModel[] }).data;
    if (!Array.isArray(written)) throw new Error("no list");
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    throw new Error(`Hugging Face's list of models and prices could not be read (${reason}): ${listAddress}`);
  }
  return ids.map((id) => {
    const [name = "", ...suffix] = id.split(":");
    const pin = suffix.length > 0 ? suffix.join(":") : undefined;
    if (pin !== undefined && policies.includes(pin)) {
      throw new Error(`--models: ${id} may be served by another company each call. Name the company after the colon.`);
    }
    const model = written.find((entry) => entry.id === name);
    const companies = model ? companiesOf(model) : [];
    if (companies.length === 0) {
      throw new Error(
        `--models: Hugging Face's router has no ${name} with tools. Write an id as ${listAddress} has it, capitals included.`
      );
    }
    const left = pin === undefined ? companies : companies.filter(({ company }) => company === pin);
    if (left.length === 0) {
      const known = companies.map(({ company }) => company).join(", ");
      throw new Error(`--models: ${pin} does not serve ${name} with tools. These do: ${known}`);
    }
    const efforts = model?.reasoning?.supported_efforts ?? [];
    return { id, isPinned: pin !== undefined, efforts, companies: left };
  });
}

/** Throw, in words for the person, when `model` does not list one of `efforts` under its own name. */
export function checkEfforts({ efforts: known, id }: RouterListing, efforts: readonly ModelEffort[]): void {
  const unknown = efforts.filter((effort) => !known.includes(effort));
  if (unknown.length === 0) return;
  const has = known.length > 0 ? `It has: ${known.join(", ")}` : "The router lists none for it";
  throw new Error(`--efforts: ${id} has no effort named ${unknown.join(", ")}. ${has}`);
}

function costAt(price: CompanyPrice, usage: ModelUsage): number {
  const millionths =
    usage.inputTokens * price.input +
    usage.cacheReadInputTokens * price.cacheRead +
    usage.cacheWriteInputTokens * price.cacheWrite +
    usage.outputTokens * price.output;
  return millionths / 1_000_000;
}

/**
 * What calls to a model on the router cost. Its companies ask different prices, so
 * the most is the dearest one's and a guess is the middle one's. What a call did
 * cost, the router says itself.
 */
export function routerPricing({ companies }: RouterListing): ModelPricing {
  return {
    most: (promptTokens, outputTokens) =>
      Math.max(
        ...companies.map(({ cacheRead, cacheWrite, input, output }) => {
          const dearest = Math.max(input, cacheRead, cacheWrite);
          return (promptTokens * dearest + outputTokens * output) / 1_000_000;
        })
      ),
    guess: (usage) => {
      const costs = companies.map((price) => costAt(price, usage)).sort((a, b) => a - b);
      return costs[Math.floor(costs.length / 2)]!;
    },
  };
}
