import { randomUUID } from "node:crypto";

import type {
  ChatCompletionChoice,
  ChatCompletionRequest,
  ChatCompletionResponse,
  ChatCompletionTool,
  ChatCompletionUsage,
  ChatContentPart,
  ChatMessage,
  CloudflareModelRecord,
  FunctionCallOutputInput,
  FunctionToolDefinition,
  JsonObject,
  JsonValue,
  ModelListEnvelope,
  ResponseEnvelope,
  ResponseFunctionCallOutputItem,
  ResponseInput,
  ResponseInputItem,
  ResponseMessageInput,
  ResponseMessageOutputItem,
  ResponseOutputItem,
  ResponseRequestBody,
  ResponseTool,
  ResponseUsage,
  WebSearchToolDefinition,
  WrappedFunctionToolDefinition,
} from "./types.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function generateId(prefix: string): string {
  return `${prefix}_${randomUUID().replaceAll("-", "")}`;
}

function unixTimestamp(input?: string): number {
  const timestamp = Date.parse(input ?? "");
  return Number.isFinite(timestamp)
    ? Math.floor(timestamp / 1000)
    : Math.floor(Date.now() / 1000);
}

function splitText(value: string, chunkSize = 120): string[] {
  if (!value) {
    return [];
  }

  const chunks: string[] = [];
  for (let index = 0; index < value.length; index += chunkSize) {
    chunks.push(value.slice(index, index + chunkSize));
  }

  return chunks;
}

function flattenContent(content: unknown): string {
  const parts = buildContentParts(content);
  return parts
    .filter((part): part is Extract<ChatContentPart, { type: "text" }> => part.type === "text")
    .map((part) => part.text)
    .join("\n");
}

function buildContentParts(content: unknown): ChatContentPart[] {
  if (content == null) {
    return [];
  }

  if (typeof content === "string") {
    return content ? [{ type: "text", text: content }] : [];
  }

  if (!Array.isArray(content)) {
    return [{ type: "text", text: JSON.stringify(content) }];
  }

  const parts: ChatContentPart[] = [];

  for (const part of content) {
    if (typeof part === "string") {
      if (part) {
        parts.push({ type: "text", text: part });
      }
      continue;
    }

    if (!isRecord(part)) {
      continue;
    }

    if (typeof part.text === "string" && part.text) {
      parts.push({ type: "text", text: part.text });
      continue;
    }

    if (typeof part.input_text === "string" && part.input_text) {
      parts.push({ type: "text", text: part.input_text });
      continue;
    }

    // Responses API input_image: { type: "input_image", image_url: "data:..." }
    if (part.type === "input_image" && typeof part.image_url === "string") {
      parts.push({ type: "image_url", image_url: { url: part.image_url } });
      continue;
    }

    // OpenAI-style image_url: { type: "image_url", image_url: { url: "..." } }
    if (
      isRecord(part.image_url) &&
      typeof part.image_url.url === "string"
    ) {
      parts.push({ type: "image_url", image_url: { url: part.image_url.url } });
      continue;
    }

    if ("content" in part) {
      parts.push(...buildContentParts(part.content));
      continue;
    }
  }

  return parts;
}

function buildUserContent(content: unknown): ChatContentPart[] | string {
  const parts = buildContentParts(content);
  const hasImage = parts.some((part) => part.type === "image_url");
  if (!hasImage) {
    return parts
      .filter((part): part is Extract<ChatContentPart, { type: "text" }> => part.type === "text")
      .map((part) => part.text)
      .join("\n");
  }
  return parts;
}

function normalizeToolOutput(output: unknown): string {
  if (output == null) {
    return "";
  }

  return typeof output === "string" ? output : JSON.stringify(output);
}

function isFunctionCallOutputInput(
  item: ResponseInputItem,
): item is FunctionCallOutputInput {
  return (
    "type" in item &&
    item.type === "function_call_output" &&
    "call_id" in item &&
    typeof item.call_id === "string"
  );
}

