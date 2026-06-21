import type { ChatCompletionRequest, ChatMessage, ChatCompletionTool } from "../types.ts";

/**
 * Kimi compatibility utilities
 * 
 * Known issues with Kimi K2.x:
 * 1. thinking/reasoning + tool call + multi-turn context resend combination causes hangs
 * 2. reasoning must be preserved across turns
 * 3. tool calls during thinking can break parser
 * 4. Empty object schema tools can cause malformed tool calls
 * 
 * Workarounds:
 * - Preserve reasoning when thinking is enabled
 * - Normalize chat_template_kwargs for multi-turn thinking
 * - Ensure tool schemas have at least one property
 * - Handle both K2.5 reasoning_content and K2.6+ reasoning fields
 */

type KimiApiGeneration = "legacy" | "current";

const KIMI_LEGACY_MODELS = new Set([
  "@cf/moonshotai/kimi-k2.5",
]);

const KIMI_CURRENT_MODELS = new Set([
  "@cf/moonshotai/kimi-k2.6",
  "@cf/moonshotai/kimi-k2.7-code",
]);

/**
 * Check if the model is a Kimi model that needs special handling
 */
export function isKimiModel(model: string): boolean {
  return kimiApiGeneration(model) !== null;
}

export function kimiApiGeneration(model: string): KimiApiGeneration | null {
  if (KIMI_LEGACY_MODELS.has(model)) {
    return "legacy";
  }

  if (KIMI_CURRENT_MODELS.has(model)) {
    return "current";
  }

  return null;
}

export function isKimiThinkingEnabled(
  request: Pick<ChatCompletionRequest, "chat_template_kwargs" | "model">,
): boolean {
  const generation = kimiApiGeneration(request.model);
  if (!generation) {
    return false;
  }

  const kwargs = request.chat_template_kwargs;
  if (generation === "legacy") {
    return kwargs?.enable_thinking !== false;
  }

  if (kwargs && "thinking" in kwargs) {
    return !isDisabledThinkingValue(kwargs.thinking);
  }

  if (kwargs && "enable_thinking" in kwargs) {
    return kwargs.enable_thinking !== false;
  }

  return true;
}

/**
 * Normalize Kimi requests so the proxy can either:
 * - preserve reasoning context across turns when thinking is enabled, or
 * - strip reasoning-only state when thinking is explicitly disabled.
 */
export function applyKimiWorkarounds(
  request: ChatCompletionRequest,
): ChatCompletionRequest {
  const generation = kimiApiGeneration(request.model);
  if (!generation) {
    return {
      ...request,
      messages: stripReasoningContent(request.messages),
    };
  }

  const thinkingEnabled = isKimiThinkingEnabled(request);
  const patched: ChatCompletionRequest = {
    ...request,
    messages: patchAssistantMessages(
      request.messages,
      thinkingEnabled,
      generation,
    ),
  };

  if (generation === "legacy") {
    patched.chat_template_kwargs = {
      ...(patched.chat_template_kwargs || {}),
      enable_thinking: thinkingEnabled,
    };

    if (thinkingEnabled && patched.chat_template_kwargs.clear_thinking === undefined) {
      patched.chat_template_kwargs.clear_thinking = false;
    }
  } else {
    const {
      enable_thinking: _enableThinking,
      clear_thinking: _clearThinking,
      ...kwargs
    } = patched.chat_template_kwargs || {};
    patched.chat_template_kwargs = {
      ...kwargs,
      thinking: kwargs.thinking ?? thinkingEnabled,
    };
  }

  // Ensure tool schemas have at least one property to avoid empty object issues
  if (patched.tools) {
    patched.tools = patched.tools.map(patchToolSchema);
  }

  return patched;
}

/**
 * Patch tool schema to have at least one property
 * Kimi can fail with empty object schemas
 */
