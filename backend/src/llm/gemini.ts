import { BotIntent } from '@app/shared';
import { loadConfig } from '../config';
import { logger } from '../lib/logger';
import { type CallLimits, COMPOSE_LIMITS, MEDIA_LIMITS, SLOW_CALL_MS, TEXT_LIMITS } from './limits';
import { toClassification, toDelivery } from './parse';
import { classifyPrompt, deliveryPrompt, describeImagePrompt, replySpecToPrompt, TRANSCRIBE_PROMPT } from './prompts';
import {
  type ClassifyContext,
  type Classification,
  type ComposeContext,
  type ComposedSpec,
  type DeliveryDetails,
  type LlmClient,
  LlmUnavailableError,
} from './types';

const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

interface GeminiPart { text?: string }
interface GeminiResp {
  candidates?: { content?: { parts?: GeminiPart[] } }[];
  error?: { message?: string; code?: number };
}

export type { CallLimits } from './limits';

export async function callGemini(
  body: unknown,
  { retries = 4, attemptMs = TEXT_LIMITS.attemptMs, deadlineMs = TEXT_LIMITS.deadlineMs }: CallLimits = {}
): Promise<string> {
  const cfg = loadConfig();
  if (!cfg.GEMINI_API_KEY) throw new LlmUnavailableError('GEMINI_API_KEY not set');
  const url = `${BASE}/${cfg.GEMINI_MODEL}:generateContent?key=${cfg.GEMINI_API_KEY}`;
  const started = Date.now();
  const deadline = started + deadlineMs;
  /** Wait before the next attempt, unless that would run past the deadline. */
  const pause = async (ms: number) => {
    if (Date.now() + ms >= deadline) return false;
    await sleep(ms);
    return true;
  };

  let lastErr = '';
  for (let attempt = 0; attempt <= retries; attempt++) {
    const left = deadline - Date.now();
    if (left <= 0) break;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(Math.min(attemptMs, left)),
      });
      if (res.status === 429 || res.status >= 500) {
        lastErr = `HTTP ${res.status}`;
        // Honor Google's suggested RetryInfo delay on 429 (free-tier per-minute limits).
        let waitMs = 500 * (attempt + 1);
        if (res.status === 429) {
          const j = (await res.json().catch(() => null)) as { error?: { details?: { '@type'?: string; retryDelay?: string }[] } } | null;
          // A per-DAY quota (quotaId "…PerDay…") won't reset for hours: fail now instead of waiting ~100s.
          if (JSON.stringify(j?.error?.details ?? []).includes('PerDay')) throw new LlmUnavailableError('Gemini daily quota exhausted');
          const rd = j?.error?.details?.find((d) => (d['@type'] ?? '').includes('RetryInfo'))?.retryDelay;
          if (rd) waitMs = Math.min(parseFloat(rd) * 1000 + 500, 20000);
        }
        if (await pause(waitMs)) continue;
        break;
      }
      const json = (await res.json()) as GeminiResp;
      if (json.error) throw new LlmUnavailableError(json.error.message ?? 'gemini error');
      const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
      if (!text.trim()) {
        lastErr = 'empty completion';
        if (await pause(200 * (attempt + 1))) continue;
        break;
      }
      const ms = Date.now() - started;
      if (ms > SLOW_CALL_MS) logger.warn({ ms, model: cfg.GEMINI_MODEL, attempts: attempt + 1 }, 'slow gemini call');
      return text;
    } catch (e) {
      if (e instanceof LlmUnavailableError) throw e; // an API error (bad key, quota) won't fix itself on retry
      if (e instanceof Error && e.name === 'TimeoutError') lastErr = `no answer within ${Math.min(attemptMs, left)} ms`;
      else lastErr = e instanceof Error ? e.message : String(e);
      if (!(await pause(300 * (attempt + 1)))) break;
    }
  }
  logger.warn({ lastErr, ms: Date.now() - started, model: cfg.GEMINI_MODEL }, 'gemini unavailable after retries');
  throw new LlmUnavailableError(lastErr);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Turn "thinking" off for these short, latency-sensitive calls (else it burns tokens/truncates).
 * Gemini 2.x takes `thinkingBudget: 0`. Gemini 3 and later take `thinkingLevel`: 3.5-flash-lite
 * refuses `thinkingBudget: 0` outright (400 INVALID_ARGUMENT), so the setting depends on the model.
 */
