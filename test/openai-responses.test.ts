import assert from "node:assert/strict";
import test from "node:test";

import {
  buildChatCompletionRequest,
  createResponseEnvelope,
  createStoredHistory,
  relayChatCompletionStream,
  streamResponse,
} from "../src/openai-responses.ts";

function streamFromStrings(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();

  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
}

test("buildChatCompletionRequest converts Responses input to chat messages", () => {
  const input = {
    model: "@cf/moonshotai/kimi-k2.5",
    instructions: "You are concise.",
    input: [
      { role: "user", content: [{ type: "input_text", text: "hi" }] },
      { type: "function_call_output", call_id: "call_1", output: { ok: true } },
    ],
    tools: [
      {
        type: "function",
        name: "hello",
        description: "Says hello",
        parameters: {
          type: "object",
          properties: {
            name: { type: "string" },
          },
          required: ["name"],
        },
      },
    ],
    max_output_tokens: 64,
  } as const;

  const { chatRequest } = buildChatCompletionRequest(input, null);

  assert.equal(chatRequest.model, input.model);
  assert.equal(chatRequest.max_completion_tokens, 64);
  assert.equal(chatRequest.messages[0]?.role, "system");
  assert.equal(chatRequest.messages[1]?.role, "user");
  assert.equal(chatRequest.messages[1]?.content, "hi");
  assert.equal(chatRequest.messages[2]?.role, "assistant");
  assert.equal(chatRequest.messages[3]?.role, "tool");
  assert.equal(chatRequest.tools?.[0]?.function.name, "hello");
  assert.equal(chatRequest.chat_template_kwargs?.enable_thinking, true);
  assert.equal(chatRequest.chat_template_kwargs?.clear_thinking, false);
});

test("buildChatCompletionRequest patches empty Kimi tool schemas", () => {
  const { chatRequest } = buildChatCompletionRequest(
    {
      model: "@cf/moonshotai/kimi-k2.5",
      tools: [
        {
          type: "function",
          name: "noop",
          description: "No args",
          parameters: {
            type: "object",
            properties: {},
          },
        },
      ],
    },
    null,
  );

  const parameters = chatRequest.tools?.[0]?.function.parameters;
  assert.deepEqual(parameters, {
    type: "object",
    properties: {
      _dummy: { type: "null", description: "No parameters required" },
    },
    additionalProperties: false,
  });
});

test("buildChatCompletionRequest preserves Kimi reasoning_content across turns", () => {
  const { chatRequest } = buildChatCompletionRequest(
    {
      model: "@cf/moonshotai/kimi-k2.5",
      input: "continue",
      tools: [
        {
          type: "function",
          name: "shell",
          description: "Run shell",
          parameters: {
            type: "object",
            properties: {
              cmd: { type: "string" },
            },
            required: ["cmd"],
          },
        },
      ],
    },
    [
      { role: "user", content: "solve this" },
      {
        role: "assistant",
        content: "",
        reasoning_content: "step by step hidden reasoning",
        tool_calls: [
          {
            id: "call_1",
            type: "function",
            function: {
              name: "shell",
              arguments: "{\"cmd\":\"pwd\"}",
            },
          },
        ],
      },
      {
        role: "tool",
        tool_call_id: "call_1",
        content: "/tmp",
      },
    ],
  );

  const assistantMessage = chatRequest.messages[1] as {
    role: string;
    reasoning_content?: string | null;
  };
  assert.equal(chatRequest.chat_template_kwargs?.enable_thinking, true);
  assert.equal(chatRequest.chat_template_kwargs?.clear_thinking, false);
  assert.equal(assistantMessage.role, "assistant");
  assert.equal(assistantMessage.reasoning_content, "step by step hidden reasoning");
});