function isMessageInput(item: ResponseInputItem): item is ResponseMessageInput {
  return "type" in item && item.type === "message";
}

function isLegacyRoleInput(
  item: ResponseInputItem,
): item is Extract<ResponseInputItem, { role: string }> {
  return "role" in item && typeof item.role === "string";
}

function isInputTextItem(
  item: ResponseInputItem,
): item is Extract<ResponseInputItem, { type: "input_text" }> {
  return "type" in item && item.type === "input_text";
}

function isWrappedFunctionTool(
  tool: ResponseTool,
): tool is WrappedFunctionToolDefinition {
  return (
    isRecord(tool) &&
    tool.type === "function" &&
    isRecord(tool.function) &&
    typeof tool.function.name === "string"
  );
}

function isPlainFunctionTool(tool: ResponseTool): tool is FunctionToolDefinition {
  return (
    isRecord(tool) &&
    tool.type === "function" &&
    typeof tool.name === "string"
  );
}

function isWebSearchTool(tool: ResponseTool): tool is WebSearchToolDefinition {
  return isRecord(tool) && tool.type === "web_search";
}

function ensureAssistantToolCall(
  messages: ChatMessage[],
  callId: string,
  toolName = "unknown",
): void {
  const alreadyPresent = messages.some((message) => {
    if (message.role !== "assistant" || !message.tool_calls) {
      return false;
    }

    return message.tool_calls.some((toolCall) => toolCall.id === callId);
  });

  if (alreadyPresent) {
    return;
  }

  messages.push({
    role: "assistant",
    content: "",
    tool_calls: [
      {
        id: callId,
        type: "function",
        function: {
          name: toolName,
          arguments: "{}",
        },
      },
    ],
  });
}

function appendInputItem(messages: ChatMessage[], item: ResponseInput | null | undefined): void {
  if (item == null) {
    return;
  }

  if (typeof item === "string") {
    messages.push({ role: "user", content: item });
    return;
  }

  if (Array.isArray(item)) {
    for (const nested of item) {
      appendInputItem(messages, nested);
    }
    return;
  }

  const singleItem = item as ResponseInputItem;

  if (isFunctionCallOutputInput(singleItem)) {
    ensureAssistantToolCall(messages, singleItem.call_id, singleItem.name);
    messages.push({
      role: "tool",
      tool_call_id: singleItem.call_id,
      content: normalizeToolOutput(singleItem.output),
    });
    return;
  }

  if (isMessageInput(singleItem)) {
    const role = singleItem.role ?? "user";
    if (role === "user") {
      messages.push({ role: "user", content: buildUserContent(singleItem.content) });
    } else {
      messages.push({ role, content: flattenContent(singleItem.content) });
    }
    return;
  }

  if (isLegacyRoleInput(singleItem)) {
    const rawContent =
      "content" in singleItem
        ? singleItem.content
        : "input" in singleItem
          ? singleItem.input
          : "text" in singleItem
            ? singleItem.text
            : "";

    if (singleItem.role === "user") {
      messages.push({ role: "user", content: buildUserContent(rawContent) });
    } else {
      messages.push({ role: singleItem.role, content: flattenContent(rawContent) });
    }
    return;
  }

  if (isInputTextItem(singleItem)) {
    messages.push({
      role: "user",
      content: singleItem.text ?? "",
    });
    return;
  }

  messages.push({
    role: "user",
    content: JSON.stringify(singleItem),
  });
}

function toParameters(parameters: JsonObject | undefined): JsonObject {
  return (
    parameters ?? {
      type: "object",
      properties: {},
      additionalProperties: true,
    }
  );
}

