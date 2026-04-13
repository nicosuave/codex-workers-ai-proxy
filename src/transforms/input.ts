import type {
  ChatCompletionRequest,
  ChatCompletionTool,
  FunctionToolDefinition,
  JsonObject,
  ResponseInput,
  ResponseInputItem,
  ResponseMessageInput,
  ResponseRequestBody,
  ResponseTool,
  WebSearchToolDefinition,
  WrappedFunctionToolDefinition,
  ChatMessage,
} from "../types.ts";
import {
  buildUserContent,
  flattenAssistantContent,
  normalizeToolOutput,
  isRecord,
} from "../utils/content.ts";

function isFunctionCallOutputInput(
  item: ResponseInputItem,
): item is Extract<ResponseInputItem, { type: "function_call_output" }> & { call_id: string } {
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
      messages.push({ role, content: flattenAssistantContent(singleItem.content) });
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
      messages.push({ role: singleItem.role, content: flattenAssistantContent(rawContent) });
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
  chatRequest: {
    model: string;
    messages: ChatMessage[];
    stream: boolean;
    tools?: ChatCompletionTool[];
    tool_choice?: ChatCompletionRequest["tool_choice"];
    max_completion_tokens?: number;
    temperature?: number;
    top_p?: number;
    frequency_penalty?: number;
    presence_penalty?: number;
    stop?: string | string[];
    chat_template_kwargs?: Record<string, unknown>;
  };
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

  const request: {
    model: string;
    messages: ChatMessage[];
    stream: boolean;
    tools?: ChatCompletionTool[];
    tool_choice?: ChatCompletionRequest["tool_choice"];
    max_completion_tokens?: number;
    temperature?: number;
    top_p?: number;
    frequency_penalty?: number;
    presence_penalty?: number;
    stop?: string | string[];
    chat_template_kwargs?: Record<string, unknown>;
  } = {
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