test("buildChatCompletionRequest uses Kimi K2.7 thinking and reasoning fields", () => {
  const { chatRequest } = buildChatCompletionRequest(
    {
      model: "@cf/moonshotai/kimi-k2.7-code",
      input: "continue",
      tools: [
        {
          type: "function",
          name: "noop",
          description: "No args",
          parameters: {
            type: "object",
            properties: {},
          },
        },
      ],
    },
    [
      { role: "user", content: "solve this" },
      {
        role: "assistant",
        content: "",
        reasoning: "step by step hidden reasoning",
      },
    ],
  );

  const assistantMessage = chatRequest.messages[1] as {
    role: string;
    reasoning?: string | null;
    reasoning_content?: string | null;
  };
  assert.equal(chatRequest.chat_template_kwargs?.thinking, true);
  assert.equal("enable_thinking" in (chatRequest.chat_template_kwargs ?? {}), false);
  assert.equal("clear_thinking" in (chatRequest.chat_template_kwargs ?? {}), false);
  assert.equal(assistantMessage.role, "assistant");
  assert.equal(assistantMessage.reasoning, "step by step hidden reasoning");
  assert.equal("reasoning_content" in assistantMessage, false);
  assert.deepEqual(chatRequest.tools?.[0]?.function.parameters, {
    type: "object",
    properties: {
      _dummy: { type: "null", description: "No parameters required" },
    },
    additionalProperties: false,
  });
});

test("buildChatCompletionRequest strips Kimi K2.7 reasoning when thinking disabled", () => {
  const { chatRequest } = buildChatCompletionRequest(
    {
      model: "@cf/moonshotai/kimi-k2.7-code",
      chat_template_kwargs: {
        enable_thinking: false,
      },
      input: "continue",
    },
    [
      { role: "user", content: "solve this" },
      {
        role: "assistant",
        content: "",
        reasoning: "current hidden reasoning",
        reasoning_content: "legacy hidden reasoning",
      },
    ],
  );

  const assistantMessage = chatRequest.messages[1] as {
    role: string;
    reasoning?: string | null;
    reasoning_content?: string | null;
  };
  assert.equal(chatRequest.chat_template_kwargs?.thinking, false);
  assert.equal("enable_thinking" in (chatRequest.chat_template_kwargs ?? {}), false);
  assert.equal("reasoning" in assistantMessage, false);
  assert.equal("reasoning_content" in assistantMessage, false);
});

test("buildChatCompletionRequest strips Kimi reasoning_content when thinking disabled", () => {
  const { chatRequest } = buildChatCompletionRequest(
    {
      model: "@cf/moonshotai/kimi-k2.5",
      chat_template_kwargs: {
        enable_thinking: false,
      },
      input: "continue",
    },
    [
      { role: "user", content: "solve this" },
      {
        role: "assistant",
        content: "",
        reasoning_content: "step by step hidden reasoning",
      },
    ],
  );

  const assistantMessage = chatRequest.messages[1] as {
    role: string;
    reasoning_content?: string | null;
  };
  assert.equal(chatRequest.chat_template_kwargs?.enable_thinking, false);
  assert.equal("reasoning_content" in assistantMessage, false);
});

test("createResponseEnvelope maps tool calls to Responses output", () => {
  const envelope = createResponseEnvelope(
    {
      model: "@cf/moonshotai/kimi-k2.5",
      tools: [],
    },
    {
      choices: [
        {
          message: {
            content: "",
            tool_calls: [
              {
                id: "call_1",
                type: "function",
                function: {
                  name: "sum",
                  arguments: "{\"a\":1,\"b\":2}",
                },
              },
            ],
          },
        },
      ],
      usage: {
        prompt_tokens: 10,
        completion_tokens: 5,
        total_tokens: 15,
      },
    },
  );

  assert.equal(envelope.object, "response");
  assert.equal(envelope.usage.input_tokens, 10);
  assert.equal(envelope.output[0]?.type, "function_call");
  assert.equal(
    envelope.output[0]?.type === "function_call"
      ? envelope.output[0].call_id
      : "",
    "call_1",
  );
});

test("createResponseEnvelope drops malformed Kimi tool calls", () => {
  const envelope = createResponseEnvelope(
    {
      model: "@cf/moonshotai/kimi-k2.5",
      tools: [],
    },
    {
      model: "@cf/moonshotai/kimi-k2.5",
      choices: [
        {
          message: {
            content: null,
            tool_calls: [
              {
                id: "",
                type: "function",
                function: {
                  name: "broken",
                  arguments: "",
                },
              },
              {
                id: "call_2",
                type: "function",
                function: {
                  name: "sum",
                  arguments: "",
                },
              },
            ],
          },
        },
      ],
    },
  );

  assert.equal(envelope.output.length, 1);
  assert.equal(envelope.output[0]?.type, "function_call");
  assert.equal(
    envelope.output[0]?.type === "function_call"
      ? envelope.output[0].arguments
      : "",
    "{}",
  );
});

