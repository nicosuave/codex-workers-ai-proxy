import assert from "node:assert/strict";
import test from "node:test";

import {
  createCodexModelCatalog,
  createFallbackCodexModelCatalog,
} from "../src/catalog.ts";

test("createCodexModelCatalog emits Codex-compatible picker entries", () => {
  const catalog = createCodexModelCatalog([
    {
      name: "@cf/openai/gpt-oss-120b",
      description: "Open model",
      properties: [
        { property_id: "context_window", value: "128000" },
        { property_id: "function_calling", value: "true" },
      ],
      task: { name: "Text Generation" },
    },
    {
      name: "@cf/moonshotai/kimi-k2.5",
      description: "Kimi model",
      properties: [
        { property_id: "context_window", value: "256000" },
        { property_id: "function_calling", value: "true" },
        { property_id: "vision", value: "true" },
      ],
      task: { name: "Text Generation" },
    },
    {
      name: "@cf/moonshotai/kimi-k2.7-code",
      description: "Kimi coding model",
      properties: [
        { property_id: "context_window", value: "262144" },
        { property_id: "function_calling", value: "true" },
        { property_id: "vision", value: "true" },
      ],
      task: { name: "Text Generation" },
    },
  ]);

  assert.equal(catalog.models.length, 3);
  assert.equal(catalog.models[0]?.slug, "@cf/moonshotai/kimi-k2.7-code");
  assert.equal(catalog.models[0]?.visibility, "list");
  assert.equal(catalog.models[0]?.supports_parallel_tool_calls, true);
  assert.equal(catalog.models[0]?.supports_image_detail_original, true);
  assert.deepEqual(catalog.models[0]?.input_modalities, ["text", "image"]);
  assert.equal(catalog.models[0]?.context_window, 262144);
  assert.equal(catalog.models[0]?.default_reasoning_level, undefined);
  assert.equal(catalog.models[1]?.slug, "@cf/moonshotai/kimi-k2.5");
  assert.equal(catalog.models[2]?.slug, "@cf/openai/gpt-oss-120b");
});

test("createFallbackCodexModelCatalog includes wrapper models", () => {
  const catalog = createFallbackCodexModelCatalog();
  const slugs = catalog.models.map((model) => model.slug);

  assert.ok(slugs.includes("@cf/moonshotai/kimi-k2.7-code"));
  assert.ok(slugs.includes("@cf/zai-org/glm-5.2"));
});
