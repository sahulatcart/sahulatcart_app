import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadConfig, portalOrigin } from '../config';
import { signedSlipUrl } from '../orchestrator/slip';
import type { SendResult } from '../whatsapp/client';

/**
 * Website chat. A visitor is an ordinary customer whose `wa_id` is `web:<hash>`; the WhatsApp client
 * hands every message for one to sendToWebsite() instead of Meta, so the bot itself hardly knows the
 * difference. Nothing is pushed: the chat box reads the chat from `messages`.
 *
 * The browser makes a random key and keeps it; it is the visitor's only proof of who they are. Only
 * its hash is stored, so a wa_id seen in the portal or a log cannot open the chat.
 */
export const visitorId = (key: string): string => `web:${crypto.createHash('sha256').update(key).digest('hex')}`;
export const isWebVisitor = (waId: string): boolean => waId.startsWith('web:');

export interface WebMessage {
  id: string;
  /** When it was written; the chat box sends the last one back to ask for what is newer. */
  at: string;
  from: 'shop' | 'visitor';
  text: string;
  /** The id the chat box gave its own message, so it can recognise it when it reads the chat back. */
  clientId?: string;
  image?: string;
  file?: { url: string; name: string };
  buttons?: { id: string; title: string }[];
}

/** What `messages.raw.web` keeps of a bot message that is more than its text. */
interface Kept { text: string; image?: string; slip?: { key: string; name: string }; buttons?: { id: string; title: string }[] }

/** The parts of a WhatsApp Cloud API message body that the bot uses. */
interface Payload {
  type?: string;
  text?: { body: string };
  image?: { link: string; caption?: string };
  document?: { link: string; filename: string; caption?: string };
  interactive?: { body: { text: string }; action: { buttons: { reply: { id: string; title: string } }[] } };
}

/** Takes the place of the call to Meta. The caller stores the message, with `raw`, as it does any other. */
export function sendToWebsite(payload: Payload): SendResult {
  const { text, image, document, interactive } = payload;
  const web: Kept | null = text ? { text: text.body }
    : image ? { text: image.caption ?? '', image: image.link }
    : document ? { text: document.caption ?? '', slip: { key: decodeURIComponent(new URL(document.link).pathname).split(`/${loadConfig().STORAGE_BUCKET_ORDER_SLIPS}/`)[1] ?? '', name: document.filename } }
    : interactive ? { text: interactive.body.text, buttons: interactive.action.buttons.map((b) => b.reply) }
    : null; // a paid WhatsApp template: there is nobody to charge and no 24-hour window here
  return web ? { waMessageId: `web.${crypto.randomUUID()}`, raw: { web } } : { waMessageId: null, errorCode: 'not_for_website' };
}

/** Some mobile networks never reach supabase.co (admin/lib/relay.ts), so its files go through the portal. */
function viaPortal(link: string): string {
  const u = new URL(link);
  return u.origin === new URL(loadConfig().SUPABASE_URL).origin ? `${portalOrigin()}/sb${u.pathname}${u.search}` : link;
}

const PAGE = 50;
interface Row { id: string; direction: string; body: string | null; raw: { web?: Kept } | null; wa_message_id: string | null; created_at: string }

/** The chat as the chat box shows it: the newest messages, oldest first. */
export async function readChat(db: SupabaseClient, conversationId: string, after?: string): Promise<WebMessage[]> {
  let q = db.from('messages').select('id, direction, body, raw, wa_message_id, created_at').eq('conversation_id', conversationId);
  if (after) q = q.gt('created_at', after);
  const { data, error } = await q.order('created_at', { ascending: false }).limit(PAGE);
  if (error) throw new Error(`website chat read failed: ${error.message}`);
  return Promise.all(((data ?? []) as Row[]).reverse().map(async (m): Promise<WebMessage> => {
    const base = { id: m.id, at: m.created_at };
    if (m.direction === 'inbound') return { ...base, from: 'visitor', text: m.body ?? '', clientId: m.wa_message_id?.split(':').at(-1) };
    // The owner's own replies have no `web` part, and neither has a message older than 30 days (lib/retention.ts).
    const web: Kept = m.raw?.web ?? { text: m.body ?? '' };
    // Made again each time the chat is read; it lasts half a day because a page can stay open that long.
    const slip = web.slip?.key ? await signedSlipUrl(db, web.slip.key, 12 * 3600) : null;
    return {
      ...base, from: 'shop', text: web.text,
      ...(web.image ? { image: viaPortal(web.image) } : {}),
      ...(slip ? { file: { url: viaPortal(slip), name: web.slip!.name } } : {}),
      ...(web.buttons ? { buttons: web.buttons } : {}),
    };
  }));
}