test("createStoredHistory keeps only sanitized Kimi tool calls", () => {
  const history = createStoredHistory(
    [{ role: "user", content: "hi" }],
    {
      choices: [
        {
          message: {
            content: null,
            tool_calls: [
              {
                id: "call_3",
                type: "function",
                function: {
                  name: "shell",
                  arguments: "pwd",
                },
              },
              {
                id: "",
                type: "function",
                function: {
                  name: "broken",
                  arguments: "{\"cmd\":\"pwd\"}",
                },
              },
            ],
          },
        },
      ],
    },
    "@cf/moonshotai/kimi-k2.5",
  );

  assert.equal(history.length, 2);
  assert.equal(history[1]?.role, "assistant");
  assert.deepEqual(history[1]?.tool_calls, [
    {
      id: "call_3",
      type: "function",
      function: {
        name: "shell",
        arguments: "{\"value\":\"pwd\"}",
      },
    },
  ]);
});

test("createStoredHistory preserves Kimi reasoning_content for next turn", () => {
  const history = createStoredHistory(
    [{ role: "user", content: "hi" }],
    {
      choices: [
        {
          message: {
            content: "done",
            reasoning_content: "hidden chain",
          },
        },
      ],
    },
    "@cf/moonshotai/kimi-k2.5",
  );

  assert.equal(history[1]?.role, "assistant");
  assert.equal(
    (history[1] as { reasoning_content?: string | null }).reasoning_content,
    "hidden chain",
  );
});

test("createStoredHistory stores Kimi K2.7 reasoning for next turn", () => {
  const history = createStoredHistory(
    [{ role: "user", content: "hi" }],
    {
      choices: [
        {
          message: {
            content: "done",
            reasoning: "current hidden chain",
          },
        },
      ],
    },
    "@cf/moonshotai/kimi-k2.7-code",
  );

  assert.equal(history[1]?.role, "assistant");
  assert.equal(
    (history[1] as { reasoning?: string | null }).reasoning,
    "current hidden chain",
  );
  assert.equal(
    "reasoning_content" in (history[1] as { reasoning_content?: string | null }),
    false,
  );
});

test("streamResponse emits Codex-compatible lifecycle events", () => {
  const chunks: string[] = [];
  const res = {
    write(value: string) {
      chunks.push(value);
    },
    end() {
      chunks.push("__END__");
    },
  };

  streamResponse(res, {
    id: "resp_1",
    object: "response",
    model: "@cf/moonshotai/kimi-k2.5",
    created_at: 1,
    status: "completed",
    error: null,
    incomplete_details: null,
    instructions: null,
    output: [
      {
        id: "msg_1",
        type: "message",
        role: "assistant",
        status: "completed",
        content: [
          {
            type: "output_text",
            text: "OK",
            annotations: [],
          },
        ],
      },
      {
        id: "fc_1",
        type: "function_call",
        call_id: "call_1",
        name: "shell",
        arguments: "{\"cmd\":\"pwd\"}",
        status: "ready",
      },
    ],
    output_text: "OK",
    parallel_tool_calls: false,
    previous_response_id: null,
    reasoning: null,
    store: false,
    temperature: null,
    tool_choice: "auto",
    tools: [],
    top_p: null,
    usage: {
      input_tokens: 1,
      output_tokens: 1,
      total_tokens: 2,
    },
  });

  const events = chunks
    .filter((chunk) => chunk.startsWith("data: {"))
    .map((chunk) => JSON.parse(chunk.slice(6)) as { type: string });

  assert.deepEqual(
    events.map((event) => event.type),
    [
      "response.created",
      "response.in_progress",
      "response.output_item.added",
      "response.content_part.added",
      "response.output_text.delta",
      "response.output_text.done",
      "response.content_part.done",
      "response.output_item.done",
      "response.in_progress",
      "response.output_item.added",
      "response.function_call_arguments.delta",
      "response.function_call_arguments.done",
      "response.output_item.done",
      "response.completed",
    ],
  );
  assert.equal(chunks.at(-2), "data: [DONE]\n\n");
  assert.equal(chunks.at(-1), "__END__");
});

