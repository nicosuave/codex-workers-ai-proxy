export type JsonPrimitive = boolean | number | string | null;

export interface JsonObject {
  [key: string]: JsonValue;
}

export type JsonValue = JsonObject | JsonPrimitive | JsonValue[];

export interface Config {
  host: string;
  port: number;
  cloudflareAccountId: string;
  cloudflareApiToken: string;
  workersAiBaseUrl: string;
  modelSearchTask: string;
  modelSearchHideExperimental: boolean;
  maxModelSearchPages: number;
  validateModels: boolean;
}

export interface ErrorPayload {
  error?: {
    message?: string;
  };
  errors?: Array<{
    message?: string;
  }>;
  raw?: string;
  [key: string]: unknown;
}

export interface CloudflareFetchOptions {
  method?: "GET" | "POST";
  body?: unknown;
  headers?: Record<string, string>;
  query?: Record<string, boolean | number | string | null | undefined>;
}

export interface CloudflareModelProperty {
  property_id: string;
  value: JsonValue;
}

export interface CloudflareModelRecord {
  name: string;
  description?: string;
  created_at?: string;
  source?: string;
  properties?: CloudflareModelProperty[];
  task?: {
    name?: string;
  };
}

export interface CloudflareModelSearchResponse extends ErrorPayload {
  result?: CloudflareModelRecord[];
  result_info?: {
    total_count?: number;
    per_page?: number;
  };
}

export interface ChatToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

export interface ChatContentTextPart {
  type: "text";
  text: string;
}

export interface ChatContentImagePart {
  type: "image_url";
  image_url: {
    url: string;
  };
}

export type ChatContentPart = ChatContentImagePart | ChatContentTextPart;

export interface SystemOrUserMessage {
  role: "system" | "user";
  content: ChatContentPart[] | string;
}

export interface AssistantMessage {
  role: "assistant";
  content: string;
  tool_calls?: ChatToolCall[];
  reasoning?: unknown;
  reasoning_content?: string | null;
}

export interface ToolMessage {
  role: "tool";
  tool_call_id: string;
  content: string;
}

export type ChatMessage = AssistantMessage | SystemOrUserMessage | ToolMessage;

export interface ChatCompletionTool {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: JsonObject;
  };
}

export interface ChatCompletionRequest {
  model: string;
  messages: ChatMessage[];
  stream: boolean;
  stream_options?: {
    include_usage?: boolean;
    [key: string]: unknown;
  };
  tools?: ChatCompletionTool[];
  tool_choice?:
    | "auto"
    | "none"
    | "required"
    | {
        type: "function";
        function: {
          name: string;
        };
      };
  max_completion_tokens?: number;
  temperature?: number;
  top_p?: number;
  frequency_penalty?: number;
  presence_penalty?: number;
  stop?: string | string[];
  chat_template_kwargs?: {
    enable_thinking?: boolean;
    clear_thinking?: boolean;
    thinking?: unknown;
    [key: string]: unknown;
  };
}

export interface ChatCompletionUsage {
  prompt_tokens?: number;
  input_tokens?: number;
  completion_tokens?: number;
  output_tokens?: number;
  total_tokens?: number;
  prompt_tokens_details?: {
    cached_tokens?: number;
  };
}

export interface ChatCompletionMessage {
  content?: string | null;
  tool_calls?: ChatToolCall[];
  reasoning?: unknown;
  reasoning_content?: string | null;
}

export interface ChatCompletionChoice {
  message?: ChatCompletionMessage;
}

export interface ChatCompletionResponse {
  choices?: ChatCompletionChoice[];
  usage?: ChatCompletionUsage;
  [key: string]: unknown;
}

export interface InputTextPart {
  type: "input_text";
  text?: string;
}

export interface ImageUrlPart {
  type?: string;
  image_url?: {
    url?: string;
  };
}

export interface NestedContentPart {
  type?: string;
  text?: string;
  input_text?: string;
  content?: unknown;
}

export interface ResponseMessageInput {
  type: "message";
  role?: "assistant" | "system" | "user";
  content?: unknown;
}

export interface LegacyRoleInput {
  role: "assistant" | "system" | "user";
  content?: unknown;
  input?: unknown;
  text?: unknown;
}

export interface FunctionCallOutputInput {
  type: "function_call_output";
  call_id: string;
  name?: string;
  output?: unknown;
}

export interface InputTextItem {
  type: "input_text";
  text?: string;
}

export type ResponseInputItem =
  | FunctionCallOutputInput
  | InputTextItem
  | LegacyRoleInput
  | ResponseMessageInput
  | Record<string, unknown>;

export type ResponseInput = ResponseInputItem | readonly ResponseInputItem[] | string;

export interface FunctionToolDefinition {
  type: "function";
  name: string;
  description?: string;
  parameters?: JsonObject;
}

export interface WrappedFunctionToolDefinition {
  type: "function";
  function: FunctionToolDefinition;
}

