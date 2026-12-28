// Turning a provider's JSON answer into the app's types. Shared by every provider so that a
// model's odd answer (a string where a number belongs, a value that does not exist) is handled
// the same way whichever API produced it.
import { LlmUnavailableError, type TurnRead } from './types';

const oneOf = <T extends string>(v: unknown, allowed: readonly T[]): T | null => (allowed.includes(v as T) ? (v as T) : null);

/**
 * The turn read. There is no safe default for an answer that is not
 * JSON: a made-up "nothing happened" would have the bot ignore an address or a cancel. It is a
 * failure, and the caller hands the chat to a person. A field of the wrong type is read as "not
 * said" (null / false), which at worst makes the bot ask again.
 */
export function toTurnRead(raw: string): TurnRead {
  let p: Record<string, unknown>;
  try {
    p = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new LlmUnavailableError('turn read was not JSON');
  }
  if (!p || typeof p !== 'object') throw new LlmUnavailableError('turn read was not an object');
  const offerRupees = typeof p.offerRupees === 'number' ? p.offerRupees : null;
  const d = (p.delivery && typeof p.delivery === 'object' ? p.delivery : {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  return {
    reply: typeof p.reply === 'string' ? p.reply.trim() : '',
    kind: oneOf(p.kind, ['greeting', 'thanks', 'shopping', 'order', 'other'] as const) ?? 'other',
    productQuery: str(p.productQuery),
    quantity: typeof p.quantity === 'number' && p.quantity > 0 ? Math.round(p.quantity) : null,
    shop: oneOf(p.shop, ['price', 'offer', 'order', 'photo'] as const),
    offerPaisa: offerRupees != null && offerRupees > 0 ? Math.round(offerRupees) * 100 : null,
    offerScope: oneOf(p.offerScope, ['per_unit', 'total'] as const),
    delivery: { name: str(d.name), address: str(d.address), area: str(d.area), city: str(d.city), phone: str(d.phone) },
    payment: oneOf(p.payment, ['cod', 'bank'] as const),
    answer: oneOf(p.answer, ['yes', 'no'] as const),
    orderRequest: oneOf(p.orderRequest, ['status', 'paid', 'cancel', 'change'] as const),
    needsHuman: p.needsHuman === true,
    needsMerchant: p.needsMerchant === true,
  };
}
