import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";

import {
  createFallbackCodexModelCatalog,
  getCodexModelCatalog,
} from "./catalog.ts";
import {
  createChatCompletion,
  createChatCompletionStream,
  listModels,
  searchModels,
} from "./cloudflare.ts";
import { loadConfig } from "./config.ts";
import { HttpError } from "./http-error.ts";
import {
  buildChatCompletionRequest,
  buildSessionAffinity,
  createModelsList,
  createResponseEnvelope,
  createStoredHistory,
  relayChatCompletionStream,
  streamResponse,
} from "./openai-responses.ts";
import { MemoryStore } from "./store.ts";
import { applyKimiWorkarounds } from "./utils/kimi-compat.ts";
import type {
  ChatMessage,
  ChatCompletionRequest,
  CloudflareModelRecord,
  ResponseEnvelope,
  ResponseRequestBody,
} from "./types.ts";

const config = loadConfig();
const store = new MemoryStore<ChatMessage[], ResponseEnvelope>();
const TEXT_GENERATION_TASK = "Text Generation";
const MODEL_CACHE_TTL_MS = 5 * 60 * 1000;
const modelTaskCache = new Map<
  string,
  {
    expiresAt: number;
    model: CloudflareModelRecord | null;
  }
>();

function sendJson(
  res: ServerResponse,
  statusCode: number,
  payload: unknown,
): void {
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
  });
  res.end(JSON.stringify(payload));
}

async function readJsonBody<TBody>(req: IncomingMessage): Promise<TBody> {
  const chunks: Uint8Array[] = [];

  for await (const chunk of req) {
    chunks.push(chunk);
  }

  const body = Buffer.concat(chunks).toString("utf8");
  return body ? (JSON.parse(body) as TBody) : ({} as TBody);
}

function notFound(res: ServerResponse): void {
  sendJson(res, 404, {
    error: {
      message: "Not found",
    },
  });
}

function sendError(req: IncomingMessage, res: ServerResponse, error: unknown): void {
  if (error instanceof HttpError) {
    console.error(
      "upstream request failed",
      JSON.stringify({
        method: req.method,
        path: req.url,
        statusCode: error.statusCode,
        message: error.message,
        details: error.payload ?? null,
      }),
    );
    sendJson(res, error.statusCode, {
      error: {
        message: error.message,
        details: error.payload,
      },
    });
    return;
  }

  const message =
    error instanceof Error ? error.message : "Unexpected proxy failure";
  console.error(
    "proxy request failed",
    JSON.stringify({
      method: req.method,
      path: req.url,
      message,
    }),
  );
  sendJson(res, 500, {
    error: {
      message,
      details: null,
    },
  });
}

async function handleHealth(_req: IncomingMessage, res: ServerResponse): Promise<void> {
  sendJson(res, 200, {
    status: "ok",
    name: "codex-workers-ai-proxy",
  });
}

async function handleUpstreamHealth(
  _req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<void> {
  const modelName =
    url.searchParams.get("model") ||
    process.env.CODEXCF_HEALTH_MODEL ||
    "@cf/moonshotai/kimi-k2.7-code";
  const model = await findModelByName(modelName);

  if (!model) {
    throw new HttpError(`Unknown Workers AI model: ${modelName}`, 404, {
      model: modelName,
    });
  }

  sendJson(res, 200, {
    status: "ok",
    name: "codex-workers-ai-proxy",
    upstream: "cloudflare-workers-ai",
    model: model.name,
    task: model.task?.name ?? null,
  });
}

function exactModelMatch(
  models: CloudflareModelRecord[],
  modelName: string,
): CloudflareModelRecord | null {
  return models.find((model) => model.name === modelName) ?? null;
}

async function findModelByName(modelName: string): Promise<CloudflareModelRecord | null> {
  const cached = modelTaskCache.get(modelName);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.model;
  }

  const payload = await searchModels(config, {
    search: modelName,
    page: 1,
    per_page: 100,
    hide_experimental: String(config.modelSearchHideExperimental),
  });
  const model = exactModelMatch(payload.result ?? [], modelName);

  modelTaskCache.set(modelName, {
    expiresAt: Date.now() + MODEL_CACHE_TTL_MS,
    model,
  });

  return model;
}

async function assertTextGenerationModel(modelName: string): Promise<void> {
  if (!config.validateModels) {
    return;
  }

  const model = await findModelByName(modelName);

  if (!model) {
    throw new HttpError(`Unknown Workers AI model: ${modelName}`, 404, {
      model: modelName,
    });
  }

  const taskName = model.task?.name ?? null;
  if (taskName !== TEXT_GENERATION_TASK) {
    throw new HttpError(
      `Unsupported model task for Codex proxy: ${taskName ?? "unknown"}`,
      400,
      {
        model: modelName,
        supported_task: TEXT_GENERATION_TASK,
        actual_task: taskName,
      },
    );
  }
}

