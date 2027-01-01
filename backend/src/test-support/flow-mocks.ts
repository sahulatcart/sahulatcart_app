// The stand-ins every conversation test shares: the AI, the WhatsApp client and the media
// download. Kept apart from flow-harness.ts because a `vi.mock` factory imports this file while
// the module it mocks is still loading; this file must therefore import no application code.
//
// In a test file:
//   vi.mock('../llm', async (orig) => (await import('../test-support/flow-mocks')).llm(await orig<typeof import('../llm')>()));
//   vi.mock('../whatsapp/client', async () => (await import('../test-support/flow-mocks')).client());
//   vi.mock('../whatsapp/media', async () => (await import('../test-support/flow-mocks')).media());
import type { TurnInput, TurnRead } from '../llm/types';

export interface Sent { to: string; body: string; type?: string; buttons?: string[]; template?: string; params?: string[] }

/** What the model "read" in the next buyer message. A test scripts only the fields that matter. */
export type Script = Partial<Omit<TurnRead, 'delivery'>> & { delivery?: Partial<TurnRead['delivery']> };

export const h = {
  sent: [] as Sent[],
  next: {} as Script,
  aiDown: false,
  /** How many times the model was asked to read a message. */
  reads: 0,
  /** The last input the read saw: the message, the situation, the facts and the history. */
  input: null as TurnInput | null,
  /** Runs while the model is "thinking": what somebody else does meanwhile. */
  onRead: null as (() => void) | null,
  /** When set, the phrasing call "succeeds" with this text (the price-guard tests). */
  composeText: null as string | null,
  /** The media download fails (Meta is down, the id expired). */
  mediaDown: false,
  /** Storage refuses the file. */
  uploadDown: false,
  mediaType: 'image/png',
};

export function resetMocks(): void {
  Object.assign(h, { sent: [], next: {}, aiDown: false, reads: 0, input: null, onRead: null, composeText: null, mediaDown: false, uploadDown: false, mediaType: 'image/png' });
}

const NO_DELIVERY = { name: null, address: null, area: null, city: null, phone: null };
export const blankRead = (): TurnRead => ({
  reply: '', kind: 'other', productQuery: null, quantity: null, shop: null, offerPaisa: null, offerScope: null,
  delivery: { ...NO_DELIVERY }, payment: null, answer: null, orderRequest: null, needsHuman: false, needsMerchant: false,
});

type LlmModule = typeof import('../llm');

/** The AI: the read is whatever the test scripted; phrasing is off, so replies are the fixed templates. */
export function llm(real: LlmModule): LlmModule {
  const down = () => new real.LlmUnavailableError('quota');
  const client = {
    readTurn: async (input: TurnInput): Promise<TurnRead> => {
      h.reads++;
      h.input = input;
      h.onRead?.();
      if (h.aiDown) throw down();
      return { ...blankRead(), ...h.next, delivery: { ...NO_DELIVERY, ...(h.next.delivery ?? {}) } };
    },
    compose: async () => { if (h.composeText) return h.composeText; throw new real.LlmUnavailableError('phrasing off in tests'); },
    transcribeAudio: async () => null,
    describeImage: async () => null,
  };
  return { ...real, getLlmClient: () => client as unknown as ReturnType<LlmModule['getLlmClient']> };
}

export function client() {
  let n = 0;
  const record = (to: string, body: string, extra: Record<string, unknown> = {}) => { h.sent.push({ to, body, ...extra }); return { waMessageId: `wamid.${++n}` }; };
  return {
    sendText: async (_p: string, to: string, body: string) => record(to, body, { type: 'text' }),
    sendImage: async (_p: string, to: string, _link: string, caption = '') => record(to, caption, { type: 'image' }),
    sendDocument: async (_p: string, to: string, _link: string, file: string, caption?: string) => record(to, caption ?? file, { type: 'document' }),
    sendTemplate: async (_p: string, to: string, name: string, params: string[]) => record(to, params.join(' | '), { type: 'template', template: name, params }),
    sendButtons: async (_p: string, to: string, body: string, buttons: { id: string; title: string }[]) => record(to, body, { type: 'interactive', buttons: buttons.map((b) => b.id) }),
  };
}

export function media() {
  return {
    downloadWhatsAppMedia: async () => (h.mediaDown ? null : { buffer: Buffer.from('file'), mimeType: h.mediaType }),
    uploadScreenshot: async () => (h.uploadDown ? null : 'merchant/order/shot.png'),
  };
}