function toChatTools(
  tools: readonly ResponseTool[] | undefined,
): ChatCompletionTool[] {
  const mapped: ChatCompletionTool[] = [];
  const seen = new Set<string>();

  for (const tool of tools ?? []) {
    if (isPlainFunctionTool(tool) || isWrappedFunctionTool(tool)) {
      const source = isWrappedFunctionTool(tool) ? tool.function : tool;
      if (seen.has(source.name)) {
        continue;
      }

      seen.add(source.name);
      mapped.push({
        type: "function",
        function: {
          name: source.name,
          description: source.description ?? "",
          parameters: toParameters(source.parameters),
        },
      });
      continue;
    }

    if (isWebSearchTool(tool) && tool.external_web_access === true) {
      const name = "web_search";
      if (seen.has(name)) {
        continue;
      }

      seen.add(name);
      mapped.push({
        type: "function",
        function: {
          name,
          description: "Search the web for up-to-date information.",
          parameters: {
            type: "object",
            properties: {
              query: { type: "string" },
              domains: {
                type: "array",
                items: { type: "string" },
              },
              recency_days: { type: "integer" },
            },
            required: ["query"],
            additionalProperties: false,
          },
        },
      });
    }
  }

  return mapped;
}

function mapToolChoice(
  toolChoice: ResponseRequestBody["tool_choice"],
): ChatCompletionRequest["tool_choice"] {
  if (!toolChoice) {
    return undefined;
  }

  if (typeof toolChoice === "string") {
    return toolChoice;
  }

  if (toolChoice.type !== "function") {
    return undefined;
  }

  const name = toolChoice.name ?? toolChoice.function?.name;
  if (!name) {
    return undefined;
  }

  return {
    type: "function",
    function: { name },
  };
}

export function buildChatCompletionRequest(
  body: ResponseRequestBody,
  previousHistory: ChatMessage[] | null,
): {
  chatRequest: ChatCompletionRequest;
  messages: ChatMessage[];
} {
  const messages = previousHistory ? structuredClone(previousHistory) : [];

  if (!previousHistory?.length && body.instructions) {
    messages.push({
      role: "system",
      content: body.instructions,
    });
  }

  appendInputItem(messages, body.input);

  const request: ChatCompletionRequest = {
    model: body.model,
    messages,
    stream: false,
  };

  const tools = toChatTools(body.tools);
  if (tools.length > 0) {
    request.tools = tools;
  }

  const toolChoice = mapToolChoice(body.tool_choice);
  if (toolChoice) {
    request.tool_choice = toolChoice;
  }

  const maxCompletionTokens = body.max_output_tokens ?? body.max_completion_tokens;
  if (maxCompletionTokens != null) {
    request.max_completion_tokens = maxCompletionTokens;
  }

  for (const key of [
    "temperature",
    "top_p",
    "frequency_penalty",
    "presence_penalty",
  ] as const) {
    const value = body[key];
    if (typeof value === "number") {
      request[key] = value;
    }
  }

  if (body.stop != null) {
    request.stop = body.stop;
  }

  return {
    chatRequest: request,
    messages,
  };
}

export function buildSessionAffinity<TBody extends object>(
  headers: Headers | NodeJS.Dict<string | string[]>,
  body: TBody & {
    prompt_cache_key?: unknown;
    previous_response_id?: unknown;
  },
): string | null {
  const headerValue = (name: string): string | null => {
    const source = headers instanceof Headers ? headers.get(name) : headers[name];
    if (Array.isArray(source)) {
      return source[0] ?? null;
    }

    return typeof source === "string" ? source : null;
  };

  return (
    headerValue("x-session-affinity") ||
    headerValue("session_id") ||
    (typeof body.prompt_cache_key === "string" ? body.prompt_cache_key : null) ||
    headerValue("x-client-request-id") ||
    (typeof body.previous_response_id === "string"
      ? body.previous_response_id
      : null) ||
    null
  );
}

