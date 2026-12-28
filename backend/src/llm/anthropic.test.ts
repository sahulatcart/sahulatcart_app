import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { loadConfig } from '../config';
import { AnthropicClient, callClaude, claudeThinking } from './anthropic';
import { LlmUnavailableError } from './types';

const cfg = loadConfig();
type Init = { body: string; headers: Headers | Record<string, string>; signal?: AbortSignal };
type Body = {
  model: string;
  max_tokens: number;
  thinking?: { type: string };
  temperature?: number;
  inference_geo?: string;
  output_config?: { effort?: string; format?: { type: string; schema: Record<string, unknown> } };
  messages: { role: string; content: unknown }[];
};
let bodies: Body[];
let urls: string[];

/** A Messages API answer, as the real API sends it. */
const message = (text: string, over: Record<string, unknown> = {}) =>
  new Response(
    JSON.stringify({
      id: 'msg_test', type: 'message', role: 'assistant', model: cfg.ANTHROPIC_MODEL,
      content: [{ type: 'text', text }],
      stop_reason: 'end_turn', stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 5 },
      ...over,
    }),
    { status: 200, headers: { 'content-type': 'application/json' } }
  );
const apiError = (status: number, type: string, msg: string) =>
  new Response(JSON.stringify({ type: 'error', error: { type, message: msg } }), {
    status, headers: { 'content-type': 'application/json' },
  });
/** A request that never answers; it gives up only when aborted. */
const hang = (init: Init) =>
  new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal!.reason)));

/** Stub the global fetch, recording each request body. */
function stub(answer: (init: Init) => Response | Promise<Response>) {
  vi.stubGlobal('fetch', async (url: string | URL, init: Init) => {
    urls.push(String(url));
    bodies.push(JSON.parse(init.body));
    return answer(init);
  });
}

const voice = { transcribeAudio: vi.fn(async () => 'do shirt chahiye') };
const client = () => new AnthropicClient(voice);