test("relayChatCompletionStream forwards live reasoning and text deltas", async () => {
  const chunks: string[] = [];
  const res = {
    write(value: string) {
      chunks.push(value);
    },
    end() {
      chunks.push("__END__");
    },
  };

  const result = await relayChatCompletionStream(
    res,
    {
      model: "@cf/moonshotai/kimi-k2.5",
      stream: true,
      tools: [],
    },
    [{ role: "user", content: "hi" }],
    streamFromStrings([
      'data: {"choices":[{"delta":{"reasoning_content":"plan "}}]}\n\n',
      'data: {"choices":[{"delta":{"reasoning_content":"next"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"done"}}]}\n\n',
      'data: {"choices":[{"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":2,"total_tokens":5}}\n\n',
      "data: [DONE]\n\n",
    ]),
  );

  const events = chunks
    .filter((chunk) => chunk.startsWith("data: {"))
    .map((chunk) => JSON.parse(chunk.slice(6)) as { type: string });

  assert.deepEqual(
    events.map((event) => event.type),
    [
      "response.created",
      "response.in_progress",
      "response.output_item.added",
      "response.reasoning_text.delta",
      "response.reasoning_text.delta",
      "response.output_item.added",
      "response.output_text.delta",
      "response.output_item.done",
      "response.output_item.done",
      "response.completed",
    ],
  );
  assert.equal(result.response.usage.total_tokens, 5);
  assert.equal(
    (result.history[1] as { reasoning_content?: string | null }).reasoning_content,
    "plan next",
  );
  assert.equal(result.response.output_text, "done");
  assert.equal(chunks.at(-2), "data: [DONE]\n\n");
  assert.equal(chunks.at(-1), "__END__");
});

test("relayChatCompletionStream accepts Kimi K2.7 reasoning deltas", async () => {
  const chunks: string[] = [];
  const res = {
    write(value: string) {
      chunks.push(value);
    },
    end() {
      chunks.push("__END__");
    },
  };

  const result = await relayChatCompletionStream(
    res,
    {
      model: "@cf/moonshotai/kimi-k2.7-code",
      stream: true,
      tools: [],
    },
    [{ role: "user", content: "hi" }],
    streamFromStrings([
      'data: {"choices":[{"delta":{"reasoning":"plan "}}]}\n\n',
      'data: {"choices":[{"delta":{"reasoning":"next"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"done"}}]}\n\n',
      'data: {"choices":[{"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":2,"total_tokens":5}}\n\n',
      "data: [DONE]\n\n",
    ]),
  );

  const events = chunks
    .filter((chunk) => chunk.startsWith("data: {"))
    .map((chunk) => JSON.parse(chunk.slice(6)) as { type: string });

  assert.equal(
    events.filter((event) => event.type === "response.reasoning_text.delta").length,
    2,
  );
  assert.equal(
    (result.history[1] as { reasoning?: string | null }).reasoning,
    "plan next",
  );
  assert.equal(result.response.output_text, "done");
  assert.equal(chunks.at(-2), "data: [DONE]\n\n");
  assert.equal(chunks.at(-1), "__END__");
});

test("relayChatCompletionStream emits function calls from streamed tool deltas", async () => {
  const chunks: string[] = [];
  const res = {
    write(value: string) {
      chunks.push(value);
    },
    end() {
      chunks.push("__END__");
    },
  };

  const result = await relayChatCompletionStream(
    res,
    {
      model: "@cf/moonshotai/kimi-k2.5",
      stream: true,
      tools: [],
    },
    [{ role: "user", content: "run pwd" }],
    streamFromStrings([
      'data: {"choices":[{"delta":{"reasoning_content":"use tool "}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"shell","arguments":"{\\"cmd\\":\\""}}]}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"pwd\\"}"}}]}}]}\n\n',
      'data: {"choices":[{"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":8,"completion_tokens":4,"total_tokens":12}}\n\n',
      "data: [DONE]\n\n",
    ]),
  );

  const functionCallEvent = chunks
    .filter((chunk) => chunk.startsWith("data: {"))
    .map((chunk) => JSON.parse(chunk.slice(6)) as { type: string; item?: { type?: string; arguments?: string } })
    .find((event) => event.type === "response.output_item.done" && event.item?.type === "function_call");

  assert.ok(functionCallEvent);
  assert.equal(functionCallEvent?.item?.arguments, '{"cmd":"pwd"}');
  assert.equal(result.response.output[0]?.type, "function_call");
  assert.equal(
    result.response.output[0]?.type === "function_call"
      ? result.response.output[0].arguments
      : "",
    '{"cmd":"pwd"}',
  );
  assert.equal(
    (result.history[1] as { reasoning_content?: string | null }).reasoning_content,
    "use tool ",
  );
});
