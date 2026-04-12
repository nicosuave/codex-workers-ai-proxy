import assert from "node:assert/strict";
import test from "node:test";

import {
  buildChatCompletionRequest,
  createResponseEnvelope,
  streamResponse,
} from "../src/openai-responses.ts";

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