beforeEach(() => {
  cfg.ANTHROPIC_API_KEY = 'test-anthropic-key';
  cfg.ANTHROPIC_MODEL = 'claude-haiku-5-5';
  bodies = [];
  urls = [];
  voice.transcribeAudio.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

describe('thinking settings per Claude model', () => {
  it('Haiku 5.5 takes disabled; Sonnet 5.5 refuses it and takes between_tools', () => {
    expect(claudeThinking('claude-haiku-5-5')).toEqual({ thinking: { type: 'disabled' } });
    expect(claudeThinking('claude-sonnet-5-5')).toEqual({ thinking: { type: 'between_tools' } });
  });

  it('models that always think get nothing sent (either setting is a 400 there)', () => {
    expect(claudeThinking('claude-opus-5-5')).toEqual({});
    expect(claudeThinking('claude-fable-5-2')).toEqual({});
  });

  it('a model that may think gets room for it on top of the answer cap', async () => {
    cfg.ANTHROPIC_MODEL = 'claude-opus-5-5';
    stub(() => message('salam'));
    await callClaude({ content: 'hi', maxTokens: 300 });
    expect(bodies[0]!.thinking).toBeUndefined();
    expect(bodies[0]!.max_tokens).toBeGreaterThan(300);
  });
});

describe('the request Claude gets', () => {
  const turn = { text: '2 shirts 3000 me de do', businessName: 'Test Shop', facts: 'Products:\n- T-Shirt', situation: 'A new chat. Nothing is in progress.' };
  const TURN_JSON = '{"reply":"","kind":"shopping","productQuery":"T-Shirt","quantity":2,"shop":"offer","offerRupees":3000,"offerScope":"total","delivery":{"name":null,"address":"House 5","area":"Gulberg","city":"Lahore","phone":null},"payment":null,"answer":null,"orderRequest":null,"needsHuman":false,"needsMerchant":false}';

  it('the turn read asks the configured model for JSON matching the schema, with thinking off and no temperature', async () => {
    stub(() => message(TURN_JSON));
    const read = await client().readTurn(turn);

    expect(read).toEqual({
      reply: '', kind: 'shopping', productQuery: 'T-Shirt', quantity: 2, shop: 'offer', offerPaisa: 300000, offerScope: 'total',
      delivery: { name: null, address: 'House 5', area: 'Gulberg', city: 'Lahore', phone: null },
      payment: null, answer: null, orderRequest: null, needsHuman: false, needsMerchant: false,
    });
    expect(urls[0]).toContain('/v1/messages');
    const b = bodies[0]!;
    expect(b.model).toBe('claude-haiku-5-5');
    expect(b.thinking).toEqual({ type: 'disabled' });
    expect(b.temperature).toBeUndefined(); // Haiku 5.5 answers 400 to a non-default temperature
    expect(b.output_config?.effort).toBe('low');
    expect(b.inference_geo).toBe('us'); // the privacy policy says this provider processes in the USA
    expect(b.output_config?.format?.type).toBe('json_schema');
    expect(JSON.stringify(b.messages)).toContain('2 shirts 3000 me de do');
    expect(JSON.stringify(b.messages)).toContain('A new chat. Nothing is in progress.');
  });

  it('a turn read that is not JSON is "AI down", never a made-up "nothing was said"', async () => {
    stub(() => message('Ji bilkul!'));
    await expect(client().readTurn(turn)).rejects.toBeInstanceOf(LlmUnavailableError);
  });

  it('every object in a schema is closed and lists all its fields (the API refuses it otherwise)', async () => {
    stub(() => message(TURN_JSON));
    await client().readTurn(turn);

    type Obj = { properties: Record<string, unknown>; required: string[]; additionalProperties: boolean };
    const schema = bodies[0]!.output_config!.format!.schema as Obj;
    for (const o of [schema, schema.properties.delivery as Obj]) { // the nested address object too
      expect(o.additionalProperties).toBe(false);
      expect([...o.required].sort()).toEqual(Object.keys(o.properties).sort());
    }
    expect(JSON.stringify(schema)).not.toContain('nullable'); // Gemini's spelling, not JSON Schema
  });

  it('compose sends the same prompt the Gemini client does and returns the text', async () => {
    stub(() => message('  Ji bilkul, T-Shirt Rs 1500 ki hai.  '));
    const text = await client().compose({ kind: 'quote', productName: 'T-Shirt', priceRupees: 1500 }, { businessName: 'Test Shop', language: 'roman_urdu' });
    expect(text).toBe('Ji bilkul, T-Shirt Rs 1500 ki hai.');
    expect(bodies[0]!.output_config?.format).toBeUndefined();
    expect(JSON.stringify(bodies[0]!.messages)).toContain('costs exactly Rs 1500');
  });

  it('a model that thinks first is read by block type, not position', async () => {
    stub(() => message('', { content: [{ type: 'thinking', thinking: '', signature: 'sig' }, { type: 'text', text: 'salam' }] }));
    expect(await callClaude({ content: 'hi', maxTokens: 100 })).toBe('salam');
  });
});

describe('a failure becomes "AI down", never a broken reply', () => {
  const down = (p: Promise<unknown>) => expect(p).rejects.toBeInstanceOf(LlmUnavailableError);

  it('no API key', async () => {
    cfg.ANTHROPIC_API_KEY = undefined;
    stub(() => message('salam'));
    await down(callClaude({ content: 'hi', maxTokens: 100 }));
    expect(bodies).toHaveLength(0);
  });

  it('a rejected key is not retried', async () => {
    stub(() => apiError(401, 'authentication_error', 'invalid x-api-key'));
    await down(callClaude({ content: 'hi', maxTokens: 100 }));
    expect(bodies).toHaveLength(1);
  });

  it('a declined request (stop_reason refusal)', async () => {
    stub(() => message('', { content: [], stop_reason: 'refusal', stop_details: { type: 'refusal', category: 'general_harms', explanation: null } }));
    await down(client().readTurn({ text: '…', businessName: 'Test Shop', facts: '', situation: '' }));
  });

  it('an answer cut off at max_tokens is dropped, not sent to the buyer half-written', async () => {
    stub(() => message('Ji bilkul, T-Shirt Rs 15', { stop_reason: 'max_tokens' }));
    await down(client().compose({ kind: 'quote', productName: 'T-Shirt', priceRupees: 1500 }, { businessName: 'Test Shop', language: 'roman_urdu' }));
  });

  it('an empty answer', async () => {
    stub(() => message('   '));
    await down(callClaude({ content: 'hi', maxTokens: 100 }));
  });

  it('an overloaded API is retried, and the answer returned', async () => {
    let n = 0;
    stub(() => (++n === 1 ? apiError(529, 'overloaded_error', 'Overloaded') : message('salam')));
    expect(await callClaude({ content: 'hi', maxTokens: 100 }, { attemptMs: 1000, deadlineMs: 5000 })).toBe('salam');
    expect(n).toBe(2);
  });

  it('a model that does not answer cannot hold a reply past the deadline', async () => {
    let attempts = 0;
    stub((init) => { attempts++; return hang(init); });
    const t0 = Date.now();
    await down(callClaude({ content: 'hi', maxTokens: 100 }, { attemptMs: 40, deadlineMs: 300 }));
    expect(Date.now() - t0).toBeLessThan(1500);
    expect(attempts).toBeGreaterThanOrEqual(1);
  });
});

describe('what Claude cannot do goes elsewhere', () => {
  it('a voice note goes to the voice client, and Claude is never called', async () => {
    stub(() => message('should not be called'));
    const t = await client().transcribeAudio(Buffer.from('ogg'), 'audio/ogg; codecs=opus');
    expect(t).toBe('do shirt chahiye');
    expect(voice.transcribeAudio).toHaveBeenCalledWith(expect.any(Buffer), 'audio/ogg; codecs=opus');
    expect(bodies).toHaveLength(0);
  });

  it('a product photo is sent as an image block', async () => {
    stub(() => message('Narm cotton ki neeli shirt.'));
    const d = await client().describeImage(Buffer.from('jpg'), 'image/jpeg', 'T-Shirt');
    expect(d).toBe('Narm cotton ki neeli shirt.');
    const content = bodies[0]!.messages[0]!.content as { type: string; source?: { media_type: string } }[];
    expect(content[0]).toMatchObject({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg' } });
  });

  it('an image type Claude refuses is skipped without a call; a failed call is null, not a throw', async () => {
    stub(() => apiError(400, 'invalid_request_error', 'bad image'));
    expect(await client().describeImage(Buffer.from('x'), 'image/heic', 'T-Shirt')).toBeNull();
    expect(bodies).toHaveLength(0);
    expect(await client().describeImage(Buffer.from('x'), 'image/png', 'T-Shirt')).toBeNull();
    expect(bodies).toHaveLength(1);
  });
});
