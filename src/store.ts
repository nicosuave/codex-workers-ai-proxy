export class MemoryStore<THistory, TResponse> {
  readonly histories = new Map<string, THistory>();
  readonly responses = new Map<string, TResponse>();

  getHistory(responseId: string): THistory | null {
    const value = this.histories.get(responseId);
    return value ? structuredClone(value) : null;
  }

  setHistory(responseId: string, messages: THistory): void {
    this.histories.set(responseId, structuredClone(messages));
  }

  getResponse(responseId: string): TResponse | null {
    const value = this.responses.get(responseId);
    return value ? structuredClone(value) : null;
  }

  setResponse(responseId: string, response: TResponse): void {
    this.responses.set(responseId, structuredClone(response));
  }
}
