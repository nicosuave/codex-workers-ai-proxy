import type { ChatContentPart } from "../types.ts";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function buildContentParts(content: unknown): ChatContentPart[] {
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

function flattenContent(content: unknown): string {
  const parts = buildContentParts(content);
  return parts
    .filter((part): part is Extract<ChatContentPart, { type: "text" }> => part.type === "text")
    .map((part) => part.text)
    .join("\n");
}

export function buildUserContent(content: unknown): ChatContentPart[] | string {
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

export function flattenAssistantContent(content: unknown): string {
  return flattenContent(content);
}

export function normalizeToolOutput(output: unknown): string {
  if (output == null) {
    return "";
  }

  return typeof output === "string" ? output : JSON.stringify(output);
}

export function splitText(value: string, chunkSize = 120): string[] {
  if (!value) {
    return [];
  }

  const chunks: string[] = [];
  for (let index = 0; index < value.length; index += chunkSize) {
    chunks.push(value.slice(index, index + chunkSize));
  }

  return chunks;
}
