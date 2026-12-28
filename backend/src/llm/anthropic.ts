import Anthropic from '@anthropic-ai/sdk';
import { loadConfig } from '../config';
import { logger } from '../lib/logger';
import { type CallLimits, COMPOSE_LIMITS, MEDIA_LIMITS, SLOW_CALL_MS, TEXT_LIMITS } from './limits';
import { toTurnRead } from './parse';
import { describeImagePrompt, replySpecToPrompt, turnPrompt } from './prompts';
import {
  type ComposeContext,
  type ComposedSpec,
  type LlmClient,
  LlmUnavailableError,
  type TurnInput,
  type TurnRead,
} from './types';

/**
 * Claude (Anthropic API) for everything that is text or an image: reading each message (with the
 * address in it), phrasing replies, product photo descriptions. Claude takes no audio, so voice notes go to the client passed in
 * (Gemini; see llm/index.ts).
 *
 * The same rule as the Gemini client: any failure becomes LlmUnavailableError, which is the
 * orchestrator's "AI down" path (a failed read hands the chat over, compose ships the template).
 */

let cached: { key: string; client: Anthropic } | undefined;
function sdk(): Anthropic {
  const key = loadConfig().ANTHROPIC_API_KEY;
  if (!key) throw new LlmUnavailableError('ANTHROPIC_API_KEY not set');
  if (cached?.key !== key) {
    // `fetch` is looked up per call, not captured here, so tests can stub the global.
    cached = { key, client: new Anthropic({ apiKey: key, fetch: (url, init) => fetch(url, init) }) };
  }
  return cached.client;
}

/**
 * Turn thinking off for these short, latency-sensitive calls. The setting depends on the model,
 * and the wrong one is a 400 on every call (the same trap as Gemini's `thinkingFor`):
 * Haiku 5.5 takes `disabled`; Sonnet 5.5 refuses `disabled` and takes `between_tools`;
 * Opus 5.5 and Fable always think and refuse both, so nothing is sent and `effort: low` is the
 * only control. A model not listed gets nothing sent, which every current model accepts.
 */
export function claudeThinking(model: string): { thinking?: Anthropic.ThinkingConfigParam } {
  if (/^claude-haiku-5-5/.test(model)) return { thinking: { type: 'disabled' } };
  if (/^claude-sonnet-5-5/.test(model)) return { thinking: { type: 'between_tools' } };
  return {};
}
/** When the model may think, thinking counts toward max_tokens: leave it room. */
const THINKING_HEADROOM = 2_000;

export interface ClaudeRequest {
  content: string | Anthropic.ContentBlockParam[];
  /** The cap on the visible answer. An answer that hits it is treated as a failure, not sent cut off. */
  maxTokens: number;
  /** A JSON schema makes the answer JSON that matches it (structured outputs). */
  schema?: Record<string, unknown>;
}

export async function callClaude(
  req: ClaudeRequest,
  { retries = 2, attemptMs = TEXT_LIMITS.attemptMs, deadlineMs = TEXT_LIMITS.deadlineMs }: CallLimits = {}
): Promise<string> {
  const model = loadConfig().ANTHROPIC_MODEL;
  const started = Date.now();
  const fail = (reason: string, level: 'warn' | 'error' = 'warn'): never => {
    logger[level]({ reason, ms: Date.now() - started, model }, 'claude unavailable');
    throw new LlmUnavailableError(reason);
  };

  const thinking = claudeThinking(model);
  let res: Anthropic.Message;
  try {
    res = await sdk().messages.create(
      {
        model,
        max_tokens: req.maxTokens + (thinking.thinking?.type === 'disabled' ? 0 : THINKING_HEADROOM),
        ...thinking,
        // The privacy policy's sub-processor table says "USA" for this provider. The API routes
        // globally by default; this pins inference to the US (1.1x the token price).
        inference_geo: 'us',
        output_config: {
          effort: 'low',
          ...(req.schema ? { format: { type: 'json_schema' as const, schema: req.schema } } : {}),
        },
        messages: [{ role: 'user', content: req.content }],
      },
      // `timeout` is per attempt and the SDK retries 429, 5xx and timeouts itself, honouring
      // retry-after; the signal is the deadline for the whole call, waits included.
      { timeout: attemptMs, maxRetries: retries, signal: AbortSignal.timeout(deadlineMs) }
    );
  } catch (e) {
    if (e instanceof LlmUnavailableError) throw e;
    // A rejected key or a workspace without access will not fix itself: log it as an error.
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
      return fail(`claude refused the API key (HTTP ${e.status})`, 'error');
    }
    if (e instanceof Anthropic.RateLimitError) return fail('claude rate limit (HTTP 429)');
    if (e instanceof Anthropic.APIUserAbortError) return fail(`no answer within ${deadlineMs} ms`);
    if (e instanceof Anthropic.APIConnectionTimeoutError) return fail(`no answer within ${attemptMs} ms`);
    if (e instanceof Anthropic.APIConnectionError) return fail(`claude connection error: ${e.message}`);
    // 400 (bad request, or no credit left), 404 (unknown model), 5xx after the retries.
    if (e instanceof Anthropic.APIError) return fail(`claude HTTP ${e.status ?? '?'}: ${e.message}`, e.status && e.status < 500 ? 'error' : 'warn');
    return fail(e instanceof Error ? e.message : String(e));
  }

  // A safety classifier may decline (HTTP 200, stop_reason "refusal"); Haiku has no server-side
  // fallback. The chat goes to the merchant, like any other AI failure.
  if (res.stop_reason === 'refusal') return fail(`claude declined (${res.stop_details?.category ?? 'no category'})`);
  if (res.stop_reason === 'max_tokens') return fail('claude answer cut off at max_tokens');
  // Read blocks by type: a model that thinks answers with thinking blocks before the text.
  const text = res.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  if (!text.trim()) return fail('empty completion');

  const ms = Date.now() - started;
  if (ms > SLOW_CALL_MS) logger.warn({ ms, model }, 'slow claude call');
  return text;
}

