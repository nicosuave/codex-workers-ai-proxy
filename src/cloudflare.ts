import { HttpError } from "./http-error.ts";
import type {
  ChatCompletionRequest,
  ChatCompletionResponse,
  CloudflareFetchOptions,
  CloudflareModelRecord,
  CloudflareModelSearchResponse,
  Config,
  ErrorPayload,
} from "./types.ts";

function buildQueryString(
  query: Record<string, boolean | number | string | null | undefined> = {},
): string {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(query)) {
    if (value == null || value === "") {
      continue;
    }

    params.set(key, String(value));
  }

  const serialized = params.toString();
  return serialized ? `?${serialized}` : "";
}

export async function cloudflareFetch<TResponse>(
  config: Config,
  path: string,
  options: CloudflareFetchOptions = {},
): Promise<TResponse> {
  const { body, headers = {}, method = "GET", query = {} } = options;
  const requestInit: RequestInit = {
    method,
    headers: {
      authorization: `Bearer ${config.cloudflareApiToken}`,
      "content-type": "application/json",
      ...headers,
    },
  };

  if (body != null) {
    requestInit.body = JSON.stringify(body);
  }

  const response = await fetch(
    `${config.workersAiBaseUrl}${path}${buildQueryString(query)}`,
    requestInit,
  );

  const text = await response.text();
  let payload: ErrorPayload | null = null;

  if (text) {
    try {
      payload = JSON.parse(text) as ErrorPayload;
    } catch {
      payload = { raw: text };
    }
  }

  if (!response.ok) {
    const message =
      payload?.error?.message ||
      payload?.errors?.[0]?.message ||
      response.statusText ||
      "Cloudflare Workers AI request failed";

    throw new HttpError(message, response.status, payload);
  }

  return (payload ?? {}) as TResponse;
}

export async function createChatCompletion(
  config: Config,
  body: ChatCompletionRequest,
  sessionAffinity: string | null,
): Promise<ChatCompletionResponse> {
  const options: CloudflareFetchOptions = {
    method: "POST",
    body,
  };

  if (sessionAffinity) {
    options.headers = {
      "x-session-affinity": sessionAffinity,
    };
  }

  return cloudflareFetch<ChatCompletionResponse>(
    config,
    "/v1/chat/completions",
    options,
  );
}

export async function createChatCompletionStream(
  config: Config,
  body: ChatCompletionRequest,
  sessionAffinity: string | null,
): Promise<Response> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${config.cloudflareApiToken}`,
    "content-type": "application/json",
  };

  if (sessionAffinity) {
    headers["x-session-affinity"] = sessionAffinity;
  }

  const response = await fetch(
    `${config.workersAiBaseUrl}/v1/chat/completions`,
    {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    },
  );

  if (response.ok) {
    return response;
  }

  const text = await response.text();
  let payload: ErrorPayload | null = null;

  if (text) {
    try {
      payload = JSON.parse(text) as ErrorPayload;
    } catch {
      payload = { raw: text };
    }
  }

  const message =
    payload?.error?.message ||
    payload?.errors?.[0]?.message ||
    response.statusText ||
    "Cloudflare Workers AI request failed";

  throw new HttpError(message, response.status, payload);
}

export async function searchModels(
  config: Config,
  query: Record<string, boolean | number | string | null | undefined>,
): Promise<CloudflareModelSearchResponse> {
  return cloudflareFetch<CloudflareModelSearchResponse>(config, "/models/search", {
    method: "GET",
    query,
  });
}

export async function listModels(
  config: Config,
  query: Record<string, boolean | number | string | null | undefined>,
): Promise<CloudflareModelRecord[]> {
  let page = 1;
  let allModels: CloudflareModelRecord[] = [];

  while (page <= config.maxModelSearchPages) {
    const payload = await searchModels(config, {
      ...query,
      page,
      per_page: 100,
    });
    const models = payload.result ?? [];
    allModels = allModels.concat(models);

    const resultInfo = payload.result_info;
    const totalCount = resultInfo?.total_count ?? models.length;
    const perPage = resultInfo?.per_page ?? 100;
    const totalPages = Math.ceil(totalCount / perPage);

    if (page >= totalPages || models.length === 0) {
      break;
    }

    page += 1;
  }

  return allModels;
}
