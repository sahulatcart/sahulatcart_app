// Turning a provider's JSON answer into the app's types. Shared by every provider so that a
// model's odd answer (a string where a number belongs, an intent that does not exist) is handled
// the same way whichever API produced it.
import { BotIntent, type Lang } from '@app/shared';
import type { Classification, DeliveryDetails } from './types';

const LANGS = ['roman_urdu', 'english', 'urdu'];

/** An answer that is not JSON at all is "out of scope": the bot asks the customer to rephrase. */
export function toClassification(raw: string): Classification {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { intent: 'out_of_scope', productQuery: null, quantity: null, offerPaisa: null, offerScope: null, language: 'roman_urdu' };
  }
  const intent = (BotIntent as readonly string[]).includes(parsed.intent as string)
    ? (parsed.intent as BotIntent)
    : 'out_of_scope';
  const offerRupees = typeof parsed.offerRupees === 'number' ? parsed.offerRupees : null;
  return {
    intent,
    productQuery: typeof parsed.productQuery === 'string' ? parsed.productQuery : null,
    quantity: typeof parsed.quantity === 'number' ? Math.round(parsed.quantity) : null,
    offerPaisa: offerRupees != null && offerRupees > 0 ? Math.round(offerRupees) * 100 : null,
    offerScope: parsed.offerScope === 'total' || parsed.offerScope === 'per_unit' ? parsed.offerScope : null,
    language: (LANGS.includes(parsed.language as string) ? parsed.language : 'roman_urdu') as Lang,
  };
}

/** Unparseable → every field null, so the bot asks for the address again. */
export function toDelivery(raw: string): DeliveryDetails {
  try {
    const p = JSON.parse(raw) as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    return { name: str(p.name), address: str(p.address), area: str(p.area), city: str(p.city), phone: str(p.phone) };
  } catch {
    return { name: null, address: null, area: null, city: null, phone: null };
  }
}
