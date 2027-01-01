// Provider-agnostic LLM interface. Swap Gemini/Claude/other by changing LLM_PROVIDER.
// The LLM (a) reads one buyer message into fields and writes a reply to it (readTurn), and
// (b) phrases the lines that carry an engine price (compose). It NEVER decides a price and never
// places, changes or cancels an order (docs/spec/06, 00 principle #1; spec 05 section 2).
import type { Lang } from '@app/shared';

/** The ways a buyer may pay; the merchant switches COD on or off and adds bank accounts (P2 step 5). */
export type PaymentMethodKind = 'cod' | 'bank';

/**
 * A structured instruction for a line the code decided: a price from the engine, or a fixed step.
 * The model only phrases the six that carry a price or a greeting (Roman Urdu); the rest are
 * templates. Answers to questions are not here: the turn read writes those (TurnRead.reply).
 */
export type ReplySpec =
  | { kind: 'greeting'; greetingText?: string; hoursText?: string } // the merchant's own line (P2 step 6) + today's hours (FR-P2.5)
  | { kind: 'quote'; productName: string; priceRupees: number; quantity?: number; totalRupees?: number }
  | { kind: 'counter'; productName: string; priceRupees: number; final?: boolean; quantity?: number; totalRupees?: number }
  | { kind: 'accept'; productName: string; priceRupees: number; quantity?: number; totalRupees?: number }
  | { kind: 'hold'; productName: string; priceRupees: number; quantity?: number; totalRupees?: number }
  | { kind: 'not_found'; query: string }
  | { kind: 'choose_product'; options: string[] } // the mention matched several products — ask which
  | { kind: 'out_of_stock'; productName: string }
  | { kind: 'limited_stock'; productName: string; available: number } // asked for more than is in stock
  | { kind: 'bank_await' } // sent after bank details — ask for screenshot
  | { kind: 'payment_received' } // screenshot received, verifying
  | { kind: 'order_status'; orderNumber: string | null; status: string | null; claimPaid?: boolean; paymentClaimed?: boolean } // P8.3: the buyer's latest placed order, or none
  | { kind: 'clarify' }
  | { kind: 'handoff' }
  | { kind: 'upsell'; productName: string; priceRupees: number }; // post-order add-on suggestion

/**
 * Procedural replies that always use the fixed Roman-Urdu template (orchestrator `fallbackText`).
 * They say the same thing every time, so an LLM call adds cost and latency but nothing else.
 */
export const TEMPLATE_ONLY_KINDS = [
  'bank_await', 'payment_received', 'handoff',
  'clarify', 'not_found', 'choose_product', 'out_of_stock', 'limited_stock', 'order_status', 'upsell',
] as const;
/** The reply kinds that actually go to the LLM. */
export type ComposedSpec = Exclude<ReplySpec, { kind: (typeof TEMPLATE_ONLY_KINDS)[number] }>;
export const isTemplateOnly = (s: ReplySpec): s is Exclude<ReplySpec, ComposedSpec> =>
  (TEMPLATE_ONLY_KINDS as readonly string[]).includes(s.kind);

/** Merchant-selected bargaining personality — maps to concession presets + reply tone. */
export type BotStyle = 'narm' | 'standard' | 'sakht';

export interface ComposeContext {
  businessName: string;
  botName?: string;
  style?: BotStyle;
  language: Lang;
  history?: string[]; // P8.5: the last 12 lines of the chat, "Customer: …" / "Bot: …", for understanding only
  website?: boolean; // the chat is on the shop's website, not on WhatsApp
}

export interface DeliveryDetails {
  name: string | null;
  address: string | null;
  area: string | null;
  city: string | null;
  phone: string | null;
}

/**
 * What the buyer said in ONE message, read with the whole chat, the cart, the order and the shop's
 * facts in front of the model, plus the model's own reply. The fields are what the code may act
 * on; none of them places, changes or cancels anything by itself (orchestrator: every order
 * action waits for the buyer's yes to a read-back the code wrote).
 */
export interface TurnRead {
  /** The model's reply to the buyer: answers from the facts, a greeting, small talk. '' when the code's own lines are the whole answer. */
  reply: string;
  /** greeting / thanks: nothing else in the message. shopping: products, prices, buying, delivery, payment, the shop. order: an order already placed. */
  kind: 'greeting' | 'thanks' | 'shopping' | 'order' | 'other';
  productQuery: string | null; // the product named in this message, in the buyer's words
  quantity: number | null;
  /** price: asks a price or shows interest. offer: names a price or asks for less. order: wants to buy at the price on the table. */
  shop: 'price' | 'offer' | 'order' | 'photo' | null;
  offerPaisa: number | null;
  offerScope: 'per_unit' | 'total' | null;
  /** Delivery details given in this message; every field null when none was. */
  delivery: DeliveryDetails;
  /** A clear CHOICE of method for this order, never a question about one. */
  payment: PaymentMethodKind | null;
  /** The buyer's answer to the yes/no question the code is waiting on, else null. */
  answer: 'yes' | 'no' | null;
  /** About an order the buyer has: where is it, "I paid", cancel it, change it. */
  orderRequest: 'status' | 'paid' | 'cancel' | 'change' | null;
  /** Asks for a person, complains (not received, wrong item), is angry or abusive. */
  needsHuman: boolean;
  /** Asked something the facts do not answer: the merchant has to be told. */
  needsMerchant: boolean;
}

export interface TurnInput {
  /** The buyer's message. A photo, location pin or document arrives as a description in square brackets. */
  text: string;
  businessName: string;
  botName?: string;
  style?: BotStyle;
  /** Merchant-supplied text only: products, delivery areas, payment methods, hours, knowledgebase. */
  facts: string;
  /** The code's own account of the chat: product in focus, cart, what it is waiting for, the buyer's order. */
  situation: string;
  history?: string[];
  website?: boolean;
}

export class LlmUnavailableError extends Error {}

export interface LlmClient {
  compose(spec: ComposedSpec, ctx: ComposeContext): Promise<string>;
  /** Read one buyer message and write the reply. Throws LlmUnavailableError when the AI is down or its answer is unusable. */
  readTurn(input: TurnInput): Promise<TurnRead>;
  /** Transcribe a WhatsApp voice note to Roman Urdu text. Null when unintelligible/unavailable. */
  transcribeAudio(data: Buffer, mimeType: string): Promise<string | null>;
  /** Draft a short Roman-Urdu product description from a product photo. */
  describeImage(data: Buffer, mimeType: string, productName: string): Promise<string | null>;
}