export interface WebSearchToolDefinition {
  type: "web_search";
  external_web_access?: boolean;
}

export type ResponseTool =
  | FunctionToolDefinition
  | WebSearchToolDefinition
  | WrappedFunctionToolDefinition
  | Record<string, unknown>;

export interface ResponseRequestBody {
  model: string;
  instructions?: string;
  input?: ResponseInput;
  stream?: boolean;
  tools?: readonly ResponseTool[];
  tool_choice?:
    | "auto"
    | "none"
    | "required"
    | {
        type?: string;
        name?: string;
        function?: {
          name?: string;
        };
      };
  max_output_tokens?: number;
  max_completion_tokens?: number;
  temperature?: number;
  top_p?: number;
  frequency_penalty?: number;
  presence_penalty?: number;
  stop?: string | string[];
  parallel_tool_calls?: boolean;
  chat_template_kwargs?: {
    enable_thinking?: boolean;
    clear_thinking?: boolean;
    thinking?: unknown;
    [key: string]: unknown;
  };
  previous_response_id?: string;
  store?: boolean;
  reasoning?: {
    effort?: string | null;
  } | null;
  prompt_cache_key?: string;
  [key: string]: unknown;
}

export interface ResponseTextPart {
  type: "output_text";
  text: string;
  annotations: Array<Record<string, unknown>>;
}

export interface ResponseMessageOutputItem {
  id: string;
  type: "message";
  role: "assistant";
  status: "completed";
  content: ResponseTextPart[];
}

export interface ResponseFunctionCallOutputItem {
  id: string;
  type: "function_call";
  call_id: string;
  name: string;
  arguments: string;
  status: "ready";
}

export type ResponseOutputItem =
  | ResponseFunctionCallOutputItem
  | ResponseMessageOutputItem;

export interface ResponseUsage {
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  input_tokens_details?: {
    cached_tokens: number;
  };
}

export interface ResponseEnvelope {
  id: string;
  object: "response";
  created_at: number;
  status: "completed";
  error: null;
  incomplete_details: null;
  instructions: string | null;
  model: string;
  output: ResponseOutputItem[];
  output_text: string | null;
  parallel_tool_calls: boolean;
  previous_response_id: string | null;
  reasoning:
    | {
        effort: string | null;
        summary: [];
      }
    | null;
  store: boolean;
  temperature: number | null;
  tool_choice: NonNullable<ResponseRequestBody["tool_choice"]> | "auto";
  tools: ResponseTool[];
  top_p: number | null;
  usage: ResponseUsage;
}

export interface ModelRecord {
  id: string;
  object: "model";
  created: number;
  owned_by: "cloudflare";
  description?: string;
  task?: string;
  source?: string;
  properties?: JsonValue | CloudflareModelProperty[];
}

export interface ModelListEnvelope {
  object: "list";
  data: ModelRecord[];
}

export type CodexReasoningEffort =
  | "none"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh";

export interface CodexReasoningEffortPreset {
  effort: CodexReasoningEffort;
  description: string;
}

export type CodexShellType =
  | "default"
  | "local"
  | "unified_exec"
  | "disabled"
  | "shell_command";

export type CodexVisibility = "list" | "hide" | "none";

export type CodexReasoningSummary = "auto" | "concise" | "detailed" | "none";

export type CodexVerbosity = "low" | "medium" | "high";

export type CodexApplyPatchToolType = "freeform" | "function";

export type CodexWebSearchToolType = "text" | "text_and_image";

export type CodexTruncationMode = "bytes" | "tokens";

export interface CodexTruncationPolicyConfig {
  mode: CodexTruncationMode;
  limit: number;
}

export type CodexInputModality = "text" | "image";

export interface CodexModelInfo {
  slug: string;
  display_name: string;
  description: string;
  supported_reasoning_levels: CodexReasoningEffortPreset[];
  shell_type: CodexShellType;
  visibility: CodexVisibility;
  supported_in_api: boolean;
  priority: number;
  additional_speed_tiers: string[];
  availability_nux: null;
  upgrade: null;
  base_instructions: string;
  supports_reasoning_summaries: boolean;
  default_reasoning_summary: CodexReasoningSummary;
  support_verbosity: boolean;
  default_verbosity: CodexVerbosity | null;
  apply_patch_tool_type: CodexApplyPatchToolType | null;
  web_search_tool_type: CodexWebSearchToolType;
  truncation_policy: CodexTruncationPolicyConfig;
  supports_parallel_tool_calls: boolean;
  supports_image_detail_original: boolean;
  auto_compact_token_limit: null;
  effective_context_window_percent: number;
  experimental_supported_tools: string[];
  input_modalities: CodexInputModality[];
  supports_search_tool: boolean;
  default_reasoning_level?: CodexReasoningEffort;
  context_window?: number;
}

export interface CodexModelsResponse {
  models: CodexModelInfo[];
}
