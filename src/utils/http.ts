import { HttpError } from "../http-error.ts";

export function buildQueryString(
  query: Record<string, boolean | number | string | null | undefined> = {},
): string {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(query)) {
    if (value == null || value === "") {
      continue;
    }

    params.set(key, String(value));
  }

  const serialized = params.toString();
  return serialized ? `?${serialized}` : "";
}

export async function readJsonBody<TBody>(
  req: AsyncIterable<Uint8Array>,
): Promise<TBody> {
  const chunks: Uint8Array[] = [];

  for await (const chunk of req) {
    chunks.push(chunk);
  }

  const body = Buffer.concat(chunks).toString("utf8");
  return body ? (JSON.parse(body) as TBody) : ({} as TBody);
}

export function sendJson(
  res: { writeHead: (status: number, headers: Record<string, string>) => void; end: (data: string) => void },
  statusCode: number,
  payload: unknown,
): void {
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
  });
  res.end(JSON.stringify(payload));
}

export function sendError(
  res: { writeHead: (status: number, headers: Record<string, string>) => void; end: (data: string) => void },
  error: unknown,
): void {
  if (error instanceof HttpError) {
    sendJson(res, error.statusCode, {
      error: {
        message: error.message,
        details: error.payload,
      },
    });
    return;
  }

  const message =
    error instanceof Error ? error.message : "Unexpected proxy failure";
  sendJson(res, 500, {
    error: {
      message,
      details: null,
    },
  });
}