function patchToolSchema(tool: ChatCompletionTool): ChatCompletionTool {
  const parameters = tool.function.parameters || {};

  // If properties is empty or undefined, add a dummy property
  const properties = parameters.properties || {};
  const hasProperties = Object.keys(properties).length > 0;

  if (!hasProperties) {
    return {
      ...tool,
      function: {
        ...tool.function,
        parameters: {
          ...parameters,
          type: "object",
          properties: {
            _dummy: { type: "null", description: "No parameters required" },
          },
          additionalProperties: false,
        },
      },
    };
  }

  // Ensure additionalProperties is set
  if (parameters.additionalProperties === undefined) {
    return {
      ...tool,
      function: {
        ...tool.function,
        parameters: {
          ...parameters,
          additionalProperties: false,
        },
      },
    };
  }

  return tool;
}

/**
 * Strip reasoning_content from messages when not supported
 * This prevents parsing errors in downstream agents
 */
export function stripReasoningContent(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((message) => {
    if (message.role !== "assistant") {
      return message;
    }

    const { reasoning, reasoning_content, ...rest } = message as ChatMessage & {
      reasoning?: unknown;
      reasoning_content?: string | null;
    };
    return rest as ChatMessage;
  });
}

function patchAssistantMessages(
  messages: ChatMessage[],
  preserveReasoning: boolean,
  generation: KimiApiGeneration,
): ChatMessage[] {
  return messages.map((message) => {
    if (message.role !== "assistant") {
      return message;
    }

    const assistantMessage = message as ChatMessage & {
      reasoning?: unknown;
      reasoning_content?: string | null;
    };
    const { reasoning, reasoning_content, ...rest } = assistantMessage;

    if (!preserveReasoning) {
      return rest as ChatMessage;
    }

    const reasoningText = getReasoningContent(assistantMessage);
    if (!reasoningText) {
      return rest as ChatMessage;
    }

    return {
      ...rest,
      [generation === "legacy" ? "reasoning_content" : "reasoning"]: reasoningText,
    } as ChatMessage;
  });
}

export function getReasoningContent(
  message: { reasoning?: unknown; reasoning_content?: unknown } | undefined,
): string | null {
  if (typeof message?.reasoning === "string") {
    return message.reasoning;
  }

  if (typeof message?.reasoning_content === "string") {
    return message.reasoning_content;
  }

  return null;
}

function isDisabledThinkingValue(value: unknown): boolean {
  if (value === false) {
    return true;
  }

  if (typeof value !== "string") {
    return false;
  }

  return ["disabled", "false", "none", "off"].includes(value.toLowerCase());
}

/**
 * Validate that tool calls from Kimi are properly formatted
 * Returns null if the tool call is malformed
 */
export function validateToolCall(
  toolCall: { id?: string; function?: { name?: string; arguments?: string } },
): { id: string; name: string; arguments: string } | null {
  const id = toolCall.id;
  const name = toolCall.function?.name;
  const args = toolCall.function?.arguments;

  if (!id || typeof id !== "string") {
    return null;
  }

  if (!name || typeof name !== "string") {
    return null;
  }

  // Kimi sometimes returns empty or invalid JSON for arguments
  let validArgs = args || "{}";
  try {
    JSON.parse(validArgs);
  } catch {
    // If arguments are not valid JSON, try to fix common issues
    if (validArgs.trim() === "") {
      validArgs = "{}";
    } else {
      // Wrap in quotes if it looks like bare text
      validArgs = JSON.stringify({ value: validArgs });
    }
  }

  return { id, name, arguments: validArgs };
}

export function sanitizeToolCalls(
  toolCalls: Array<{ id?: string; function?: { name?: string; arguments?: string } }> | undefined,
): Array<{
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}> {
  const sanitized: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }> = [];

  for (const toolCall of toolCalls ?? []) {
    const valid = validateToolCall(toolCall);
    if (!valid) {
      continue;
    }

    sanitized.push({
      id: valid.id,
      type: "function",
      function: {
        name: valid.name,
        arguments: valid.arguments,
      },
    });
  }

  return sanitized;
}