// Structured outputs: every object needs additionalProperties false, and a nullable field is an
// anyOf with null (Gemini's `nullable: true` is not JSON Schema and is refused).
const orNull = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: 'null' }] });

const DELIVERY_SCHEMA = {
  type: 'object',
  properties: {
    name: orNull({ type: 'string' }),
    address: orNull({ type: 'string' }),
    area: orNull({ type: 'string' }),
    city: orNull({ type: 'string' }),
    phone: orNull({ type: 'string' }),
  },
  required: ['name', 'address', 'area', 'city', 'phone'],
  additionalProperties: false,
};

/** The turn read: every field required, so the model cannot skip one it finds awkward. */
const TURN_SCHEMA = {
  type: 'object',
  properties: {
    reply: { type: 'string' },
    kind: { type: 'string', enum: ['greeting', 'thanks', 'shopping', 'order', 'other'] },
    productQuery: orNull({ type: 'string' }),
    quantity: orNull({ type: 'integer' }),
    shop: orNull({ type: 'string', enum: ['price', 'offer', 'order', 'photo'] }),
    offerRupees: orNull({ type: 'number' }),
    offerScope: orNull({ type: 'string', enum: ['per_unit', 'total'] }),
    delivery: DELIVERY_SCHEMA,
    payment: orNull({ type: 'string', enum: ['cod', 'bank'] }),
    answer: orNull({ type: 'string', enum: ['yes', 'no'] }),
    orderRequest: orNull({ type: 'string', enum: ['status', 'paid', 'cancel', 'change'] }),
    needsHuman: { type: 'boolean' },
    needsMerchant: { type: 'boolean' },
  },
  required: ['reply', 'kind', 'productQuery', 'quantity', 'shop', 'offerRupees', 'offerScope', 'delivery', 'payment', 'answer', 'orderRequest', 'needsHuman', 'needsMerchant'],
  additionalProperties: false,
};

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;
type ImageType = (typeof IMAGE_TYPES)[number];

export class AnthropicClient implements LlmClient {
  /** `voice` transcribes voice notes; Claude's API accepts text and images only. */
  constructor(private readonly voice: Pick<LlmClient, 'transcribeAudio'>) {}

  /** A reply of two short sentences plus the fields is about 250 tokens; 800 leaves room, and an answer cut off there is a failure. */
  async readTurn(input: TurnInput): Promise<TurnRead> {
    const raw = await callClaude({ content: turnPrompt(input), maxTokens: 800, schema: TURN_SCHEMA });
    return toTurnRead(raw);
  }

  async compose(spec: ComposedSpec, ctx: ComposeContext): Promise<string> {
    // The prompt asks for 1-2 short sentences; 300 tokens is several times that. A reply that
    // runs into the cap is dropped for the template instead of reaching the buyer cut off.
    const raw = await callClaude({ content: replySpecToPrompt(spec, ctx), maxTokens: 300 }, COMPOSE_LIMITS);
    return raw.trim();
  }

  transcribeAudio(data: Buffer, mimeType: string): Promise<string | null> {
    return this.voice.transcribeAudio(data, mimeType);
  }

  async describeImage(data: Buffer, mimeType: string, productName: string): Promise<string | null> {
    const mime = ((mimeType.split(';')[0] ?? '').trim() || 'image/jpeg') as ImageType;
    if (!IMAGE_TYPES.includes(mime)) {
      logger.warn({ mime }, 'image description skipped: not a type claude accepts');
      return null;
    }
    try {
      const raw = await callClaude({
        content: [
          { type: 'image', source: { type: 'base64', media_type: mime, data: data.toString('base64') } },
          { type: 'text', text: describeImagePrompt(productName) },
        ],
        maxTokens: 400,
      }, MEDIA_LIMITS);
      return raw.trim() || null;
    } catch (e) {
      logger.warn({ err: e instanceof Error ? e.message : String(e) }, 'image description failed');
      return null;
    }
  }
}
