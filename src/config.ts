import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { Config } from "./types.ts";

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 4319;
const DEFAULT_MODEL_SEARCH_TASK = "Text Generation";
const DEFAULT_MAX_MODEL_SEARCH_PAGES = 10;

function loadDotEnvFile(): void {
  const dotenvPath = join(process.cwd(), ".env");
  if (!existsSync(dotenvPath)) {
    return;
  }

  const lines = readFileSync(dotenvPath, "utf8").split(/\r?\n/u);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const separatorIndex = trimmed.indexOf("=");
    if (separatorIndex <= 0) {
      continue;
    }

    const key = trimmed.slice(0, separatorIndex).trim();
    const value = trimmed.slice(separatorIndex + 1).trim();

    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

function asBoolean(value: string | undefined, fallback = false): boolean {
  if (value == null || value === "") {
    return fallback;
  }

  return ["1", "true", "yes", "on"].includes(value.toLowerCase());
}

function asInteger(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function getRequiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
}

export function loadConfig(): Config {
  loadDotEnvFile();

  const accountId = getRequiredEnv("CLOUDFLARE_ACCOUNT_ID");
  const apiToken = getRequiredEnv("CLOUDFLARE_API_TOKEN");

  return {
    host: process.env.HOST || DEFAULT_HOST,
    port: asInteger(process.env.PORT, DEFAULT_PORT),
    cloudflareAccountId: accountId,
    cloudflareApiToken: apiToken,
    workersAiBaseUrl:
      process.env.CLOUDFLARE_WORKERS_AI_BASE_URL ||
      `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai`,
    modelSearchTask: process.env.MODEL_SEARCH_TASK || DEFAULT_MODEL_SEARCH_TASK,
    modelSearchHideExperimental: asBoolean(
      process.env.MODEL_SEARCH_HIDE_EXPERIMENTAL,
      false,
    ),
    maxModelSearchPages: asInteger(
      process.env.MAX_MODEL_SEARCH_PAGES,
      DEFAULT_MAX_MODEL_SEARCH_PAGES,
    ),
    validateModels: asBoolean(process.env.VALIDATE_MODELS, false),
  };
}
