/**
 * Time limits for one AI call, shared by every provider. Before 2026-11-18 there were none:
 * `gemini-3.5-flash` (served as 3.6-flash) took 19-98 s per call, and two calls per reply kept a
 * buyer waiting 50 s+; newer flash models answered 503 "high demand" after 80-95 s, which the
 * retries would have repeated. Past the deadline the caller's "AI down" path runs: compose ships
 * the template, and a failed read of the buyer's message hands the chat over.
 */
export interface CallLimits {
  retries?: number;
  /** One HTTP attempt is abandoned after this long. */
  attemptMs?: number;
  /** The whole call, retries and waits included, gives up after this long. */
  deadlineMs?: number;
}
export const TEXT_LIMITS = { attemptMs: 10_000, deadlineMs: 15_000 };
/** A reply has a safe template to fall back on, so it waits less than the classifier. */
export const COMPOSE_LIMITS = { attemptMs: 8_000, deadlineMs: 8_000 };
/** Voice notes and photos upload media with the prompt and legitimately take longer. */
export const MEDIA_LIMITS = { attemptMs: 25_000, deadlineMs: 30_000 };
/** A call slower than this is logged, so the next slowdown shows up in the logs on its own. */
export const SLOW_CALL_MS = 5_000;
