export class HttpError extends Error {
  readonly statusCode: number;
  readonly payload: unknown;

  constructor(message: string, statusCode = 500, payload: unknown = null) {
    super(message);
    this.name = "HttpError";
    this.statusCode = statusCode;
    this.payload = payload;
  }
}
