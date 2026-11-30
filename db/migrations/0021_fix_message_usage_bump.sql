-- 0021_fix_message_usage_bump.sql — the message meter never counted anything (bug in 0011).
--
-- bump_message_usage() failed on every call with
--   ERROR: column reference "merchant_id" is ambiguous
--   DETAIL: It could refer to either a PL/pgSQL variable or a table column.
-- `returns table(merchant_id …, outbound_count …)` makes each output column a PL/pgSQL variable, and
-- the column list of `on conflict (merchant_id, phone_number_id, period_month)` is parsed as column
-- references, so Postgres could not choose. The backend logged a warning and carried on (a meter
-- failure must not fail a send), so `message_usage` stayed empty: no "N of 1,000 free" count, no
-- 80%/100% notices, no hand-over after the free quota and no daily AI cap.
--
-- The fix is the one directive below: where a name could be either, it is the column. Every other
-- reference in the body was already qualified (u.…, n.…, excluded.…). The signature and the
-- returned columns are unchanged, so nothing in the backend moves. No data to repair: the table is
-- empty, and counting starts from the first message after this is applied.
create or replace function bump_message_usage(p_phone text, p_month text, p_outbound int, p_inbound int, p_llm int)
returns table(merchant_id uuid, outbound_count int, inbound_count int, llm_calls int)
language plpgsql volatile as $$
#variable_conflict use_column
declare
  v_mid   uuid;
  v_today date := (now() at time zone 'Asia/Karachi')::date;
begin
  select n.merchant_id into v_mid from whatsapp_numbers n where n.phone_number_id = p_phone;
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
-- `create or replace` keeps the grants from 0011; restated so this file stands on its own.
revoke execute on function bump_message_usage(text, text, int, int, int) from public, anon, authenticated;
grant execute on function bump_message_usage(text, text, int, int, int) to service_role;