function createUsage(upstreamUsage: ChatCompletionUsage | undefined): ResponseUsage {
  const promptTokens =
    upstreamUsage?.prompt_tokens ?? upstreamUsage?.input_tokens ?? 0;
  const outputTokens =
    upstreamUsage?.completion_tokens ?? upstreamUsage?.output_tokens ?? 0;
  const totalTokens = upstreamUsage?.total_tokens ?? promptTokens + outputTokens;

  const usage: ResponseUsage = {
    input_tokens: promptTokens,
    output_tokens: outputTokens,
    total_tokens: totalTokens,
  };

  const cachedTokens = upstreamUsage?.prompt_tokens_details?.cached_tokens;
  if (cachedTokens != null) {
    usage.input_tokens_details = {
      cached_tokens: cachedTokens,
    };
  }

  return usage;
}

function getChoice(chatCompletion: ChatCompletionResponse): ChatCompletionChoice {
  return chatCompletion.choices?.[0] ?? {};
}

function createOutputItems(
  chatCompletion: ChatCompletionResponse,
): ResponseOutputItem[] {
  const message = getChoice(chatCompletion).message ?? {};
  const output: ResponseOutputItem[] = [];

  if (message.content) {
    output.push({
      id: generateId("msg"),
      type: "message",
      role: "assistant",
      status: "completed",
      content: [
        {
          type: "output_text",
          text: message.content,
          annotations: [],
        },
      ],
    });
  }

  for (const toolCall of message.tool_calls ?? []) {
    output.push({
      id: generateId("fc"),
      type: "function_call",
      call_id: toolCall.id,
      name: toolCall.function.name || "unknown",
      arguments: toolCall.function.arguments || "",
      status: "ready",
    });
  }

  return output;
}

export function createStoredHistory(
  messages: ChatMessage[],
  chatCompletion: ChatCompletionResponse,
): ChatMessage[] {
  const history = structuredClone(messages);
  const message = getChoice(chatCompletion).message ?? {};

  if (message.content || (message.tool_calls?.length ?? 0) > 0) {
    const assistantMessage: ChatMessage = {
      role: "assistant",
      content: message.content ?? "",
    };

    if (message.tool_calls?.length) {
      assistantMessage.tool_calls = message.tool_calls;
    }

    history.push(assistantMessage);
  }

  return history;
}

export function createResponseEnvelope(
  body: ResponseRequestBody,
  chatCompletion: ChatCompletionResponse,
): ResponseEnvelope {
  const responseId = generateId("resp");
  const output = createOutputItems(chatCompletion);
  const usage = createUsage(chatCompletion.usage);
  const outputText = output
    .filter(
      (item): item is ResponseMessageOutputItem => item.type === "message",
    )
    .flatMap((item) => item.content)
    .map((item) => item.text)
    .join("");

  return {
    id: responseId,
    object: "response",
    created_at: Math.floor(Date.now() / 1000),
    status: "completed",
    error: null,
    incomplete_details: null,
    instructions: body.instructions ?? null,
    model: body.model,
    output,
    output_text: outputText || null,
    parallel_tool_calls: body.parallel_tool_calls ?? false,
    previous_response_id: body.previous_response_id ?? null,
    reasoning: getChoice(chatCompletion).message?.reasoning
      ? {
          effort: body.reasoning?.effort ?? null,
          summary: [],
        }
      : null,
    store: body.store ?? false,
    temperature: body.temperature ?? null,
    tool_choice: body.tool_choice ?? "auto",
    tools: [...(body.tools ?? [])],
    top_p: body.top_p ?? null,
    usage,
  };
}

export function createModelsList(
  models: CloudflareModelRecord[],
): ModelListEnvelope {
  return {
    object: "list",
    data: models.map((model) => {
      const record: ModelListEnvelope["data"][number] = {
        id: model.name,
        object: "model",
        created: unixTimestamp(model.created_at),
        owned_by: "cloudflare",
      };

      if (model.description) {
        record.description = model.description;
      }

      if (model.task?.name) {
        record.task = model.task.name;
      }

      if (model.source) {
        record.source = model.source;
      }

      if (model.properties) {
        record.properties = model.properties;
      }

      return record;
    }),
  };
}

