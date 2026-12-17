-- 0023_order_number_prefix_sc.sql — new order numbers read SC-1043, not SK-1043.
--
-- "SK" came from the old name, Sahulatkaar. The product is Sahulatcart, so the prefix is "SC"
-- (owner's decision, 2026-12-17). Only the text in front changes: the counter in
-- merchant_counters carries on, so the order after SK-1042 is SC-1043 and no number repeats.
--
-- Orders already placed keep their SK- number. Buyers hold it on their slip and in their chat,
-- and unique(merchant_id, order_number) compares the whole text, so the two prefixes cannot clash.
-- Nothing in the backend or the portal reads the prefix; they only show the number.
create or replace function next_order_number(p_merchant uuid) returns text
language sql volatile as $$
  insert into merchant_counters as c (merchant_id, last_order_no) values (p_merchant, 1001)
  on conflict (merchant_id) do update set last_order_no = c.last_order_no + 1
  returning 'SC-' || c.last_order_no;
$$;
-- `create or replace` keeps the grants from 0006; restated so this file stands on its own.
revoke execute on function next_order_number(uuid) from public, anon, authenticated;
grant execute on function next_order_number(uuid) to service_role;
