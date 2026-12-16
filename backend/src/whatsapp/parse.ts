import type { MessageType } from '@app/shared';
import type {
  AccountEvent,
  NormalizedEcho,
  NormalizedMessage,
  NormalizedStatus,
  ParsedChange,
  RawContent,
  WebhookPayload,
} from './types';

const KNOWN_TYPES: MessageType[] = [
  'text',
  'image',
  'interactive',
  'document',
  'audio',
  'location',
  'video',
  'sticker',
  'reaction',
  'order',
];

/** Map a Meta message type to our message_type enum, preserving the raw type. */
export function normalizeType(rawType: string): MessageType {
  if (rawType === 'button') return 'interactive';
  if ((KNOWN_TYPES as string[]).includes(rawType)) return rawType as MessageType;
  return 'text'; // contacts/unknown/etc. fall back; rawType is preserved separately
}

/** Best-effort text extraction from a message (inbound, or the merchant's own from the Business app). */
export function extractText(msg: RawContent): string | null {
  switch (msg.type) {
    case 'text':
      return msg.text?.body ?? null;
    case 'interactive':
      return msg.interactive?.button_reply?.title ?? msg.interactive?.list_reply?.title ?? null;
    case 'button':
      return msg.button?.text ?? null;
    case 'image':
      return msg.image?.caption ?? null;
    case 'edit': {
      // A buyer edited a message (only numbers on the WhatsApp Business app get these): the new text.
      const m = (msg.edit as { message?: { text?: { body?: string }; image?: { caption?: string } } } | undefined)?.message;
      return m?.text?.body ?? m?.image?.caption ?? null;
    }
    default:
      return null;
  }
}

/**
 * Fields that are not account events. `smb_message_echoes` is read by `parseWebhook()`. The other
 * two carry the merchant's phone contacts and up to six months of old chats (Meta's "coexistence"
 * sync): we never ask Meta for them, and if they arrive anyway they are dropped here, unstored.
 */
const NOT_ACCOUNT_EVENTS = new Set(['messages', 'smb_message_echoes', 'smb_app_state_sync', 'history']);
const ECHO_FIELD = 'smb_message_echoes';

/**
 * Pure: the account-level changes, which carry no `metadata` and are keyed by `entry.id`, the WABA
 * id. `parseWebhook()` below only sees message and echo changes.
 */
export function parseAccountEvents(payload: WebhookPayload): AccountEvent[] {
  const out: AccountEvent[] = [];
  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (!change.field || NOT_ACCOUNT_EVENTS.has(change.field) || !entry.id || !change.value) continue;
      out.push({ field: change.field, wabaId: entry.id, entryTime: entry.time ?? null, value: change.value as unknown as Record<string, unknown> });
    }
  }
  return out;
}

/** Pure: turn a raw webhook payload into normalized per-change messages, statuses and echoes. */
export function parseWebhook(payload: WebhookPayload): ParsedChange[] {
  const out: ParsedChange[] = [];
  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value;
      const phoneNumberId = value?.metadata?.phone_number_id;
      if (!phoneNumberId) continue;

      const profileName = value?.contacts?.[0]?.profile?.name ?? null;

      const messages: NormalizedMessage[] = (value?.messages ?? []).map((m) => ({
        waMessageId: m.id,
        from: m.from,
        type: normalizeType(m.type),
        rawType: m.type,
        text: extractText(m),
        profileName,
        raw: m,
      }));

      const statuses: NormalizedStatus[] = (value?.statuses ?? [])
        .filter((s) => ['sent', 'delivered', 'read', 'failed'].includes(s.status))
        .map((s) => ({ waMessageId: s.id, status: s.status as NormalizedStatus['status'] }));

      // Only the echo field: a `history` payload can carry `message_echoes` too, and that is old chat.
      const echoes: NormalizedEcho[] = (change.field === ECHO_FIELD ? value?.message_echoes ?? [] : [])
        .flatMap((e) => (e.to ? [{ waMessageId: e.id, to: e.to, type: normalizeType(e.type), rawType: e.type, text: extractText(e), raw: e }] : []));

      out.push({ phoneNumberId, messages, statuses, echoes });
    }
  }
  return out;
}
