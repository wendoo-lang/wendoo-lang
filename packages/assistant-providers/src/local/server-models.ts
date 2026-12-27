import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import type { ServedModel } from "../contract/model-provider.js";
import { ServerError } from "../contract/model-provider.js";
import type { ServerSurroundings } from "./server-fetch.js";
import { noAnswer, serverFetch } from "./server-fetch.js";

/** Milliseconds a server may take over one question about its models. */
const questionTimeoutMs = 15_000;

/** One entry of LM Studio's `/api/v1/models`. */
interface LmStudioModel {
  readonly key: string;
  readonly type?: string;
  readonly capabilities?: { readonly trained_for_tool_use?: boolean };
  readonly max_context_length?: number | null;
  readonly loaded_instances?: readonly {
    readonly id: string;
    readonly config?: { readonly context_length?: number };
  }[];
}

/** What Ollama says of a model, in `/api/tags` and more fully in `/api/show`. */
interface OllamaModel {
  readonly name: string;
  /** Set for a model that Ollama passes on to its cloud service. */
  readonly remote_model?: string;
  readonly capabilities?: readonly string[];
  readonly model_info?: Readonly<Record<string, unknown>>;
}

/** One entry of Ollama's `/api/ps`, which lists the loaded models. */
interface OllamaRunningModel {
  readonly name: string;
  readonly context_length?: number;
}

/** The parts of a {@link ServedModel} that are known. */
function served(
  id: string,
  callsTools: boolean | undefined,
  contextLength: number | undefined,
  maxContextLength: number | undefined
): ServedModel {
  return {
    id,
    ...(callsTools === undefined ? {} : { callsTools }),
    ...(contextLength ? { contextLength } : {}),
    ...(maxContextLength ? { maxContextLength } : {}),
  };
}

function fromLmStudio(model: LmStudioModel): ServedModel {
  const { capabilities, key, loaded_instances: instances = [], max_context_length: most } = model;
  const instance = instances.find(({ id }) => id === key) ?? instances[0];
  return served(key, capabilities?.trained_for_tool_use, instance?.config?.context_length, most ?? undefined);
}

function fromOllama({ capabilities, model_info: info = {}, name }: OllamaModel, contextLength?: number): ServedModel {
  const most = info[`${info["general.architecture"]}.context_length`];
  return served(name, capabilities?.includes("tools"), contextLength, typeof most === "number" ? most : undefined);
}

/** The list `body` holds under `field`, when it is one whose entries are named by `id`. */
function listIn<T>(body: unknown, field: string, id: string): readonly T[] | undefined {
  const list = (body as Readonly<Record<string, unknown>> | null | undefined)?.[field];
  return Array.isArray(list) && list.every((entry) => typeof entry?.[id] === "string") ? list : undefined;
}

/**
 * The language models that run on the server at `base`, as LM Studio, Ollama or a
 * server that lists no more than ids reports them. Rejects as `ServerAccess.models` does.
 */
export async function serverModels(
  base: string,
  token: string | undefined,
  around: ServerSurroundings,
  signal: AbortSignal
): Promise<readonly ServedModel[]> {
  const send = serverFetch(base, token, around);

  /** What the server answers at `path`; `undefined` for a failure or an answer that is not JSON. */
  const ask = async (path: string, question?: object): Promise<unknown> => {
    let response: Response;
    try {
      response = await send(`${base}${path}`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(questionTimeoutMs)]),
        ...(question
          ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(question) }
          : {}),
      });
    } catch (cause) {
      if (signal.aborted) throw cause;
      throw await noAnswer(base, around);
    }
    if (response.status === 401 || response.status === 403) {
      throw new ProviderError(ProviderErrorCode.CredentialRejected, { detail: `answered ${response.status}` });
    }
    return response.ok ? response.json().catch(() => undefined) : undefined;
  };

  const ofLmStudio = listIn<LmStudioModel>(await ask("/api/v1/models"), "models", "key");
  if (ofLmStudio) return ofLmStudio.filter(({ type }) => type === "llm").map(fromLmStudio);

  const ofOllama = listIn<OllamaModel>(await ask("/api/tags"), "models", "name");
  if (ofOllama) {
    const running = listIn<OllamaRunningModel>(await ask("/api/ps"), "models", "name") ?? [];
    const described = await Promise.all(
      ofOllama
        .filter((model) => !model.remote_model)
        .map(async (model) => ({
          ...model,
          ...((await ask("/api/show", { model: model.name })) as Partial<OllamaModel> | undefined),
          name: model.name,
        }))
    );
    return described
      .filter(({ capabilities }) => capabilities?.includes("completion") !== false)
      .map((model) => fromOllama(model, running.find(({ name }) => name === model.name)?.context_length));
  }

  const ids = listIn<{ readonly id: string }>(await ask("/v1/models"), "data", "id");
  if (ids) return ids.map(({ id }) => ({ id }));
  throw new ServerError("not-a-model-server");
}