async function handleModels(
  _req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<void> {
  const hideExperimental =
    url.searchParams.get("hide_experimental") ??
    String(config.modelSearchHideExperimental);
  const search = url.searchParams.get("search") || "";
  try {
    const models = await listModels(config, {
      task: TEXT_GENERATION_TASK,
      search,
      hide_experimental: hideExperimental,
    });
    sendJson(res, 200, createModelsList(models));
  } catch (error) {
    const fallbackModels = createFallbackCodexModelCatalog()
      .models
      .filter((model) => !search || model.slug.includes(search))
      .map((model) => ({
        name: model.slug,
        description: model.description,
        task: { name: TEXT_GENERATION_TASK },
      }));

    const message = error instanceof Error ? error.message : String(error);
    console.error(
      "failed to refresh Cloudflare model list; using static fallback",
      message,
    );
    sendJson(res, 200, createModelsList(fallbackModels));
  }
}

async function handleCodexModelCatalog(
  _req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  sendJson(res, 200, await getCodexModelCatalog(config));
}

async function handleResponseLookup(
  _req: IncomingMessage,
  res: ServerResponse,
  responseId: string,
): Promise<void> {
  const response = store.getResponse(responseId);
  if (!response) {
    notFound(res);
    return;
  }

  sendJson(res, 200, response);
}

async function handleChatCompletions(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const body = await readJsonBody<ChatCompletionRequest>(req);
  await assertTextGenerationModel(body.model);
  const patchedBody = applyKimiWorkarounds({
    ...body,
    messages: body.messages ?? [],
  });
  const sessionAffinity = buildSessionAffinity(req.headers, body);
  const payload = await createChatCompletion(config, patchedBody, sessionAffinity);
  sendJson(res, 200, payload);
}

async function handleResponses(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const body = await readJsonBody<ResponseRequestBody>(req);
  await assertTextGenerationModel(body.model);
  const previousHistory = body.previous_response_id
    ? store.getHistory(body.previous_response_id)
    : null;
  const { chatRequest, messages } = buildChatCompletionRequest(
    body,
    previousHistory,
  );
  const sessionAffinity = buildSessionAffinity(req.headers, body);

  if (body.stream !== false) {
    const streamRequest: ChatCompletionRequest = {
      ...chatRequest,
      stream: true,
      stream_options: {
        include_usage: true,
      },
    };
    const upstreamStream = await createChatCompletionStream(
      config,
      streamRequest,
      sessionAffinity,
    );

    if (!upstreamStream.body) {
      throw new HttpError("Workers AI streaming response did not include a body", 502);
    }

    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
    });

    const { response, history } = await relayChatCompletionStream(
      res,
      body,
      messages,
      upstreamStream.body,
    );
    store.setResponse(response.id, response);
    store.setHistory(response.id, history);
    return;
  }

  const chatCompletion = await createChatCompletion(
    config,
    chatRequest,
    sessionAffinity,
  );
  const response = createResponseEnvelope(body, chatCompletion);
  const history = createStoredHistory(messages, chatCompletion, body.model);

  store.setResponse(response.id, response);
  store.setHistory(response.id, history);

  sendJson(res, 200, response);
}

export async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "127.0.0.1"}`);

  try {
    if (req.method === "GET" && url.pathname === "/health") {
      await handleHealth(req, res);
      return;
    }

    if (req.method === "GET" && url.pathname === "/health/upstream") {
      await handleUpstreamHealth(req, res, url);
      return;
    }

    if (req.method === "GET" && url.pathname === "/") {
      await handleHealth(req, res);
      return;
    }

    if (req.method === "GET" && url.pathname === "/v1/models") {
      await handleModels(req, res, url);
      return;
    }

    if (req.method === "GET" && url.pathname === "/codex/model-catalog.json") {
      await handleCodexModelCatalog(req, res);
      return;
    }

    if (req.method === "GET" && url.pathname.startsWith("/v1/responses/")) {
      const responseId = url.pathname.slice("/v1/responses/".length);
      await handleResponseLookup(req, res, responseId);
      return;
    }

    if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
      await handleChatCompletions(req, res);
      return;
    }

    if (req.method === "POST" && url.pathname === "/v1/responses") {
      await handleResponses(req, res);
      return;
    }

    notFound(res);
  } catch (error) {
    sendError(req, res, error);
  }
}

export const server = createServer((req, res) => {
  void handleRequest(req, res);
});

const entryPath = process.argv[1];
if (entryPath && fileURLToPath(import.meta.url) === entryPath) {
  server.listen(config.port, config.host, () => {
    console.log(
      `codex-workers-ai-proxy listening on http://${config.host}:${config.port}`,
    );
  });
}

export { config, store };
