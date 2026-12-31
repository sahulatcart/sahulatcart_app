import type { SupabaseClient } from '@supabase/supabase-js';
import { WEBSITE_MESSAGES_PER_MONTH } from '@app/shared';
import { notify } from '../lib/notify';
import { periodMonth } from '../lib/usage';

/**
 * The website bot's allowance: messages the bot answered this month, then the extra ones the shop bought.
 * The owner's own replies are not counted, nor is a message the owner answers.
 */
export interface WebsiteMessages { used: number; limit: number; extra: number }

export async function websiteMessages(db: SupabaseClient, merchantId: string): Promise<WebsiteMessages> {
  const [month, shop] = await Promise.all([
    db.from('message_usage').select('inbound_count').eq('merchant_id', merchantId).eq('phone_number_id', `web:${merchantId}`).eq('period_month', periodMonth()).maybeSingle(),
    db.from('merchants').select('website_messages_extra').eq('id', merchantId).maybeSingle(),
  ]);
  if (month.error || shop.error) throw new Error(`website messages not read: ${(month.error ?? shop.error)!.message}`);
  return { used: month.data?.inbound_count ?? 0, limit: WEBSITE_MESSAGES_PER_MONTH, extra: shop.data?.website_messages_extra ?? 0 };
}

const n = (x: number): string => x.toLocaleString('en-PK');

/** Count one message the bot is about to answer. False: none are left, and nothing was counted. */
export async function takeMessage(db: SupabaseClient, merchantId: string): Promise<boolean> {
  const limit = WEBSITE_MESSAGES_PER_MONTH;
  const { data, error } = await db.rpc('take_website_message', { p_merchant: merchantId, p_month: periodMonth(), p_limit: limit });
  if (error) throw new Error(`website message not counted: ${error.message}`);
  const { source, used, extra } = (data as { source: 'month' | 'extra' | 'none'; used: number; extra: number }[])[0]!;
  const after = 'When none are left, the bot hands website chats to you. You can buy more in Billing.';
  const more = 'Buy more in Billing and it answers new chats again; for the ones it gave you, press Hand back in the inbox.';
  const tell = (title: string, body: string) => notify(db, merchantId, { type: 'system', title, body, data: { action: 'website_usage' } });
  // Each number is reached once, so each is told once.
  if (source === 'month' && used === limit * 0.8) await tell('80% of website messages used', `${n(used)} of ${n(limit)} this month. ${after}`);
  if (source === 'month' && used === limit) {
    await tell('Website messages used up for this month', extra
      ? `The bot goes on with the ${n(extra)} extra messages you bought. ${after}`
      : `The bot now hands website chats to you until the 1st. ${more}`);
  }
  if (source === 'extra' && extra === 0) await tell('Extra website messages used up', `The bot now hands website chats to you until the 1st. ${more}`);
  return source !== 'none';
}
