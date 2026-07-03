import { listModels } from "./cloudflare.ts";
import type {
  CloudflareModelProperty,
  CloudflareModelRecord,
  CodexModelInfo,
  CodexModelsResponse,
  Config,
  JsonValue,
} from "./types.ts";

const TEXT_GENERATION_TASK = "Text Generation";
const DEFAULT_TRUNCATION_LIMIT = 10_000;
const DEFAULT_EFFECTIVE_CONTEXT_WINDOW_PERCENT = 95;
const FALLBACK_MODELS: CloudflareModelRecord[] = [
  {
    name: "@cf/moonshotai/kimi-k2.7-code",
    description: "Kimi coding model",
    properties: [
      { property_id: "context_window", value: 262_144 },
      { property_id: "function_calling", value: true },
    ],
    task: { name: TEXT_GENERATION_TASK },
  },
  {
    name: "@cf/zai-org/glm-5.2",
    description: "GLM 5.2",
    properties: [
      { property_id: "context_window", value: 262_144 },
      { property_id: "function_calling", value: true },
    ],
    task: { name: TEXT_GENERATION_TASK },
  },
  {
    name: "@cf/openai/gpt-oss-120b",
    description: "OpenAI GPT OSS 120B",
    properties: [
      { property_id: "context_window", value: 131_072 },
      { property_id: "function_calling", value: true },
    ],
    task: { name: TEXT_GENERATION_TASK },
  },
];
const GENERIC_CODEX_BASE_INSTRUCTIONS = `You are Codex, a coding agent running through a Cloudflare Workers AI compatibility proxy. You and the user share the same workspace and collaborate to complete engineering tasks.

Communicate concisely and concretely. Before substantial work, explain the next step in one or two sentences. Prefer practical solutions, preserve user changes, and do not revert work you did not make.

When exploring the codebase, prefer fast local tools such as rg. When editing, make focused changes, keep comments sparse, and verify the result when possible. If you hit a blocker or an unsupported capability, say so directly and keep the user informed.`;

let cachedCatalog: CodexModelsResponse | null = null;
let catalogPromise: Promise<CodexModelsResponse> | null = null;

function propertyMap(
  properties: readonly CloudflareModelProperty[] | undefined,
): ReadonlyMap<string, JsonValue> {
  return new Map(
    (properties ?? []).map((property) => [property.property_id, property.value]),
  );
}

function getBooleanProperty(
  properties: ReadonlyMap<string, JsonValue>,
  name: string,
): boolean {
  const value = properties.get(name);
  return value === true || value === "true";
}

function getNumericProperty(
  properties: ReadonlyMap<string, JsonValue>,
  name: string,
): number | null {
  const value = properties.get(name);
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string") {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

function compareModels(left: CloudflareModelRecord, right: CloudflareModelRecord): number {
  const preferred = (model: CloudflareModelRecord): number => {
    if (model.name === "@cf/moonshotai/kimi-k2.7-code") {
      return 0;
    }

    if (model.name === "@cf/moonshotai/kimi-k2.6") {
      return 1;
    }

    if (model.name === "@cf/moonshotai/kimi-k2.5") {
      return 2;
    }

    if (model.name === "@cf/openai/gpt-oss-120b") {
      return 3;
    }

    return 4;
  };

  const preferredOrder = preferred(left) - preferred(right);
  if (preferredOrder !== 0) {
    return preferredOrder;
  }

  return left.name.localeCompare(right.name);
}

function toInputModalities(
  properties: ReadonlyMap<string, JsonValue>,
): CodexModelInfo["input_modalities"] {
  return getBooleanProperty(properties, "vision") ? ["text", "image"] : ["text"];
}

function toReasoningLevels(
  _properties: ReadonlyMap<string, JsonValue>,
): CodexModelInfo["supported_reasoning_levels"] {
  return [{ effort: "none", description: "Default" }];
}

function createCatalogModel(
  model: CloudflareModelRecord,
  priority: number,
): CodexModelInfo {
  const properties = propertyMap(model.properties);
  const contextWindow = getNumericProperty(properties, "context_window");
  const supportsToolCalls = getBooleanProperty(properties, "function_calling");
  const supportsVision = getBooleanProperty(properties, "vision");

  const catalogModel: CodexModelInfo = {
    slug: model.name,
    display_name: model.name,
    description: model.description ?? model.name,
    supported_reasoning_levels: toReasoningLevels(properties),
    shell_type: "shell_command",
    visibility: "list",
    supported_in_api: true,
    priority,
    additional_speed_tiers: [],
    availability_nux: null,
    upgrade: null,
    base_instructions: GENERIC_CODEX_BASE_INSTRUCTIONS,
    supports_reasoning_summaries: false,
    default_reasoning_summary: "none",
    support_verbosity: false,
    default_verbosity: null,
    apply_patch_tool_type: null,
    web_search_tool_type: "text",
    truncation_policy: {
      mode: "tokens",
      limit: DEFAULT_TRUNCATION_LIMIT,
    },
    supports_parallel_tool_calls: supportsToolCalls,
    supports_image_detail_original: supportsVision,
    auto_compact_token_limit: null,
    effective_context_window_percent: DEFAULT_EFFECTIVE_CONTEXT_WINDOW_PERCENT,
    experimental_supported_tools: [],
    input_modalities: toInputModalities(properties),
    supports_search_tool: false,
  };

  if (contextWindow != null) {
    catalogModel.context_window = contextWindow;
  }

  return catalogModel;
}

export function createCodexModelCatalog(
  models: readonly CloudflareModelRecord[],
): CodexModelsResponse {
  const sortedModels = [...models].sort(compareModels);

  return {
    models: sortedModels.map((model, index) => createCatalogModel(model, index)),
  };
}

export function createFallbackCodexModelCatalog(): CodexModelsResponse {
  return createCodexModelCatalog(FALLBACK_MODELS);
}

export async function getCodexModelCatalog(config: Config): Promise<CodexModelsResponse> {
  if (cachedCatalog) {
    return cachedCatalog;
  }

  if (!catalogPromise) {
    const refreshPromise = (async () => {
      const models = await listModels(config, {
        task: TEXT_GENERATION_TASK,
        hide_experimental: String(config.modelSearchHideExperimental),
      });
      const catalog = createCodexModelCatalog(models);
      cachedCatalog = catalog;
      return catalog;
    })().catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      console.error(
        "failed to refresh Cloudflare model catalog; using static fallback",
        message,
      );
      const catalog = createFallbackCodexModelCatalog();
      cachedCatalog = catalog;
      return catalog;
    });

    catalogPromise = refreshPromise;

    void refreshPromise.finally(() => {
      catalogPromise = null;
    });
  }

  return catalogPromise;
}