function writeSse(res: { write: (chunk: string) => void }, payload: unknown): void {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function messageOutputText(
  item: ResponseMessageOutputItem | undefined,
): string {
  return item?.content[0]?.text ?? "";
}

export function streamResponse(
  res: { end: () => void; write: (chunk: string) => void },
  response: ResponseEnvelope,
): void {
  let sequenceNumber = 1;
  const initial: ResponseEnvelope = {
    ...response,
    status: "completed",
    output: [],
    output_text: null,
  };

  writeSse(res, {
    type: "response.created",
    response: {
      ...initial,
      status: "in_progress",
    },
    sequence_number: sequenceNumber++,
  });
  writeSse(res, {
    type: "response.in_progress",
    response: {
      ...initial,
      status: "in_progress",
    },
    sequence_number: sequenceNumber++,
  });

  const textItem = response.output.find(
    (item): item is ResponseMessageOutputItem => item.type === "message",
  );
  const functionCalls = response.output.filter(
    (item): item is ResponseFunctionCallOutputItem => item.type === "function_call",
  );

  if (textItem) {
    const text = messageOutputText(textItem);

    writeSse(res, {
      type: "response.output_item.added",
      response_id: response.id,
      output_index: 0,
      item: {
        ...textItem,
        status: "in_progress",
        content: [],
      },
      sequence_number: sequenceNumber++,
    });
    writeSse(res, {
      type: "response.content_part.added",
      response_id: response.id,
      item_id: textItem.id,
      output_index: 0,
      content_index: 0,
      part: {
        type: "output_text",
        text: "",
        annotations: [],
      },
      sequence_number: sequenceNumber++,
    });

    for (const chunk of splitText(text)) {
      writeSse(res, {
        type: "response.output_text.delta",
        response_id: response.id,
        item_id: textItem.id,
        output_index: 0,
        content_index: 0,
        delta: chunk,
        sequence_number: sequenceNumber++,
      });
    }

    writeSse(res, {
      type: "response.output_text.done",
      response_id: response.id,
      item_id: textItem.id,
      output_index: 0,
      content_index: 0,
      text,
      sequence_number: sequenceNumber++,
    });
    writeSse(res, {
      type: "response.content_part.done",
      response_id: response.id,
      item_id: textItem.id,
      output_index: 0,
      content_index: 0,
      part: {
        type: "output_text",
        text,
        annotations: [],
      },
      sequence_number: sequenceNumber++,
    });
    writeSse(res, {
      type: "response.output_item.done",
      response_id: response.id,
      output_index: 0,
      item: textItem,
      sequence_number: sequenceNumber++,
    });
  }

  if (functionCalls.length > 0) {
    writeSse(res, {
      type: "response.in_progress",
      response: {
        ...initial,
        status: "in_progress",
        output: functionCalls,
      },
      sequence_number: sequenceNumber++,
    });

    for (const [index, item] of functionCalls.entries()) {
      writeSse(res, {
        type: "response.output_item.added",
        response_id: response.id,
        output_index: index,
        item: {
          ...item,
          status: "in_progress",
          arguments: "",
        },
        sequence_number: sequenceNumber++,
      });

      for (const chunk of splitText(item.arguments, 80)) {
        writeSse(res, {
          type: "response.function_call_arguments.delta",
          response_id: response.id,
          item_id: item.id,
          output_index: index,
          delta: chunk,
          sequence_number: sequenceNumber++,
        });
      }

      writeSse(res, {
        type: "response.function_call_arguments.done",
        response_id: response.id,
        item_id: item.id,
        output_index: index,
        arguments: item.arguments,
        sequence_number: sequenceNumber++,
      });
      writeSse(res, {
        type: "response.output_item.done",
        response_id: response.id,
        output_index: index,
        item,
        sequence_number: sequenceNumber++,
      });
    }
  }

  writeSse(res, {
    type: "response.completed",
    response,
    sequence_number: sequenceNumber++,
  });
  res.write("data: [DONE]\n\n");
  res.end();
}
