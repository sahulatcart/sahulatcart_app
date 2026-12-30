-- 0024_website_chat.sql — chats from the merchant's own website, next to the WhatsApp ones.
--
-- A website visitor is a customer whose wa_id is 'web:<hash of a key only their browser holds>'.
-- Their chat, messages and orders use the existing tables. Four things are new:
--   * conversations.channel, so each channel can be counted and shown on its own.
--   * the AI counter accepts 'web:<merchant id>' in place of a WhatsApp number, so website chats
--     have a daily AI limit too. They never add to outbound_count: no WhatsApp message is sent.
--   * website_sites: the addresses a shop's chat may answer on, each with its own name if wanted.
--   * products.sites: the websites a product is sold on, for a shop with a clothes site and a shoe site.
--
-- Additive, and every existing chat is 'whatsapp'. Apply BEFORE deploying the code that writes it.

alter table conversations
  add column channel text not null default 'whatsapp' check (channel in ('whatsapp', 'website')),
  add column site text;                              -- the website the chat came from, 'shop.pk'; kept when that website is removed
create index idx_conversations_website on conversations (merchant_id, last_message_at) where channel = 'website';

-- The address is the key, so one website belongs to one shop. last_seen_at: when a page there last
-- loaded the chat box, which is how the owner and the founders see that the line is really in place.
create table website_sites (
  host         text primary key,                     -- 'shop.pk', no www and no path
  merchant_id  uuid not null references merchants(id) on delete cascade,
  name         text,                                 -- shown to its visitors; null means the shop's own name
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz
);
create index idx_website_sites_merchant on website_sites (merchant_id);
alter table website_sites enable row level security;
grant select, insert, update, delete on website_sites to service_role;

-- Null: every website, also one added later. A list: only those; empty: none. WhatsApp sells every product.
alter table products add column sites text[];

-- The founders are told when a shop adds a website.
alter table platform_notifications drop constraint platform_notifications_kind_check;
alter table platform_notifications add constraint platform_notifications_kind_check
  check (kind in ('invoice_claimed','plan_requested','whatsapp_attention','job_failed','website_added'));

-- The same function as 0021 with one addition: the second lookup.
create or replace function bump_message_usage(p_phone text, p_month text, p_outbound int, p_inbound int, p_llm int)
returns table(merchant_id uuid, outbound_count int, inbound_count int, llm_calls int)
language plpgsql volatile as $$
#variable_conflict use_column
declare
  v_mid   uuid;
  v_today date := (now() at time zone 'Asia/Karachi')::date;
begin
  if p_phone like 'web:%' then
    select m.id into v_mid from merchants m where m.id = substr(p_phone, 5)::uuid;
  else
    select n.merchant_id into v_mid from whatsapp_numbers n where n.phone_number_id = p_phone;
  end if;
  if v_mid is null then return; end if;
  insert into message_usage as u (merchant_id, phone_number_id, period_month, outbound_count, inbound_count, llm_calls, llm_calls_day)
    values (v_mid, p_phone, p_month, p_outbound, p_inbound, p_llm, v_today)
  on conflict (merchant_id, phone_number_id, period_month) do update set
    outbound_count = u.outbound_count + excluded.outbound_count,
    inbound_count  = u.inbound_count + excluded.inbound_count,
    llm_calls      = case when u.llm_calls_day = v_today then u.llm_calls + excluded.llm_calls else excluded.llm_calls end,
    llm_calls_day  = v_today
  returning u.merchant_id, u.outbound_count, u.inbound_count, u.llm_calls
    into merchant_id, outbound_count, inbound_count, llm_calls;
  return next;
end $$;
revoke execute on function bump_message_usage(text, text, int, int, int) from public, anon, authenticated;
grant execute on function bump_message_usage(text, text, int, int, int) to service_role;