export function thinkingFor(model: string): { thinkingBudget: number } | { thinkingLevel: 'minimal' } {
  return /^gemini-2\./.test(model) ? { thinkingBudget: 0 } : { thinkingLevel: 'minimal' };
}
const noThinking = () => ({ thinkingConfig: thinkingFor(loadConfig().GEMINI_MODEL) });

const DELIVERY_SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string', nullable: true },
    address: { type: 'string', nullable: true },
    area: { type: 'string', nullable: true },
    city: { type: 'string', nullable: true },
    phone: { type: 'string', nullable: true },
  },
};

const CLASSIFY_SCHEMA = {
  type: 'object',
  properties: {
    intent: { type: 'string', enum: [...BotIntent] },
    productQuery: { type: 'string', nullable: true },
    quantity: { type: 'integer', nullable: true },
    offerRupees: { type: 'number', nullable: true },
    offerScope: { type: 'string', enum: ['per_unit', 'total'], nullable: true },
    language: { type: 'string', enum: ['roman_urdu', 'english', 'urdu'] },
  },
  required: ['intent', 'language'],
};

export class GeminiClient implements LlmClient {
  async classify(text: string, ctx: ClassifyContext): Promise<Classification> {
    const raw = await callGemini({
      contents: [{ parts: [{ text: classifyPrompt(text, ctx) }] }],
      generationConfig: { temperature: 0, maxOutputTokens: 200, responseMimeType: 'application/json', responseSchema: CLASSIFY_SCHEMA, ...noThinking() },
    });
    return toClassification(raw);
  }

  /** Throws LlmUnavailableError when the AI is down, so the caller can hand off instead of re-asking forever. */
  async extractDelivery(text: string, history?: string[]): Promise<DeliveryDetails> {
    const raw = await callGemini({
      contents: [{ parts: [{ text: deliveryPrompt(text, history) }] }],
      generationConfig: { temperature: 0, maxOutputTokens: 200, responseMimeType: 'application/json', responseSchema: DELIVERY_SCHEMA, ...noThinking() },
    });
    return toDelivery(raw); // unparseable → every field null → ask again
  }

  async compose(spec: ComposedSpec, ctx: ComposeContext): Promise<string> {
    const prompt = replySpecToPrompt(spec, ctx);
    const raw = await callGemini({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.5, maxOutputTokens: 150, ...noThinking() },
    }, COMPOSE_LIMITS);
    return raw.trim();
  }

  async transcribeAudio(data: Buffer, mimeType: string): Promise<string | null> {
    // WhatsApp voice notes arrive as "audio/ogg; codecs=opus" — Gemini wants the bare mime.
    const mime = (mimeType.split(';')[0] ?? '').trim() || 'audio/ogg';
    try {
      const raw = await callGemini({
        contents: [{ parts: [
          { text: TRANSCRIBE_PROMPT },
          { inline_data: { mime_type: mime, data: data.toString('base64') } },
        ] }],
        generationConfig: { temperature: 0, maxOutputTokens: 300, ...noThinking() },
      }, MEDIA_LIMITS);
      const text = raw.trim();
      if (!text || /\[unintelligible\]/i.test(text)) return null;
      return text;
    } catch (e) {
      logger.warn({ err: e instanceof Error ? e.message : String(e) }, 'voice transcription failed');
      return null;
    }
  }

  async describeImage(data: Buffer, mimeType: string, productName: string): Promise<string | null> {
    const mime = (mimeType.split(';')[0] ?? '').trim() || 'image/jpeg';
    try {
      const raw = await callGemini({
        contents: [{ parts: [
          { text: describeImagePrompt(productName) },
          { inline_data: { mime_type: mime, data: data.toString('base64') } },
        ] }],
        generationConfig: { temperature: 0.4, maxOutputTokens: 200, ...noThinking() },
      }, MEDIA_LIMITS);
      return raw.trim() || null;
    } catch (e) {
      logger.warn({ err: e instanceof Error ? e.message : String(e) }, 'image description failed');
      return null;
    }
  }
}
