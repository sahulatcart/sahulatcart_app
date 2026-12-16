-- 0022_whatsapp_business_app.sql — a shop number that is also on the merchant's WhatsApp Business
-- app (Meta calls this "coexistence": the number works in the app and through the API at once).
--
-- The connect flow sets it. Such a number is never registered again (Meta registered it already),
-- its WhatsApp profile is never overwritten, and the merchant's replies from the app pause the bot
-- on that chat. Additive; every existing number is false.
--
-- Apply BEFORE deploying the code that writes it: without the column every new connect fails with
-- "Your number could not be saved" (the save is checked, so it fails loudly, not silently).

alter table whatsapp_numbers
  add column on_business_app boolean not null default false;
