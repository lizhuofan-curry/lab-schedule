import { ModelResponseError } from "./assistant-model.ts";

type Outcome = ModelResponseError["reason"] | "ok" | "fallback" | "cancelled" | "error";
export type ModelAttempt = {
  startedAt: Date;
  model: string;
  purpose: "chat" | "selector";
  detail: boolean;
  outcome: Outcome;
  httpStatus: number | null;
  durationMs: number;
  totalTokens: number | null;
};

// Observe only actual fetches. A quota reservation or a local tool query is not a call.
export function callMetrics(
  model: string,
  purpose: ModelAttempt["purpose"],
  detail: boolean,
  transport: typeof fetch,
) {
  let startedAt: Date | null = null;
  let start = 0;
  let httpStatus: number | null = null;
  let totalTokens: number | null = null;
  let record: ModelAttempt | undefined;
  const request: typeof fetch = async (input, init) => {
    init?.signal?.throwIfAborted();
    startedAt = new Date();
    start = performance.now();
    const response = await transport(input, init);
    httpStatus = response.status || null;
    return response;
  };
  function finish(outcome: Outcome) {
    if (!startedAt || record) return;
    if (httpStatus === 429) outcome = "rate_limit";
    else if (httpStatus === 408 || httpStatus === 504) outcome = "timeout";
    else if (httpStatus && httpStatus >= 400) outcome = "unavailable";
    // Provider model identifiers only. Do not keep endpoint URLs or arbitrary strings.
    record = {
      startedAt, purpose, detail, outcome, httpStatus, totalTokens,
      durationMs: Math.max(0, Math.round(performance.now() - start)),
      model: /^[\w.:/-]{1,128}$/.test(model) && !model.includes("://") ? model : "unknown",
    };
  }
  return {
    request, finish,
    tokens(n: number) {
      if (Number.isInteger(n) && n >= 0 && n <= 2147483647) totalTokens = n;
    },
    fail(error: unknown, signal: AbortSignal, timeout = false) {
      finish(timeout || signal.reason?.name === "TimeoutError" || (error instanceof DOMException && error.name === "TimeoutError") ? "timeout" :
        signal.aborted ? "cancelled" : error instanceof ModelResponseError ? error.reason : "error");
    },
    read: () => record,
  };
}
