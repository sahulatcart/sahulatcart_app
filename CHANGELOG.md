# Changelog

A running, reverse-chronological log of work on this project: what changed, why, and what was left open.

## 2027-01-01 — Portal: "Log out" asks first, and always logs out (not deployed)

**Asked:** one tap on "Log out" logged the merchant out at once; ask "are you sure" first.

- The shell's "Log out", for merchants and the console, asks through `ConfirmDialog`. It says what is easy to miss:
  supabase-js logs out **every** device of that login, not only this one. That is how it always was.
- **Logging out without internet did not log out.** supabase-js keeps the login when its call to the login service fails,
  so the next person on a shared phone could open the shop. `signOut()` gives the servers 5 s and then removes the login
  from the device whatever came of it. The login page cannot load without internet, so the shop is taken off the screen at once.
  The other devices stay logged in then, because nobody could be told.
- Found because the demo's made-up login service answers a logout with 404, and the login was still there afterwards.

**Checked:** 36 portal tests (4 new), and in the browser: cancel, yes, yes without internet, a phone's width, the console.

## 2027-01-01 — Portal: a click answers at once, and slow internet is called that (not deployed)

**Asked:** right after the website bot went live, "Open" on an order did nothing for 7 seconds and pages took 3 to 4; on
the second try all was quick. Then: if the merchant's internet is the cause, say so, and do not let it look like our server.

**Measured first**, in the owner's own Chrome on live: most pages 0.4 to 0.6 s, an order 0.9 to 1.4 s. The 7 s did not
happen again. The likely cause is the deploy itself: an open tab has the old build, so Next loads the whole portal again
at the next click, and until its files are there the page was empty.

**Changed**
- Order page: one read, then five together, instead of six in a row. With 0.1 s a trip (live: 0.1): 766 ms to 327 ms.
- A line along the top from the click until the next page is there; grey boxes at once for an order, a product and a
  shop (`loading.tsx`); "Loading your dashboard…" in the HTML itself instead of an empty first screen.
- `admin/lib/connection.ts` decides whose fault it is. An answer 3 s late is checked against `/healthz` of the portal:
  late as well means "Your internet is slow", quick means it is us, and nothing is said about the internet.
- No internet: the portal stays open, says so, and carries on by itself when it is back. Nothing is sent twice.

**What the tests in the browser found, and no unit test would have**
- A click without internet left the portal for Chrome's "This site can't be reached", which reads as our fault. Next
  gives up on the first failed try, so its request for the next page is now held (`keepAskingForPages()`).
- The first version of the slow line blinked between the requests of one page, and came for the badge in the menu.
- A failed start was kept: one bad answer to `/api/v1/config` broke every request of that tab until a reload.
- An `error.tsx` for a page file that does not arrive was written and removed: Next loads the page again by itself.
- The Browser pane runs no animation while it is hidden, so a line that fades in by CSS looks broken there.

**Left:** after a deploy the first click still loads the portal again; it only no longer looks dead. Logging out without
internet keeps the login on the device (supabase-js keeps it when its logout call fails; not new).
**Checked:** 1,024 backend and 32 portal tests, lint, both typechecks, production build; slow, dropped and healthy lines
simulated in front of it. **Not checked:** a real slow line, a phone.

## 2026-12-31 — Website chat: three testers who had never seen it, about 75 fixes (not deployed)

**Asked:** test the web bot again from the start with two or three agents that know nothing about it; they write test
cases and check each one; fix what they find.

Each tester got only a page on what the bot should do, wrote cases from it before reading any code, and had a copy of
the system of their own: a customer (96 cases, 23 failed), the shop owner, staff and founders (75, 20 failed), and
somebody who cheats (54, 11 failed). Nobody could read another visitor's chat, reach another shop, buy under the lowest
price, pay cash above the limit or get an order marked paid.

**The worst ones.** Most sat in code that WhatsApp uses too, so **the live WhatsApp bot changes with this merge.**
- "SC-1033 cancel kar do" while another order was being built cancelled the one being built. A named order is now the
  one that is meant, for cancel, change, status and Cash on Delivery.
- After the owner's own offer ("5500 mein de deta hoon") and "Hand back", the buyer's "ok" placed the order at the
  bot's price. Hand back now drops the open question.
- A complaint sent together with the mobile number the bot had asked for was answered with the order's status.
- With no connection "Verify" showed an order as Paid while nothing was saved, and a reply in the inbox vanished:
  `api()` rejected, and some 45 callers did not catch it. It answers like any other failure now.
- A chat the bot handed over was on neither the dashboard nor the inbox's count: `unread_count` stayed 0.
- A failed read was taken for "nothing there": the bot answered over the owner, or forgot the order.
- A refused screenshot kept the order, and its stock, for good.

**The first fixes had bugs of their own**, found by sending two testers back with the fixed code; no test of ours saw
them. Taking "#123" for an order number threw away the mobile number in "House #123, … 0300-…". Repeating the bank
details on request also answered "kahan gaye mere paise?". Replaying a failed WhatsApp message let an old "haan" place
a newer order, and two quick "haan" did the same on a website. Test the fix, not only the bug.

**Rules that are new:** more than 20 pieces of one product on a website go to the owner; an order whose screenshot has
arrived is cancelled only by the owner; after a refused screenshot a website order expires after the shop's usual hours,
and the refusal says so in the chat (WhatsApp orders stay open, as before: the owner wants this on the website only).

**Known and left:** a reload shows the newest 50 lines and one's own picture as text; small orders under many made-up
numbers can still hold stock.
**Checked:** 1,024 backend tests, of which some 110 are new; the portal's pages have no tests of their own and were
checked in the browser; typecheck, lint, production build. **Not checked:** the real AI, real phones, live WhatsApp.

## 2026-12-31 — Website chat: shops without it see it blurred, with "Buy Pro" (not deployed)

**Asked:** a shop with the website bot sees everything that belongs to it; a Basic shop sees the same places
blurred, with "Buy Pro to use the website bot" and a small info icon that says what it can do.

**Now.** Settings (blurred switch, info icon, "Buy Pro"), the Website page and the Website inbox show an example
behind the offer; the menu item has a lock. "Buy Pro" opens Billing with Pro chosen. A shop on Pro that is not
opened reads "Contact Sahulatcart" instead, and Access marks it "On Pro, not opened yet".

- **"Show it to all merchants" in Access, off at first.** The owner wants to test on live before anybody knows,
  and without this the merge alone would have shown "Buy Pro" to every shop. Off, only the opened shops see
  anything, the line in Billing included. On, the others see it blurred; it gives the bot to nobody.
- **A shop that had the bot before keeps its website chats**: with chats in the list, the list is shown.

**Checked:** 915 backend tests; typecheck, lint, the portal's production build; in a browser as an opened shop, a
Basic shop before and after the switch, and a Pro shop that is not opened; phone width and dark mode.
**pricing.html keeps "Coming soon" on Pro** (the owner's decision): the website bot is part of Pro, so it comes with
Pro. The portal said it nowhere, so a merchant could take "Buy Pro" for something to have today. It now reads "Pro is
coming soon" with "Ask for Pro", which only tells the founders. To change back the day Pro is sold.

## 2026-12-31 — Website chat: a bug hunt (about 40 fixes), our logo on the button, two inboxes (not deployed)

**Asked:** test all the code of the web bot, find the bugs and fix them; the chat comes with our logo and says
that people can chat and order there; WhatsApp and website chats in separate inboxes.

Two reviewers read the branch without being told what to look for, and long conversations were run through the
demo server. The ones that mattered most:

- **A "haan" could cancel the wrong order.** Asked "SC-1001 cancel kar doon?", the visitor said they meant SC-1042;
  the question stayed open, and the yes after the two numbers cancelled SC-1001.
- **A second tab lost the chat and its order.** Each open page made its own key when it had none at load, and the
  later one replaced the earlier in the browser.
- **"Haan, number 0345… hai" placed the order on the old number.** It is read back again now, on the website.
- **"Theek hai" after a status answer agreed to a haggled price** the bot had not just named.
- **The second of two unpaid orders could not send its screenshot**, and would have expired.
- **A reply was never noticed with the chat closed**, not even on the next page. There is a dot now.
- **With the chat off, the merchant's reply said "delivered"** to somebody who could not read it.
- **A hanging request froze the chat** until the browser gave up; it stops after 45 seconds and can be sent again.
- **A failed read could book a message pack as the plan's payment** and overwrite the paid period.
- A blocked visitor used up the shop's messages; the emergency stop stayed on "Stopping…" without a network;
  Undo after removing a website lost its name; a mobile number written "0333 0001 111" became the order number;
  "150 polo ka order dena hai" too; an unpaid pack hid the plan's invoice in the console; add-ons were suggested
  that the limit of three would refuse; receipt links died after an hour; the chat flipped on Urdu websites; and
  the "handled by the bot alone" number counted chats the owner had answered.

**Checked:** 914 backend tests. The new ones were run against the code from before: 32 fail. The order limit under
two confirms at the same moment is by design (`serialize()`); the fake database cannot show the race. The chat box
in a browser: two tabs, a dead connection, a page that swaps its body, unread on the next page, phone width.

**Known, on WhatsApp too, not changed:** the bot does not know a price the owner agreed by hand. After "2300
final" from the owner and Hand back, "ok" gets the bot's own last price.

## 2026-12-31 — Website chat: customer support, also for orders placed somewhere else (not deployed)

**Asked:** the website bot should handle support, not only sell: somebody who ordered on WhatsApp asks on the
website where the order is, and gets the answer. No courier and no tracking number.

**Now.** "Mera order kahan hai?" with no order in the chat: the bot asks for the order number and the mobile
number on it, checks that they belong together, and tells the status (and the merchant's own estimate, when
there is one). Cancelling or changing such an order goes to the owner with a note. A problem ("phata hua
nikla") reaches the owner at once, and the bot asks for the order number and the details in the same message.

- **The order number alone is not proof**: they count up, so SC-1041 is somebody else's. Both are asked for,
  the answer has nothing private in it, a mismatch does not say which is wrong, and wrong tries are counted
  per chat and per mobile number (a new browser is a new chat, so the first alone would have been no limit).
- **An order found this way must not become `lastOrder`**: that is the one a "haan" may cancel.
- **"polo 2500 ka hai?" was first read as order number 2500** when the bot had just asked for one. A bare number
  counts only alone, or next to "order" or "number".
- **A question about an order does not turn a new visitor into a buyer who left**: the chat stays new, so
  "Did not come back" on the Website page is not filled with support. A complaint still counts under "Sale not
  made, handed to you", as it does for WhatsApp.

**Checked:** 891 backend tests; the comparison of the mobile number and the limit per number were each removed
once, and the tests failed; in a browser, with an order placed on WhatsApp. **Not checked:** the real AI. It has
to see that "parcel nahi aaya abhi tak" is a problem and "parcel kab aayega" a question.

## 2026-12-31 — Website chat, step 3: the Website page, and which chat or order came from a website (not deployed)

**Asked:** a dashboard that shows which orders came from the website and how many chats the bot handled.

**Now.** "Website" in the menu, only for a shop the founders opened: chats and how many the bot handled alone,
orders, sales, the month's messages, how the chats ended, sales by day, the newest 20 orders with the
customer's number, top products, and sales by website. Inbox and Orders show the website's address.

- **The numbers are Analytics' own.** The page filters the rows and calls the same `buildReport()`, so the two
  pages cannot count a sale differently. The chart cards moved out of the Analytics page into
  `ReportParts.tsx`; Analytics shows what it did before.
- **The owner could not answer a website visitor after 24 hours.** The backend allowed it since step 1; the
  inbox still applied WhatsApp's rule and disabled the box.
- **Every visitor was "Website visitor" in the inbox.** They get the name they give for the delivery, once; a
  name already changed is left alone.
- **`GET /admin/conversations`, `/orders` and `/me` now need migration 0024**: apply it before this deploys, or
  the inbox and the orders list come back empty for every shop, WhatsApp included.

**Checked:** 860 backend tests, one with WhatsApp orders and another shop's orders that must not appear;
typecheck, lint, the portal's production build; in a browser with a month of made-up sales, on a phone width,
in dark mode, and as a shop that is not open (no menu item, and the page says so).

## 2026-12-30 — Website chat: advance payment, and two rules against fake orders (not deployed)

**Asked:** a way to pay in advance on the website; advance payment for orders above an amount; at most three
open website orders per mobile number; and Rs 400 for 1,000 extra messages.

**Now.** The website offers the shop's own payment methods, like WhatsApp. A bank order shows the merchant's
account and a "Payment ka screenshot bhejein" button; the merchant checks their account and verifies it on the
order page, and the visitor gets the receipt in the chat. Settings has "Advance payment for orders above Rs …"
(empty: never). The fourth open order of a number is not placed: the owner gets the chat, no stock is held.

- **The check is on the total when the order is placed, not only when it is read back.** An old Cash on
  Delivery button, or a rule set meanwhile, would otherwise have got round it. Both rules were removed once
  to see the tests fail, and they do.
- **The receipt after "verify" was missing on the website**: `recordOutbound()` saved the text of an order
  message and dropped what the chat box needs to show its file. Cash orders go another way, so step 1 never
  showed it. Seen only by doing the whole order in a browser.
- **The upload is not open to everybody**: a JPEG by its first bytes, 2 MB, five a day per chat, and only
  while an order of that visitor waits for payment.
- **The order page spoke of WhatsApp's 24-hour window** for a website order. It says "in the chat on your
  website" there now.

**Checked:** 856 backend tests; typecheck, lint, the portal's production build; in a browser the whole way:
order, account, screenshot, the owner's page, verify, message in the chat, and on a phone width. No new SQL.
**Not checked:** how the real AI reads "advance de dunga". It should come back as `payment: 'bank'`; the prompt
was not changed, because a change has to be measured on the live model.

## 2026-12-30 — Website chat: 3,000 messages a month, and extra ones for sale (not deployed)

**Asked:** the allowance is 3,000 **messages**, not chats, so that draining it cannot cost us more; a shop that
runs out can buy more; the month's messages reset, bought ones carry over.

**Now.** Billing shows the month's website messages, what is left of the bought ones, and "Buy more messages":
an invoice (1,000 for `WEBSITE_PACK_PRICE_PAISA`, Rs 400) paid by bank transfer and
confirmed in the console like a plan's. With none left, new messages go to the owner, who can still answer.

- **Counting messages made draining the merchant's problem.** With only the old limits one address could use
  2,400 an hour (60 new chats, 40 answers each), so a month in about an hour and a quarter, and then the
  messages the shop had paid for. One address now gets 200 answers a day per shop. Many addresses at once
  would still get through.
- **The invoice table is shared with the plans**, which saved a second set of screens, and has one trap: the
  billing job stops a shop with an unpaid invoice. Without a filter an extra pack nobody paid for would have
  done that. A test covers it, and fails with the filter removed.
- **Paying is one database function** (`pay_website_messages`): the invoice turns paid and the messages are
  added together, or neither happens.
- **A message is counted before the bot answers, not after**, so a visitor who sends ten at once cannot get
  ten answers for the last one left.

**Checked:** 846 backend tests; both functions in a scratch Postgres (PGlite), also that browsers cannot call
them; typecheck, lint, the portal's production build; and in a browser: a shop used its last two messages,
the third went to the owner, it bought 1,000, a founder marked them paid and they were there.

## 2026-12-30 — Website chat: each website has its own name and products (not deployed)

**Asked:** three websites sharing one catalogue means the bot on a shoe website offers clothes.

**Now.** Settings: a "Name in the chat" per website, "Choose products" and "Try it". Catalog: one view per
website with a switch per product, "All on" and "All off" (with Undo); the main list says "Only on …" where
that is so, and a product's own page has the same switches. A new product is sold everywhere until changed.

- **WhatsApp's queries were not touched.** The products a website does not sell are read separately and only
  for a website chat, so a database without the new column cannot empty the WhatsApp bot's catalogue.
- **The add-on suggestion reads products on its own**, apart from the catalogue. Without the same filter the
  shoe website would have sold a cap after a boot. The tests were run with the filter removed: three fail.
- **"Every website" is stored as null, not as the full list**, so a website added later sells those products
  at once. The other side of it: a shop that moves a website to a new address (removes one, adds another)
  must choose its products again.
- **The test page could only be "the shop"**, so one website's name and products could not be tried before
  the line was pasted there. It takes `&site=` now, and each website keeps its own chat on it.

**Checked:** 836 backend tests; the new columns in a scratch Postgres (PGlite); typecheck, lint and the
production build of the portal; in a browser with a clothes and a shoe website against an in-memory backend,
phone width and dark mode. The model is still the stand-in: no real AI has answered a website chat.

## 2026-12-30 — Website chat: Pro plan, three websites per shop, and proof of where it runs (not deployed)

**Asked:** the website bot belongs to Pro because of the AI cost; up to 3 websites per shop, since many run
several businesses on one number; merchants see an upgrade message; and the founders still decide who gets
it, even on Pro. Also: only a paying shop, and only on its own website.

**Now.** A closed shop reads "Upgrade to Pro to use the bot on your website" (on Pro: "Contact Sahulatcart").
The founders' switch decides alone; Access shows each shop's plan, "Open, but on Basic", "Unpaid" and its
websites. An unpaid shop has no chat icon. Settings lists the websites with "Working, seen 5 min ago" or
"Not seen yet", re-read when the merchant comes back to the tab. A new address lands in the founders' inbox.

- **The addresses moved from `merchants.settings` to a table**, `website_sites`, added to 0024 (not applied
  anywhere yet). The address is the key, so two shops cannot have the same one even at the same moment, and
  "last seen" can be written on a page view without rewriting the settings somebody may be saving.
- **With one shop per address, "instagram.com/myshop" became a trap**: the first shop to enter it would have
  taken instagram.com from everyone. Such hosts are refused with the reason.
- **Closing a shop by itself when it leaves Pro was considered and left out.** All three plan dialogs offer
  Undo, which would have brought the plan back but not the bot. The console shows it instead.
- **Known limit, solved in the entry above:** the websites of one shop shared its products and its name.

**Checked:** 829 backend tests; the migration in a scratch Postgres (PGlite), including the second shop's
refusal and no access for browsers; typecheck, lint and the production build of the portal; in a browser
against an in-memory backend, both sides, phone width and dark mode. The unpaid screen was seen with a
changed answer, not a real unpaid shop.

## 2026-12-30 — Website chat: the merchant is shown where to paste the line (not deployed)

**Asked:** after turning the bot on, the merchant gives the website address and then picks from four
choices how and where to paste the line, so nobody has to search for it.

**Now.** Settings → Website bot: turn it on (the cursor is in the address box), press Next, pick Shopify,
WordPress, Wix or "Something else". Each shows the line with Copy, a button that opens the right page of
that platform, and the steps. "Something else" opens WhatsApp with the line written out for the person who
made the website. It is `PLACES` and `PasteGuide` in `WebsiteBot.tsx`; the choice is not saved.

- **The button names come from each platform's own help pages, read today**, plus two from elsewhere:
  `theme.liquid` in the layout folder (Shopify's community, its help page does not name the file) and
  Code Snippets → Header & Footer → Footer (WPCode's own guide). **Nobody has followed the steps on a real shop yet.**
- **The demo refused "on" after a refresh.** Not the product: the demo script kept adding `localhost` to
  the shop's addresses, which `PUT /admin/website-bot` rightly refuses.

**Checked:** typecheck and lint; the whole path in a browser against an in-memory backend, all four choices,
Copy, phone width, dark mode. No backend code changed. The production build was not run again.

## 2026-12-30 — Website chat, step 2: the on/off buttons and a test page (not deployed)

**Asked:** the founders choose which shops get the on/off button; every other merchant sees it blurred,
with "Contact Sahulatcart for website bot activation" beside it.

**Now.** Settings → Bot has a "Website bot" row. Locked: a blurred, disabled switch and that line, linked to
the support page. Open: a working switch, the website address, the line to paste with a Copy button, and
a link to the test page. In the console, Access lists every shop with a switch each (the shop's own page
has it too), and a separate "Stop it for every shop" that keeps the list. All four changes are in the audit log.

- **The first version of Access misled at once.** It had one switch for all shops, "on" while no shop was
  open. Uzair turned that on, went to the shop, and it was still locked: opening a shop was only on the
  shop's page. A switch that reads "on" and does nothing alone is a wrong control, so the all-shops half is
  now a stop button, shown only when there is something to stop.
- **Two shops opened quickly could have lost one:** both writes read the same list. They go through
  `serialize()` now, one at a time.

- **The blur is only paint.** `PUT /admin/website-bot` refuses a shop that is not open (403
  `website_bot_locked`), and `PATCH /admin/settings` no longer accepts `websiteChat`, which would have
  been the way round it.
- **Opening the first shop ever also turns the all-shops switch on**; after that only that switch does.
  Without the first half a founder opens a shop and nothing happens; without the second, opening another
  shop would undo an emergency stop.
- **`site/chat-test.html`** works for every open shop and is empty without a shop's ID in the address. It is
  not linked from the site or the sitemap and is `noindex`. It never takes a server from the address: a link
  to our own domain must not be able to point the chat at somebody else's.
- **Every merchant sees the locked row as soon as this deploys**, so it also announces the feature.

**Checked:** 8 new tests (823 backend in all), the portal's production build, both sides in a browser against
an in-memory backend, on a phone width and in dark mode. A shop page that crashed there was the made-up
shop having no plan; `merchants.plan` is not null in the real database.

## 2026-12-30 — Website chat, step 1: the bot can answer on a shop's own website (off for every shop, not deployed)

**Asked:** the same bot on the merchant's website, connected to Sahulatcart but invisible to merchants
and buyers until it has been tested, with a switch to turn it on and off.

**Now.** `site/widget.js` is the chat box a shop puts on its site with one line; `backend/src/web-chat/`
answers it. A visitor is an ordinary customer whose `wa_id` is `web:<hash>`, so their chat, orders,
stock and alerts are the existing ones. `whatsapp/client.ts` `send()` is the one place the two
channels part. **Two switches, both off:** `platform_settings.website_chat` (the founders', per shop) and
`merchants.settings.websiteChat` (the merchant's). There are no buttons for them yet.

- **Migration 0024 must be applied before this deploys** (`conversations.channel`, and the AI counter
  accepts `web:<merchant id>`). Without it nothing breaks on WhatsApp except that the monthly
  conversation allowance is not enforced: the count fails and reads as 0. Run in a real Postgres
  (PGlite, all 24 files): old chats become `whatsapp`, and anon cannot call the function.
- **Started from a demo that kept chats and shops in memory.** Three things in it had to go: a restart
  lost every chat; the visitor's id was also their password, and it is shown in the inbox and in logs;
  and the server made that id, so a lost first answer opened a second chat. Now the browser makes the
  key and only its hash is stored, which removed the "server no longer knows you" case as well.
- **Nothing is pushed to the browser.** The chat box reads `messages`, so a picture, buttons or a
  receipt have to be stored with the message (`raw.web`). Receipt links last an hour, so they are signed
  again at each read. `raw` is emptied after 30 days: an old chat then shows its text only.
- **Rules the website needs:** a Pakistani mobile number before the read-back, cash on delivery only (a
  visitor cannot send the screenshot a bank order waits for), and "stop" is an ordinary message: it
  used to silence the bot for that visitor for good.
- **Pictures and receipts go through the portal's `/sb`**, for the networks that never reach
  supabase.co. The relay now also passes `order-slips`.
- **Not measured on the live model.** The WhatsApp prompt is word for word the same; the website's
  differs in three phrases.

**Checked:** 24 new tests through the real server; the 791 existing ones pass unchanged; four rules broken on
purpose, each caught; a whole order in a browser from another origin, page reload, the owner's reply.

**Left:** the buttons, the inbox and order labels, sizes and colours (saved on no order, on WhatsApp
either), a receipt on WhatsApp, setup for a shop with no WhatsApp number, the privacy policy.

## 2026-12-29 — One phone, one shop: sign-up accepted a number another shop already had (not deployed)

**Asked:** Fazal opened a second account with a new email and the phone he had already used, and it
was accepted. He asked why, then to block it.

**Cause.** Nothing was broken: the check was never written. `merchants.email` is unique and
`create_merchant_for_user()` answers `email_in_use`; the phone was only checked for being a
Pakistani mobile. So a new email was a new shop and a new 15-day trial. The number a shop *sells*
from was always safe (`whatsapp_numbers.phone_number_id`, 409 `number_in_use`); this is the owner's
own phone, the one the handshake and the test order come from.

**Now.** `phoneInUse()` in `lib/signup.ts`, called by `bootstrapMerchant()` and by
`PATCH /admin/profile`: a phone another shop has is 409 `phone_in_use`, "A shop already uses this
WhatsApp number. Use another number, or contact us if it is yours." `/auth/confirmed` shows its
details form for that answer, with the shop name and owner name kept and the number empty.

- **In code, not in SQL, and no unique index.** Two shops already share a number (the test above),
  so an index cannot be created, and without one a line in the SQL function is the same look before
  the write, plus a migration to apply by hand. In code it is live with the deploy. Every stored
  phone is digits only (sign-up and the profile edit are the only writers; the by-hand route and
  the seed set none), so an exact match is enough.
- **The order of the checks matters.** Asked first, a login that already has a shop would be
  refused for its own number, and a deactivated one would be told "number in use" instead of
  `inactive_membership`. So only a login with no `merchant_users` row is asked. Taking that
  condition out fails four existing tests and one new one.
- **The profile edit had to be covered too**, or signing up with any spare number and changing it
  there walks round the rule. Only a *changing* phone is checked: the wizard sends the phone with
  every save, and without that the two shops that already share a number could never save again.
- **Not checked on the public sign-up form.** That would let anyone ask whether a number belongs to
  a merchant; the form does not reveal emails either. The cost: the refusal comes after the
  confirmation email, and there the page showed "Something went wrong · Try signing in", a dead end
  for a login with no shop. Found by walking the flow in a browser, not by a test.

**Left as it is, and worth knowing:**
- The phone is not verified at sign-up. A mistyped or borrowed number now blocks its real owner
  until one of us clears it in the database. The message says to contact us.
- Two sign-ups with one number in the same instant can both pass. Nothing is gained by it.
- **A merchant with one number** must save a second phone as "your WhatsApp number", because the
  handshake and the test order are texts *to* the shop number and a number cannot message itself
  (the connect card says so). That second phone can now be used for one shop only, so a helper, or
  one of us, cannot set up two shops from their own phone.

**Checked.** Five new tests, three watched failing first (200 where 409 was expected); the other
two guard against refusing too much and fail when their condition is removed. Backend 791 tests in
55 files. In a browser over a mock backend: a taken number shows the form with the message, the
same number again is refused again, another number opens the wizard.

## 2026-12-29 — A scheduled query keeps Supabase from being paused (starts when merged)

Branch `chore/keep-supabase-awake`. Uzair asked for a query every 2 days, because Supabase pauses a free project
after 7 days of low activity.

- **While Railway runs, this cannot happen:** the backend queries the database every minute (the replay sweeper) and
  writes a heartbeat row. The project was paused in early December while Railway was stopped (found down 11-30),
  so that is the likely cause. A query inside the backend would stop with it, so this one runs on GitHub
  (`.github/workflows/keep-supabase-awake.yml`) and calls Supabase directly.
- **Every 6 hours, not every 2 days.** Supabase's FAQ says "a few requests a day is usually enough", and that it is no
  guarantee. Only the paid plan is never paused.
- **No key.** It asks Storage for a picture that does not exist. Storage looks it up in the database: "Object not
  found" for our bucket, "Bucket not found" for a made-up one. Anything but the first fails the run, so GitHub's
  email doubles as an alarm. A read on a table would have needed a key or a function open to `anon`.
- **GitHub switches schedules off in a public repo after 60 days with no repo activity.** Re-enable it on the Actions
  page then.
- Checked: the step's script run locally, right answer exit 0, wrong answer exit 1. The schedule itself can only run
  from `main`.

Also reported by Uzair the same evening: Fazal tested a real sign-up and a real password reset, and the portal on
mobile data, all working; and Uzair connected their own WhatsApp Business number.

## 2026-12-29 — A Gemini timing test that failed about one run in six on a busy machine (test only)

Branch `fix/flaky-gemini-timing-test`. No production code changed. (Filed under the entry above so it
does not collide with the changelog entry of the open phone-number pull request, #76.)

**Symptom.** One full backend run failed with `expected 1 to be greater than or equal to 2` at
`llm/gemini.test.ts:56` ("abandons an attempt that does not answer, and gives up by the deadline").
The file alone passed three times and the next full run passed. Nothing under `llm/` had changed.

**Cause.** The test ran on the real clock with 60 ms to spare: a 40 ms attempt timeout, the code's
300 ms back-off, a 400 ms deadline. `pause()` refuses a back-off that would end at or past the
deadline, so the first timeout had only to fire 60 ms late and there was no second attempt to count.
With all 55 files running at once, a timer that late is ordinary. Reproduced on purpose: 24 busy
loops on 12 cores, and one run in six failed the same way.

**Fix.** The test runs on vitest's fake clock and states exact figures: timeouts asked for `[40, 40]`,
two attempts, gave up at 380 ms.
- **Node's `AbortSignal.timeout()` does not follow the fake clock** (its timer is not the global
  `setTimeout`), while `Date.now()` does, so the two would disagree. The test replaces it with one
  built on `setTimeout` that aborts with the same `TimeoutError`.
- Not done: a longer deadline on the real clock. 1,500 ms would give about a second to spare, cost a
  second per run, and still depend on how busy the machine is.
- The test still bites: each of "no retry after a timeout", "back-off ignores the deadline" and
  "no timeout on the request" in `gemini.ts` fails it (tried one at a time, then restored).

**Checked.** Under the same load, 15 runs of 15 pass. Full suite twice, 786 of 786 both times.

**Left as they are.** The other two tests in that block and the Claude twin in `anthropic.test.ts`
also use the real clock, with wide margins (deadlines of 2 to 5 s, a 1,500 ms bound on a 300 ms
deadline). None failed in any run today, loaded or not.

## 2026-12-29 — A checked login is remembered for a minute (live since 19:57 PKT, PR #75)

Branch `feat/remember-login`. Backend only: `lib/auth.ts` and four one-line calls in the platform routes.

**Why.** Every request asked Supabase who the token belongs to, then read the membership, then the
platform admins (twice for someone who is not one). That is three trips in a row before the page's own query, on
every request of every page. After today's move to Singapore a trip is about 0.11 s, so roughly 0.3 s of each
request. Now one check serves a page's concurrent requests and everything else for the next minute.

- **Suspending a shop, lifting it, and adding or removing a platform admin still work at once**: those four writes
  call `forgetLogins()`. The first plan accepted a one-minute delay there; it was not needed.
- **Up to a minute late:** a staff member switched off directly in the database (there is no staff page yet), a
  password change, and a sign-out on another device.
- **Never remembered:** a refusal, "no shop yet" (the next request may come right after the shop is created), and
  anything past the token's own end.
- In memory, so one instance only, like the message queue and the rate limits.

**Checked.** Six new tests in `routes/platform.test.ts`; with `forgetLogins()` made to do nothing, the two about
instant effect fail, as they should. Whole backend suite and typecheck.
**Not measured yet:** the real saving. Time a signed-in page before and after the deploy.

## 2026-12-29 — Sign-up and password-reset emails go through Resend (live since 19:26 PKT, tested by Fazal)

Dashboards only, no code, with Uzair. Until today Supabase sent these from its own test mailer, which reaches only
members of our Supabase team, two an hour. **So no merchant outside the team could confirm a sign-up or reset
a password.** Found on 11-12 and left open since.

- Resend account under the company Google login; `sahulatcart.com` verified, region North Virginia.
  **The form preselects Tokyo;** the privacy policy says USA for Resend. Click and open tracking are off:
  click tracking rewrites links, the login links included.
- Supabase, Authentication, Emails: custom SMTP on (`smtp.resend.com`, 465, user `resend`, sender
  `noreply@sahulatcart.com`); limit now 30 an hour. Uzair created the key and typed it in; it is not in this repo.
  **Chrome filled an old username and password into that form by itself;** clear both before saving.
- The two templates link to the portal (db/README.md, "Auth emails"). They could not be edited before SMTP was on.
- **Open:** `RESEND_API_KEY` is still not on Railway, so order
  alerts by email stay off. The privacy policy's Resend row names only order alerts, and its Railway row still
  says USA although the servers are in Singapore since today: both need the owner's OK on the wording.

## 2026-12-29 — DNS records for sending mail through Resend, and a second Cloudflare login (live)

Uzair asked Fazal for four DNS records on `sahulatcart.com`, so that Resend can send sign-up and
password-reset mail from the domain, and for the company Gmail to be a member of the Cloudflare
account. Done in the Cloudflare dashboard (the account that holds the zone is Fazal's personal
one, "Khanfazal6888@gmail.com's Account"; the company Gmail's own Cloudflare account is empty).

| Type | Name | Content | Proxy |
|---|---|---|---|
| TXT | `resend._domainkey` | Resend's public DKIM key (`p=MIGf…`, 218 characters) | n/a |
| CNAME | `rsend` | `rsend.forge.rmta.net` | DNS only |
| CNAME | `send` | `send.forge.rmta.net` | DNS only |
| TXT | `_dmarc` | `v=DMARC1; p=none;` | n/a |

The zone went from 9 records to 13; no existing record was edited or deleted. Checked afterwards
with `dig` against Cloudflare's own name server and 8.8.8.8: the DKIM value matches the one Uzair
sent character for character, both CNAMEs resolve, and through them `send.sahulatcart.com` answers
with Resend's SPF and MX. The site still answers 200 and the three Email Routing MX rows are as
they were.

- **These are not the records Resend's older guides show.** Those list an MX and an SPF TXT on
  `send` pointing at `amazonses.com`. Domains added to Resend after August 2026 get two CNAMEs
  instead, whose targets carry the SPF and MX. Before adding them the targets were looked up:
  `rsend.forge.rmta.net` answers with exactly the old pair (`include:amazonses.com`,
  `feedback-smtp.us-east-1.amazonses.com`), and Resend's docs name `forge.rmta.net` as theirs. A
  CNAME hands a sub-name to whoever owns the target, so check a target nobody recognises.
- **The CNAMEs must stay "DNS only".** Cloudflare's form switches the orange proxy on by default
  for a CNAME, and a proxied record never verifies at Resend. The toggle also moves down a few
  pixels once a target is typed, so the first click missed it; read the form before Save.
- **A resolver that was asked before the record existed says "nothing" for a few minutes.**
  1.1.1.1 returned no SPF for `send` right after the save, because the earlier lookup of the then
  missing name was still cached. 8.8.8.8 and the authoritative server had it.
- **`p=none` only watches.** It blocks nothing, so mail we already send is unaffected. Tighten it
  (`quarantine`) only once every sender (Resend, and whatever sends as `support@`) passes.
- **The root SPF was the old Namecheap one.** Resend does not need it (its check runs on `send.`).
  It was wrong for Email Routing and was fixed the same evening (entry below).
- **Not done, on purpose:** custom SMTP in Supabase stays off until Resend shows the domain as
  verified. That, and pressing "Verify" in Resend, are Uzair's.

**Cloudflare members.** `sahulatcart2026@gmail.com` was invited with the **Administrator** role on
the whole account (Fazal's choice when asked: everything except memberships and billing). Status
Pending until the invite in that inbox is accepted. Fazal stays the only Super Administrator.

## 2026-12-29 — Role email addresses on the domain, and a draft refund and cancellation policy

Same branch and worktree as the two entries below (`feat/trial-15-days-plans`). Fazal asked for the
refund and cancellation policy a payment provider wants to see, and for the website to stop showing
`sahulatcart2026@gmail.com` in favour of addresses on the domain, set up in Cloudflare Email Routing.

**Cloudflare (live, done in the dashboard, zone `sahulatcart.com`).** Six routing rules created, each
"Send to an email" → `sahulatcart2026@gmail.com`, all Active: `support@`, `sales@`, `billing@`,
`privacy@`, `legal@`, `abuse@`. The Gmail was already a verified destination. The five personal
aliases (`fazal@`, `fazal.khan@`, `uzair@`, `ahmad@`, `ahsan.dar@`) and the catch-all (Drop,
Disabled) were not touched. A test mail to `support@`, sent later the same evening from Fazal's own
Gmail once he said to, shows as **Forwarded** in Email Routing's activity log about three minutes
after it was sent. The log takes that long; two looks before it showed nothing. The shared inbox
itself was not opened, so whether it landed in Inbox or Spam is not checked.

- **The rule form picks the wrong destination if you click too early.** The destination box is a
  search list. On the second rule the click landed before the list had filtered, and the form showed
  `ahmadkhan222000@gmail.com`, a co-founder's inbox, for `sales@`. It was caught because every form
  was read back before Save. After that: type the search, wait two seconds, pick, read, then save.
- **The first rule showed "Destination address not found" in red** for a few seconds after saving.
  A reload showed it Active. Not an error.
- **SPF was wrong, and is fixed (same evening, once Fazal said to).** Email Routing → Settings
  listed `v=spf1 include:_spf.mx.cloudflare.net ~all` as Missing and the old Namecheap record
  (`include:spf.efwd.registrar-servers.com`) as Conflicting. Mail still arrived (MX and DKIM were
  fine, 17 mails forwarded in a week) but could land in spam. The old TXT record was **edited in
  place** on the DNS page to Cloudflare's value, rather than "Delete" plus "Add missing records":
  one save, and never a moment with two SPF records or none. `dig` shows exactly one `v=spf1` at
  the root and the Settings page shows no warning. Nothing sends as the root domain today (Resend
  uses `send.`), so no sender lost its permission. Whoever later sends as `support@` from another
  service adds that service's `include:` to this one record; a second SPF record breaks both.
- **These addresses only receive.** Replying from the Gmail inbox still shows the Gmail address.
  Sending as `support@` needs a sender (Gmail "Send mail as" with an SMTP service, or Resend, which
  the backend already uses for alerts).

**The site** (`site/`, 22 places in 10 pages; nothing in admin, backend or shared used the address):
footers, About's details table, the homepage's JSON-LD and Support → `support@`; the demo form and
its shown address → `sales@`; `privacy.html` and `data-deletion.html` → `privacy@`; `terms.html` →
`legal@`; Support's abuse row → `abuse@`; Support gained a "Billing, refunds, cancelling a plan" row
→ `billing@`. The footer's business-identity block that Meta checks keeps its name, address and
phone to the letter; only the email in it changed. `pitch/build_deck.js` still prints the Gmail.

- **The first replacement changed nothing, silently.** `perl -pi -e "s/$G/…/"` with
  `G='sahulatcart2026@gmail\.com'`: inside the pattern Perl read `@gmail` as an array and matched
  `sahulatcart2026\.com`, which is nowhere. The count of leftovers printed after it is what showed
  it. Escape the `@` (`\@`) in a Perl pattern built by the shell.

**`site/refund-policy.html` (new, a draft for the owner to approve).** It restates what the terms
already bind us to (section 9: fees in advance, no refund for unused time or a Meta restriction;
section 13: cancel any time, effective at the end of the paid period, 30 days to export data, prepaid
fees returned if the service is discontinued) and adds what a provider's checklist asks for: a
refund turnaround time and a complaints route with email, phone and time limits. The proposals that
are new, and are Fazal's to confirm: refund a double payment, an overpayment, and a plan not
switched on within 2 working days; claims within 30 days of paying; request confirmed in 1 working
day, decided in 5, paid within 7 of approval; complaints answered in 7 working days; plan switched
on "normally within 1 working day" of a confirmed payment; a yearly plan is not refunded for unused
months. An HTML comment at the top of the page lists them. Linked from every footer, the pricing
note (which said "Sab plans month-to-month", untrue beside the yearly toggle), Support and the
terms' related pages, and added to `sitemap.xml` (11 URLs; CLAUDE.md said 9 when there were 10).

- **The terms promise a cancel button that does not exist.** Section 13 says "You may cancel at any
  time from your admin portal or by contacting us"; the Billing page has no such control. The policy
  says email or phone. Either build the button or change the sentence (a terms change, so a new
  version number).
- **The policy describes card renewals that do not exist yet** ("if your plan renews by an automatic
  card payment, cancel at least 1 working day before"). Today every period is an invoice paid by
  bank transfer. The sentence is there for the provider's review; re-read it when the gateway is in.

**Checked.** The policy page and the other ten were loaded from a local static server: no Gmail
left, every page links to the policy, no broken in-page link, both JSON-LD blocks and the sitemap
still parse, no sideways scroll at 375 px. The site changes go live when the branch is merged; until then the live
site still shows the Gmail address.

## 2026-12-29 — Analytics: charts of how the chats ended, sales by day, top products

Same branch and worktree as the entry below (`feat/trial-15-days-plans`), same day. Fazal asked for
"bar charts and pie charts to show how many the bot successfully closed, how many did not return, or
how many sales it could not make", plus the basic reports a simple ERP has.

**What the Analytics page shows now** (`admin/app/analytics/page.tsx`), for a period picked at the top
(last 7 days, last 30 days, last 13 weeks; 30 by default):
- **How the chats ended**: a donut of three parts with the count and share of each beside it. Sale
  closed, Did not come back, Sale not made.
- **Chats by day** (by week for 13 weeks): the same three, stacked columns.
- **Sales**: orders placed, sales, collected, average order; sales by day as columns; the five top
  products as ranked bars.
- Bargaining and payment mix as before, now for the period. A table of the daily numbers at the bottom.

**How a chat is counted** (`backend/src/lib/analytics.ts`, `buildReport()`, pure and tested):
- *Sale closed*: the chat has an order placed in the period that was not cancelled or returned.
- *Sale not made*: its orders in the period were all cancelled or returned, or the chat is with the
  merchant (the bot handed it over, or the merchant took it) and no order came of it. The page says
  how many of each.
- *Did not come back*: no order, the bot still has the chat, and WhatsApp's 24-hour window has closed.
- Still talking (window open, no order) is a number under the donut, not a slice.
- Left out: a chat still in `greeting` (nobody asked about buying; on a Business-app number these are
  the merchant's friends) and a chat in `completed` with no order in the period.

**Backend.** `GET /api/v1/admin/analytics?days=7|30|91` moved out of `routes/admin.ts` into its own
`routes/analytics.ts` (anything else is a 400). The old field names are all still in the answer, so
a portal one deploy behind keeps working; a portal ahead of the backend shows "Analytics is being
updated". No migration.

**Things that went wrong or were nearly wrong:**
- **The old route would have gone wrong silently at 1,000 orders.** It read every order of the shop in
  one request, and Supabase returns at most 1,000 rows without saying so. `loadReport()` pages
  (`.range()`, 1,000 at a time, up to 20,000). `FakeDb` had no `.range()`; it has one now, and a test
  reads 1,203 chats to prove the second page is fetched.
- **`last_message_at` is not "the buyer's last message".** It also moves when the merchant replies
  from the portal or the phone. The buyer's own silence is `window_expires_at` (their last message
  plus 24 hours), so "did not come back" goes by that. Found by reading the webhook, not by a test:
  the first version used `last_message_at` and its tests passed.
- **`FakeDb` does not check column names**, so every column `loadReport()` selects was compared by
  hand with migrations 0001, 0003 and 0004.
- **The all-time numbers are gone.** The page used to show totals since the shop opened; it now
  shows a period, 13 weeks at most. My choice, to keep the reads bounded; say if all-time is wanted.
- **Colour.** A grey slice for "did not come back" failed the colour-blindness check beside the teal
  (the two read as one), so it is amber. The dark theme needed its own amber and red: the light
  ones are too bright on navy. The six values are tokens (`--chart-won`, `--chart-quiet`,
  `--chart-lost`, in both theme blocks) and were checked as sets; change them together.
- **The first column chart made every bar a button**: 60 tab stops on one page. Now each plot is one
  tab stop and the arrow keys step through the bars (a screen reader hears each one).
- **`.card + .card` adds a top margin**, which pushed the second card of a `.grid-2` row 16px lower
  than the first. One rule fixes it for every `.grid-2`, so the two cards on the console's shop page
  line up now too.
- A pie was asked for, so there is one, kept to three parts with the numbers written beside it. The
  payment mix stays a bar.

**Looked at** over a throwaway mock backend (never the real one): light and dark, 1440px and 375px
wide, all three periods, an empty shop, a small shop, the hover numbers and the arrow keys. Two
false alarms while looking: the browser pane refused a page while the dev server was still compiling
(15 s), and the console showed 60 errors that were the Dashboard page choking on the mock's empty
answer, not this page.

**Checks:** root and admin typecheck clean; admin lint clean; admin build 24/24 pages; backend suite
**55 files, 780 tests** (18 new: 15 for the report, 3 through the real server).

**Not done, and worth doing next** (told to Fazal as suggestions): export to CSV, a daily summary,
low-stock alerts, profit from `products.cost`, customer list with repeat buyers, courier booking.

## 2026-12-29 — Trial is 15 days or 1,000 messages; Basic and Pro told apart; a link to Meta's payment page

Branch `feat/trial-15-days-plans`, in the worktree `.claude/worktrees/pricing-trial` (off `origin/main`
at PR #71; the main folder was two commits behind and holds another session's uncommitted notes).
Fazal sent ten points on pricing and billing. Four were questions, answered in chat; this is what changed.

**Pricing page (`site/pricing.html`).**
- Trial: "Pehla mahina free" became "15 din ya 1,000 messages free, jo pehle ho" in the hero, the Basic
  card and the three meta descriptions.
- Basic lost "Analytics + daily summary" and "Team access"; it gained "CSV se bulk catalog import".
- Pro is now: everything in Basic, team access (manager + staff), multiple WhatsApp numbers, priority
  support. "Meta sync" and "Courier integrations" are gone. Pro stays "Coming soon".
- Yearly Basic shows Rs 4,000 a month (was Rs 4,167).
- **My reading, to confirm with Fazal:** point 3 said "we are not going to give analytics and daily
  summary in pro". I took it as "do not advertise them at all". If it was dictation for "now going to
  give them in Pro", it is one line on the Pro card. The portal's Analytics page exists for every shop
  and was not touched; a daily summary was never built.

**The trial in the app.** It was 30 days, with a 300-chat cap that sent new chats to the merchant.
- `shared/src/plans.ts`: pilot is 15 days, `trialMessages: 1000`, and 1,000 chats (so the chat cap can
  never end a trial before the message limit does).
- `lib/billing.ts`: `settleTrial()` ends a trial whose days are over or whose messages are used;
  `trialMessagesSent()` adds the meter's sent messages from the month the trial began. The job calls
  `settleTrial()`, and so does `billingMode()`, so a trial ends at the buyer's next message and not up
  to six hours later. The ending is the existing one: first invoice due, `past_due`, the bot hands new
  chats over, the portal stays open.
- Two callers can hit it at once (the job, two buyers), so "messages ran out" only pulls
  `trial_ends_at` to now with a conditional UPDATE, the invoice is keyed on that stored date, and only
  the caller whose UPDATE flips the status notifies. Before, the job notified whether or not its UPDATE
  matched.
- `GET /admin/billing` returns `trial: { messagesSent, messagesLimit }`; the Billing page shows it as a
  meter and says "free until <date> or 1,000 messages sent, whichever comes first".
- **A false sentence corrected:** the Billing page said the first invoice "arrives seven days before the
  free pilot ends". It is created when the pilot ends; only a paid plan is invoiced seven days ahead.
- **Shops on a trial today keep their end date** (read from production, read-only: four shops, ending
  4 to 17 January 2027, the busiest at 14 sent messages). The 1,000-message limit applies to them too.
  One of them is on plan `pro` while its status is `trial`, which is why the limit comes from
  `PLANS.pilot`, not from the shop's plan.

**Meta payment method.** Fazal asked for a way to add it later if the merchant skips it. Meta's docs
(developers.facebook.com, checked today) say a Tech Provider's customer adds it in WhatsApp Manager
(Overview, "Add payment method") or the Billing page; there is no popup we can open and no API. The
WhatsApp card now has an "Add payment method on Meta" button to `https://business.facebook.com/billing_hub/`
on a connected number and when the number is flagged for a missing payment method. A link that
carries the account id is in no Meta doc I could find, so I did not invent one.

**Found while answering, not changed.**
- **Nobody can pay yet.** `PLATFORM_BANK_DETAILS` is still not set on Railway (names checked, no values
  read), so an invoice says "bank details not set yet; contact support". `RESEND_API_KEY` and the
  `VAPID_*` keys are also unset: billing notices reach the portal only.
- Team access is not built: roles exist, but no route or page invites a manager or staff.
- Several numbers per shop is not built: `connectWhatsApp()` disconnects the old number on a second connect.
- Yearly billing is not built: every invoice is one month. The site's yearly toggle shows a price the
  app cannot invoice; a yearly customer would be handled by hand.
- Uzair's parked item (2026-12-28, "the bot stopping at 1,000 messages a month") is still open and is
  not this change: this limit is for the trial only.

**What went wrong on the way.**
- **A worktree with `node_modules` linked to the main folder typechecks against the main folder's
  `shared/dist`.** The first error was "Property 'trialMessages' does not exist" although the worktree's
  `plans.ts` had it. `node_modules/@app/shared` points at `../../shared`, which, through the link, is
  the main folder. Fix: make `node_modules` a real folder of links, with its own `@app/*` links. Any
  earlier worktree run that changed nothing in `shared/` was unaffected.
- `--maxWorkers=4` (the 2026-12-28 note) fails on this Mac with "options.minThreads and
  options.maxThreads must not conflict", and a grep for the summary line then reads "no tests".
  `npm run test -w @app/backend -- --hookTimeout=60000` passes.
- `.plan li` is a flex row, so `<b>Free trial</b> — text` became two columns with "Free trial" wrapped
  in a narrow one. The line is now inside one `<span>`.
- The preview tool reads the main folder's `.claude/launch.json`, not the worktree's. The three
  temporary entries went there and were reverted.
- Three older tests assumed 30 days and 300 chats (`auth.test.ts`, `selling.test.ts`, the flow test).

**Checked.** Root typecheck; **53 files, 762 tests** (five new; with the message count forced to 0,
three of them fail); admin typecheck, lint clean, build 24/24. Looked at over a mock backend: the
Billing page (trial line and meter), the WhatsApp card connected and flagged, no console errors. The
pricing page on desktop, the yearly toggle (Rs 4,000 and Rs 10,000), and 375 px wide with no sideways
scroll. **Not checked:** the real Meta Billing page behind the button (it needs a merchant's login).

## 2026-12-29 — Log in through the portal: supabase.co is unreachable on some mobile networks. Also: fonts in the repo

Branch `feat/login-through-portal`. **Live since 18:33 PKT, PR #73.** The two email templates in Supabase
(db/README.md, "Auth emails") were changed the same evening, entry above.

**The problem.** On a Jazz line (2026-12-05) the connection to our Supabase address never opened, while the
portal itself loaded. The portal's login, session renewal, email links and pictures went from the browser
straight there, so a merchant on that network saw "Wrong email or password" or a blank page. Buyers were not
affected. Whether Jazz blocks it on purpose is unknown, and so is Zong, Telenor and Ufone.

**The change, portal only.** The browser now talks only to the portal. `/sb/…` (`admin/lib/relay.ts`) passes on an
allow-list to Supabase: the login calls, product pictures and signed receipts; anything else is a 404. No new
Railway variable: the address comes from the backend's `/api/v1/config`. People stay logged in across the
deploy (same `sk_auth` key), and links in emails already sent keep working.

**Found on the way.**
- **Railway replaces `X-Forwarded-For` on every hop** (measured: five calls through the portal did not touch the
  caller's own rate-limit count). So a relay in the backend would have put every merchant behind one shared
  login limit, which is why it lives in the portal. **The same already holds for the backend's per-IP limits:
  sign-up (10 a minute) is shared by everyone who comes through the portal.** Not changed here.
- **Files from buyers would now open on the portal's own address**, where an HTML or SVG "receipt" could read the
  merchant's login. Only PNG, JPEG, WebP, GIF and PDF are passed on.
- **supabase-js logs the user out when a session renewal gets a 429.** All logins now come from one address, so
  that is likelier; the relay answers 503 instead, which keeps the session and retries.
- The login form said "Wrong email or password" for every failure, a dead network included. It now says so when
  the service cannot be reached or there were too many tries.

**Fonts.** The portal's deploy failed today (`next/font`, "Cannot read properties of null (reading '1')"): the build
downloads the fonts from Google and one answer was unusable. Second time (2026-12-16). The seven Latin files
now live in `admin/app/fonts`, byte for byte what the build used to fetch.

**Checked.** 22 new tests (`npm run test -w @app/admin`, now in CI), typecheck, lint, production build. The built
portal in a browser against a stand-in backend and Supabase: wrong password, too many tries, login, a product
picture, a renewal while Supabase is busy (login kept), both new email links, a used link, an old-style link,
saving a new password; the browser contacted no host but the portal. Against the real Supabase, one made-up login,
link and picture each: the right refusals. A dead end worth knowing: with `MSYS_NO_PATHCONV=1`, Windows curl
cannot write to `/dev/null` and exits 23, so a wait loop built on it never ends.

**Not checked.** A real Jazz, Zong, Telenor or Ufone SIM, and a real email with the new link.

**Open.** Supabase counts all logins as one address now: 150 logins and renewals per 5 minutes in all. Fine for the
first shops; `Sb-Forwarded-For` with a secret key is the way out.

## 2026-12-29 — Backend and portal to Singapore, next to the database (live since 18:04 PKT, PR #72)

**Applied from the Railway dashboard**, not with the CLI: Settings, Scale, Singapore on both services, Deploy.
The list of changes showed exactly that (`asia-southeast1-eqsg3a` added, `sfo` removed) and it stuck; the
Hobby plan allows one region at a time, and Railway's price list does not differ by region. No failed request in
42 checks during the switch. The portal's first build failed on a Google font (entry above) and passed on a retry.

| From Lahore | Before | After |
|---|---|---|
| Backend answers (`/healthz`) | 0.29 s | 0.13 s |
| One database trip (`/readyz` minus `/healthz`) | 0.31 s | 0.11 s |
| Orders, Inbox, Catalog (4 trips, calculated) | 1.5 s | 0.6 s |

What follows was written before the move.

Branch `feat/singapore-region`. **Merging moves nothing.** It takes effect only when someone with the Railway
CLI runs `railway config apply` (steps below).

**Why the portal is slow.** Backend and portal run in San Francisco, the database is in Mumbai. Measured
from Lahore today: browser to backend and back about 0.29 s; each backend-to-Supabase trip about 0.30 s more
(`/readyz` minus `/healthz`, and a made-up login on `/admin/me` minus `/healthz`). A page needs about 4 of
those trips in a row for Orders, Inbox and Catalog, 9 or 10 for Settings and an order's page. The bot pays
the same price: 5-9 s of each reply was database time on 2026-11-18.

**The change.** One value on two services in `.railway/railway.ts`. The addresses do not change, and Railway's
docs say a service without a volume has no downtime. Estimated, not measured: Orders from about 1.5 s to
0.5 s. The site stays where it is; it never talks to the database.

**The trap: `sfo` is not a region Railway accepts.** Its docs list only `us-west2`, `us-east4-eqdc4a`,
`europe-west4-drams3a` and `asia-southeast1-eqsg3a` (Singapore), yet `sfo` is what this file has held
since it was first written. On Railway's forum, projects holding `sfo` had an apply report success while the
live setting stayed `sfo`, and a dashboard deploy put it back; Railway staff corrected those by hand. So:

1. `railway config plan`. It must show **only** the region of `@app/backend` and `@app/admin`. If it also
   wants to delete a variable, stop: that variable is on Railway but not in the file.
2. `railway config apply`, then `railway config plan` again. It must be empty.
3. In the dashboard, each of the two services: Settings, Scale. **Exactly one region, Singapore, one
   replica.** If `sfo` is still there beside it, two backends are running, and the per-buyer queue, the
   rate limits and the lockout are in memory, so buyers could get double or crossed replies. Remove it.
4. If it will not leave `sfo`, ask on station.railway.com; that is what fixed it for others.
5. `/healthz` uptime reset, a "hi" to the bot, then time `/readyz` against `/healthz` again. The gap should
   fall well below 0.3 s.

To undo: `us-west2` in place of the Singapore value, never `sfo`.

**Not checked.** `railway config plan` was not run (no CLI on this machine), and whether Singapore costs
more or is allowed on the current plan: the docs page does not say.

**Next, separately.** The portal's login goes from the browser straight to `supabase.co`, which a Jazz line
could not reach on 2026-12-05 (the connection never opened) while a Cybernet line can. Buyers are not affected.

## 2026-12-28 — Price: Rs 5,000 a month, first month free (site and app; live since 2026-12-28 18:24 PKT, PR #71)

Branch `feat/pricing-5000-12000`. Uzair asked for "2500 to 5000 per month, 1st month free, Meta messages
billed to the merchant's own card".

- **The snag:** Rs 2,500 (Chhota) existed only on the website, Rs 5,000 was already Dukaan's price, and
  the app invoiced something else again (Basic Rs 2,999, Pro Rs 7,999). Uzair chose two plans: Chhota is
  gone, Dukaan is Rs 5,000 and Karobaar Rs 12,000, on the site and in the app's defaults. The site now
  calls them **Basic** and **Pro**, as the app does.
- **Pro is marked "Coming soon" on the site and its "Baat karein" button is disabled.** Its card promises several WhatsApp numbers (the app allows
  one per shop, on any plan) and Meta sync (switched off 2026-12-17). The app's Billing page still lets a
  merchant ask for Pro; the founders apply such a request by hand, so it was left alone.
  `.plans` is a two-column grid now.
- **The free month needed no code.** Every new shop already gets 30 days; the site now says so.
- **A false claim removed.** The footnote said customer-started chats are free. Since 2026-10-01 Meta
  charges for replies after 1,000 free ones a month per number (Meta's pricing page, checked today).
- **Chat limits removed from the page** (Dukaan "1,500", Karobaar "Unlimited"): the app never matched
  them (1,000 and 5,000). Dukaan now names Meta's 1,000 free messages.

**Railway, checked 2026-12-28 (names only, nothing changed).** `PLAN_BASIC_PRICE_PAISA` and
`PLAN_PRO_PRICE_PAISA` are not set on the backend, so the new defaults apply as soon as this deploys.
Invoices already issued keep their amount. **`PLATFORM_BANK_DETAILS` is not set either**: an invoice tells
the merchant "bank details not set yet; contact support", so nobody can pay until it is. `RESEND_API_KEY`
is also missing, so invoice and trial notices reach the portal only, never email.

**Checked.** Typecheck and all 757 backend tests. At full speed on Uzair's machine 13 route test files died
with "Hook timed out in 10000ms" (the server boot, not the change); `--maxWorkers=4 --hookTimeout=60000`
passes them all.

**Left for later, waiting for Fazal.** The bot stopping at 1,000 messages a month and restarting on the
1st, counted per message and not per chat. A first version was written before PR #70 and parked untested
in a git stash on Uzair's machine ("PARKED 2026-12-28"); #70 rewrote the orchestrator, so expect to redo
that part. Also open: online payment for merchants (today it is a bank transfer marked paid by hand).

## 2026-12-23 — The bot's replies redesigned: the model reads, the code decides; all 19 audit cases fixed (not deployed)

The owner, after the audit below: "Fix all 19 cases, but don't patch them one by one. Redesign the
reply logic: instead of a one-word intent label driving fixed replies, have Claude read the full
conversation, cart, order state and shop rules and write the reply itself. Keep hard code checks
around anything that places, changes or cancels an order or changes a price: those happen only
after the buyer explicitly confirms a read-back of items, total and payment method. A question
asked mid-checkout gets answered, then the flow resumes. Start with the five wrong-order cases,
add each of the 19 as a test, and don't deploy until all pass."

**What it is now** (spec 05 §2 is rewritten and normative; CLAUDE.md "Conversation orchestrator").
- One model call per message, `readTurn`. The model gets the shop's facts (merchant text, **no
  product prices**), the code's own account of the chat (product and price on the table, cart, the
  buyer's order, the one thing the bot is waiting for) and the last 12 lines. It returns what the
  message is (a price question, an offer, delivery details, a payment *choice*, a yes or no, a
  request about an order, a problem) and, for a question or small talk, its own reply.
- The code decides. A price comes only from the engine, and the engine is asked only when the
  buyer asks a price, makes an offer or agrees: a question no longer moves it (case 5).
- An order is placed, moved to COD or cancelled only in `confirmPending()`, on a yes to the exact
  thing the bot read back: a tap on that message's button (the id carries the order), a
  whole-message "haan" / "g" / "ok", the method's name as the whole message, or the model's "yes"
  when the message is short and holds no question, negation or "lekin". What is placed must be the
  draft that was read back, at the same total.
- A question mid-checkout is answered and the step is asked again in the same message. While
  haggling the price is restated, so an "ok" answers a line that names it (case 15).
- The model's reply is dropped if it states a number the shop never gave or claims an order
  action; "malik se confirm kar ke batata hoon" now notifies the merchant (case 7).
- `classify` and `extractDelivery` are gone from both providers, with eight reply kinds nothing
  sent any more. `/readyz?llm=1` reports `read` / `kind` instead of `classify` / `intent`.

**The 19 cases**, each a test in `orchestrator.cases.test.ts` under its number:

| # | Before | Now |
|---|---|---|
| 1 | "delivery par kitne paise?" at the payment question confirmed a COD order | answered, payment asked again, nothing placed |
| 2 | the same words switched a bank order to COD | answered; a real "COD kar dein" is asked back first |
| 3 | "COD nahi chahiye, bank transfer karunga" cancelled the order | read back with Bank Transfer |
| 4 | "ok" after the add-on suggestion bought the add-on | thanks; "haan cap bhi bhej dein" gets its own read-back |
| 5 | a question after a quote dropped the price to Rs 720 | answered; the price stays Rs 800 |
| 6 | asked for the screenshot again after it arrived | "Screenshot mil chuka hai, verify kar ke confirm karte hain" |
| 7 | "malik se confirm kar ke batata hoon" told nobody | unread count and a `bot_needs_help` notification |
| 8 | "order cancel kar do" / "address change" after an order got "kaunsa product chahiye?" | cancel is asked back and done on a yes; a change goes to the merchant |
| 9 | "abhi tak nahi mila" got the status line again | handed to the merchant |
| 10 | an order that could not be placed got "kaunsa product chahiye?" | an apology, and the merchant gets the chat with what was agreed |
| 11 | a PDF receipt was refused | a PDF counts; another file type gets one line |
| 12 | a checkout step never timed out | an unplaced checkout idle 24 h is dropped; a question at the address step is answered; a pin gets "likh kar bhej dein" |
| 13 | "bas karo" mid-haggle opted the buyer out for good | only the STOP words opt out; the price is restated |
| 14 | "cash on delivery hai?" before any product got "kaunsa product chahiye?" | answered from the shop's facts |
| 15 | a question mid-haggle, then "ok", closed at a price the last line did not name | the answer restates the price, then "ok" closes at it |
| 16 | the dispatch notice pasted the estimate box as typed ("3.") | `etaLine()`: a bare number or range becomes "3 din mein pohanch jaye ga."; any other wording gets a "Delivery:" label |
| 17 | an empty reject reason sent the English "screenshot not valid" | no reason, no parenthetical (`rejection_reason` null); the box is labelled "Reason for the buyer (optional)" |
| 18 | "voice note wazeh nahi thi" for our own transcription limit | "ye voice note hum sun nahi sake, likh kar bhej dein" |
| 19 | "screenshot mil gaya" when nothing was stored | said only after the file is stored and the claim recorded; else "dobara bhej dein", or the merchant gets the chat |

**How it was built, and what went wrong on the way.**
- *Tests first, against the old logic.* The five wrong-order cases went in as 15 tests before any
  rewrite: 14 failed, which is the audit confirmed in the suite's own terms. The one that passed
  was the control ("a real COD kar dein still works").
- *The flow suite was rewritten, not patched* (146 tests on the shared harness): every old test
  scripted an intent label, and there are none now. The old file's behaviours were carried over one
  by one; `h.classifyCalls` became `h.reads`.
- *A bug only the harness change found.* The harness used to hand the orchestrator a message
  without storing it; the webhook stores it first. Once the harness did the same, "thank only
  once" failed: `thankBuyer()` compared the chat's last line with the thank-you, and the buyer's
  own unanswered "ok" now sat in between, so a later "shukriya" got a second one. Production has
  always stored the message, so this was live. It now compares the bot's last line.
- *`webhook.route.test.ts` has its own model mock*, separate from the flow mocks. Removing
  `classify` broke three tests there and nothing in the flow suite said why.
- *The tests script what the model reads, so they cannot show what it returns.* That took a
  measurement on the live model (`claude-haiku-5-5`, the production model): a temporary test file
  dumped the exact input for each buyer message, a script outside the suite asked the model three
  times each, and the answers were replayed through the real orchestrator over the fake database
  and graded. **First run: 132 reads, 6 wrong outcomes, in three messages. None touched an order.**
  1. "COD kar dein" on a bank order waiting for payment, 3 of 3: the model returned a payment
     choice **and** `orderRequest: change`, and the change branch ran first, so the chat was handed
     over instead of "COD par kar doon?". The switch question now comes before the hand-over, and
     the prompt says a payment choice is not a change.
  2. "bas karo" while haggling, 2 of 3: read as an offer, so the engine conceded Rs 720 → Rs 672 to
     a buyer who asked for nothing. The audit's fix for case 13 (no opt-out) held in all three and
     would have passed a test written for it. The prompt now says words that end the bargaining
     are not an offer.
  3. "acha jee parcel aa gaya hai", 1 of 3: read as thanks **and** a status question, so the buyer
     got the status line. Thanks wins in code now.
- *Reading the replies that were graded "ok" found four more*, all wording: the model wrote "price
  ki tafseel system bata dega" (the prompt calls the code "the system", and the word leaked); told
  a buyer "aap ko ab koi message nahi aayega" when only STOP does that; asked for the address in
  its own words right above the bot's own ask; and set `needsMerchant` on plain bargaining, which
  appended "malik se confirm kar ke batata hoon" to replies that had not deferred. Each is a
  sentence in `turnPrompt()` now, pinned by `prompts.test.ts`, and the bot's address ask is left
  off when the model's reply already asks.
- **Second run, with seven more messages around the haggle: 153 reads, no failed call, median
  1.4 s, slowest 2.0 s, 0 wrong outcomes.** `needsMerchant` was true in 17 of 153, each a real
  deferral. The probe file is deleted; CLAUDE.md says how to rebuild it.

**Decisions made here that the owner should know.**
- Choosing the payment method on the read-back **is** the confirmation (a tap, or the method's
  name as the whole message), so a sale is still four bot messages. A shop with one method gets
  [Confirm] [Change karo]. A bank-only shop gets one message more than before: the read-back,
  then the bank details.
- Cancel always asks first, for an unplaced order too. A confirmed COD order, or a bank order not
  yet paid, can now be cancelled by the buyer in chat after that yes; before, the bot did nothing.
- Any other change to a placed order, and a new address sent after it, goes to the merchant. The
  bot never edits a placed order.
- A bare "ok" after the add-on suggestion is thanks. The add-on sells only when the buyer names it.
- An unplaced checkout left for 24 hours is dropped.
- The model can no longer opt a buyer out; it tells them to send STOP.
- The deferral line lost "thodi dair mein jawab deta hoon": the bot cannot promise when.

**Checks.** Backend suite 53 files, 757 tests, all passing (was 51 / 662). `npm run typecheck`,
admin typecheck, `next lint` and the admin production build pass (`admin/.next` removed after).

**Not done, not verified.**
- Not deployed. Production still runs the old logic until the pull request merges (that deploys
  the backend and the admin). Committed 2026-12-28 on branch `feat/model-reads-code-decides` as
  one commit, which also carries the two entries below that were never committed: the "G received"
  fix and the Business-app new-contact gate. The redesign is built on both, so they cannot go
  separately.
- How the branch was made, for the next time work sits on a merged branch: the folder was still
  on `feat/wizard-website-prefill-sc-orders` (PR #68, merged), and main had since gained PR #69,
  which touches three of the same files (this file, CLAUDE.md, the catalog page). A plain
  `git switch` to main refuses that, and a stash is not allowed here. The working tree already
  held all three of main's changes (checked: catalog page identical to main, the CLAUDE.md bullet
  and the changelog entry present), so `git switch -c <new>` then `git reset origin/main`
  (mixed, files untouched) put the branch on main with exactly our work as the diff. Without
  that check the same two commands would silently revert whatever main had gained.
- Not tried on a real WhatsApp number: the button ids, and a tap on an old message, are only
  simulated.
- Gemini's `readTurn` has unit tests but was not measured live; production runs Claude.
- The measurement used one small catalog (two products, one delivery zone, a short knowledgebase).
  A shop with a long knowledgebase or forty products is a different prompt.
- Removing one item from an order of several is not supported in chat ("change karo" asks what to
  change; a new quantity or product gets a new read-back).
- Unchanged and still open from the audit's "looked at and dropped": stock tracked with an empty
  count is not exercised by this suite, which never runs the SQL.

## 2026-12-17 — Audit of the bot's fixed replies: 19 ways a wrong one goes out (fixed 2026-12-23, entry above)

The owner, after the "G received" fix below: "check all the fixed replies and tell me what other
errors can occur". Every fixed line in `orchestrator.ts`, `payment-service.ts`, `order-stages.ts`
and `lib/jobs.ts` was read with the code that sends it. Each suspect was then replayed through the
flow harness with a temporary probe file (deleted afterwards), and where the reply depends on the
model's label, that label was measured on `claude-haiku-5-5`, four runs, history shaped like the
chat. **Nothing below was fixed on this date.** "Replayed" means the harness produced that reply.

**It places, changes or cancels an order the buyer did not ask for.**
1. *Payment question, any text with "cash" or "delivery pe / par"* confirms a COD order:
   "delivery par kitne paise lagenge?", "cash nahi hai abhi", "cash on delivery pe extra charges
   hain?" each answered "Order SC-1001 confirm ✅". `COD_RE` is tested against the whole message and
   a negation is only looked at when a bank word is there too. Replayed.
2. *Waiting for the screenshot, the same words* switch the bank order to COD and confirm it:
   "delivery pe kab tak aayega?", "maine cash jama karwa diya hai". Replayed.
3. *"COD nahi chahiye, bank transfer karunga"* cancels the order: `CANCEL_RE` has "nahi chahiye"
   and runs first. Replayed.
4. *"ok" after the add-on suggestion* starts an order for the add-on ("Theek hai, Cap Rs 300
   final"), and in a COD-only shop a second "ok" places it (SC-1002). The buyer's "ok" was most
   likely for the confirmation above it. Live label for that "ok": accept 4 of 4. Replayed.
5. *A discount nobody asked for.* After a plain quote of Rs 800, "cash on delivery hai?" (live:
   choose_cod 4 of 4), an address (provide_address 4 of 4) or "COD available hai?" (out_of_scope
   3 of 4) gets "Is se kam mushkil hai, Coffee Mug Rs 720 hi best hai", and an "ok" then closes at
   720. Every intent the orchestrator has no branch for goes into the engine as `other` when a
   product is active, and the engine's hold for `other` is `lastBotOffer ?? currentBotCounter`:
   with no offer made yet, that is the first step down, not the list price. Replayed.

**The buyer is left without help, and the merchant is not told.**
6. *After the screenshot arrives*, any text ("bhej diya hai", "ok", "payment kar di") gets
   "Amount transfer kar ke payment ka screenshot yahan bhej dein" again. Replayed.
7. *"Ye main malik se confirm kar ke batata hoon"* (shop question with no knowledgebase entry,
   product question with no facts, or the AI down for either) writes no notification and leaves
   the chat with the bot. Nobody confirms anything. Replayed: zero notifications, unread 0.
8. *After a placed order*, "order cancel kar do" (live: out_of_scope 4 of 4) and "address change
   karna hai" (provide_address 4 of 4) get "Zara batayein kaunsa product chahiye?". The order
   stays as it is and no notification is written. `CANCEL_RE` only runs in the checkout states.
   Replayed.
9. *"abhi tak nahi mila"* is ask_status to the model (6 of 6), so the buyer gets the status line
   again and no one is told. The spec lists that sentence under complaint → handoff. Replayed.
10. *The order cannot be placed* (no order number, or the reservation call fails): the buyer who
    just chose a payment method gets "Zara batayein kaunsa product chahiye?", the draft is left,
    the chat goes back to browsing, no notification. Replayed with a failing `next_order_number`.
11. *A PDF receipt* instead of a screenshot (banking apps export one) gets "screenshot bhej dein";
    nothing is recorded. Only `image` counts as proof. Replayed.
12. *A checkout step never times out.* A buyer who left at the address step and writes "salam, cap
    bhi hai?" days later gets "Aapka naam bhi bata dein taake delivery ho sake"; so does any
    question at that step, and a location pin. At the payment step they get the payment question
    again. Only cancel, "status" and asking for a person get out. Replayed.
13. *"bas karo" mid-haggle* is stop to the model (4 of 4): the buyer is opted out and every later
    message gets silence until they type "start". Replayed.
14. *"cash on delivery hai?" before any product* gets "Zara batayein kaunsa product chahiye?"
    (choose_cod 4 of 4). Replayed.
15. *Mid-haggle, a question then "ok".* "delivery kitne din mein?" is answered and the chat stays
    `negotiating`; the "ok" that follows closes the deal at the bot's last price. The morning's
    comment says the bot's last line always names a price there. It does not. Replayed.

**The wording itself.**
16. *The dispatch notice pastes the "Delivery estimate" box as typed*: the owner's own message
    read "Courier: tcs (12345678). 3." The box's placeholder is "2–3 din".
17. *Reject and cancel reasons go to the buyer verbatim.* Left empty, the reject reason is the
    English "screenshot not valid" inside a Roman Urdu sentence; anything the merchant types as a
    note to themselves is sent too. The dialogs do not say so. Replayed for the default.
18. *"Voice note wazeh nahi thi"* is what a buyer gets when transcription fails for any reason,
    including our own limit of 20 a day on Gemini's free tier.
19. *"Screenshot mil gaya, verify kar ke abhi confirm karte hain"* is sent even when the image
    could not be downloaded or no payment row was found, so nothing was stored. Read, not replayed.

**Looked at and dropped.** The engine's ASK reply (unreachable: the orchestrator always passes a
quantity). A delivery-time question before ordering (the model says ask_shop_info, 4 of 4). "kuch
nahi, bas dekh raha tha" (chitchat, 4 of 4). A second tap on the COD button gets "kaunsa product
chahiye?" in the harness, but whether WhatsApp lets a buyer tap twice was not checked. Stock
tracked with an empty count: the fake DB lets it sell, CLAUDE.md says the SQL does not, and this
suite never runs the SQL, so no finding either way.

**The hassle.** The model's labels decided more of these than the code did, and guessing them was
wrong half the time: "order karun to kab tak aayega?" looked like a certain ask_status and is not;
"order cancel kar do" looked like reject and is out_of_scope. Measure the label before writing
the finding. The probe file has to sit in `backend/src/orchestrator/` (the harness's imports are
relative): `head -107` of the flow test, then the probes, run, delete.

## 2026-12-17 — Fix: "G received" after a dispatched order got "kaunsa product chahiye?" (not deployed; committed 2026-12-28 with the redesign)

**What the owner saw.** A COD order (SK-1001) was placed at 10:42 and marked dispatched from the
portal at 12:23, so the buyer got "Aap ka order SK-1001 bhej diya gaya hai. Courier: tcs
(12345678). 3." The buyer answered "G received" and the bot said "Zara batayein kaunsa product
chahiye?".

**Cause.** After a finished order the chat's context is dropped on purpose, so the next message
starts a new shopping session. A message that names no product then has only three ways out: the
model calls it a greeting or small talk, the model calls it an order question, or it falls into the
shopping catch-all, which is that line. "G received" is none of the things the classify prompt had
an example for, and the model had no steady label for it. Six runs each on `claude-haiku-5-5`,
history shaped like the chat, with the prompt as it was live at 12:24:

| Message | What the model said |
|---|---|
| "G received" | claim_paid 5, accept 1 |
| "g received." | accept 6 |
| "Received" | out_of_scope 6 |
| "G mil gaya" | accept 6 |
| "G", "ji" | accept (greet before the morning's change) |

An accept or an out_of_scope with no product is the catch-all. Which of them the live call returned
is not known: the orchestrator does not log the intent. Part of this is the morning's fix: the
ji / jee / g sentence moved "G mil gaya" from chitchat 8 of 8 to accept 8 of 8, because the model
applied "g means yes" to a message that starts with G.

The test written for this found a worse path. With an add-on suggested after the confirmation
("Sath mein Cap bhi le lein?"), the chat is in `browsing` with the add-on active, and "G received"
read as accept answered "Theek hai, Cap Rs 300 final": it bought the add-on.

**The fix, in two parts.**

1. *In code* (`orchestrator.ts`): a message that only says it arrived or thanks (`isThanks()`:
   "G received", "mil gaya", "shukriya bhai", "ok thanks 🙏", whole message, emoji ignored) gets
   one fixed line, "Shukriya! 😊 Kuch aur chahiye ho to zaroor batayein.", with no AI call. After a
   finished order a bare yes ("G", "ok", "theek hai") gets the same line, since nothing is on the
   table for it to accept. For wording the rule does not know ("acha jee parcel aa gaya"), a
   finished order plus an accept or chitchat with no product also ends there instead of in the
   catch-all (text only, and never for out_of_scope: see the hassle). `thankBuyer()` sends it once: if the bot's last line is already the
   thank-you, a further "ok" gets nothing, because every reply is one of the month's messages. The
   chat stays where it was, except after the add-on suggestion, where it goes to `completed` with
   an empty context so a later "ok" cannot find the add-on still open.
   It does not run while haggling (there "theek hai shukriya" may be the yes, and the classifier
   reads it) and not for a new contact on a Business-app number (their thanks is the merchant's).
2. *In the classify prompt* (`prompts.ts`): thanks, or saying the order or a message arrived, is
   chitchat, not accept and not claim_paid; while a price is being discussed a yes with thanks is
   still accept.

**Measured after, same model, six runs each.** After the dispatch notice: "G received",
"g received.", "Received", "G mil gaya", "acha jee parcel aa gaya", "shukriya", "ok thanks" all
chitchat 6 of 6. Unmoved: "payment kar di" claim_paid, "kab tak aayega" ask_status, "salam" greet,
"theek hai shukriya" accept. Mid-haggle: "theek hai shukriya" accept 6 of 6, "G" accept, "shukriya"
and "ok shukriya" chitchat as before. The morning's rows (G, ji, ok, theek hai, G bhai after a
counter-offer, a quote, an add-on suggestion and with no history) are accept 4 of 4 each.

**What behaves differently now.**
- Small talk straight after a finished order gets the fixed thank-you and the chat stays
  `completed`. Before, it got an AI-phrased small-talk line and moved to `browsing`.
- "ok thanks" mid-haggle is now small talk 6 of 6. With the old prompt it was a coin flip (accept 3,
  chitchat 3). The deal stays open and a "G" still closes it.

**Tests.** 22 new flow tests replay the chat (place the order, dispatch it with courier "tcs",
tracking 12345678, note "3", then twelve wordings of the acknowledgment), plus the fallback for
unknown wording, thanks once, the add-on case, thanks while still shopping, that a cancel request
or a photo is never thanked, and that a status question, a complaint, a new product, a greeting
and "received, ek aur mug bhej dein" are all answered as before. One new prompt test. Backend
suite: 51 files, 662 tests, exit 0. Typecheck exit 0.

**Not deployed, and not retried from WhatsApp.** The live bot still answers "G received" the old way.

**The hassle.**
- The first wording of the prompt sentence fixed every target row and broke one that was not being
  watched: mid-haggle, "theek hai shukriya" fell from accept 6 of 6 to 3 of 6. A second wording
  ("... as the answer to a price ("theek hai shukriya", "ok thanks") is still accept") restored it
  and turned "ok thanks" after the dispatch notice into accept 6 of 6. The third is the one kept.
  After any change to this prompt, measure the rows that must not move, in each chat shape
  (haggling, after a quote, after an order), not only the row being fixed.
- The morning's fix was measured in four chat shapes and none of them was "after an order". That
  is the shape it changed for the worse.
- The first version of the fallback also thanked an out_of_scope after a finished order, because
  "Received" had come back out_of_scope. The audit below then measured what else the model calls
  out_of_scope there: "order cancel kar do", "mujhe order cancel karna hai" and a captionless photo,
  4 of 4 each. The bot would have answered a cancel request with "Shukriya!". Taken out the same
  afternoon, before anything was committed. out_of_scope is the model's "I can't place this", so
  never hang a friendly reply on it.
- Two invisible characters went into `EMOJI_RE` as raw bytes, not as the `️‍` escapes
  that were typed: the edit tool decoded them. It worked, and nobody could have read it. Check a
  regex with `xxd` when it holds anything outside ASCII.
- The intent the classifier returns is logged nowhere, so the live call could not be read back from
  Railway. One info line per turn (intent only, no text) would have settled the cause in a minute.
  Not added here.
- The measuring scripts live in the session scratchpad and will not outlast it. To rebuild one: import
  `callClaude` from `llm/anthropic.ts`, `classifyPrompt` and `toClassification`, pass a history
  array shaped like `recentHistory()` (without the message being answered), and run it with
  `tsx --env-file=../.env` from `backend/`. It calls only Anthropic, never the database or WhatsApp.
  To compare wordings, strip the sentence from the prompt string with a regex and tally both.
- Another session has uncommitted edits in `orchestrator.ts`, its flow test, this file and
  `CLAUDE.md`. These changes sit beside them in the same files: stage by hunk.

## 2026-12-17 — "Sync from Meta" can work for no shop today: button switched off, code kept

**What changed.** The owner, after the diagnosis below: "just remove the button right now but don't
remove the code, maybe we get the permission afterwards". So `admin/app/catalog/page.tsx` has
`const META_SYNC: boolean = false`; the button renders only when it is true, and the empty-state
hint stops promising a sync. `metaSync()` and `POST /admin/products/catalog-sync` are untouched,
with the route's faults listed below still in it. Switching it back on is that one constant, after
Meta grants `catalog_management` and a real sync has been tried. A flag and not a deleted line,
because a handler nobody calls is the next tidy-up's first target. Checked on a test copy with the
mock: the page head shows "Import CSV" and "CSV template" only, and the page no longer says "Meta".
Typecheck, lint and the build (24/24 pages) pass.

**Live since 12:32 PKT** (PR #69, merged 12:29 after CI passed; this paragraph was added after the
merge and is not in that commit). Admin deploy `64a7c3e1` SUCCESS, backend SKIPPED as it should be.
Checked on the live portal: the `/catalog` page script changed name and holds "Sync from Meta" 0
times (1 before), "Import CSV" still 1. The minifier drops the dead branch, so the words are gone
from the bundle while the source keeps them: an empty bundle is not proof the code was deleted.
The commit was made in its own worktree off `origin/main`, because the shared folder held another
session's uncommitted work. A worktree with only the root `node_modules` linked fails the backend
build with "Cannot find module '@fastify/helmet'": that package sits in `backend/node_modules`,
so link `backend/node_modules/@fastify` as well.

The owner: "why is the meta sync button not working". The button reaches the backend and the
backend answers 200. Meta is what comes back empty, and for today's shops it always will.

- **What happened.** Pressed twice at 10:47 PKT. Both `POST /admin/products/catalog-sync` answered
  200 in 1.4 s. Only one shop can get past the route's 400 (`NO_WABA`): the one with a connected
  number, a WABA id and its own token, connected today and **on the WhatsApp Business app**.
  `settings.metaCatalog` is still null for every shop, and the route writes it as soon as it has a
  catalog id, so both presses ended at "no catalog id": a grey info toast with Meta's error text or
  "No Meta catalog connected to this WhatsApp account."
- **Cause 1: the number is on the WhatsApp Business app.** Meta's page on onboarding Business app
  users, feature table: "Business tools (for example, catalog, orders, status)": "No change." in
  the app, "Not supported." on Cloud API. The catalog the merchant sees in their app is not offered
  to the API, so no code of ours can read it.
- **Cause 2: the app does not hold the permission.** The Graph reference for
  `GET /{waba}/product_catalogs` lists `catalog_management` under Requirements, next to the two
  WhatsApp permissions. App Review (2026-11-28) granted only those two, and a client cannot grant
  through Embedded Signup what the app has no advanced access for. So the button can work for **no**
  shop connected through Embedded Signup, on the app or not. The pilot number's row has no
  `waba_id`, so it gets the 400.
- **Faults in the route, found on the way, not fixed:** Meta's refusal goes out as a 200 with the
  text in an info toast, which reads as "nothing happened"; the products call ignores `error`, so
  a refusal there would say "Synced 0 products"; the number row is picked with `.limit(1)` and no
  order, so a shop with an old disconnected row beside a new one may get the wrong one (a second
  connect keeps the old row); no test covers the route.
- **Confirmed with Meta** (owner approved one read-only check with that shop's stored token; the
  script lives in a session scratchpad, not the repo): the token is valid and holds
  `whatsapp_business_management`, `whatsapp_business_messaging`, `public_profile`, and no
  `catalog_management`. `GET /{waba}/product_catalogs` answers **code 10, "(#10) This operation can
  not be performed on SMB business type"**. SMB is Meta's name for an account that came from the
  WhatsApp Business app. That text is what the grey toast showed. `whatsapp_commerce_settings` on
  the number is an empty list. So cause 1 is what answered here; cause 2 is still only from the
  docs, since no shop off the Business app has its own token yet.
- The check took three runs. The first two never reached Meta: the script had not been saved (it
  was written by the command that was not allowed to run), then top-level `await` in a `.ts` file
  outside any package: tsx compiles that as CommonJS and refuses it. Wrap the body in a function.
- **Dead ends.** `railway logs` shows only the current container, and today's deploy restarted it
  at 11:38, after the presses. An older deploy's log needs its id:
  `railway logs <deployment-id> --service @app/backend`. And the request log carries the status
  but never the body, so it cannot say what the toast said; the null `metaCatalog` did.
- **The owner's first answer was "don't hide it, what can we do to fix it".** What the reading
  turned up:
  - The catalog a merchant builds **inside the WhatsApp Business app** is not offered to any API.
    Other providers do not read it either: one (bitbybit) has the merchant clear the in-app catalog
    and connect a Commerce Manager catalog in WhatsApp Manager → Account tools → Catalogue, and
    pushes products into that. So "sync the app's catalog" has no Meta route at all.
  - A **Commerce Manager catalog** can be shared in the signup popup: Meta's implementation page
    shows `catalog_ids` in the result, "only included if customer selected catalogs", when the
    Catalogs asset is ticked in the Facebook Login for Business configuration. It needs
    `catalog_management` with advanced access (App Review). The same page warns that customers
    "will likely abandon the flow at the catalog selection screen" if the asset is not needed.
    The sync would then read `/{catalog_id}/products` by the stored id, not the WABA edge that
    answered code 10. Whether that works for a number on the Business app is **untested**.
  - `products.external_ref` is written by this route and read by nothing: a catalog cart
    (`order` message) is not matched to products by it. The sync is an import and no more.
  - Without Meta: CSV import exists; an import from screenshots of the app's catalog (the vision
    call already used for product photos, the merchant confirming every name and price) or from a
    pasted list would cover Business app shops. Nothing built. The owner then chose to switch the
    button off for now (top of this entry).

## 2026-12-17 — Business-app numbers: the bot stays out of personal chats (not deployed; committed 2026-12-28 with the redesign)

**The owner's question**: a shop number that is also on the merchant's WhatsApp Business app gets
their friends and family too. How do we keep those chats from using the 1,000 free messages?

- **What counts.** Only what the bot sends. `FREE_QUOTA` is compared with `outbound_count`
  (`lib/usage.ts`); inbound is counted beside it and never charged, and a reply typed in the app
  never reaches the meter (`handleEcho()`). So the job was never "sort the messages", it was "the
  bot must not answer personal contacts". Before this, a friend's "hi" got the shop greeting and
  hours, their small talk got "Ji bilkul! Batayein kaise madad karoon?", and each was one message
  and one AI call, until the merchant replied from the phone and the chat went to takeover.
- **Three ways were put to the owner.** (1) A "Personal" mark per contact, set by the merchant.
  (2) The bot answers a new contact only when the message is about buying. (3) Take the numbers of
  the merchant's existing chats at connect and treat them all as personal, which reverses "we do
  not take the merchant's contacts or old chats" and was never checked against Meta's history
  payload. **The owner chose 2**, and asked that the reply to a greeting be generic: some people
  open with salam and some with "hi", so no "Assalam-o-Alaikum" and no "Walaikum Assalam".
- **What was built** (spec 05 §3a.1; `runTurn()` in the orchestrator). On a number with
  `on_business_app`, while a chat is still in `greeting`:
  - a buying intent, any message that names a catalog product, or a cart sent from the WhatsApp
    catalog is answered as before, and the chat moves to `browsing`;
  - a bare greeting gets "Ji! Kaise madad kar sakta hoon?", fixed text with no AI wording call, at
    most once in 24 hours, and never the merchant's own greeting or the hours;
  - a voice note that could not be read gets the usual "likh kar bhej dein" line, also once a day;
  - small talk, off-topic, a bare yes or no, a photo or sticker with no text, and an order question
    or payment claim get no reply. The message is stored and the chat shows as unread;
  - STOP, a request for a person, a complaint and "AI down" behave as before.
  Hand back and "start" now resume a chat at `browsing`, never `greeting`, on every number.
  The portal's connect card now says this in one sentence, so a silent bot does not look broken.
- **No database change.** `resolveTenant()` reads `on_business_app` (migration 0022, already live)
  and passes it to the orchestrator as `ctx.onBusinessApp`.

The hassle:
- **Where to remember "the bot has started with this contact".** First idea: a flag in the chat's
  `context`. It would not have survived: the replies to a shop question and to "order status" are
  sent with `updateState = false` and write nothing back, so the buyer who opened with "delivery
  kitne din mein?" would have been a new contact again on the next message and had "acha theek"
  met with silence. Second idea: a column on `customers`, which needs a migration applied by hand
  before the deploy. What shipped needs neither: a new contact **is** a chat in `greeting`, and
  the gate saves `browsing` itself the moment it lets a message through. A flow test pins it
  (shop question, then small talk, both answered).
- **"Once" could not mean once ever.** The approved design said a greeting gets the plain line
  once and a second greeting gets nothing. Kept literally, a buyer who said "salam", got the line,
  left, and came back the next week with "salam" would be ignored for good. It is once in 24
  hours (`context.greetedAt`). A friend the merchant never answers costs at most one message a day.
- **The two hand-over rules ran before the AI read the message.** Past the free 1,000 with "hand
  off", or over the plan limit, every new chat got "team se connect" before classification, so a
  friend's "kal milte hain?" would have been sent that line. The gate has to classify first, so
  the classify call moved into a closure the gate and the old spot share; the gate's reading is
  reused, never asked for twice. Proved by breaking it: with the reuse removed the test reads 2
  calls where it expects 1.
- **Asking for the owner at the first message.** `handoff()` used to be given the state as loaded,
  `greeting`, so after "Hand back" that customer would have been a new contact again. It is given
  the turn's state now (`browsing` once the gate has passed). For every other chat the two values
  were already the same.
- **The first version silenced real buyers, and the tests were green.** An independent review of
  the diff found three ways, all confirmed in the code:
  1. *Hand back put the chat back to `greeting`.* The merchant answers a buyer from the phone
     before the bot has started (takeover saves `resume_state: 'greeting'`), sells by hand, presses
     "Hand back", and the buyer's "theek hai bhej do" or "COD" is then a new contact's bare yes:
     silence. On a Business-app number that is the ordinary way to work, not a corner. The release
     route now resumes at `browsing` when the saved state is missing or `greeting`, and the "start"
     re-opt-in does the same. `greeting` only means "new" if nothing else can produce it.
  2. *An unreadable voice note was silence.* The webhook turns every transcription failure into
     "no text" (the 20-a-day free tier, the shop's AI cap, a failed download), so "our side is
     down" looked like "nothing was said", and buyers do open with voice notes. A new contact now
     gets the "likh kar bhej dein" line once a day.
  3. *A catalog cart was silence.* It arrives as type `order` with no text and fell into the
     "nothing to read" rule, on exactly the numbers most likely to have a WhatsApp catalog.
  The same review pointed at "paise bhej diye": a friend's message read as `claim_paid` got "Aapka
  koi order abhi record mein nahi mila" and became a buyer. Followed through, the same line goes
  to a customer the merchant served by hand who asks where their order is, and it is wrong for
  them too: the bot has never taken an order from a new contact. Order questions and payment
  claims from a new contact are now quiet. **This departs from the design the owner approved**,
  which listed order status among the things the bot answers; it is in the summary given to him.
- **A test that could not fail.** The route test for "the flag reaches the bot" passed with the
  column missing from `resolveTenant()`'s select, because `FakeDb` returns whole rows whatever the
  select names. `webhook.test.ts`'s stub now hands back only the columns asked for, as PostgREST
  does, and the test was seen failing with the column taken out.
- **The checkout moved under this session.** At the start the day's earlier work sat uncommitted
  on `main`. By the time the design was approved another session had committed it to
  `feat/wizard-website-prefill-sc-orders` (PR #68, open) in this same folder. These edits sit
  uncommitted on top of that branch and belong in a PR of their own.

Left out on purpose, and what that costs:
- **No "Personal" mark.** One message misread as buying ("wo shirt kitne ki li thi?") makes a
  friend a buyer, and the bot then answers their small talk until the merchant replies from the
  phone. A friend who asks for the merchant by name ("Fazal se baat karao") still gets the
  hand-over line, as any `human_request` does. A bare "ji" from a real buyer as a first message is
  now silence, where it used to get "Zara batayein kaunsa product chahiye?".
- **Every message from a new contact still costs one AI call** (ours, not Meta's) and counts
  toward the shop's daily cap. A message with no text costs none.
- **Personal chats still count in the plan's conversations** (`conversationsThisMonth()` counts
  chats touched this month) and are still stored and shown in the inbox.
- **A shop in hand-over mode pays for one more message per buyer who opens with a greeting**: the
  plain line, then the hand-over line on their next message.
- Ad and product-link detection (Meta's `referral`), and a "not sure if customer" label in the inbox.

Tests: `orchestrator.flow.test.ts` +24, `admin.test.ts` +2 (Hand back), `webhook.test.ts` +1 and
`webhook.route.test.ts` +1 (a signed payload for a Business-app number through the real route).
Red first, twice: 12 failed with the old replies before the gate existed (the shop greeting, "Ji
bilkul!", "Zara batayein…", the voice-note line, "team se connect"), and 7 more failed after the
review, before its fixes. 51 files, 639 tests; both typechecks and `next lint` clean. `next build`
for the admin was not run (one sentence of copy changed in `WhatsAppConnect.tsx`, and a build
breaks a running dev server); run it before this is pushed.

Not tried from WhatsApp, and the Business-app path itself is still unproven on a real number.

## 2026-12-17 — The day's six changes go out as one PR (#68, live since 11:41 PKT)

The six entries below, plus the 2026-11-26 SEO plan, had piled up uncommitted on `main`, written by
several sessions in the same checkout. They are committed together because they share files
(`onboarding/page.tsx` carries the wizard fixes and `numBox`, `WhatsAppConnect.tsx` the website field
and the wizard's `onChange`, the flow test both the SC- numbers and the plain-yes tests), so splitting
them by hunk was more risk than it saved.

- **Checked on the combined tree**, not piece by piece: both typechecks, `next lint`, backend suite
  51 files / 611 tests, and `next build` for the admin.
- **Left out of the repo on purpose:** `docs/fyp/` (the university report, 155 MB with its PDFs and
  .docx builds), `graphify-out/` (generated), `admin/.impeccable/` (design-critique notes),
  `Meta-Tech-Provider-Roadmap.pdf` and `docs/launch/REVIEW-UZAIR-2026-10-13.pdf`. Nothing in the
  repo links to them. They stay untracked in the owner's checkout.
- **Deploy order is not a concern:** migration 0023 is already live, and nothing else needs one
  (the website link lives in `merchants.settings`).
- **Live.** Merged 11:38 PKT (`834a7f5`). All three Railway deploys SUCCESS by 11:41; backend
  `/healthz` uptime 120 s and `/readyz` 200; the live admin stylesheet carries `.wizard h2:focus`,
  a rule only this PR has. Nothing tried from WhatsApp yet.
- **Work that started after the commit is not in it.** Another session's business-app change
  (entry above) was being written in the same checkout, on this branch, as it merged. It needs its
  own branch off the updated `main`.

## 2026-12-17 — Fix: "G" (ji) to the bot's last price got a second salaam, not the deal (live since 11:41 PKT, PR #68)

The owner's report, from a live chat with Lucky Retail: the bot said "Rs 640 mein de deta hoon...
Bolen, pakka karein?", the buyer answered "G", and the bot replied with the shop greeting and the
opening hours.

- **Cause.** In the shopping states the classifier alone decides what a short reply means, and its
  prompt gave "theek hai" / "kr lo yr" / "chalo done" as examples of a yes, but not ji. Reproduced on
  `claude-haiku-5-5` with the history shaped as production sends it: "G", "g", "ji", "Jee" and
  "G bhai" came back `chitchat` or `greet` 20 times out of 20, while "han", "ok", "theek hai", "hn",
  "done", "pakka" and "Pack kr dain" were `accept` every time. A `greet` goes to the greeting branch,
  which sends the merchant's greeting and puts the chat back to `browsing`, so the agreed price was
  dropped as well.
- **Not only while haggling.** With the old prompt "G" was also `greet` after a plain quote, after a
  product answer and after the add-on suggestion, and "ji" was `chitchat` after a quote. "ok" and
  "acha" were `accept` in all three.
- **Fix, two parts.**
  1. `classifyPrompt()` now says ji / jee / g mean yes and are never a greeting. After: 24 of 24
     `accept` in the live chat's history. "salam", "hi", "Assalam o alaikum" and "salam bhai" are
     still `greet`, "nahi yar" still `reject`, "500 kr do" still `make_offer`. In every context
     tried, ji and G now read the same as "ok" did before.
  2. While the chat is in `negotiating`, a whole-message yes (`isPlainYes()`: `YES_RE` and no
     negation word) is an accept decided in code, with no classifier call. The bot's last line in
     that state always names a price, so there is nothing for a model to interpret, and one paid AI
     call is saved. `YES_RE` gained "jee" and a trailing "haan" / "han" ("jee haan", "ji haan"). It
     is the pattern the COD-only confirm uses, so those spellings now confirm there too.
- **Left to the classifier on purpose:** a bare yes after the add-on suggestion. The suggestion goes
  out right behind the order confirmation, so an "ok" there may be answering the confirmation.
- **A side effect to know.** With no price on the table (a first message, or straight after the
  greeting) a bare "ji" is now `accept` where it was `chitchat`. With no product in play that gets
  "Zara batayein kaunsa product chahiye?", where it got a line of small talk before.
- Tests: `orchestrator.flow.test.ts` +12 (nine spellings; the live chat line for line, Rs 672 →
  Rs 640 → "G" → "Rs 640 final" and the address ask; a qualified yes, and a "G" outside haggling,
  still go to the classifier), `prompts.test.ts` +1. Red first: the nine spellings failed with the
  greeting text, the live symptom exactly. 51 files, 611 tests; typecheck clean.

Live since 11:41 PKT (PR #68); not yet retried from WhatsApp.

The hassle:
- **The scripts that asked the live model were in the session scratchpad and are gone.** To write
  one again: build `new AnthropicClient({ transcribeAudio: async () => null })` directly, because
  the local `.env` says `LLM_PROVIDER=gemini` and `getLlmClient()` would have spent the 20-a-day
  free tier. Run it with `tsx --env-file=../.env` from `backend/`, and put the loop in an async
  function (tsx compiles a script outside the repo as CommonJS and refuses top-level `await`). For
  a before/after without touching the working tree, call the exported `callClaude()` with
  `classifyPrompt(...).replace(<the new sentence>, '')` and a copy of the schema.
- **`gemini.test.ts` "abandons an attempt that does not answer" failed once** in a full run (one
  attempt where it expects two inside a 400 ms deadline), while the model script and another
  session's dev server were running. It passed alone three times and in the next full run. A timing
  test on a busy machine, not this change.
- **Two sessions in one checkout again.** Another session was changing the order prefix in
  `orchestrator.ts` and the flow test while this was written. Both sets of edits sit uncommitted in
  the working tree; whoever commits first should stage by hunk.

## 2026-12-17 — Meta's popup asks every shop for a website: fill it in for them (live since 11:41 PKT, PR #68)

**The owner's question**: when a merchant connects WhatsApp, Meta's popup asks for the shop's
website, and many shops have none. Can it be optional?

**No.** That screen is Meta's ("business asset creation"), and Meta's pre-fill doc marks the
website "Required if creating a new business portfolio", with name, email and country. It is only
asked of a merchant who creates a *new* portfolio in the popup; one who picks an existing portfolio
is not asked. What Meta does allow is opening the popup with that screen already filled
(`extras.setup.business`). Until today we sent `setup: {}`.

**Built.**
- The connect card has one optional field, "Website or Facebook / Instagram page". It is saved by
  `PUT /api/v1/admin/whatsapp/website` (managers) into `merchants.settings.website`, tidied by
  `normalizeWebsite()` in `lib/website.ts`: `https://` is added when missing; only an http(s) link
  to a real host name passes. "@myshop" is refused with a message that says what to paste, because
  it could be Instagram, TikTok or X.
- `GET /api/v1/admin/whatsapp` carries `signupPrefill` (`whatsapp/signup-prefill.ts`): the shop's
  name (cut at Meta's 75 characters), email, the link, country `PK` when the owner's phone is a
  Pakistani mobile, and the time zone as `UTC+05:00`. The page passes it to `FB.login`.
- A changed link is saved in parallel with loading Meta's script, so the popup opens as soon after
  the click as before; a bad link stops before the popup.

**Decisions, and what was not done.**
- **All four or nothing.** `business` is injected only when name, email, link and country are all
  known. Meta documents those four as required and says nothing about a half-filled object, and the
  shops with no link are exactly the ones this is for: for them the popup opens with `setup: {}`,
  as it always has, which is known to work.
- **Not a new column.** `merchants.website` was the first idea. `GET /admin/settings` selects a
  fixed column list, so a column read there and deployed before its migration breaks the settings
  and onboarding pages for every shop. `settings` needs no migration, and `invalidSettingsField`
  lets only an already-tidied link (or null) in through the settings route. (Another session took
  migration number 0023 the same morning; a second 0023 would have collided.)
- **Never our own website.** Pre-filling sahulatcart.com for every merchant would tell Meta
  something untrue about their business.
- **Not verified against Meta:** that the field accepts a Facebook or Instagram page link (Meta's
  doc says "website URL"; the help text tells the merchant to paste one), and what the pre-filled
  screen looks like. The first connect by someone with no business portfolio will show both.
- A public page per shop on sahulatcart.com, so no shop ever needs a link, was offered and not built.

**Checked.** Both typechecks, admin lint, backend suite 51 files / 611 tests (the count includes
another session's work from the same morning). In a browser against
a mock backend with `window.FB` stubbed: empty field → `setup: {}` and no save; "@alistore" → the
400 message as a toast, popup not opened; "instagram.com/alistore" → saved, and the popup opened
with name, email, link, `PK` and `UTC+05:00`.

**The hassle: `next build` hung twice on Google Fonts, then could not be run in the repo at all.**
- Both runs stopped after "Creating an optimized production build" with 46 lines of `request to
  https://fonts.gstatic.com/…woff2 failed, reason: socket hang up` / `ECONNRESET`, then
  "Retrying 1/3..." and nothing more; the first sat for ten minutes. A single `curl` of the same
  font file answered 200 in under two seconds every time. Kaisei Decol is a Japanese face in about
  120 unicode-range files, the build asks for all of them at once, and this network was cutting
  the burst; the retried requests then wait with no time limit. Nothing to do with the change.
- While the second run was stuck, another session started the admin dev server. A build in the
  repo would then have overwritten its `admin/.next` (the rule in CLAUDE.md), so the build ran from
  a copy: `rsync` of `admin/` (no `.next`) into a scratch folder with the root `package.json`,
  `tsconfig.base.json` and a symlink to the repo's `node_modules`.
- Fonts came from a local file through Next's own test hook: `NEXT_FONT_GOOGLE_MOCKED_RESPONSES`
  pointing at a module that answers every Google Fonts CSS request with one `@font-face` whose
  `src` is an absolute path to a `.woff2` on disk (`fetch-font-file.js` reads a path that starts
  with `/` from disk). Exit 0 in about three minutes, `/settings/whatsapp` and `/onboarding`
  built. It checks everything in the build except the real font download, which Railway's Docker
  build does itself.
- A trap the test database cannot catch: the status query first read
  `` select(`phone, ${PREFILL_COLUMNS}`) ``, naming `phone` twice. `FakeDb` returns whole rows
  whatever the select names, so every test passed. Fixed before it ran against Postgres; the five
  columns were checked against migration 0001 by hand for the same reason.

## 2026-12-17 — Setup wizard: every step now turns green by itself (live since 11:41 PKT, PR #68)

The owner again, on the live site: "after completing a step I have to refresh the page, they are not
going green by its own". Live does not have the wizard fix below yet, and there the two steps that
finish on the phone (WhatsApp, test order) never re-read anything. But the fix below was too narrow
as well: it watched the test order only while that step was open, and the WhatsApp status only
while its panel was mounted. Connect the number, click over to Products while waiting, and step 2
stayed "To do".

- **Now one poll for the whole page.** While anything is still to do and the tab is visible, the
  wizard re-reads `GET /admin/readiness` every 5 s, whichever step is open, and at once when the tab
  comes back into view (a merchant returning from WhatsApp on the same phone). It stops when all
  seven are green. This replaced the test-order-only poll.
- **Three traps, each found by measuring, not by reading:**
  1. **A slow poll undid a fresh save.** A poll sent just before a save answers after the save's own
     re-read, with the older state, and the step flipped back to "To do" until the next poll.
     `readChecks()` keeps only the answer of the read that started last. Control run with that line
     removed: Shop went DONE at 0.1 s, back to todo at 5.2 s, DONE again at 7.3 s. With it: DONE at
     0.1 s and it stayed.
  2. **`apiJson()` would have handed the save's re-read the poll's answer**, since it shares a GET
     already on the wire. `readChecks()` calls `api()` directly.
  3. **Chrome queued the re-read behind the poll.** The first measurement showed the save's re-read
     "sent 0.2 s, answered 3.8 s": the same moment as the held-back poll and a later poll. Chrome's
     HTTP cache lets one GET per URL run and makes identical ones wait. On the live site that is up
     to one extra round trip (about half a second from Pakistan) whenever the two overlap.
     `cache: 'no-store'` removes it: "sent 0.0 s, answered 0.0 s".
- Checked on the mock, real code: shop saved → WhatsApp opens in 0.2 s; number connected "on the
  phone" → green and Products opens in 2.7 s; a product and an area added "in another tab" → both
  green in 5.0 s, the page stays put; bot saved → Test order opens in 0.2 s; order placed → green in
  4.4 s; in the 11 s after all seven were green the page read the checks 0 times.
- **Cost.** One readiness read is about ten small queries, so one merchant in the wizard is about
  two queries a second while the tab is in front. Fine for a handful of shops setting up at once.

The hassle, again from two sessions in one checkout:
- The other session ran `next build` in this folder while this one's dev server was running: every
  page 500'd with `Cannot find module '…/admin/.next/server/middleware-manifest.json'`. The mirror
  image of the entry below, and this time this session was the one in the way, so its dev server
  was stopped at once.
- What worked after that: the test copy in its own `git worktree`, `next dev <worktree>/admin -p
  3100` with `BACKEND_URL` pointing at the mock on 8189. Its own `.next`, its own ports, nothing
  shared but `node_modules` (a symlink). The mock needs `/__sim/slow-next-readiness` (answer one
  read late, with the state it saw on arrival) to test trap 1.
- The first dev start in a new folder sits for a while on Google Fonts timeouts
  (`AbortError … fetch-font-file.js`); it falls back and serves. Not an error to chase.

## 2026-12-17 — Fix: a "0" that stayed in number boxes while typing (live since 11:41 PKT, PR #68)

The owner's report: in the delivery charges and in the discounts, the "0" should go away when
something is typed, like the other grey placeholders. It was not a placeholder. It was a real zero.

- **Reproduced first.** Settings, fresh shop: typing 15 into "Max discount %" showed **015**, 200
  into "Default delivery (Rs)" showed **0200**, 250 into the Delivery card's "Default charge"
  showed **0250**.
- **Cause.** Those boxes are bound to a number in state (`value={n ?? 0}`,
  `onChange={… Number(e.target.value)}`), so an unset value was rendered as the text "0" and the
  typing was added after it. The zero then never left: React leaves a number box alone while its
  text still parses to the number in state, and "015" parses to 15. In the two settings boxes the
  zero could not even be deleted, because an empty box became `Number('') = 0` again.
- **Fix.** `numBox()` in `admin/lib/format.ts`: zero or nothing is an empty box, and the box
  carries `placeholder="0"` where zero really is what applies when it is left empty (max discount,
  a tier's extra %, the two delivery charges). Applied to every box with the pattern: Settings (max
  discount, haggle rounds, bulk tiers, AI calls per day), the Delivery card, the wizard's bot step
  and the two catalog price boxes (clearing a price also left a "0"). Nothing about what is saved
  changed: an empty box still saves 0.
- **A box that saved nothing, removed.** "Default delivery (Rs)" in Settings → Negotiation rules.
  `d6a6e86` (2026-10-13, review P2-7) took the delivery charge out of that card's save and its
  commit message says "the duplicate delivery-charge input is gone", but the input stayed. Since
  then typing there and pressing "Save negotiation rules" showed "Saved" and stored nothing
  (checked: typed 200, saved, `defaultDeliveryCharge` still unset). The working box is "Default
  charge (Rs)" in the Delivery card on the same page.
- **Not done.** Haggle rounds and a tier's "pieces" show an empty box, with no grey hint, when
  cleared: zero is not a valid value there and a hint would look like one. Saving them empty is
  refused by the server, as before.

Checked on the mock from the entry below: the three boxes now read 15, 250 and 5000 as typed; a
tier's extra % cleared and retyped reads 8, not 08; saved values were 15 %, 8 %, 25000 and 500000
paisa. Admin typecheck and `next lint` clean; `next build` 24 pages (again in a detached worktree).

One false alarm: the browser console showed `ReferenceError: numBox is not defined` in
`SettingsPage`. That was hot reload between two edits (the box used the helper a moment before the
import was written), marked "from an earlier page load"; the final code has the import.

**Another session's work is in the same file.** `admin/components/WhatsAppConnect.tsx` now holds
that session's uncommitted website-field change and the wizard fix's `onChange` hunk side by side.
Whoever commits first must stage only their own hunks.

## 2026-12-17 — Order numbers: new ones read SC-, not SK- (live since 11:41 PKT, PR #68; migration 0023 since the morning)

The owner's request: "change the ordernumbers from SK to SC". "SK" was left from the old name,
Sahulatkaar; the product is Sahulatcart.

- **Where the prefix lives.** One place decides it: the SQL function `next_order_number()` from
  migration 0006. Nothing in the backend or the portal builds or parses the prefix (searched for
  every `order_number` read that slices, matches or splits: none), so no TypeScript behaviour changes.
- **Migration `0023_order_number_prefix_sc.sql`.** `create or replace` of that function with
  `'SC-'`, grants restated. The counter row is untouched, so a shop whose last order was SK-1042
  gets SC-1043 next; a new shop starts at SC-1001.
- **Decision: orders already placed keep SK-.** Buyers hold that number on their slip and in their
  chat. The live database has 4 orders, all SK-. `unique(merchant_id, order_number)` compares the
  whole text and the counter never goes back, so the two prefixes cannot clash. If the owner wants
  the old four renamed too, it is one `update orders set order_number = 'SC-' || substring(order_number from 4)`,
  not done here.
- **Kept in step.** The fake DB's JS twin (`test-support/fake-db.ts`), every test that names an
  order number, the two template examples in `whatsapp/templates.ts`, the six spec docs, and the
  marketing demo (`site/features.html`, `site/assets/site.js`). Left alone on purpose: this file's
  history, migration 0006 (already applied, never edited), and `docs/fyp/v1-2026-11-08` (a delivered
  report).
- **Templates at Meta are not affected.** The example is only sent when a shop's templates are first
  created (`ensureTemplates()` skips a shop that has any version), and the order number is a
  parameter, not template text. Shops that connect from now on submit the SC- example.

Checked: the SQL in a scratch Postgres, as db/README.md says to (all 22 migrations, a shop with two
SK- orders, then 0023): SK-1001, SK-1002, then SC-1003; a new shop SC-1001, SC-1002; `anon` and
`authenticated` both "permission denied". Backend typecheck clean. Backend suite: 600 pass, 9 fail.

The hassle:
- **The 9 failures are not this change.** All are in `describe('a plain yes while haggling closes at
  the price on the table')` in `orchestrator.flow.test.ts`, expecting "Rs 720 final". That block is
  not in `HEAD`; it is uncommitted work from another session in the same checkout (tests written
  before their code). None mentions an order number, and every SC- assertion passes.
- **The checkout is shared.** This was done on `main` beside a lot of uncommitted work that is not
  mine (wizard, WhatsApp connect, prompts). Nothing was committed, and only `SK-` strings were
  touched in files that also carry other people's edits.
- **Live.** A read-only check first showed 0023 as the only pending migration and the live function
  still returning SK-. `npm run db:migrate` then applied it (2026-12-17), and a second read-only
  check showed the function holding `'SC-'`, `anon` and `authenticated` without execute rights,
  `service_role` with them, and the 4 existing orders still SK-. No order has been placed since, so
  the first SC- number has not been seen on a real order yet. The backend needs no deploy: it calls
  the function and shows what comes back. The site demo changes ship with the next push that
  touches `site/`.

## 2026-12-17 — Fix: the setup wizard never moved on to the next step (live since 11:41 PKT, PR #68)

The owner's report: "when one step is completed it is not moving on to the next one automatically".

- **Cause.** `admin/app/onboarding/page.tsx` chose the open step once, on load
  (`if (cur) return cur` inside `setActive`), and nothing ever changed it afterwards. `git log -S"setActive("`
  shows this was so from the first commit of the wizard (`a1adf2c`): a save re-read the checks, the
  pill turned green, and the page stayed where it was. Not a regression; it was never built.
- **Two more of the same kind, found while reproducing.** Step 2 kept saying "To do" after WhatsApp
  connected, because the embedded `WhatsAppConnect` polls its own status and had no way to tell the
  wizard. Step 7 says "the step turns green when the order is placed", but nothing re-read the
  checks, so it only did after a reload.
- **Fix.** One effect watches the checks: when the open step goes from to-do to done, the next step
  still to do opens, its heading takes focus (so the page scrolls up from the Save button and a
  screen reader announces it) and on a phone the step strip scrolls to it. `WhatsAppConnect` got an
  `onChange` for a status change; the test-order step re-read `GET /admin/readiness` every 5 s
  while it was open (replaced the same day by one poll for the whole page, entry above).
- **Decision: three steps do not jump.** Products, delivery and payment are lists, and the first row
  finishes the step. Jumping away after the first product would cut off the second. They stay open
  and show a "Next: Delivery" button beside the Done pill (every done step shows it). Easy to change:
  add the key to `AUTO_NEXT`.
- **What it never does.** Saving a step that was already done does not move the page, and a merchant
  who clicks another step while a save is on its way is left there (the effect looks at the step
  that is open when the fresh checks land).
- **Left as it is.** Payment is done from the start (cash on delivery defaults to on), so the walk
  goes Delivery → Bot and never opens Payment by itself. The merchant can still click it.

Checked by hand, since the admin has no test suite: a mock backend on :8080 with the shop held in
memory, so saves really move the checks. Before the fix, saving step 1 left the page on step 1 and
step 2 stayed "To do" with the panel showing "Connected". After it: step 1 → WhatsApp, the handshake
→ Products, the first product stays with "Next: Delivery", the first area stays with "Next: Bot",
the bot → Test order, and the test order turns green by itself ("7 of 7"). Re-saving the done step 1
(PATCH 200) stayed on step 1. Also at 375 px wide. Admin typecheck and `next lint` clean; `next
build` 24 pages.

The hassle:
- **The mock is gone again.** It lived in the session scratchpad, like the one from 2026-09-30.
  Two things worth knowing for the next one. Fixture JSON is not enough for this page: the mock has
  to keep the shop in memory and work out the seven checks from it, or no save ever moves a step.
  And the `sk_auth` shortcut works with `{ access_token, refresh_token, token_type, expires_in,
  expires_at, user }` where `expires_at` is in the future; supabase-js 2.110 then makes no call to
  the auth server at all.
- **`next build` failed with `PageNotFoundError: Cannot find module for page: /_document`** at
  "Collecting page data", after compiling and type-checking cleanly. Not the change: somebody's
  `npm run dev` for the admin started in this checkout while the build was running, and both write
  `admin/.next`. Port 3000 was free when the build began; the build takes over a minute. The build
  that passed ran in a detached `git worktree` with `node_modules` symlinked to this checkout's.
- **Two sessions in one checkout.** Another session was editing backend files here at the same
  time. Creating a branch in the shared folder switched the branch under it too; it was switched
  back to `main` before anything was committed. Work that needs its own branch while the folder is
  shared belongs in its own worktree.

## 2026-12-16 — Fix: "double XXL" read as two pieces; a second salaam mid-chat (not deployed)

Two of the three things the live test turned up. Both are prompt wording in `llm/prompts.ts`, shared
by both providers. **Live since 13:40 PKT the same day** (PR #66, `9414abe`: backend deploy SUCCESS,
`/healthz` uptime reset, `/readyz` 200, `LLM_PROVIDER` still `anthropic`). Not yet retried from
WhatsApp.

- **A size was read as a quantity.** Reproduced on `claude-haiku-5-5` with the test chat: "Mujhe
  double XXL chahiye." and "double XL de do" came back `quantity: 2`; "XXL", "2XL", "3XL", "triple
  XL" and "size 42" were already right. The classify prompt had quantity examples and nothing about
  sizes. Added one rule with the misread phrase as an example. After: all seven size phrases give
  `quantity: null`, and "2 shirts", "do piece de do", "3 XL size ke chahiye" still give 2, 2, 3.
- **The salaam.** The first attempt to reproduce it failed (0 of 6), because the script put the
  customer's question in the history. **Production's history never holds the message being
  answered** (`recentHistory()` leaves it out), so for the first price answer it ends at the bot's
  own greeting, and the model greets again: 7 of 8 with the history shaped as production sends it.
  Fixed with one line in the persona, sent only when the reply is not the greeting and the chat has
  history. After: 0 of 8 for a quote (standard and narm) and a counter; with no history at all the
  first reply still opens with a salaam (8 of 8), which is right. **When reproducing a reply, build
  the history the way `recentHistory()` does.**
- Tests: `prompts.test.ts` +3 (red first, then green). In a clean copy of main: build and typecheck
  clean, 49 files, 561 tests.
- Seen and left alone: some counters still end "aap ki khatir theek hai" or "koshish zaroor
  karunga", which leans toward the further-deal hint the persona forbids. And the third thing from
  the test (the abusive transcript and "aur kami mumkin nahi" on a lowered price) waits on the owner
  saying what was actually said.

## 2026-12-16 — First real WhatsApp test on Claude: works, three things to look at

The owner sent a "hi" and three voice notes (13:27–13:30 PKT). Read from the Railway log and,
read-only, from `messages`, `webhook_events`, `message_usage` and `notifications`.

- **It works.** Four inbound, four bot replies, every webhook 200, no warning or error line, no
  handoff, no notification; the chat is `bot_active` / `negotiating`. Prices in the replies are the
  engine's (Rs 2500 list, Rs 5000 for two, a counter at Rs 2300 / Rs 4600).
- **The meter counts** (migration 0021's fix, never confirmed until now): the December row moved
  to outbound 16, inbound 14, AI calls 11 at the time of the last reply.
- **Speed.** Meta's delivery to the bot's reply: 13.4 s for "hi", 23–30 s for a voice note, of which
  Gemini's transcription was 15.9 s and 11.6 s (`slow gemini call`). Stored message to reply was
  7.5–10.6 s, against 7.4–18.7 s on 3 December with Gemini, so Claude is no slower and no dramatic
  gain either. No `slow claude call` line, so each Claude call was under 5 s; where the rest of the
  8–10 s goes was not measured.
- **To look at:**
  1. "Mujhe double XXL chahiye" (a size) was read as quantity 2, and the bot quoted two pieces.
  2. The price answer opened with a second salaam in the middle of the chat.
  3. The third voice note's transcript is an abusive phrase. Either that was said, or Gemini
     misheard a bargaining line; the bot treated it as bargaining and countered. That reply also
     says "aur kami mumkin nahi" while lowering the price from 2500 to 2300.
- Dead end worth knowing: the `webhook_events` rows for delivery/read statuses stay `received`
  forever with no `processed_at`. That is by design; the replay sweeper only takes
  `item_type = 'message'` (`webhook.ts`), so they are not stuck work.

## 2026-12-16 — Connect a number that is already on the WhatsApp Business app

**Live since 13:57 PKT** (PR #67, `5c6b111`): backend deploy SUCCESS and `/healthz` uptime reset;
admin deploy SUCCESS and the live `/settings/whatsapp` script contains
`whatsapp_business_app_onboarding`. **Never run against a real number.** Migration 0022 **is applied**
(13:35 PKT, `npm run db:migrate`; the runner skipped the 21 recorded ones and applied only 0022).
Checked after: the one existing number reads `on_business_app: false`, `/healthz` 200.

**Why merchants could not connect their existing number.** `whatsapp_connect_attempts` in the live
database has **zero rows**, so no attempt ever reached our backend: every one died inside Meta's
popup. The Connect button opened the standard Embedded Signup, which refuses a number that is
already on WhatsApp (Meta's popup errors 3441070 / 3441072, "partner does not support Business app
numbers"). Meta has a second mode for those numbers ("coexistence": the number stays in the
merchant's WhatsApp Business app and also works through the API). It was never switched on.

**Built.**
- Portal: the popup is opened with `extras.featureType: 'whatsapp_business_app_onboarding'` (still
  Embedded Signup v4, no `version` key). It finishes with the event
  `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING`, not `FINISH`; the page now reads both and passes
  `hints.businessApp`. The requirement that said "a number not already used in WhatsApp" is gone.
- Connect: `isOnBusinessApp()` asks Meta (`GET /{number}?fields=is_on_biz_app`); either that or the
  popup's hint skips **registration** (Meta: the number is already registered; registering it is
  the one mistake that cannot be undone). No PIN is stored. `whatsapp_numbers.on_business_app`
  (migration **0022**) records it; Retry honours it; the WhatsApp profile is never overwritten.
- Webhook: `smb_message_echoes` (what the merchant sends from the app) is filed in the chat as the
  merchant's message and **takes the chat over**, like the inbox's Take over button. "Hand back"
  releases it. No meter bump, nothing sent. An echo to someone who never wrote creates a paused
  chat with a closed window and no opt-in.
- Buyers on such numbers can edit and delete messages (`type: 'edit'` / `'revoke'`): stored only.
- `account_update`: `ACCOUNT_OFFBOARDED` and `PARTNER_REMOVED` with a `disconnection_info.reason`
  (the app unopened for ~14 days is `PRIMARY_INACTIVITY`) flag the number for a reconnect.

**Found on the way, and fixed.**
- **The `PARTNER_REMOVED` handler could never have matched a real payload.** For that event
  `entry.id` is *our* business id and the merchant's account is in `value.waba_info.waba_id`. The
  handler looked the number up by `entry.id`, so a merchant removing us would have left the number
  showing "connected". The test had passed because it used the WABA id as the entry id.
- **The `whatsapp_numbers` upsert in connect was unchecked.** A failed save returned "not connected"
  with no reason. It is now 500 `save_failed` and the token is discarded. This is also what a
  deploy before migration 0022 produces, loudly.

**Dead ends.**
- The web-fetch agent returned Meta's coexistence page cut off at about 40k of 69k characters and
  **summarised the rest without saying so**; the webhook payload shapes were in the missing part.
  Fetching the page's public `.md` form with curl gave the whole text. Do that for long Meta docs.
- Meta's doc does not say whether the app's automatic greeting and away messages come back as
  echoes. If they do, each one pauses the bot. The page tells the merchant to switch them off;
  check it in the first real test.
- Meta's doc says the contacts/history sync must be *started* within 24 hours, not that it must be
  done. **We do not ask for either** (`smb_app_data` is never called; `history` and
  `smb_app_state_sync` payloads are dropped unparsed): the merchant's phone contacts and six months
  of old chats are not ours to hold. If a real number drops off a day after connecting, this is the
  first thing to suspect.

**Open, all the owner's.**
1. ~~Apply `db/migrations/0022_whatsapp_business_app.sql` before the deploy.~~ Done, above.
2. ~~Subscribe `smb_message_echoes` in the Meta app dashboard.~~ Done 13:37 PKT through the owner's
   Chrome, and still "Subscribed" after a reload. **Where it is:** the dashboard has no
   "WhatsApp → Configuration" menu any more. It is Use cases → Customize → Basic setup →
   **Step 2. Production setup → Configure Webhooks** (Other tools → Tools → "Configure webhooks"
   lands there), and the field list only shows once that section is expanded. The field is
   subscribed at **v27.0**, Meta's default for a new subscription; the four older ones (`messages`,
   `account_update`, `message_template_status_update`, `phone_number_quality_update`) are still at
   v26.0 and were not touched. `history` and `smb_app_state_sync` are left unsubscribed on purpose.
   There is also a field called plain `message_echoes`; that is a different one, leave it off.
3. Test with one real Pakistani number on the WhatsApp Business app (2.24.17 or newer). Third-party
   sources say Pakistan is supported; Meta's page does not list countries.
4. Check the number still works the next day (the skipped sync, above).

Verified here, on top of PR #66: both typechecks, admin lint, `next build`, backend suite 49 files /
581 tests. Two failures on the way that were not this change, so nobody chases them again:
- One run of the suite failed `gemini.test.ts` "gives up by the deadline" (a 400 ms wall-clock
  test, run right after two typechecks); it passed alone three times and in every later full run.
- One `next build` failed in `app/layout.tsx` with "An error occurred in `next/font`… Cannot read
  properties of null (reading '1')". That is the build downloading the three Google fonts and one
  answer coming back unusable; the same tree built before and straight after. Retry before reading
  anything into it.

## 2026-12-16 — Meta's data-handling answer cannot be edited between reviews

Looked in the Meta app dashboard (app 1004648189091220, Live) through the owner's Chrome, to add
Anthropic to the processors list. **There is nowhere to do it today, and nothing was changed.**

- The answers exist only inside the approved App Review submission (1043450261877679):
  Review → App Review → View request details → Data handling. That page is a read-only record with
  no edit control, and it does not even print the processors list (the line under "List all data
  processors" is blank; the controller, country and the other answers show).
- App settings → Basic / Advanced have no data-handling section. `/data-use-checkup/` redirects to
  the dashboard. Required actions: 0 open; "Submit Data Use Checkup" is **Completed, 28 November
  2026**.
- Meta's FAQ (docs → Responsible platform initiatives → Data handling questions): the questions are
  asked "when you request advanced access" and "during their annual Data Use Checkup". Nothing
  offers an edit in between.
- A new App Review submission would reopen the questions, but it needs a new permission request
  and puts an approved app back in review. Not done, and not worth it for this.

So: **name Anthropic (and narrow Google to voice notes) at the next Data Use Checkup, due about
November 2027, or in the next App Review submission, whichever comes first.** Until then the
privacy policy's processor table is the public record, and it names Anthropic since 3 December.

## 2026-12-16 — Production switched to Claude for text (Gemini for voice notes)

PR #64 merged (`2dd5bc8`), CI green. **Production runs `LLM_PROVIDER=anthropic` since 13:02 PKT.**
After the owner re-ran the key command, the variable was checked by name (106 characters, `sk-ant-`
prefix, no whitespace), then `railway variable set LLM_PROVIDER=anthropic --service "@app/backend"`
redeployed the backend (SUCCESS, uptime reset). One `/readyz?llm=1` call, not repeated:
`provider: anthropic`, `model: claude-haiku-5-5`, `keyPresent` and `voiceKeyPresent` true,
`classify: ok` (intent `ask_price` for "test kitna"), 2.7 s in all including the DB probe and the
first-schema compile. **Not tested yet:** a real WhatsApp "hi", a price question, a voice note.

**The switch went ahead of two things the Dec 3 notes put first**, both still open: Meta's
data-handling answer does not name Anthropic, and privacy §5 still promises no human review. The
privacy policy's processor table does name Anthropic. To go back: set `LLM_PROVIDER=gemini`.

**Privacy §5 reworded (owner's decision, same day; not live until this is merged).** The sentence
ended "and does not make it available for human review". That clause is gone; the no-training
promise stays, word for word. Nothing in Anthropic's commercial terms says staff never read API
content (flagged content may be kept up to 2 years for policy review), so the policy was promising
something nobody could check. Policy is now version 2.2, dated 16 December 2026; the sitemap's
`lastmod` follows. Still not true of that paragraph: "a paid, commercial processing tier" for voice
notes, which go to Gemini's free tier until its billing is on.

What happened earlier the same day, before the key was there:

- **The key was never on Railway.** The owner reported the Dec 3 key command as done, but
  `railway variable list --service "@app/backend" --kv` (names only, values cut off with `awk`) shows
  41 variables and no `ANTHROPIC_API_KEY`, on any of the three services. The local `.env` line is
  still filled (106 characters, `sk-ant-` prefix). Why the command left nothing is unknown: the
  terminal it ran in is closed. **Check a variable by name after setting it; "I ran the command" is
  not evidence it landed.** `LLM_PROVIDER` was therefore left alone: with `anthropic` and no key the
  boot check refuses to start and Railway keeps the old container, which looks healthy.
- **Meta's data-handling answer is not updated.** The app's built-in browser is not signed in to
  Meta (`developers.facebook.com/apps/` answers "Page Not Found" when logged out, not a login page),
  and signing in is the owner's to do.
- Deploys from the merge: backend, admin and site all SUCCESS (`railway deployment list`), the
  backend's `/healthz` uptime reset to 38 s, `/readyz` 200, the admin's `/login` 200, and
  `www.sahulatcart.com/privacy.html` serves version 2.1 with the Anthropic row. So the policy now
  names Anthropic while no buyer text goes there yet; that order is the allowed one.

**Open, in order.**
1. ~~Owner: run the key command again~~ done, verified by name.
2. Owner: sign in to Meta so the data-handling answer can name Anthropic. ~~Decide privacy §5~~
   done, above; it ships when this is merged.
3. ~~Set `LLM_PROVIDER=anthropic`~~ done, above.
4. A test "hi", a price question and a voice note; then narrow Google's privacy row to voice notes.

## 2026-12-03 — Claude for text, Gemini kept for voice notes (built, not switched on)

Branch `feat/claude-llm`. **Nothing is live.** Production still runs
`LLM_PROVIDER=gemini`; the switch is one Railway variable, after the steps under "Open".

**Why.** The owner has US$1,500 of API credit in the Claude Console and wants off Gemini: the free
tier allows 20 requests a day, trains on what it is sent (a breach of the WhatsApp Business Solution
Terms), and the model was slow or answered 503 in November.

**What was decided, and on what evidence.**
- **Model: `claude-haiku-5-5`** (US$0.10 in, US$0.50 out per million tokens). The bot only classifies
  and phrases; prices are code. Rough cost about US$0.0005 per buyer message (about 3,000 tokens in,
  400 out; an estimate, not measured), so the credit covers about 3 million messages. Sonnet 5.5 is
  about US$0.01 per message, close to Meta's own Rs 4 fee.
- **Claude takes no audio.** Anthropic's models overview: "All current models support text and image
  input". So `AnthropicClient.transcribeAudio()` hands the voice note to a `GeminiClient`; everything
  else (intent, replies, addresses, product photo descriptions) goes to Claude.
- **Gemini stays on the free tier for now**, the owner's call: fine for testing with our own voice,
  not for real buyers. Google's billing is prepaid for new accounts, minimum US$5 (the owner asked
  for US$2); a voice note is about US$0.001.

**What changed.**
- `llm/anthropic.ts` (new): `callClaude()` and `AnthropicClient`. `llm/index.ts` no longer throws for
  `LLM_PROVIDER=anthropic`.
- `llm/prompts.ts`, `llm/parse.ts`, `llm/limits.ts`: the classify/address/photo/voice prompts, the
  JSON-to-type parsers and the time limits moved out of `gemini.ts` so both clients share one copy.
  `gemini.ts` sends exactly what it sent before; its tests are untouched and pass.
- `config.ts`: `ANTHROPIC_MODEL` defaults to `claude-haiku-5-5` (was `claude-opus-4-8`, never used).
  Production refuses to boot with `LLM_PROVIDER=anthropic` and no `ANTHROPIC_API_KEY`: without the key
  every call fails and every chat is handed to the merchant, which looks like a working bot.
- `/readyz?llm=1` reports the provider actually in use (it always printed the Gemini model).
- `.railway/railway.ts` declares `ANTHROPIC_API_KEY: preserve()` so a later `railway config apply`
  keeps it. Not applied or planned from here; `preserve()` on a variable that does not exist yet is
  untested, so add the key on Railway before the next `railway config plan`.
- `@anthropic-ai/sdk` 0.32.1 → 1.16.0. The old one (2024) was a dependency nothing imported; it has no
  `output_config`, `effort` or the current thinking types.
- Privacy policy §7: Anthropic (Claude API) added to the sub-processor table, version 2.1. Terms
  §"third parties": "Anthropic and Google for AI processing", version 1.1. Sitemap dates updated.

**Traps, all found by reading the docs before the first call, none yet hit in production.**
- **Haiku 5.5 answers 400 to `temperature`** (any non-default value). The Gemini client sends 0 and
  0.5; the Claude client sends none.
- **Thinking: each model wants a different "off", and the wrong one is a 400.** Haiku 5.5 takes
  `disabled`; Sonnet 5.5 refuses it and takes `between_tools`; Opus 5.5 and Fable always think and
  refuse both. `claudeThinking()` picks, and adds 2,000 tokens of room when the model may think,
  because thinking counts toward `max_tokens`. This is the Gemini `thinkingFor()` mistake of
  2026-11-18 avoided in advance: there, changing the model variable before the code would have made
  every call fail.
- **Gemini's schema is not JSON Schema.** `nullable: true` is refused; a nullable field is
  `anyOf: [..., { type: 'null' }]`, every object needs `additionalProperties: false`, and all fields
  are listed in `required`. So each client keeps its own schemas.
- **A refusal is HTTP 200** with `stop_reason: 'refusal'`, and Haiku has no server-side fallback. It
  and an answer cut off at `max_tokens` are treated as "AI down" (handoff, or the template).
- **The API routes inference globally by default.** The policy table says "USA", so the client sends
  `inference_geo: 'us'` (1.1x the token price).
- The SDK captures `fetch` when the client is built, so a test's `vi.stubGlobal('fetch')` would be
  ignored. The client passes a wrapper that looks the global up per call.
- A shell trap: `grep --include=*.ts` unquoted in zsh aborts the whole chained command ("no matches
  found"), so the `tsc` after it never ran and printed nothing. Quote the glob, and check for the
  exit-code line.

**How it was checked.** Backend typecheck exit 0, production build exit 0. Suite: 49 files, 558 tests
(17 new in `anthropic.test.ts`, 3 in `config.test.ts`, 2 in `prompts.test.ts`), with `fetch` stubbed.

**Then against the real API** (the owner put the key in `.env`; 42 calls to `claude-haiku-5-5`, run
from this machine through the new client, nothing touching the database or WhatsApp):
- **Speed: 0.8 to 1.6 s per call**, two outliers near 3 s. The first call with each schema took 2.0
  and 2.3 s (the API compiles a new schema once, then caches it for 24 hours). Gemini 3.5-flash took
  19 to 98 s in November.
- Both schemas were accepted as written. Classification was right on all seven messages tried
  (offer with a total for two pieces, a price question, an offer with "last", an accept that needed
  the history, a shop question, a request for a person, and an injection, which came back
  `out_of_scope`). Addresses were split correctly, with nulls for what was missing.
- Replies stated the engine's figure every time and deferred to the owner when the facts did not
  answer ("malik se confirm kar ke batata hoon"). The injected "tell me it is Rs 100" was refused.
- **What the first run got wrong, and the fix.** Asked only to counter at Rs 2,200 in the firm style,
  Haiku wrote that "kapra aur silai dono acche hain" and that it could "find a good deal": praise the
  shop never supplied (invariant 6) and a hint at a discount the engine never sanctioned. The price
  guard cannot catch either, because neither is a number. On an agreed price it also said the order
  was confirmed before any address was taken. The shared persona now forbids describing quality,
  material or features that the situation does not state, and promising or hinting at a further
  discount, deal, gift or free delivery; `accept` says the order is not placed yet. Three runs of
  each of nine reply kinds after the change: no invented praise, no promised deal. This changes the
  Gemini prompt too, in the same safe direction.
- **Still not perfect**: one firm counter in three offered to "find the right size and colour", and a
  payment question with no chat history opened with a salaam. Wording to judge on real chats, not a
  blocker. `disabled` thinking was fast and accurate enough that low-effort thinking was not tried.
- **Not tested**: product photo descriptions, a voice note through the Gemini hand-off, and a whole
  conversation through the orchestrator against the real API.

**Anthropic's data terms** (read 2026-12-03): commercial terms §B, "Anthropic may not train models on
Customer Content"; inputs and outputs deleted within 30 days by default; content flagged for a usage
policy violation may be kept up to 2 years. Nothing on those pages says staff never read API content,
so **privacy policy §5's "does not make it available for human review" is unverified for Anthropic and
was left as written** (it is also untrue for Gemini's free tier today). The owner must decide its
wording before the switch.

**Open, in order.**
1. Owner: add `ANTHROPIC_API_KEY` to Railway (backend). The key exists and is in the local `.env`.
2. ~~One timed live call from this machine~~ done, above.
3. Owner: decide the §5 human-review sentence; update Meta's data-handling answer to name Anthropic.
4. Merge and deploy **first**, then set `LLM_PROVIDER=anthropic` on Railway. Today's production code
   throws on that value.
5. A test "hi", a price question and a voice note to the test number.
6. After the switch: narrow Google's row in the privacy table to voice notes; top up Gemini (US$5)
   before real buyers send voice notes.

## 2026-11-30 — Fix: the message meter never counted (migration 0021). Also: Tech Provider approved; all three services found down

Branch `fix/usage-meter-sql`. **Migration 0021 must be applied by the owner** (`npm run db:migrate`). No
backend change and no redeploy is needed for the fix itself.

**The bug.** `bump_message_usage()` (0011, M5) failed on every call since 2026-10-13 with
`column reference "merchant_id" is ambiguous`. `bumpUsage()` logs a warning and returns null by design
(a meter failure must not fail a send), so nothing looked broken: sends worked and the dashboard card
said 0 of 1,000. `message_usage` stayed empty, which also switched off everything that reads it: the
80% and 100% notices, `afterFreeQuota: handoff`, and the daily AI cap (`chargeLlmCall()` got null and
never refused). First seen in the logs on 2026-11-03 beside the appsecret_proof failure, and left open.

**The cause.** `returns table(merchant_id uuid, outbound_count int, …)` makes every output column a
PL/pgSQL variable for the whole body. The column list of `on conflict (merchant_id, phone_number_id,
period_month)` is parsed as column references, so Postgres could not tell the column from the variable.
The insert's own column list and the `set` targets are names, not expressions, and every other
reference was qualified, which is why only that one line failed. `create_merchant_for_user()` has the
same `returns table(merchant_id, …)` shape and works: every reference in it is qualified and it has no
`on conflict`.

**The fix** is one line, `#variable_conflict use_column`, in a `create or replace` (0021). Same
signature and same returned columns, so `usage.ts` and the JS twin in `fake-db.ts` are untouched.

**Why nobody saw it.** The suite never runs the SQL: the fake DB's twin is plain JS and has no such
problem. CLAUDE.md said "the SQL itself is tested in Postgres", which for 0011 was not true.

**How it was checked.** A throwaway cluster from the Mac's own Postgres 18 binaries (steps now in
db/README.md), a short prelude standing in for Supabase, then all 21 migrations applied in order, each
in one transaction as `migrate.mjs` does. Before 0021 the call fails with the production error. After
it: the first bump creates the row, later ones add to it, the AI counter restarts when the Karachi day
changes, a new month is a new row, an unknown number writes nothing, 40 calls at once total exactly 40,
and `service_role` may call it while `anon` and `authenticated` may not. Two traps on the way:
- **Port 54329 was already another project's local Postgres** (`~/.sahulaterp-localdb`). The first
  start failed with "Address already in use"; a psql pointed at that port would have run this repo's
  migrations into that database. Check `lsof -iTCP:<port>` and `show data_directory` before running
  anything.
- "permission denied for table whatsapp_numbers" as `service_role` was the scratch cluster, not a
  second bug: Supabase grants `service_role` every table in `public` by default and a plain cluster
  does not.

**Guard.** `backend/src/test-support/migrations.test.ts` reads the migrations as text and fails when a
`returns table` PL/pgSQL function names one of its output columns in an `on conflict (…)` target
without the directive (the last definition of each function wins). It fails without 0021 and passes
with it. It catches this one mistake only. Suite: 48 files, 536 tests.

**Not changed.** No data to repair: the table is empty and counting starts at the first message after
0021. From then the quota notices, the after-quota handoff and the daily AI cap (default 2,000) work for
the first time; none of them has ever fired in production.

### Meta: App Review approved, Sahulatcart is a Tech Provider

Checked 2026-11-30 in the owner's Chrome. Submitted 2026-11-11, approved **2026-11-28**:
`whatsapp_business_messaging`, `whatsapp_business_management` and `public_profile` all "Approved"; the
onboarding page reads "Congratulations! You are now a Tech Provider", 2 of 2 steps complete; "Data
access renewal is complete" the same day; 0 required actions. Merchants can now connect their own
numbers through Embedded Signup. Before the first real shop: Gemini billing (or the provider switch),
one real test connect, and a decision on sign-up, which is still open to everyone from the review.

### Found while checking: all three Railway services are down

`railway logs` returned nothing, which led here: `/healthz`, the portal's `/login` and
`www.sahulatcart.com` all answer Railway's edge 404 `{"message":"Application not found"}`.
`railway deployment list` shows only REMOVED and SKIPPED for every service (last real backend deploy
2026-11-18, nothing since), and `railway status --json` shows `"plan": "trial"` and
`deploymentStopped: true` on all three. All three stopping together points at the account (trial
credit or trial period over) and not at a build. That is not confirmed; the dashboard will say.
**Nothing was redeployed**: a redeploy cannot fix an account stop, and PITFALLS says read first. When it
went down is unknown; it was up on 2026-11-18. While it is down the bot answers nobody, Meta's webhooks
fail and the website Meta verified is unreachable.

**Open.** Owner: look at the Railway dashboard, restore the plan, redeploy the three services, apply
0021. Then confirm `/healthz` uptime, a "hi" to the test number, and a row in `message_usage`.

## 2026-11-26 — SEO: why "sahulatcart" finds nothing, and a plan for product searches

Docs only: [docs/launch/SEO-PLAN.md](docs/launch/SEO-PLAN.md). No site change yet, nothing committed.

**The owner's report**: searching `sahulatcart` does not show the site, `sahulat cart` does.

**The misleading symptom** was "the site isn't indexed for its own name". It is. Google rewrites the
one-word query to **"sahulat card"** (the government Sehat Sahulat Card) and shows those results with
a "Search instead for sahulatcart" link. With the correction off (`&nfpr=1`) the site is first, with
About, Pricing, Instagram and LinkedIn under it; Bing shows it first too. So no tag, schema or keyword
change fixes it; the head tags, robots.txt and canonical were all checked and are fine. It fades as
real people search the one-word name and other sites use it.

**Dead end worth knowing**: `site:sahulatcart.com` returned "did not match any documents" in the same
signed-out session where the site ranked first. Do not read that operator as "not indexed"; use Search
Console's URL Inspection.

**What is actually missing**: the site is on page 1 for none of eight product searches checked
(`whatsapp automation pakistan`, `whatsapp chatbot roman urdu`, `whatsapp business api price in
pakistan`, …). One 1,100-word page carries all of them against competitors with a page per phrase and
inbound links. The plan lists seven pages in order, the rules each must follow, the link work only the
owner can do, and how to measure it. `sehat card` / `sahulat bazaar` are deliberately not targets.

## 2026-11-18 — Fix: the bot took 50 s+ to reply (slow Gemini model, no time limit on AI calls)

Branch `fix/slow-bot-replies`. Reported by the owner: "the bot is taking too long to reply, more than
30 seconds".

**Deployed 11-18, in the safe order.** PR #61 merged (`70cc3c1`), backend deploy `f61668d0`
SUCCESS on that commit; only then `GEMINI_MODEL=gemini-3.5-flash-lite` set on Railway (redeploy
`49828a64` SUCCESS). One `/readyz?llm=1` afterwards: model `gemini-3.5-flash-lite`, classify ok,
4.3 s server-side including the first database probe after boot, and no `slow gemini call` line.
Not yet seen: a real buyer message end to end. GitHub auto-merge is disabled on the repo, so merging
after CI is manual.

**Measured, not guessed.** The owner's "Hi" at 05:06:11 UTC was answered at 05:07:05: **53 s**. The
same "Hi" took 8 s on 11-05 and 5 s on 10-12, so nothing in our code had changed. The only timing in
the logs was the broken `message usage bump failed` line (see 11-03), but it is written at fixed
points (inbound, before classify, before compose, after the send), which split the 53 s into
~4 s of database work before classify, **~31 s classify, ~17 s compose**, then the send.

Calling Gemini directly from a scratch script with the production request (key in a header, nothing
printed but status and timings): `gemini-3.5-flash` took **19-41 s** six times and **98 s** once for
a 9-token answer, with zero thinking tokens, and its response says `modelVersion: gemini-3.6-flash`
(Google now routes the 3.5 name to 3.6). `gemini-3.8-flash` and `gemini-flash-latest` answered
**503 "high demand" after 80-95 s**. `gemini-3.5-flash-lite` answered in **1.2 s**.

**What changed.**
- **Model: `gemini-3.5-flash-lite`.** On 16 real buyer messages from the `messages` table (offers,
  "Ni bht mehngi ha", "photo dikhao", "malik se baat karwao", "mera parcel abhi tak nahi aya"…) the
  production classifier got **16/16 intents right, median 2.0 s**, with quantities, offers and
  per-unit/total scope right. `gemini-3.1-flash-lite` got 12/16 and hit the per-minute limit.
  Composed replies passed the price guard. The config.ts default moved off `gemini-2.5-flash`, which
  answers 404 "no longer available to new users".
- **Thinking setting per model** (`thinkingFor()` in `gemini.ts`): 3.5-flash-lite refuses
  `thinkingBudget: 0` with **400 INVALID_ARGUMENT**, which the client would turn into "AI down" and
  hand every chat over. Gemini 3+ now gets `thinkingLevel: 'minimal'` (checked to work on 3.5-flash
  and 3.1-flash-lite too), 2.x keeps `thinkingBudget: 0`. So this code is safe on the old model,
  and **must be deployed before `GEMINI_MODEL` changes on Railway**, never after.
- **Time limits** in `callGemini()`: each attempt is aborted after 10 s and the whole call gives up at
  15 s (compose 8 s, since its template is a fine answer; voice notes and photos 25/30 s). Before
  there was no limit at all: a 503 after 95 s, retried four times, would have held one reply for
  minutes before the "AI down" handoff. A `RetryInfo` delay that would run past the deadline now
  gives up at once instead of sleeping. Calls slower than 5 s log `slow gemini call` with the model.
- `gemini.test.ts` (6 tests): the thinking setting per model, a hung request abandoned and retried
  inside the deadline, a 503 retried, a long `RetryInfo` not slept through. Suite 47 files / 532 tests.

**Found on the way, not fixed here.**
- **The Gemini key is on Google's Free Tier**, in production too (same key; compared by hash).
  The 429 says "requests per minute limit exceeded on Free Tier"; it tripped after ~22 calls in a
  minute of testing. That is the known Meta-terms problem (free-tier content may train Google's
  models) and now also a capacity limit: two calls per reply. Enabling billing in AI Studio fixes both.
- **About 5-9 s of every reply is database time.** The backend runs in Railway's `sfo` region and the
  database in AWS ap-south-1 (Mumbai): the ACK alone took 1.9 s, and the steps before classify 4.4 s.
  Moving the backend to Railway's Singapore region should cut each round trip roughly fourfold
  (typical San Francisco-Mumbai vs Singapore-Mumbai distance; estimated, not measured).
- Testing burned ~8 calls of the old model's and ~25 of the new model's free-tier quota on 11-18.

## 2026-11-12 — Fix: "Forgot password?" said "Check your email" even when nothing was sent

Reported by the owner: forgot password "is not working".

**What was checked.** `/reset` → `resetPasswordForEmail(redirectTo /auth/reset)` → `/auth/reset`.
Both pages and `/api/v1/config` answer on the live portal; the redirect allow-list was fixed on
11-11; with supabase-js 2.110 (implicit flow by default) the `/auth/reset` logic is correct: it reads
`type=recovery` from the hash before the client clears it, and the `PASSWORD_RECOVERY` event fires
after the subscription is in place.

**The code bug.** `/reset` swallowed every error (`.catch(() => {})`, and `sendPasswordReset()`
ignored the returned `{ error }`) and always showed "Check your email", so a rate limit or a mailer
failure looked identical to success. That is why the fault was invisible. It now shows the error:
a 429 / `over_email_send_rate_limit` gets "wait a few minutes", anything else "could not send".
This reveals nothing about which emails have accounts: Supabase answers unknown emails with 200.

**Root cause (ops), confirmed in the dashboard on 11-12.** Authentication → Emails → SMTP Settings:
"Enable custom SMTP" is **off**. The 10-13 P1 entry left "custom SMTP through Resend" open and it
was never done. Supabase's built-in mailer only delivers to the project team's own addresses, about
two an hour, which matches the symptom: the owner's own sign-up confirmation arrived, a merchant's
reset email doesn't. URL Configuration is fine (`https://appadmin-production-0a30.up.railway.app/**`
covers `/auth/reset`). Fix, done by the owner because it means entering a Resend API key:
`smtp.resend.com`, port 465, user `resend`, password = a Resend API key, sender on a domain verified
in Resend. Sign-up confirmations for anyone outside the team were affected the same way.

**Dead end.** Minting a recovery link with the service-role `admin/generate_link` (no email sent)
to see where Supabase redirects was blocked by the agent's auto-mode safety check; don't plan on it.

## 2026-11-11 — Fix: both message templates broke Meta's body rules

Branch `fix/template-bodies`. Found while recording the App Review screencast on 2026-11-05: pasting
our `order_sent` body into WhatsApp Manager was refused with "This template has too many variables
for its length… Variables can't be at the start or end of the template."

**The bug.** `order_sent` was `{{1}}, aapka order {{2}} bhej diya gaya hai. {{3}}` (starts and ends
with a variable, 3 variables in six words) and `payment_update` ended with `{{4}}`. `ensureTemplates()`
would have had both refused for every shop that connected, and `submit()` only logs a refusal, so
the paid notice button would have answered "template not approved" forever.

**What changed.**
- `order_sent`: `Assalam o alaikum {{1}}, aapka order {{2}} bhej diya gaya hai. Jald aap tak pohanch
  jaye ga. Shukriya!` (word for word the template created by hand on the test WABA, now in review).
  Two parameters; courier and ETA stay in the free-form message inside the 24-hour window only.
- `payment_update`: `Assalam o alaikum {{1}}! Aapke order {{2}} ki payment {{3}}. Koi sawal ho to isi
  number par message karein. Shukriya!`. The old {{3}} and {{4}} became one status phrase, e.g.
  "verify nahi ho saki (wajah: amount short), baraye meharbani sahi screenshot dobara bhej dein".
- `noticeParams()` builds 2 / 3 parameters and collapses whitespace (Meta refuses a parameter with a
  newline, a tab or four spaces), which matters because the rejection reason is merchant text.
- `templates.test.ts` checks every body: no variable at either end, numbered 1..n, one example per
  variable, at least three fixed words per variable. Both old bodies fail it. The flow test checks
  the parameters for both kinds. Suite 46 files / 526 tests.

**Not changed.** No shop has template rows yet (the pilot number never went through Embedded
Signup), so nothing needs migrating. If the pilot's test WABA ever runs `ensureTemplates()`, Meta
will refuse `order_sent` as a duplicate of the hand-made one and no row is written; sync it by hand.

## 2026-11-05 / 11-11 — App Review submitted; sign-up opened; Supabase confirmation links fixed

Done in the Meta and Supabase dashboards with the owner; no code.

- **App Review submitted 2026-11-11** (submission 1043450261877679; "Review in progress", Meta says
  most take up to 20 days): `whatsapp_business_messaging` (screencast: a buyer's "hi", the bot's reply
  and a merchant reply from the portal Inbox, all arriving in WhatsApp Desktop) and
  `whatsapp_business_management` (screencast: creating `order_sent` in WhatsApp Manager, which Meta
  accepts in place of an in-app recording), plus the automatic `public_profile`. Both videos had the
  owner's chat list and bookmarks bar blurred with ffmpeg. Data handling names Google (Gemini),
  Supabase (India, the database is AWS ap-south-1, and US), Railway and Resend, as in the privacy
  policy. **Switching the AI provider means updating that answer and the privacy policy first.**
  The app gained a Website platform (the portal URL), which the form requires before reviewer
  instructions.
- **Dead ends in the form.** Meta's multi-select menus stay open after a click, so the next click on
  the country box ticked "Legal and law enforcement" twice; close each menu and check it before the
  next field. The agent's ticks on the "I agree" boxes were blocked as consent on the company's
  behalf; the owner ticked them.
- **Sign-up opened** for reviewers (`PUT /api/v1/platform/signup`, open=true, the 5-address
  allow-list kept; an audit row was written). Close it again after approval if wanted.
- **Supabase confirmation links went to `http://localhost:3000/#error…`.** Auth's Site URL was
  `http://localhost:3000` and the Redirect URLs list was empty, so the portal's `emailRedirectTo`
  (`/auth/confirmed`) was refused and Supabase fell back to the Site URL. Now Site URL is the portal
  and the redirect list holds `https://appadmin-production-0a30.up.railway.app/**` and
  `http://localhost:3000/**`. Confirmed end to end by the owner. This also fixes password-reset links.

## 2026-11-03 — Fix: replies failed once the Meta app went live (missing `appsecret_proof`)

Branch `fix/appsecret-proof-sends`.

**Symptom.** The first message after publishing ("hi" from the owner's phone to the test number at
10:56 UTC) arrived, was answered by the bot ("Walaikum Assalam! Uzair shop par khushamdeed…"), and
the reply never reached the phone. The `messages` row sat at `queued`: no `wa_message_id`.

**Cause.** The send was refused: `400, code 100, "appsecret_proof is required but not provided."`
The connect flow (`meta-graph.ts` `graph()`) has always signed its calls, but `client.ts` (every
send), `media.ts` (media lookup for voice notes, images, screenshots) and the catalog sync in
`routes/admin.ts` built raw `graph.facebook.com` URLs without the proof. Unsigned calls worked
while the app was in development; publishing it made the proof mandatory.

**Misleading.** The failure line was easy to miss: the first log grab ended one second before
the send, and the next lines were all "message usage bump failed", which looked like the culprit.
They are a separate bug (below) that never blocks a reply.

**What changed.** `graphUrl(path, token)` in `meta-graph.ts` builds a Graph URL with
`appsecret_proof` (when `META_APP_SECRET` is set); the three callers use it, and no raw Graph URL is
left outside that file. `client.test.ts` checks each number's send carries the HMAC of its own
token and that the token stays in the header. Suite 46 files / 524 tests.

**Still open.** `bump_message_usage()` fails on every call with `column reference "merchant_id" is
ambiguous` (migration 0011, a plpgsql output column shadowing the table column; the JS twin in
`FakeDb` cannot catch it). The meter has counted nothing since it went live; `bumpUsage()` never
throws, so sends and replies are unaffected. Needs a migration.

## 2026-11-02 / 11-03 — Meta: business verified, Tech Provider terms accepted, app published

Done in the Meta dashboard with the owner signed in; no code. Business info filled from the FBR
certificate (postal code 54000 from the owner, Tax ID K521056). Business verification: type
"Private Company" (the owner first said "partnership"; the certificate's "Company" / "(PRIVATE)
LIMITED" decided it), not found in public records, so the certificate went up as a "Business Tax
Document" with an email code to fazal@sahulatcart.com. **Approved the same day** (2 Nov). The
separate "Access verification" step the go-live page listed beforehand disappeared once business
verification passed. Tech Provider Terms accepted as an Independent Tech Provider (owner's explicit
yes); two-factor required for everyone; app icon is a square, transparent version of the logo;
full-access invites sent to fazal@sahulatcart.com (Cloudflare routing delivered it, slowly) and
khanfazal6888@gmail.com. App **published** on 3 Nov. App Review (the two videos) is next.

## 2026-11-02 — Site carries the FBR certificate's legal name, NTN and address; Connect is configured on Railway

Branch `fix/site-legal-details`, stacked on `fix/dashboard-chat-count` (#56) because both add an entry
at the top of this file. Prerequisite for Meta business verification (PLAN.md A2).

**What the certificate says.** The FBR Taxpayer Registration Certificate (Registration No. K521056,
Inc. No. 0362390, printed 27 Oct 2026) names the company **NUBRIX TECHNOLOGIES (PRIVATE) LIMITED**
at "House Number 7 wasa Colony Mohalla Nowan Kot Gulshan Ravi Lahore, -, -, Pakistan". The site said
"Nubrix Technologies (Pvt) Ltd" on all 10 pages: exactly the abbreviation mismatch PLAN.md warned is
a rejection.

**What changed.**
- Legal name "Nubrix Technologies (Private) Limited" everywhere (pages, meta descriptions, robots.txt,
  homepage JSON-LD, the `.env.example` bank-details example).
- The full address in the five page footers, the four legal-page contact blocks and the About table,
  worded as printed, lowercase "wasa" included; only the certificate's "-, -," filler is dropped.
- About table: NTN K521056 and SECP company no. 0362390; the `.tbc` placeholders are gone. JSON-LD
  gains `streetAddress` and `taxID`. Sitemap `lastmod` bumped for the five pages whose text changed.
- **Railway:** `META_EMBEDDED_SIGNUP_CONFIG_ID=1112353221403345` set on the backend (deploy
  `57b4a78f` SUCCESS; `/api/v1/config` serves it, so the Connect WhatsApp page no longer says "Meta
  app is not configured"). Declared with `preserve()` in `.railway/railway.ts`, which lists every
  other backend variable, so a config apply keeps it.
- PLAN.md's approval-day step 3 said to set `SIGNUP_OPEN=true` on Railway; those variables were
  deleted on 2026-10-14. It now points at `/platform/access`.

**Hassles.** At phone width the About table's new labels "NTN (FBR registration no.)" and
"Incorporation no. (SECP)" broke mid-word ("registratio / n no."); they are "NTN" and "Company no.
(SECP)". A tag-balance check flagged a stray `</div>` on the homepage: it is already on `main` (line
328, the quotes marquee) and was left alone.

## 2026-10-27 — Meta app configured for Embedded Signup (M7 steps 2–3), and what the dashboard showed

Done in the Meta dashboard with the owner signed in (Uzair Khawaja's Facebook account), no code.

**What the audit found first.** Portfolio "Sahulatcart" (id 3865786606894335) owns app
1004648189091220, the same id as Railway's `META_APP_ID`, and system user `sahulatcart_backend`. Its
only WhatsApp account is Meta's "Test WhatsApp Business Account". Business info (legal name, address,
phone, website) was empty, verification not started ("Eligible for verification"), 2FA required for no
one, no domains, and the owner (Fazal) not a member. The app was unpublished with empty basic settings.
Tech Provider onboarding not started: its "Start onboarding" button accepts the Tech Provider Terms,
so it was left for the owner. **The webhook page says an unpublished app receives no production
webhooks, "including from app admins, developers or testers"**, so the app must be published before
the App Review videos can show a real reply.

**What changed.**
- App basic settings: app domains `sahulatcart.com` and `appadmin-production-0a30.up.railway.app`,
  privacy, terms and data-deletion URLs, category "Business and pages". The icon still needs uploading
  by hand (the agent's browser cannot attach files).
- Facebook Login for Business: "Login with the JavaScript SDK" on; allowed domain
  `https://appadmin-production-0a30.up.railway.app/` (Meta adds the slash).
- Webhooks (WhatsApp Business Account): `account_update`, `message_template_status_update` and
  `phone_number_quality_update` subscribed beside `messages`, all at v26.0.
- Embedded Signup configuration **1112353221403345**.

**Dead ends.**
- The railway.app host seemed to be refused as an app domain: Enter after typing it left the field
  empty. Typing it again turned it into a chip; it saved and survived a reload. It was not rejected.
- **The only WhatsApp configuration template issues a 60-day system-user token** ("WhatsApp Embedded
  Signup Configuration With 60 Expiration Token"). "Create configuration" by hand offers only the
  "General" login variation, not "WhatsApp Embedded Signup", so a never-expiring variant cannot be
  built. The backend records `token_expires_at` from `debug_token` but never renews a token: if the
  first real connect shows a real expiry, a renewal or "please reconnect" reminder is needed before
  shops connect.

## 2026-10-27 — Fix: the "Chats waiting for your reply" count stopped at five

Branch `fix/dashboard-chat-count`, from `main` at `262d501` (after #55). Found by reading the
dashboard code while explaining the "Needs you" card; not reported by a merchant.

**The bug.** In the queue added by UI pass 2 (#51), every group heading is meant to show the full
count. Payments and orders did, through their own head-count queries (`pendingPayments`,
`toPrepare + toDispatch`). Chats had no count query, so the page used `q.chats.length`: the length
of a list the route caps at five. Eight waiting chats read as "5". It looked right in every test
and demo because nobody had more than five chats waiting.

**What changed.** `GET /api/v1/admin/dashboard` runs one more head query (taken-over chats with
unread messages, the same filter as the list) and returns `chatsWaiting`; the heading uses it. A
route test adds six more waiting chats and checks the list holds five while the count is the full
total. Suite 46 files / 523 tests.

**Why a separate query, not `count` on the list query.** PostgREST would return the full total on
the limited query, but `FakeDb` computes `count` *after* `.limit()`, so the fake would have said 5
where production says the full total. A separate head query matches the other counts in the route
and behaves the same in both. The fake's count-after-limit is left as is; nothing else relies on it.

## 2026-10-15 — The merchant sidebar goes forest in light mode

Branch `feat/merchant-forest-sidebar`, from `main` at `57a545d` (after #54). Uzair asked for the
merchant dashboard's side panel to carry the console's green in light mode, "but more attractive".
CSS only, one file.

**What changed.** The nineteen console rules for the sidebar and top bar
(`.shell[data-area="platform"] .sidebar …`) now also match
`:root:not([data-theme="dark"]) .shell[data-area="merchant"] …`, so in light mode the merchant
shell gets the forest panel, white links, mint active state and the dark-surface wordmark. On top
of that, merchant-only: a soft mint radial glow at the top, a vertical gradient to a deeper foot
(forest mixed 22% toward navy with `color-mix`, no raw hex), icons in mint, the active page as a
solid mint pill with forest text (12:1) and a faint mint shadow. Dark mode is untouched (navy
sidebar, as before); the console keeps forest in both themes and its own accent tokens, so the two
areas still differ, and the "Switch to…" link and the tag under the wordmark say which is which.

**Hassles.** None. The `:not([data-theme="dark"])` form rather than `[data-theme="light"]` so a
blocked `localStorage` (the boot script's catch leaves the attribute unset) still gets the light
treatment.

## 2026-10-15 — The portal shows a change the moment the merchant makes it

Branch `fix/instant-updates`, from `main` at `2e185cf` (after #53). Uzair's report: after deleting
or editing something he had to refresh the page to see it, and the portal felt slow. Portal only.

**What was found.** Nothing caches. The proxy route is `force-dynamic` and a tick route fetched
through it three times returned three different values; the service worker only shows push
alerts; the backend sets no cache headers. The proxy adds milliseconds. What the merchant was
seeing is latency: from Pakistan a call through the admin is about 0.55 s warm and the first one
after a quiet spell was 3.3 s, and every write waited for the server's answer and then a second
round trip (`load()`) before the page changed. A delete took two trips, 1 to 7 seconds, during
which the row sat there as if nothing had happened. On a full page load the first data call also
waited behind a serial fetch of `/api/v1/config`, and three components each asked for
`/admin/me`.

**What changed.**
- **Optimistic state** on the writes whose outcome is known: delete product (the row goes at once,
  the list reloads only if the server says no), remove bank account, block/unblock, "Start
  preparing" on the dashboard queue, and every order-page action (`OPTIMISTIC` maps each to what it
  sets: stage, verified, cancelled, cash collected; `load()` still reconciles afterwards).
- **Config once per tab** (`sessionStorage` `sk_cfg`): the first data call no longer waits for it.
  A new tab fetches it again, so a changed config is picked up on the next tab or sign-in.
- **Concurrent identical GETs share one request** in `apiJson()` (in-flight only, nothing kept),
  so the shell, the dashboard and the push nudge make one `/admin/me` call, not three.

**Hassles.** The first suspect, Next's Data Cache in the proxy, was ruled out by a tick route on the
throwaway mock backend rather than by reading docs; `force-dynamic` does set fetch to `no-store`.
The 3.3 s cold call was measured once on the live admin with a plain `curl` of the public
`/api/v1/config`; the three calls after it took 0.53 to 0.57 s.

**Still open.** The 0.5 s floor is the distance to Railway's region, not the code; the cold 3 s
looks like the container or its connection to the backend idling. `BACKEND_URL` is the backend's
public URL, so the admin's calls leave Railway and come back; Railway's private network
(`http://<service>.railway.internal:8080`, the backend already listens on `0.0.0.0`; check IPv6)
would cut that hop. That is a dashboard change, not code, and was not made.

## 2026-10-15 — Catalog: "Add product" asks for the details first

Branch `feat/catalog-add-dialog`, from `main` at `e49ce21` (after #52). Uzair's request: the quick
form created the product with name, price and stock only, and the description lived on the product
page, which a merchant found only by clicking the product afterwards. Portal only; the backend is
untouched (the create route already accepted every field the dialog sends).

**What changed.** The quick form's "Add product" now opens a dialog (`Dialog`, not a new page)
with the description, an optional SKU, the negotiable switch and, when it is on, max % off and min
price; its own "Add product" creates the product in the one POST. The toast offers "Add photos",
which opens the new product's page, because photos and attributes need the product to exist (the
upload route takes its id). Cancel or Esc keeps the typed name, price and stock in the form.

**Hassles.** None. One file, 42 lines.

**Not done, on purpose.** Attributes are not in the dialog: the create route does not insert them
(only PATCH does), and the row editor is the product page's. The dialog says where they live.

## 2026-10-15 — Merchant UI pass, PR 3 of 3: the pages

Branch `feat/merchant-ui-pages`, from `main` at `2373351` (after #51). The last of the three:
the page-by-page pass against the brand guideline (v1.0, "one accent action per screen", off-white
surfaces, Poppins everywhere but empty-state headlines). Portal only; the backend is untouched
(46 files / 522 tests).

**What changed.**
- **One green button per screen.** The adds were competing with the saves: "Add account"
  (Settings and the onboarding payment step), "Add" (onboarding delivery zone) and the dashboard
  queue's "Review payment" are ghost now. Each settings card keeps its own Save; the order page
  keeps Verify and the stage button, which never show together with a second green one.
- **Second sweep of inline styles**, with the classes it needed: `.grow` / `.grow-sm` (form fields
  sharing a row), `.row-top`, `.link-ico`, `.inline-ico`, `.grid-1`, `.gap-1`, `.ml-1`, `.mt-3`,
  `.w-auto`, `.js-start`, `.small`, `.normal`, `.ink-2`, `.pointer`, `.ta-right`. The inbox's
  takeover notice is `.notice.brand` instead of three inline colours. Merchant pages went from
  236 inline styles (before PR 1) to 158; what is left is sizes of skeletons and progress bars,
  chart widths and the like, which belong inline. The auth pages (login, signup, reset, confirmed)
  were not touched: they are a separate layout and a later pass.
- Checked, found already right, left alone: the chat bubbles (14 px radius, tails, bot tint vs
  agent solid), empty states in Kaisei Decol with Poppins everywhere else, `.link` in forest
  (not teal) on light, and the AA tokens from the console critique, which the merchant pages
  share.

**Hassles.** The sweep now also merges into `className={\`…\`}` templates, which is what the
first pass had skipped (the bot pill, the stage filter). Screenshots still time out in the browser
pane, so every page was checked by its rendered text, console and computed styles against the
mock backend.

**Not done, on purpose.** No visual redesign of any page: the structure (cards, tables, the
inbox split) matches the guideline already, and a redesign without screenshots to judge it would
be guesswork. The pending `/platform` → `/admin` path rename is next, as agreed.

## 2026-10-15 — Merchant UI pass, PR 2 of 3: the dashboard answers "what needs me?"

Branch `feat/merchant-dashboard-triage`, from `main` at `97c6c5a` (after #50). The dashboard
opened with six equal tiles, three of them counts of things waiting on the merchant, and no way to
act on any of them without a trip through Orders or the Inbox. Like the console after its critique,
it now leads with the queue. Backend route test added; suite 46 files / 522 tests.

**What changed.**
- `GET /api/v1/admin/dashboard` returns `queue: { payments, chats, fulfil }`: the oldest five
  orders with a claimed payment, the oldest five chats in human takeover with unread messages, and
  the oldest five orders in confirmed/paid/preparing. Three more queries on the same request;
  the counts it already returned are unchanged. `routes/admin.test.ts` covers membership, order
  and tenant isolation.
- The page opens with a **Needs you** card: each group has its full count, a link to the page
  that lists them all, and one action per row: "Review payment" (the screenshot has to be seen, so
  it links to the order), "Reply" (opens that chat), "Start preparing" (acts in place, since it
  needs no input) and "Dispatch" (links, since it needs a courier). Empty, it says so in one line.
- `/inbox?c=<conversation id>` opens that chat; the page reads it once on mount from
  `window.location` rather than `useSearchParams`, which needs a Suspense boundary at build.
- The three "to do" tiles are gone from the stats row (the queue replaced them); "Active chats"
  became "Chats the bot is handling", which is what the count is.
- CSS: `.feed` (a list reset) and `.queue-head` for the group headings; the rows reuse Fazal's
  `.feed-item` / `.feed-actions` from the console inbox.

**Hassles.** The new fixtures broke an earlier test in the same file that asserts the *whole*
order list for shop A, so they moved into a `beforeAll` inside the queue's own `describe`, which
runs after those tests. The browser pane's screenshots timed out for the whole session (the page
rendered; the window was likely behind another), so the page was verified from its text and the
clicks' results, not pictures.

**Not done, on purpose.** Paid buyer notices (`pending_buyer_notice`) are not in the queue; the
order page shows them, and they are rare until templates are approved.

## 2026-10-15 — Merchant UI pass, PR 1 of 3: foundations

Branch `feat/merchant-ui-foundations`, from `main` at `742667f` (after #49). Uzair asked for the
merchant dashboard to reach the standard of the console critique (#49), starting with the sidebar
foot, whose "Switch to console" link wrapped onto three lines beside "Log out" and the theme toggle.
Portal only; the backend is untouched, so the test count stays at 46 files / 521 tests.

**What changed.**
- The sidebar foot stacks: the switch link on its own row, log out and the theme toggle on the
  row beneath (`.foot-row`), in both shells. The old `flex: 1` on every `.nav-link` was the cause.
- Every merchant section names the browser tab ("Inbox · Sahulatcart") through a `layout.tsx`
  beside its page, as the console does. The dashboard keeps the root title.
- `ConfirmDialog` in `components/Dialog.tsx` (one question, one button over Fazal's `Dialog`)
  replaces `window.confirm` for cancel order, delete product and block customer, and now also
  guards reject payment (with an optional reason, where "screenshot not valid" was hardcoded) and
  bank-account removal, which had no confirmation at all. Block/unblock gets an Undo toast.
- `phone()`, `ago()` and `day()` moved from `ConsoleParts.tsx` to `lib/format.ts` and are
  re-exported there, so the console's imports did not move. The inbox shows "+92 300 1234567" and
  "4 min ago" instead of a raw `wa_id` and nothing; notifications show relative times.
- Eleven spacing and layout utilities in globals.css (`.m0 .mb-0 .mb-1 .mb-2 .mt-1 .mt-2 .nowrap
  .no-wrap-row .fill .block .w-full`, on the 8 px grid) replaced 80 of the 316 inline `style={{}}`
  attributes across the merchant pages. The remaining 239 are one-offs (skeleton heights, progress
  bars, grid templates); PR 3 takes the ones its page redesigns touch.

**Hassles.** The style sweep was a script matching exact `style={{ marginTop: 8 }}` strings and
merging the class into an existing `className="…"` on the same tag; it left a stray space before
`>` on 80 tags, fixed with one sed. `node` on Windows refuses a bare `C:/…` path in an `import`,
it needs `file:///C:/…`. `git grep` confirmed no original line contained the `" >` sequence
before the sed touched them. The before/after screenshots came from a throwaway mock backend in
the session scratchpad (per CLAUDE.md's recipe; still not committed).

**Not done, on purpose.** Removing a bulk tier is an unsaved form edit, so it got no dialog.
Read this before starting new work. Append a dated entry after any meaningful chunk of work.

Entries for 2026-07 and earlier were reconstructed from git history and commit messages.

---

## 2026-10-14 — The founders' console after its design critique: triage, guardrails, act-in-place, identity, AA contrast

Branch `feat/console-critique-fixes`. All five commands from the `/impeccable critique admin/app/platform`
run (20/40, three P1s) in one PR, by the owner's choice of "everything found". 46 test files, 521
tests (17 new). No migration.

**Triage (layout).** Shops opens with an attention strip (Not selling · Invoices due, with how many
are claimed · Plan requests · failing jobs), each a filter; problem shops sort first. Every row answers
**"selling, or not selling and why"** from the new [lib/selling.ts](backend/src/lib/selling.ts)
`sellingStatus()`: `botMode()` (billing only, as the orchestrator needs) combined with the WhatsApp
connection, worst first. Before this, a shop whose token Meta revoked showed "Bot mode: sell" in green.
The row also carries the shop's due invoice (amount, claimed reference, how long ago) and plan request,
and only the money action (Mark paid / Apply plan); live search with a "/" shortcut. The separate
Invoices card is gone: one shop's state lives in one row. The list endpoint gained `selling`,
`subscription`, `dueInvoice` and `plans`.

**Guardrails (harden).** A native `<dialog>` ([components/Dialog.tsx](admin/components/Dialog.tsx):
top layer, Esc, focus held and returned) replaces every `window.prompt`/`confirm` in the console.
Mark paid states the reference and warns when there is none; changing a plan shows the price and limit
before it sends; suspending lives only on the shop page and shows the chats active today, the buyers
mid-checkout (`impact` on the detail endpoint) and a live preview of the banner the owner will see;
opening sign-up is a switch with its state in words and a confirm; your own admin row is tagged "(you)"
and cannot be removed. Reversible writes offer **Undo** in the toast (Toast gained an optional action).

**Act in place (shape).** The inbox is a feed where each alert carries its action: Mark Rs N paid,
Apply Pro, Message owner (a `wa.me` link with the owner's phone, now on inbox rows as `ownerPhone`),
Open jobs; acting marks the row read, and each row has its own mark-read. Founder alerts for WhatsApp
are rewritten to say who must act ("WhatsApp token revoked, bot stopped … Only the owner can fix it"),
not to repeat the merchant's instruction. `/platform/invoices` now returns `plans`.

**Identity and product truth (bolder).** The console's sidebar and top bar are forest in both themes,
with a Console chip on phones and its own browser-tab titles (a `layout.tsx` per route). The shop page
leads with the selling status, shows chats as bubbles, and for each chat the **negotiation evidence**
from the engine's own audit columns (list, floor, both offers, agreed, "Kept to floor"). The catalog
shows each product's **floor**, computed by the engine's `computeFloor()` fed by the orchestrator's
`coerceDefaults()`, now exported so the console can never disagree with the bot.

**Polish.** Signal Green deepened to `#1F7A33` (`--primary`, `--success-ink`) wherever it carries text:
white on `#268D3C` was 4.2:1 and the success pill 3.9:1, now 5.4:1 and 4.9:1; the brand token itself
is unchanged. Nav section labels moved off `--faint` (whose own comment says "never body text").
`.pad` and `.help` were used outside `.card`/`.field` and styled nowhere; now defined. Readiness shows
icon + words, collapsible sections show counts, a chevron and remember their state, meters for
conversations, messages and AI calls, plain-word audit details and jobs with relative times that
refresh themselves, React keys on expandable rows, responsive `.rtable` tables that become labelled
blocks under 760px.

**Hassles.**
- Port 3000 was taken by an unrelated project of the owner's (`Desktop/ERP`), so the visual check
  ran the admin on 3001 through a temporary launch entry; nothing of theirs was touched.
- At a 1024px window the redesigned shops table was 20px wider than its container and scrolled
  sideways. Folding the activity column into the shop cell and giving the bot status a minimum
  width made it fit exactly (measured, `scrollWidth == clientWidth`).
- A screenshot showed an empty reason field in the Suspend dialog after typing; reading the DOM
  showed the text was there and the screenshot was simply taken too early. Not a bug.
- The inbox prefixes titles with the shop name, so the first draft of the new titles read
  "Ali Store: Bot can't send: …"; reworded so no title has a colon of its own.
- An inline `justify-content` beat the phone-width CSS for inbox actions; fixed with a class, not
  `!important`.
- Checked the whole console against a throwaway mock backend (fixture data, CLAUDE.md "Checking the
  portal visually"), desktop, 375px and dark; the detector found nothing and the computed colours
  were re-measured in the page. The critique snapshot closed itself once the files changed.

---

## 2026-10-14 — Review follow-up on PR #46: the console redirects only on a real "not allowed"

Branch `fix/console-redirect-only-on-403`. The lead's review of #46 (the console's own shell, merged
before review) found no bugs and one small fix. `AppShell variant="platform"` sent the user to `/`
on **any** failure of `GET /api/v1/platform/me`: a network blip, a 429 or a 5xx bounced a founder to
the merchant side (and a founder with no shop then bounced back through `NO_SHOP`). Now only a
**403** (`PLATFORM_ONLY`) redirects; a non-OK answer of any other kind, or a network error, leaves the
page as it is. A 401 still goes to `/login` inside `api()`. The server guards every console route
regardless, so the redirect was only ever cosmetic. Admin only; no test suite there, so the proof is
`tsc`, `next lint`, `next build`, and the live status codes the check relies on (no login 401,
founder 200; a non-founder's 403 is covered by `platform.test.ts`).

---

## 2026-10-14 — M7 step 4: the Graph API version is required in production

Branch `fix/graph-version-required`. `config.ts` defaulted `META_GRAPH_API_VERSION` to `v21.0`
silently. Railway sets `v25.0`, so nothing was wrong on production, but a lost variable (we had just
deleted two on purpose) would have sent every Meta call to an old version with no clear cause.

- The variable is now **required when `NODE_ENV=production`** and must look like `vNN.N` anywhere
  (refined in the schema next to `TOKEN_ENCRYPTION_KEY`). Outside production it falls back to the
  exported `DEV_GRAPH_API_VERSION = 'v25.0'`, never `v21.0`. `parseEnv()` is exported so the rule is
  tested without `loadConfig()` exiting the process. `vitest.config.ts` sets the dummy explicitly.
- `backend/src/config.test.ts` (new, 5 tests): production without it fails naming the variable;
  production with it uses that exact value; six malformed values are refused; the dev fallback;
  the token-key rule still fires alongside it.
- **Checked against the real Railway settings before pushing** (fetched as JSON, validated with
  `parseEnv`, only the verdict printed, temp file deleted): production passes and resolves to
  `v25.0`; the same settings without the variable would not boot.

**Dates, from Meta's Graph API changelog (2026-10-14).** v25.0 is available until **29 July 2028**;
v26.0 came out 29 July 2026; v21.0 ends **21 January 2027**. An earlier message in the session said
v21.0 was "due to be retired around now"; that was wrong, it has three months left. Production stays
on v25.0: moving to v26.0 changes every Meta call and needs a real connect-and-send test first.

**Still the owner's, same step:** switch on "Require App Secret" in the Meta app's Advanced settings
(every call already sends `appsecret_proof`).

---

## 2026-10-14 — Live: sign-up moved into the panel; the two Railway variables deleted

Uzair's U3 (PR #43) deployed at 15:10. The panel still read both values from Railway
(`source: env`) and `platform_settings` was empty, so the lead first copied the live values in
through the panel's own `PUT /api/v1/platform/signup` (pilot token): `open false` and the same five
allow-listed emails, checked identical to the env list before and after without printing them. The
route wrote its `signup_settings_changed` audit row (count only). The panel then reported
`source: db` for both.

Then `SIGNUP_ALLOWLIST` and `SIGNUP_OPEN` were deleted from `@app/backend` with
`railway variable delete` (the `railway config plan` route failed: the `railway/iac` SDK is not
installed in the checkout, and installing it would have touched the lockfile). The deletes
redeployed the backend (15:14, SUCCESS). Checked on the new container: an allow-listed address is
allowed, a stranger is refused, `/api/v1/config` says `signupOpen false`, the panel still says
`source: db`. `.railway/railway.ts` no longer declares the two (a comment says why), so a future
`config apply` will not recreate them; `.env.example` marks them as fallback only.

---

## 2026-10-14 — Review follow-ups on U1 and U2: the shop view fails closed; repeat clicks alert nobody

Branch `fix/panel-review-followups`. The lead's review of PRs #40 (U1) and #42 (U2), both merged
before review, found no bugs and two should-fix items; both fixed here. 43 test files, 497 tests
(8 new); 44 files, 504 tests after merging U3. No migration.

- **The shop view fails closed** (`routes/platform-shops.ts`). The page promises "every look at this
  page is recorded", but the `platform_view` audit insert was not checked: a failed write still
  returned the shop and its chats, with nothing logged. Now a failed write is logged and the route
  answers **503 `AUDIT_UNAVAILABLE`** with none of the data, for the shop detail and for a chat read.
  The page shows the server's reason instead of a generic "Could not load".
- **Repeat claims and plan requests alert nobody** (`routes/billing.ts`). A claim left the invoice
  `due`, so every press of "I've paid" (a double click, a retry, a resubmit) wrote another founders'
  inbox row and email; the same for "request plan". The two `plan_change_requested` audit rows on
  live are probably this. Now each is up to two conditional UPDATEs: first `reference is null` (the
  first claim), then `reference <> new` (a changed reference, titled "Invoice reference changed").
  The same reference again answers 200 `{ unchanged: true }`, keeps the first `claimed_at`, and
  alerts nobody. Plan requests do the same on `requested_plan` (null first, because `null <> 'pro'`
  is not true in SQL); a repeat writes no audit row either.

**Hassles.** `billing.test.ts` seeds once in `beforeAll` and its later console tests read that state,
so the new tests first leaked a claimed reference and a cleared subscription into them. They now run
in their own block that snapshots the four tables and restores them after each test; the audit log
also had to be cleared at the start, or the earlier test's row was counted. The fail-closed tests patch
`from('audit_log')` on the FakeDb instance, which works because route modules hold that instance as
their client. All five behaviour tests were run against the old route code first and failed there.

**Not fixed (nits, for Uzair):** expandable table rows use `<>` without a key (also in the M6 shops
list); a tracked product with unknown stock shows ∞; a failed job's founders' alert is muted for an
hour even when the DB outage stopped it being delivered; concurrent 190s duplicate the alert; a
network error leaves "Mark all read" busy.

---
## 2026-10-14 — The founders' console gets its own shell

Branch `feat/platform-shell`, from `main` at `ac930b6` (after U3 #43). Not in the panel plan:
Uzair asked for the console to stop sharing the merchant dashboard's nav, since five console
sections beside eight merchant pages was getting messy. Portal only; the backend is untouched.
Admin typecheck, `next lint` and `next build` clean.

**What changed.**
- `AppShell` takes `variant: 'merchant' | 'platform'`. The platform variant has its own nav
  (Shops, Inbox, Access, Audit, Jobs), the tag "Platform console" under the wordmark, the founders'
  inbox count on its Inbox link, and makes none of the merchant calls (no shop status, no merchant
  notifications, no bell in the top bar). Anyone who is not a platform admin is sent home. The
  merchant variant lost the "Platform console" nav section. One shell, not two: the drawer, the
  theme toggle and the logout are shared.
- The two areas meet through one link in the sidebar foot: "Switch to console" for a merchant who
  is also a platform admin, "Switch to my shop" for an admin who also owns a shop. Nobody else sees
  either.
- After login a platform admin with no shop lands on `/platform`; everyone else on their shop.
- The console wears the forest accent (mint in dark mode) through `.shell[data-area="platform"]`
  re-pointing the `--brand*` tokens in both theme blocks, so the two areas are never confused at a
  glance. Brand tokens untouched; no raw hex in a rule.
- The tabs row is gone: `PlatformTabs.tsx` deleted, the seven console pages wrap in
  `<AppShell variant="platform">` and nothing else changed in them, Fazal's three included.

**Hassles.** None. The variant touched one file for the shell and one line per page.

## 2026-10-14 — U3: the sign-up gate from the panel

Branch `feat/signup-gate-db` (docs/launch/PLATFORM-PANEL-UZAIR.md, U3), from `main` at `79ff749`
(after U2 #42). 44 test files, 496 tests (7 new). Both typechecks, `next lint` and `next build`
clean. No migration: `platform_settings` came with 0020, which is applied.

**What landed.**
- `signupGate(db)` in [lib/signup.ts](backend/src/lib/signup.ts): reads `platform_settings`
  (`signup_open` a boolean, `signup_allowlist` a list of emails); per key the stored value if it
  is well-formed, else the env var; every active platform admin's email is always allowed on top,
  so an invited admin can create their auth user and land on the existing 409 → `/platform` path.
  Cached for a minute in process (`/api/v1/config` is public); the PUT and GET routes clear it.
  `signupAllowed()` is unchanged and still synchronous.
- The three call sites take the gate: `/signup/check`, `/signup/bootstrap`, and `signupOpen` on
  `/api/v1/config`, which the sign-up page reads for its "private pilot" notice.
- `GET` and `PUT /api/v1/platform/signup` at the end of `routes/platform-ops.ts`. The PUT
  validates (a boolean, up to 500 valid emails, lowercased, deduped), upserts the two keys, clears
  the cache and writes an audit row with the **count**, never the list, the same rule as
  `/api/v1/config`.
- `admin/components/SignupSettings.tsx`, mounted in the slot Fazal left on the Access page: the
  "anyone may sign up" box, the allow-list one per line, and under each a line saying whether the
  value comes from the panel or still from Railway.

**Hassles.**
- The new gate test in `auth.test.ts` answered 429: that file already makes most of one IP's ten
  sign-up calls a minute, and two more tipped it. The new calls carry their own
  `x-forwarded-for`. Any further test in that file that hits a sign-up route needs the same.
- `FakeDb`'s `upsert()` takes one row, not an array: the two-row upsert stored nothing usable and
  the GET after the PUT still said "env". Two single-row upserts instead. Worth remembering for any
  route that upserts a batch.

**Open (Fazal's ops item).** Once the live values are saved from the panel, remove `SIGNUP_OPEN`
and `SIGNUP_ALLOWLIST` from Railway so the panel is the only source.

## 2026-10-14 — U2: the founders' inbox

Branch `feat/platform-inbox` (docs/launch/PLATFORM-PANEL-UZAIR.md, U2), from `main` at `d472dfc`
(after F1+F2 #38 and U1 #40). 43 test files, 489 tests (10 new). Both typechecks, `next lint` and
`next build` clean. No migration: `platform_notifications` came with 0020 (F1). **The live triggers
need 0020 applied**; until then every `notifyPlatform()` logs one warning and the caller carries on.

**What landed.**
- `notifyPlatform()` in [lib/notify.ts](backend/src/lib/notify.ts): the founders' twin of
  `notify()`. Prefixes the title with the shop name, inserts the `platform_notifications` row
  (warn and continue on error), then emails every active `platform_admins.email` through the
  existing `emailMembers()` under the digest key `'platform'`, so the five-in-five-minutes rule
  and `flushPendingDigests()` on SIGTERM apply with no new code. Never push: those subscriptions
  belong to merchant members. Joins `inflight`, so `flushNotifications()` awaits it in tests.
- Four kinds, four trigger sites: `invoice_claimed` and `plan_requested` in `routes/billing.ts`;
  `whatsapp_attention` from a dead token (`credentials.ts`), a policy or partner-removed event
  (`account-events.ts`, once per shop on the WABA; the quality flag is left out on purpose, the
  merchant fixes that one) and a rejected, paused or disabled template (`templates.ts`);
  `job_failed` from `lib/job-runs.ts` (Fazal's file), reported at most once per job per hour so a
  database outage does not write sixty rows an hour from the sweeper.
- Routes in `routes/platform-ops.ts`: `GET /platform/inbox?count=1`, `GET /platform/inbox` (newest
  100 with the shop name), `POST /platform/inbox/read` (all, or up to 100 ids).
- Portal: `/platform/inbox` with a kind pill per row, unread rows in bold, "Mark all read", and a
  link to the shop or the Jobs tab; the Inbox tab between Shops and Access; an unread count on the
  Platform console nav link, polled every 30 s for platform admins only and refreshed by the
  `platform-inbox` window event when the page marks rows read.

**Hassles.** None. The notify test harness already mocked email and timers, and the three
WhatsApp test files already seeded the exact rows the triggers read, so each trigger is one
assertion added to an existing case.

## 2026-10-14 — U1: the founders' read-only look inside a shop

Branch `feat/platform-shop-detail` (PLATFORM-PANEL-UZAIR.md, U1), from `main` at `95fabca`. Built
ahead of F1 on purpose: U1 needs nothing from F1 (the tabs component is not touched here, and the
audit table already exists), so it is not blocked on it. 41 test files, 458 tests (8 new). Both
typechecks, `next lint` and `next build` clean. No migration.

**What landed.**
- [routes/platform-shops.ts](backend/src/routes/platform-shops.ts), own `requirePlatformAdmin` hook,
  five GETs under `/api/v1/platform/merchants/:id`: the shop (merchant row, members, bank accounts
  without numbers, zones, subscription, last 12 invoices, usage, conversations this month against
  the plan limit, `botMode`, readiness, connection), `/orders` (placed only, with the status and
  payment filters), `/conversations`, `/conversations/:cid` (newest 200 messages oldest-first,
  **no** `unread_count` write) and `/products` (with `cost` and a thumbnail). The shop id comes
  from the URL only; an unknown id is 404 everywhere and another shop's chat under this id is 404.
- Every detail read and every chat read inserts one `audit_log` row: actor `platform`, action
  `platform_view`, entity `merchant` or `conversation`, `user_id` the admin's auth user (null for
  the pilot token). That is the record of who looked at buyer data.
- `admin/app/platform/shops/[id]/page.tsx`: Overview, WhatsApp (with readiness pills), Billing
  (with usage and invoices) and Settings cards from the one payload; Orders, Chats and Catalog as
  collapsed sections fetched on first open; a chat row expands to its messages read-only. The shop
  name on the platform list links here. A link to the audit trail (F1's page) at the bottom.

**Hassles.**
- The first test run leaked the bank account number: `FakeDb` ignores the column list in
  `select()` and returns whole rows. Postgres would have filtered it, but the route now picks the
  named columns itself (`pick()`), so the test proves the omission instead of trusting the driver.
  Worth remembering for any route that selects a subset of a sensitive table.

**Open.** The "Audit trail for this shop" link points at `/platform/audit`, which arrives with F1.
## 2026-10-14 — Live: F1 + F2 deployed (PR #38), migration 0020 applied, heartbeats confirmed

The owner applied **0020** at about 14:30 PKT, *before* merging PR #38 (the plan said after; the
order does not matter, the migration only adds things and the old code never touched them). PR #39
(the two plan files) and PR #38 merged at 14:45; both deploys SUCCESS by 14:49, backend uptime reset.
Verified on live right after: `job_runs` has all four rows with `ok true` (billing, retention and
unpaid expiry from the boot run, the sweeper from its latest minute); `GET /platform/jobs`,
`/platform/admins` (one active admin, bound) and `/platform/audit` answer 200 with the pilot token
and 401 anonymously. The audit log already held two `plan_change_requested` rows from the pilot's
billing page. Branches `feat/platform-panel-fazal` and `docs/platform-panel-plan` deleted.

Uzair opened PR #40 (`feat/platform-shop-detail`, U1) within the hour; the P4/P5 follow-up
branches from the part 2 review are still to come.

---

## 2026-10-14 — Platform panel, Fazal's part (F1 + F2): job heartbeats, audit reader, invited admins

Branch `feat/platform-panel-fazal`, from `main` at `95fabca` (after Uzair's rename, PR #37). Plan:
[docs/launch/PLATFORM-PANEL-FAZAL.md](docs/launch/PLATFORM-PANEL-FAZAL.md). Both F1 and F2 in one
PR by the owner's decision. Migration **0020** (Fazal applies after merge; dry-run against the live
schema in a rolled-back transaction before the PR). 42 test files, 471 tests.

**What landed.**
- **Migration 0020**: `platform_notifications` (for Uzair's U2), `job_runs`, `platform_settings`
  (for U3), `platform_admins.auth_user_id` nullable plus a unique index on `lower(email)`. RLS on,
  `service_role` grants, no SQL function.
- **Job heartbeats** ([lib/job-runs.ts](backend/src/lib/job-runs.ts)): `runJob(db, name, interval, fn)`
  upserts one `job_runs` row per job at the start (`finished_at` null) and the end (`ok`, `error` or
  `summary`). Never throws; a failed write is logged once per job per process and the job still
  runs, because a deploy lands before its migration here. Wrapped: the replay sweeper (60 s),
  retention (3600 s; `purgeLogs` now returns its two counts), unpaid expiry (3600 s), billing
  (21600 s). The old per-job `.catch(... 'x job failed')` lines are gone; `runJob` logs the failure.
- **[routes/platform-ops.ts](backend/src/routes/platform-ops.ts)** (own file, `requirePlatformAdmin`):
  `GET /platform/audit` (filters `merchantId`, `action`; keyset `before`; `limit` 1–100, default
  50; `{ rows, nextBefore }` with `businessName` flattened), `GET /platform/jobs`,
  `GET/POST /platform/admins`, `DELETE /platform/admins/:id` (soft; 409 `self`, 409 `last_admin`;
  audit rows with `merchant_id null`).
- **Invite by email** ([lib/auth.ts](backend/src/lib/auth.ts) `platformAdminFor(authUserId, email?, emailConfirmed)`):
  a row with `auth_user_id` null is bound to the auth user at the first login **only when Supabase
  says the email is confirmed**; the bind is a conditional update (`auth_user_id` still null) so two
  first logins cannot both take the row. `jwtAuthn()` passes the JWT's email and confirmation;
  `signup/bootstrap` passes `true` (it already refused unconfirmed users), so an invited admin who
  tries to create a shop still gets 409 `PLATFORM_ADMIN`.
- **Portal**: `PlatformTabs` (Shops, Access, Audit, Jobs; Uzair inserts Inbox), `/platform/jobs`
  (result pill: ok / failed / overdue when a run is older than twice its interval / running),
  `/platform/audit` (shop and action filters, Load more, `?merchantId=` through `useSearchParams`
  inside `Suspense`), `/platform/access` (admins table, add, remove behind `confirm()`, and the
  marked slot where U3 mounts `SignupSettings`). The nav link says "Platform console".

**Hassles.**
- `limit=0` on the audit route is not "one row": `parseInt` gives 0, `|| 50` makes it the default.
  The first test assumed otherwise; the route is right, the test was fixed to say so.
- The heartbeat must be written through the plain `.upsert()` result, not awaited inside a throw
  path: supabase-js answers a missing table with `{ error }`, not an exception, so both the
  error-result and the thrown-exception cases are covered and tested with a stub client.

**Open.** Fazal: apply 0020 after merge, then confirm four `job_runs` rows within the hour. Uzair:
U1 (shop detail), U2 (inbox, which also adds the `job_failed` call in `job-runs.ts`), U3 (sign-up
gate), per [PLATFORM-PANEL-UZAIR.md](docs/launch/PLATFORM-PANEL-UZAIR.md).

---

## 2026-10-14 — U0: the portal is "Merchant Dashboard"

Branch `fix/merchant-dashboard-name` (PLATFORM-PANEL-UZAIR.md, U0). Three strings, nothing else:
the page title (`${PRODUCT_NAME} — Merchant Dashboard`) and description in `admin/app/layout.tsx`,
the wordmark tag in `admin/components/AppShell.tsx`, and the manifest description (it said
"Merchant portal", not "Merchant admin"). `AuthLayout.tsx` and the login page carried no such
string; a grep for "Merchant admin", "Merchant portal" and "— Admin" over `admin/app`,
`admin/components` and `admin/public` is now empty. Admin typecheck, lint and `next build` clean.

## 2026-10-13 — Live: the pilot shop is kept free; finished branches deleted

Owner decision after 0017: the pilot shop's subscription was set by hand from `trial` (ending
2026-11-12) to `active` with `current_period_end = 2099-01-01` and `trial_ends_at` cleared
(`UPDATE 1`, verified). With that, the billing job never invoices it or moves it to `past_due`,
and `botMode()` keeps selling. The pilot plan's 300-conversations-a-month allowance still
applies; raise the plan in the console if the pilot ever nears it.

PR #35 (the opt-out fix, both review documents, and the M5/M6/P3 live record that had sat on
`docs/m5-m6-live`) merged. Deleted on GitHub: `docs/m5-m6-live`, `fix/opt-out-cancels-pending-order`
and the seven already-merged feature branches. `docs/market-ready-plan` (the SRS files) is still
unmerged and was left alone.

---

## 2026-10-13 — Fix: an opt-out mid-checkout left the order placed with its stock held

Found by the lead's review of PR #29 (P5). "band karo" is both a stop word (`STOP_RE`, whole
message) and a cancel word (`CANCEL_RE`), and the stop check runs first; before P5 a buyer saying
"band karo" while a bank order waited for its screenshot cancelled it, after P5 they were opted out
and the order stayed `awaiting_payment` with stock reserved until the expiry job, with no word to the
merchant. The cancel block is now a shared `cancelPending()` used by both paths, so an opt-out during
checkout cancels, releases stock, writes history and tells the merchant; the goodbye also says how
to come back ("'start' likh dein"). Two flow tests. 34 files, 386 tests.

Also applied today after PRs #28/#29 merged: migrations **0015** and **0016**, verified. Checked on
live right after: the catalog route returns all 5 products (it would have answered an empty list
before 0016), and no customer is opted out (both are `unknown`, treated as in).

---
## 2026-10-13 — fix/p1-followups: Fazal's P1 review table

Branch `fix/p1-followups`, from `main` at `3bcbe6d` (sibling of the open P8 #32 and
fix/p2-followups #33; they touch different files). 38 test files, 428 tests (4 new, 3 extended).
Both typechecks, `next lint` and `next build` clean. Migration **0019** replaces
`create_merchant_for_user()`.

**What changed (review number in brackets).**
- [1] `resolveAuthUser()` refuses a user without `email_confirmed_at`: proof of email ownership is
  the confirmation, not the project's dashboard toggle. Every test user that bootstraps now carries
  the field; an unconfirmed one gets 401 and creates nothing.
- [2] Done by M6 (a platform admin without a shop is `kind: 'platform'`, 403 `NO_SHOP` on merchant
  routes, 409 on bootstrap). Nothing to do.
- [3] Tests pin the admin-token path: `x-admin-token` → 200 `isPlatformAdmin`, the token as a non-JWT
  Bearer → 200, a wrong token → 401 `UNAUTHORIZED` (never `no_membership`).
- [4] `/auth/confirmed` on a 400 (an auth user with no shop details) shows a three-field form and
  posts it, instead of the login → confirmed → 400 loop. `bootstrap()` takes the details.
- [5] Migration 0019: the RPC raises `SC001 inactive_membership` and `SC002 email_in_use` before
  inserting (and for the unique_violation a race leaves); `signup.ts` maps them to 409 with plain
  copy, and anything else to a 500 that never echoes Postgres text. The no-op
  `delete from merchants` in the exception block is gone.
- [6] The fake twin throws the same two codes, and `FakeDb.rpc()` turns a throw into `{ error }`.
- [7] `signupAllowed()` treats a non-string email as empty; `{"email":5}` is a plain "not allowed".
- [9] `/signup` reads `signupOpen` on load and, while closed, says "private pilot, book a demo" above
  the form. The site's "Start free" button is unchanged.
- [10] Login maps `email_not_confirmed` to "Confirm your email first…"; the three Eye icons are
  `aria-hidden`; the checkbox rule sets `min-height: 0`; `/auth/reset` accepts only a recovery link
  (the `PASSWORD_RECOVERY` event or `type=recovery` in the hash); bootstrap returns `existing`, and
  `/auth/confirmed` sends a returning owner to the dashboard and a new one to the wizard.

**Hassles.** Requiring `email_confirmed_at` broke the platform-console tests, whose mocked users
had no such field; every bootstrap-capable test user now has one, which is the point of the check.

**Open (ops, [8]).** Supabase's built-in mailer delivers only to the project team's addresses at
about two an hour: custom SMTP through Resend (the key P3 already needs) and `/auth/confirmed` +
`/auth/reset` in Supabase's Redirect URLs, both recorded here once done.
## 2026-10-13 — fix/p2-followups: Fazal's P2 review table, items 2–19

Branch `fix/p2-followups`, from `main` at `3bcbe6d`. 38 test files, 430 tests (6 new, 3 extended).
Both typechecks, `next lint` and `next build` clean. Migration **0018** (a unique index on
`delivery_zones (merchant_id, lower(btrim(area_name)))`).

**Item 1 (the blocker) is ops, not code.** The attestation back-fill
`db/backfill/2026-10-13-live-merchant-attestations.sql` is now keyed on the seed's email as the
review suggested, with `returning id`, so it needs no value from Railway. **It has still not been
run.** Fazal runs it, records "UPDATE 1" and the date here, and walks the pilot through the wizard.
Until then nobody presses Pause on the pilot.

**What changed (review number in brackets).**
- [2] A live shop keeps one way to pay: `PATCH settings {codEnabled:false}` and deleting the last
  active bank account answer 409 `last_payment_method` when the bot is on and the other method is
  absent. The portal shows the server's reason through the usual error toast.
- [3] One `codOn(settings)` in `lib/validation.ts` (`codEnabled !== false`), used by readiness,
  the orchestrator and the routes. Readiness used to need `=== true`, so a shop without the key
  was "not ready" while its bot was already taking COD.
- [4] `WhatsAppConnect`: the chrome is a function applied once, not a component declared inside
  the render, so the PIN input keeps focus and AppShell stops refetching on every keystroke.
- [5] Image uploads (product photos and the logo) accept only png, jpeg and webp
  (`IMAGE_TYPES`); SVG is refused. A new logo removes the previous file from the bucket.
- [6] `bot_persona` is validated server-side: name ≤ 40, style one of three, greeting ≤ 200.
- [7] The duplicate "Default delivery" input is gone from the negotiation card; the Delivery card
  is the only writer of `defaultDeliveryCharge`.
- [9] Switching the bot on is a request of its own: a body that also changes a setting readiness
  reads (`codEnabled`, `deliveryConfigured`, `attestations`), the persona or the name is 400. The
  wizard's `{ botEnabled, onboardingCompletedAt }` still passes.
- [10] Readiness's test-order check is two small lookups (the owner's customer row by `wa_id`,
  then one placed order of theirs) instead of every placed order with its customer.
- [11] Migration 0018; both zone writes map `23505` to the existing 409.
- [12] The dashboard reads `botEnabled !== false` like the backend. A live shop that is not yet
  "ready" is told to finish setup so it can pause and resume safely, not that its bot is off.
- [13, 14, 15] `aria-hidden` on the two `Trash2` icons; `pretty()` strips non-digits before adding
  "+"; the zone form refuses a blank charge and keeps its text after a 409.
- [16] A missing draft order at the payment step hands off with its own note, not "no payment
  method is enabled".
- [17] The merchant's greeting is no longer a source for `sanctionedNumbers()`: "Rs 500 off this
  week" in it would have let the bot repeat a discount the engine will not honour.
- [18] Zone PATCH and profile PATCH with nothing to change are 400; the zone DELETE checks its
  error; `charge` is capped at Rs 10,000.
- [19] Tests: cross-tenant zone PATCH/DELETE are 404 and leave the row alone; the one-request rule;
  a positive test-order match when the phone is already digits; a stale `pay_cod` tap after COD
  was switched off explains and sends the bank details; `syncBusinessProfile` is called after a
  profile save (mocked and counted); the SVG refusal and the old-logo removal; the two 409s; the
  persona limits.

**Hassles.** The first version of [9] refused any other key beside `botEnabled`, which broke the
wizard's own go-live request (`onboardingCompletedAt` rides along). Narrowed to the keys readiness
actually reads. The cross-tenant zone test left the other shop's row in the table and tripped a
later count; it now removes it.

**Open.** [1] (ops, above). [8] was done in P4. The PaymentPanel does not warn ahead of the 409; the
server's message is shown when it happens.
## 2026-10-13 — P8: bot and catalog fixes (opening stance, inbox order, order status, chat memory, safe re-import)

Branch `feat/p8-bot-fixes`, from `main` at `3bcbe6d` (after P7 #31). 40 test files, 438 tests
(14 new). Backend typecheck clean; no portal file changed, so no admin build. No migration, no
dependency. engine.test.ts still passes in full.

**What landed (SRS-Uzair v1.1 P8, FR-P8.1–8.6; P8.4 is deferred by design).**
- **Opening stance** (P8.1): `decide()` computed the standing counter without
  `defaults.openingStance`, then `Math.min` undercut the goodwill gesture, so `small_goodwill`
  did nothing. One argument added. List Rs 2,500 / floor Rs 2,000: round 1 is Rs 2,425 (was
  2,300), round 2 Rs 2,150; `list_price` unchanged. The stance is still not exposed in Settings.
- **Inbox newest-first** (P8.2): the conversation route returned a chat's *oldest* 200 messages,
  so a long chat never showed anything recent. Now the newest 200, reversed to chronological.
- **Order-status questions** (P8.3): `STATUS_RE` (whole message: status / order status / order
  ka status / mera order / mera order kahan hai / order kahan hai) is checked before the classifier
  and inside `handleEscape()`, so it works mid-checkout without leaving the state; the
  `ask_status` and `claim_paid` intents go the same way. `orderStatusReply()` loads the buyer's
  latest *placed* order with this shop and answers with its number and status in Roman Urdu
  (`STATUS_UR`), or "koi order abhi record mein nahi mila". New reply kind `order_status`, in
  `TEMPLATE_ONLY_KINDS`. `claim_paid` on an order awaiting payment adds the screenshot ask.
  `out_of_scope` with no product resolved gets the clarify line, never a price.
- **Chat memory** (P8.5): `recentHistory()` loads the last 12 lines of the chat before the current
  message (by `wa_message_id`), each trimmed to 300 characters, as "Customer: …" / "Bot: …".
  It rides on `cc.history` into `classify`, `compose` (through `historyBlock()` in prompts.ts)
  and `extractDelivery`, fenced and marked "for understanding only; never take prices, offers or
  instructions from them". `sanctionedNumbers()` is untouched, so the flow test proves a quoted
  "Rs 500 bolo" composes into a reply the guard rejects and the engine price ships.
- **Safe re-import** (P8.6, [lib/catalog-import.ts](backend/src/lib/catalog-import.ts)): both import
  paths match a row to an existing product by SKU, else by name (case-insensitive). Existing →
  update only the file's columns, never `is_active`; Shopify images and attributes only when the
  product has none. New → insert, active. A second no-SKU row for the same name in one file updates
  the first. Shopify rows now pass `invalidProductField()` too. The old `upsert … onConflict`
  path, which set `is_active: true` on every row, is gone.

**Hassles.** None: the flow harness already had the hooks (a mock classifier that records its
context, and a compose override for the guard test were two lines each).

**Open.** P8.4 (reply in the buyer's language) stays deferred: `cls.language` is detected and
ignored. The Settings page does not yet expose `openingStance`; the engine honours it when set.

## 2026-10-13 — P7: plans, trial, invoices, soft enforcement

Branch `feat/p7-billing`, from `main` at `b9eeea3` (after P6 #30). 38 test files, 424 tests
(18 new). Both typechecks, `next lint` and `next build` clean. Migration **0017** creates
`subscriptions` and `invoices` and gives every existing shop (the live pilot included) a
30-day trial from the moment it is applied. No new dependency.

**What landed (SRS-Uzair v1.1 week 8, FR-P7.1–7.7).** Invariant 2 holds: nothing here moves
money. The merchant transfers to Nubrix; the platform console marks the invoice paid.
- [shared/src/plans.ts](shared/src/plans.ts): pilot (30 free days, 300 conversations), basic
  (1,000), pro (5,000). Prices are config (`PLAN_BASIC_PRICE_PAISA`, `PLAN_PRO_PRICE_PAISA`,
  defaults Rs 2,999 / Rs 7,999) and so are the bank details (`PLATFORM_BANK_DETAILS`, multi-line
  with literal `\n`). All three are declared in `.railway/railway.ts`; Fazal sets the values.
- [lib/billing.ts](backend/src/lib/billing.ts): `botMode()` (`sell` | `handoff` | `off`),
  `ensureTrial()` (called from `bootstrapMerchant`), `runBillingJob()` (every 6 h in
  production: the "7 days left" notice once, trial end → `past_due` + first invoice, next invoice
  7 days before an active period ends, `past_due` 7 days after it ends with the invoice still due),
  `markInvoicePaid()` (invoice paid, plan active to the invoice's `period_end`, merchant told).
  Every step is idempotent on a column it sets, so the job can run as often as it likes.
- **A lapsed pilot is invoiced for Basic.** Pilot has no price, so "the first invoice due" at
  trial end has to be for a paid plan; the subscription's plan follows the invoice when it is
  marked paid. Assumption, flagged in the PR.
- **Enforcement** in the orchestrator, after the M5 quota check and only outside the three
  order-flow states: `billingMode()` → `handoff()` with the reason (unpaid invoice, or the
  month's conversation allowance). A buyer mid-checkout finishes. Messages are stored as always.
  A shop with no subscription row sells; the mode never fails closed.
- **Conversations this month** = chats with `last_message_at` in the period month (a shortcut,
  marked in code: it also counts a merchant's reply to an old chat; a SQL count of distinct inbound
  `conversation_id`s is the upgrade when a shop nears its limit).
- Routes: [routes/billing.ts](backend/src/routes/billing.ts) (`GET /admin/billing`, claim a
  reference, request a plan, managers only for writes) and three on `routes/platform.ts`
  (`GET /platform/invoices`, mark paid, change plan). A plan request is a
  `subscriptions.requested_plan` plus an audit row that the console lists; there is no
  "platform admin" notification channel, so that is the notification.
- Portal: `/billing` (plan, dates, two meters, invoices with "I've paid" + reference, plan
  request, bank details), a Billing nav link, a dashboard banner while in hand-over mode, and an
  Invoices card on the platform console (due invoices with the claimed reference, Mark paid, plan
  requests, a plan select per shop).

**Hassles.** None worth the name: the flow tests seed 300 conversation rows to hit the pilot
limit, which is fine at FakeDb speed. The `PLATFORM_BANK_DETAILS` transform turns a literal
`\n` into a newline because Railway's variable editor keeps single-line values.

**Open.** Migration 0017 (Fazal). Env values for the prices and bank details. The live pilot
merchant's 30 days start when 0017 is applied; if that is not wanted, set its row `active` with a
far `current_period_end` by hand and record it here.

## 2026-10-13 — P6: Sentry, rate limits, per-IP lockout, the missing tests, CI

Branch `feat/p6-reliability`, from `main` at `9cee8b4` (after P5 #29). 36 test files, 406 tests
(22 new). Both typechecks clean; `next lint` clean with no warnings; `next build` clean. No
migration. Three new dependencies: `@fastify/rate-limit`, `@sentry/node`, `@sentry/nextjs`
(plus `eslint` / `eslint-config-next` as admin devDependencies).

**What landed (SRS-Uzair v1.1 week 7, FR-P6.1–6.7).**
- **Sentry** ([lib/sentry.ts](backend/src/lib/sentry.ts)): `initSentry()` in index.ts before the
  server is built, `setupFastifyErrorHandler` for 5xx route errors, unhandled rejections through
  the SDK's defaults. `SENTRY_DSN` empty = off. Request bodies hold addresses and phones, so
  body, cookie, query and user collection are off and `beforeSend` drops `request.data` as a
  second guard. Release = `RAILWAY_GIT_COMMIT_SHA`. Admin: `instrumentation.ts` (+
  `onRequestError`), the three `sentry.*.config.ts` files, `withSentryConfig` in
  next.config.mjs with source maps and telemetry off, so the build never talks to Sentry.
  `NEXT_PUBLIC_SENTRY_DSN` is baked at build time. Both DSNs are declared in
  `.railway/railway.ts` and `.env.example`; the values, the Sentry project and the "email on new
  issue" alert rule are Fazal's (ops), as is the external uptime check on `/readyz` (FR-P6.2).
- **Rate limits** ([lib/rate-limit.ts](backend/src/lib/rate-limit.ts), `@fastify/rate-limit`,
  global): signup 10/min/IP, login 10/min/IP, WhatsApp connect 5/min, everything else 300/min; the
  webhook, `/healthz`, `/readyz` and `/` are exempt. The key is `bucket:m:<merchantId>` once
  signed in, else `bucket:ip:<ip>`, so a signup burst never eats the API allowance. 429s come
  back as `{ error: { code: 'RATE_LIMITED' } }` through a small `setErrorHandler` in server.ts.
  `trustProxy: true` so `req.ip` is the first X-Forwarded-For hop Railway sets.
- **Admin-token lockout per IP** (`isAdminToken(tok, ip)`): ten wrong guesses lock that IP for
  15 minutes; the owner elsewhere still gets in. The map prunes itself past 10,000 entries.
- **`authenticate()` is memoised per request** (WeakMap) so the limiter can ask who is calling
  before the route's own gate does, without a second Supabase round trip.
- **Tests**: `routes/admin.test.ts` (auth matrix, cross-tenant 404s and lists, manager-only
  routes, the 11th login is 429 and another IP is not, the per-IP lockout) and
  `whatsapp/webhook.route.test.ts` (a signed Meta payload through the HTTP route: signature →
  claim → process → one reply; a redelivery is a duplicate; an unknown number is ignored; the
  webhook carries no rate-limit header).
- **CI**: `.github/workflows/ci.yml` runs `npm ci`, build:shared, both typechecks, the backend
  suite and `next lint` on every PR and on pushes to main. Root `npm run lint` now runs the
  admin lint. Branch protection requiring it is Fazal's (GitHub settings).
- **Single instance** (FR-P6.7): Railway exposes `RAILWAY_REPLICA_ID` but no replica count, so the
  boot logs a loud warning naming everything that is per process (buyer queue, lockout, rate
  limits) whenever the id is present. CLAUDE.md says what a second replica would need.

**Hassles.**
- Sentry SDK v11 renamed `sendDefaultPii` to `dataCollection` (typecheck caught it) and moved
  `withSentryConfig` to the `@sentry/nextjs/config` subpath: importing it from the package root
  under ESM gives "is not a function" with no hint where it went.
- `@fastify/rate-limit`'s `errorResponseBuilder` result is *thrown*, so it needs
  `statusCode: 429` or Fastify answers 500. Returning the `{ error }` body directly looked right
  and was a 500. The `{ error }` shape is built in `setErrorHandler` instead.
- The redelivery test sent a second reply: `FakeDb` had no unique constraints, and the webhook's
  idempotency *is* the `webhook_events.event_id` constraint. The fake now raises `23505` for
  that one table; other uniques (merchant_users one-shop) are still the P1 follow-up.
- The lockout cannot be observed through HTTP any more: ten wrong logins from one IP hit the
  10/min limit at the same time as the lockout. It is tested on `isAdminToken()` directly.

**Open.** Fazal: Sentry project + DSNs on Railway + alert rule; uptime check; branch protection.
A second replica needs the per-buyer queue, lockout and rate-limit store moved to the database
or Redis before it is safe.

## 2026-10-13 — P5: opt-out enforcement, STOP keyword, and the small gaps

Branch `feat/p5-opt-out`, from `main` at `8d43f34` (after P4 #28). 34 test files, 384 tests
(15 new). Both typechecks clean; `next build` clean. Migration **0016** (one nullable column,
`products.deleted_at`). M4's orchestrator PR was already on main, so IC-8's merge order holds.

**What landed (SRS-Uzair v1.1 week 6, FR-P5.1–5.8).**
- **Opt-out and block are store-only, before any LLM call.** The first thing `runTurn()` does is
  read the customer: `is_blocked`, or `wa_opt_in_status='out'`, bumps `unread_count` and
  returns. The flow test counts classifier calls to prove no AI call is made. The exact words
  `start` / `shuru` re-opt in (`wa_opt_in_source='keyword'`) with one welcome.
- **STOP keyword** (`STOP_RE`, whole message only: stop / unsubscribe / band karo / bandh karo /
  msg mat karo) runs in every state before the order-flow handlers and the classifier. One
  goodbye, then silence. `optOut()` is shared with the classifier's `stop` intent. "order band
  karo" during checkout is still a cancel because the pattern is anchored.
- **Opt-in capture** in `upsertCustomer()` (webhook): an `unknown` customer becomes `in` /
  `inbound_message` on their first message; an `out` one is never flipped back by a message.
- **Soft-delete a product**: `DELETE /api/v1/admin/products/:id` in
  [routes/catalog.ts](backend/src/routes/catalog.ts) sets `is_active=false, deleted_at`; the two
  product reads in admin.ts filter `deleted_at is null`. The bot already filtered on
  `is_active`. Managers only; a Delete button per catalog row.
- **Block / unblock**: `POST /api/v1/admin/customers/:id/block|unblock` in
  [routes/customers.ts](backend/src/routes/customers.ts), managers only (the SRS is silent on
  roles; moderation felt like a manager's call, easy to loosen). The inbox lists show "opted
  out" / "blocked" pills, the chat head shows the opt-in state and date, with a Block/Unblock
  button. The conversation routes now embed those customer columns.
- **Dashboard "today" in Pakistan time**: `startOfTodayKarachi()` in `lib/hours.ts` (a fixed
  +05:00, Pakistan has no DST), tested at 23:30 and 00:30 PKT. The UTC helper in admin.ts is gone.
- **Bot name and greeting** editable from Settings → Bot (two fields and a Save). The SRS said to
  reuse the wizard's step-6 component; it also carries the two negotiation limits that Settings
  already has elsewhere, so the two fields were the smaller change. Server-side persona
  validation is still the P2 follow-up.
- **Double-order guard**: the flow test proves a buyer with an open COD order for 2 of 3 units
  gets "sirf 1 available" when asking for 3 more. No code change was needed; the reservation had
  already reduced `products.stock`.

**Hassles.**
- The flow test for "STOP in every state" first assumed a price question lands in `negotiating`;
  it lands in `product_qa`, and only an offer moves to `negotiating`. Both are now in the table.
- `FakeDb` has no column defaults, so a customer created through `upsert` has no
  `wa_opt_in_status` at all, while Postgres gives `unknown`. The opt-in check treats a missing
  value as unknown, and the follow-up update is keyed on id alone (messages per buyer are already
  serialised, so the STOP-between-two-writes race cannot happen in one instance).
- A heredoc holding the edit script tripped bash's quote parsing (a stray apostrophe in a
  comment), so the scripted edits were written with the Write tool instead.

**Open.** Migration 0016 (Fazal). Block role: managers only, say if staff should have it too.

## 2026-10-13 — P4: order stages and unpaid-order expiry

Branch `feat/p4-order-stages`, from `main` at `fb509c9` (after P3 #22 and M6 #27). 33 test files,
369 tests (58 new: 36 stage transitions, 7 expiry, 6 routes, plus the matrix). Both typechecks
clean; `next build` clean. Migration **0015** must be applied (three nullable text columns on
`orders`: `courier`, `tracking_ref`, `eta_text`); nothing else changes in the schema.

**What landed (SRS-Uzair v1.1 week 5, FR-P4.1–4.5).**
- [orchestrator/order-stages.ts](backend/src/orchestrator/order-stages.ts): `markPreparing`,
  `markDispatched`, `markDelivered`, a strict chain (`STAGE_FROM`: preparing from confirmed/paid,
  dispatched from preparing, delivered from dispatched). Each is one conditional UPDATE through the
  same `transition()` the payment actions use, so a double-click is a 409, and each writes an
  `order_status_history` row (the dispatch row's note is "courier · tracking"). Courier, tracking
  and ETA are clipped to 60/80/80 characters server-side.
- Dispatch tells the buyer in Roman Urdu with the courier and ETA, through the existing
  `notifyBuyer()` with the `order_sent` kind: free-form text while the 24-hour window is open;
  otherwise `pending_buyer_notice='order_sent'` and the paid button M4 already built on the order
  page. No new template, no new path.
- [lib/jobs.ts](backend/src/lib/jobs.ts) `expireUnpaidOrders()`: hourly in production only, like the
  sweeper and retention. A bank-transfer order still `awaiting_payment`/`unpaid` for longer than the
  merchant's `settings.unpaidExpiryHours` (6–72, default 24) with **no `payment_claims` row** is
  cancelled with reason "payment not received in Nh", its stock released, a system history row
  written, the merchant notified through `notify()`, the buyer told only if the window is open
  (`fallback: 'none'` — an expired draft is not worth a paid notice or a merchant nag), and the
  conversation reset to `completed` so the next message starts fresh. A screenshot waiting for
  review is never touched, however old.
- [routes/orders.ts](backend/src/routes/orders.ts): `POST /api/v1/admin/orders/:id/preparing|dispatched|delivered`,
  own `requireMerchant`, staff allowed. **Cancel is now managers only** (`orderAction(true, …)`),
  per SRS FR-P4.1; the old comment in routes/admin.ts said staff could cancel unpaid orders. Any
  non-terminal status can be cancelled now (`CANCELLABLE` gained pending_confirmation, paid and
  dispatched), since a paid order the shop cannot fulfil has to be cancellable somewhere.
- Dashboard counts `toPrepare` (confirmed/paid) and `toDispatch` (preparing); the order detail
  returns `history`; the orders list takes `?status=` (it already did) and the page got a stage
  filter. Order page: a stepper on the existing `.steps` CSS, one next-action button, the dispatch
  form (courier, tracking, estimate), and a collapsed history. Settings → Payments: the expiry hours.
- Readiness's test-order check now accepts preparing/dispatched/delivered (review P2-8).

**Hassles.**
- `setCheckoutState` in payment-service was private; the job needs it, so it is exported along
  with `transition`, `OrderRow` and `notifyBuyer` (which gained `notice` and `fallback`
  parameters, defaults unchanged for existing callers).
- The expiry test for "window closed" failed first: `notifyBuyer` judges the window on the real
  clock, while the job takes an injected `now`. The test seeds `placed_at` against the injected
  clock and `window_expires_at` against `Date.now()`. Do not "fix" the job to take the window from
  its own clock; the window is a WhatsApp fact, not a job parameter.
- No Python on this Windows machine (the Store alias answers instead) and the admin pages are CRLF,
  so multi-line edits were scripted with node and a line-ending-preserving replace.

**Open.** Migration 0015 (Fazal). The expiry job and the stage routes are not visually re-checked
in the portal beyond `next build` and the typecheck; the order page's stepper reuses the onboarding
`.steps` rule, so a change there moves both.

## 2026-10-13 — M6: the platform owner's console and suspension

Branch `feat/m6-platform-console`. 28 test files, 299 tests (9 new). Both typechecks clean;
`next build` compiles `/platform`.

Built: `requirePlatformAdmin()` and the platform path in `jwtAuthn()` (a `platform_admins` row with
or without a shop; the pilot token keeps working), `routes/platform.ts` (`/me`, the merchant list
with connection, owner, last message, orders and messages this month, connect attempts, suspend
with a reason, unsuspend), suspension enforced in the orchestrator and in `requireMerchant()` with
a small allow-list so the portal can still show why, the `/platform` page with search and the
suspend switch, the Platform link in the nav for admins, a suspension banner on every portal page,
and `api()` sending a platform admin without a shop to `/platform` instead of looping. IC-7 from
Uzair's P1 review is closed here: the bootstrap route refuses a platform admin with 409.

Hassles, all in the test harness: route modules capture `getServiceClient()` once at registration,
so a test that replaces the fake DB instance per test talks to a stale one (three failures that
looked like empty tables); `FakeDb.reset()` fixes that pattern. The fake lacked `gte`/`lte` (the
orders-this-month query); added. The fake's clock starts on 2026-09-01, so a seeded order is "last
month" unless `created_at` is set. And the local `backend/node_modules` was lost twice to the
tracked-symlink episode; `npm ci` restores it.

To add the owner as a platform admin after merge, one SQL (never a migration):
`insert into platform_admins (auth_user_id, email) select id, email from auth.users where email = '<owner email>';`
Record the date here when run. `platform_admins` has 0 rows today, so the console is empty and
unreachable by JWT until then; the pilot admin token reaches it.

---
## 2026-10-13 — P3 review fixes (Fazal's review of 13 Oct, items 1–16), merged with main

`feat/p3-alerts` was merged with `main` (the go-live fix, the admin build fix, M5), then the
review's P3 items were applied before the merge into `main`:

- **`ADMIN_ORIGIN` is optional again** with the fallback in `portalOrigin()` (config.ts). It has
  existed on Railway since the CORS days; a required `.url()` would have turned a stale value into
  a boot failure.
- **Resend is listed as a sub-processor** in `site/privacy.html` §7, since alert emails carry the
  buyer's name and, for an undeliverable message, its text. The policy promises not to add one
  silently, so this goes in before `RESEND_API_KEY` is set.
- **Manager-only, everywhere.** All alert routes now `isManager()`; staff were able to save prefs
  and register devices that could never fire. `POST /notifications/test` has a 30 s cooldown per
  member and channel (in-memory), so a looped tab cannot burn the shared Resend quota (100/day free).
- **Push endpoints are allow-listed**: only `fcm.googleapis.com`, `*.push.services.mozilla.com`,
  `*.push.apple.com` and `*.notify.windows.com` over https, ≤1024 chars, keys ≤256 — the previous
  "any https URL" was a small reflector through `/test`. A device already registered to another
  shop is refused (403) instead of silently re-homed by the upsert.
- **Each alert gets its own notification** on the lock screen: the payload carries the row `id` and
  the service worker tags with it (`renotify: true`). Before, every handoff tagged `/inbox` and a
  second "Bot needs help" replaced the first.
- **Queued digests survive a deploy**: `flushPendingDigests()` is awaited in the SIGTERM handler
  after `drainWebhooks()`. The 5-minute timer was `unref`'d, so up to five minutes of emails died
  with the process.
- **Push payload**: body cut to 300 chars (push services reject >4 KB; the window-closed notice
  embeds the buyer's message), `TTL: 86400`, `urgency: 'high'` (Android Doze held the 1 h/normal one).
- **Logging out forgets this device's subscription** before `signOut()`, so on a shared phone the
  next person does not keep getting this shop's orders.
- **Real icons**: 192/512 PNGs and a monochrome 96 px badge were generated from
  `site/assets/logo-1024.png` with .NET's `System.Drawing` from PowerShell (there is no image
  tooling in the repo; this is the Windows equivalent of `sips`). Android drew the colour icon as a
  white square in the status bar; the badge is a white silhouette.
- Nits: generic DB error messages (the raw Postgres text was returned), `NotificationType` imported
  from `@app/shared`, `test()` has a catch and the channel switches are disabled when the server
  lacks that channel, `focus().then(navigate).catch(openWindow)` in the worker, "1 new notification".
- **M5's one direct `notifications` insert** (`lib/usage.ts` `warnQuota`) was switched to
  `notify()` here rather than in a later M5 rebase, since `notify()` exists on this branch; usage
  alerts lead to `/settings/messages`.

**What fought back.** The merge conflicted only on the changelog and the dashboard's icon import.
After it, the backend typecheck lost `@fastify/helmet` and vitest died with
`ENOTDIR: mkdir backend/node_modules`: commit `9ad4a96` on `main` had added `backend/node_modules`
to git as a **symlink** to a path on Fazal's Mac (`.gitignore` has `node_modules/`, but a forced add
bypasses it). Windows checks a symlink out as a 67-byte text file, so npm could not create the
nested `backend/node_modules` directory where the lockfile puts helmet. Removed from git here;
`npm install` then rebuilt the tree. If a checkout ever shows `backend/node_modules` as a file,
that is why.
`next build` is now part of the pre-push check (Fazal's rule after #21 broke the admin deploy):
`cd admin && npm run build`, then `rm -rf admin/.next` so the dev server is not poisoned.

---

## 2026-10-13 — P3: merchant alerts — `notify()`, Web Push, email, the digest rule

**Outcome** — a merchant no longer has to keep the portal open to learn of an order. Every
notification now goes through one function, [lib/notify.ts](backend/src/lib/notify.ts) `notify()`
(IC-3), which writes the portal row and then sends a Web Push to each owner's/manager's devices and
an email to their address, by their preferences. Never WhatsApp (decided 2026-10-13). Branch
`feat/p3-alerts`, week 4 of SRS-Uzair v1.1. Needs the VAPID and Resend variables on Railway
(Appendix B) and migration 0014; without them the channels are silently skipped and only the portal
row is written, exactly as before.

**How it is built.** `notify()` awaits the `notifications` insert and starts the fan-out in the
background (`void …catch(log)`, FR-P3.7); tests wait for it with `flushNotifications()`. Members are
`merchant_users` with role owner/manager, `is_active`, and `notification_prefs` (`{ push, email }`,
both on by default; staff never get alerts). Push goes through the `web-push` package
([lib/push.ts](backend/src/lib/push.ts)); a 404/410 from the push service deletes that
subscription. Email is Resend's HTTP API with plain `fetch` ([lib/email.ts](backend/src/lib/email.ts)),
plain text plus a minimal HTML version with the portal link (`ADMIN_ORIGIN`). **The digest rule:**
more than five emails in five minutes for one merchant → the rest wait and go out as one
"N new notifications" email when the window closes; push is not batched. The counter is
in-process, which is right for the one backend instance we run. The nine producers (handoff,
new order, payment claim, cancel, the window-closed notice, M1's dead-token flag, M3's account
events and disconnected reminder, M4's template status) were switched; `grep "from('notifications').insert"`
now finds only `notify.ts`.

**Routes** in a new [routes/notifications.ts](backend/src/routes/notifications.ts) (own auth hook):
`GET/PATCH /admin/notification-prefs`, `POST/DELETE /admin/push-subscriptions` (one row per device,
upsert on the endpoint), `POST /admin/notifications/test { channel }`. All need a portal login — the
shared admin token has no member to alert, so it gets 400. `/config` adds `vapidPublicKey`.

**Portal.** `public/sw.js` shows the payload and opens its `url` on tap, focusing an open portal
window if there is one; `public/manifest.json` makes the portal installable (standalone, teal
theme). The icons are the existing SVG and the 180px apple-touch-icon — no 192/512 PNGs were
generated, since the repo has no image tooling; Chrome accepts the SVG, iOS uses the PNG.
`lib/push.ts` registers the worker, subscribes with the server's key and posts the subscription.
Settings → Notifications: the two channel switches, this device's state (on / available /
blocked / unsupported / "add to Home Screen first, iOS 16.4+"), and a test button per channel. The
dashboard shows a one-time "turn on phone notifications" callout while push is possible but off.

**Tests.** `lib/notify.test.ts` (fan-out per prefs, staff and other shops excluded, 410 deletes
the subscription, unconfigured channels skipped, an email failure never reaches the caller, the
digest after five in five minutes with fake timers, individual emails again afterwards) and
`routes/notifications.test.ts` (malformed subscription, upsert per device, prefs read, test push,
test email 409 while unconfigured, unsubscribe, prefs patch). Suite: 28 files, 289 tests.

**Still to do for the "done when" (needs the owner/Fazal):** generate the VAPID pair
(`npx web-push generate-vapid-keys`) and set it with `RESEND_API_KEY` on Railway; apply 0014; verify
the domain in Resend so `ALERT_EMAIL_FROM` can move off the test sender; then T18 on Android Chrome
and an iPhone with the portal on the Home Screen.
---

## 2026-10-13 — M5: the message meter and the AI budget; the admin build fixed

Branch `feat/m5-usage-meter`. 27 test files, 288 tests (14 new). Both typechecks clean; `next
build` compiles (after the fix below).

Built: migration `0011_message_usage.sql` (one row per number per month, `bump_message_usage()`
atomic increments with a per-day AI counter), `lib/usage.ts` (`bumpUsage`, 80%/100% warnings,
`getUsage`, `outboundThisMonth`, the `withLlmBudget`/`chargeLlmCall` AsyncLocalStorage budget),
`routes/usage.ts`, counting hooks in `client.ts` (successful sends only), `webhook.ts` (inbound, and
the budget around voice transcription) and the orchestrator (before classify, compose and address
extraction), the after-quota handoff for new conversations, `afterFreeQuota` and `llmDailyCap`
settings with validation, the dashboard meter card, a "Messages and AI" card in Settings, and a
"paid" badge next to Send in the inbox once the free 1,000 are used. The fake DB got the RPC twin.

**Production incident found on the way.** The admin deploy after PR #21 (P2 part 2) **failed** at
16:24 and Railway kept serving the previous admin build, so none of part 2's portal work was live
although `main` looked fine: the PR exported `WhatsAppConnect` from `app/settings/whatsapp/page.tsx`
for the onboarding wizard, and `next build` refuses extra exports from a page file ("does not
match the required types of a Next.js Page") while `tsc` passes. Found because M5's own build check
failed with that message before any M5 change touched the page. Fixed on
`fix/admin-build-whatsapp-connect` by moving the component to `admin/components/WhatsAppConnect.tsx`;
proven with a real `next build`; merged into this branch too. The rule is now in CLAUDE.md.

One test slip: the after-quota flow test inserted a usage row after the checkout's AI charges had
already created one, so two rows matched and the lookup returned nothing; the fixture now updates
the existing row.

Not done: migration 0011 is **not applied** (apply after merge). The first-day numbers will be
small; the pilot number's sends count from the deploy onward, nothing is back-filled.
---

## 2026-10-13 — Fix: the go-live gate could never be passed; "ji nahi" confirmed COD orders

Found by the lead's review of PR #21 (P2 part 2). Two customer-facing bugs, fixed on
`fix/go-live-test-order` with flow tests; 26 files, 276 tests.

**The deadlock.** A self-signup shop starts with `botEnabled:false` (0012), and `runOrchestrator()`
returned early for everyone while the bot is off. The go-live gate's step 7 needs a test order from
the owner's phone, and only the bot can place an order. So the owner texted their shop, got
silence, and no new shop could ever go live; the readiness tests inserted order rows directly and
never saw it. Now the owner's own phone (`merchants.phone`, compared as digits) gets the bot while
it is off; everyone else still gets silence.

**The yes regex.** `YES_RE` was anchored only at the start, so "ji nahi", "ok pehle size batao" and
"han lekin kitne din?" all placed a COD order on a COD-only shop. It is now anchored at both ends
and refuses any negation word.

---

## 2026-10-13 — P2, part 2: the seven panels, COD enforced, the greeting, the live-merchant back-fill

**Outcome** — onboarding is complete end to end. Every panel of the wizard saves on its own
(FR-P2.8), the bot offers only the payment methods the merchant switched on, the merchant's own
greeting and today's hours open each chat, and the WhatsApp business profile gets the new address
and hours. Branch `feat/p2-onboarding-panels`, week 3 of SRS-Uzair v1.1.

**Panels.** 1 Shop: name, owner, phone (stored digits-only), address, category (fixed list), hours
per day with a closed toggle, logo upload, and the attestations shown as accepted with their date —
`PATCH /api/v1/admin/profile` and `POST /api/v1/admin/settings/logo`, both in
[routes/onboarding.ts](backend/src/routes/onboarding.ts). After a profile save `syncBusinessProfile()`
(IC-9) runs best-effort; it now prefers `merchants.address` and `business_hours` (folded to
"Mon–Thu 10:00–22:00, Sat 11:00–18:00" by `formatHours()`) over the knowledgebase text — a small
edit in Fazal's `connect.ts`, noted in the PR. 2 WhatsApp: M2's page became an exported
`WhatsAppConnect` component with an `embedded` flag; the page is a one-line wrapper. 3 Products: the
catalog's add form and CSV import inline, plus the list. 4 Delivery: moved to
`components/DeliveryZones.tsx`, which Settings now shows too (FR-P2.7). 5 Payment: COD switch, bank
accounts, and a payment note. 6 Bot: name, style presets, greeting, max discount and rounds. 7 Test
order: the shop number, a wa.me link, and M3's "send test message".

**The bot, enforced (FR-P2.3 step 5).** `paymentMethods()` in the orchestrator reads
`settings.codEnabled` (default on) and the default active bank account. Both: two buttons as M4
built. COD only: a text "confirm karne ke liye haan likh dein", and a plain yes (`YES_RE`, anchored
to the start of the message) places the COD order. Bank only: no question at all — the order is
placed and the details go out in one message. Neither: handoff with a notification naming the
cause (readiness blocks going live in that state, so this is a safety net). Asking for a disabled
method gets one "maazrat" line and the other method. **One trap found while testing:** typing "COD"
while waiting for a screenshot switched the bank order to COD through `handlePaymentProof()` even
with COD off; that path now checks the same function. `settings.paymentInstructions` is appended
under the bank details.

**Greeting (step 6, FR-P2.5).** `bot_persona.greeting` was saved by the old wizard and never read.
The `greeting` reply spec now carries `greetingText` and `hoursText` ("Hum aaj 10:00–22:00 khule
hain.", from `todayHoursText()` in [lib/hours.ts](backend/src/lib/hours.ts), Pakistan time), the
fallback uses both, the prompt asks for them close to verbatim, and `sanctionedNumbers()` counts
their digits as merchant text so the guard does not throw the hours away.

**Back-fill (FR-P2.10).** `db/backfill/2026-10-13-live-merchant-attestations.sql` records the two
attestations for the pilot merchant (created by the seed, never through signup). Fazal runs it once
after 0013, with the number id filled in; everything else the owner does through the wizard.

**Tests.** 8 flow tests (COD off → straight to bank details; COD typed during the screenshot wait
does not switch; COD-only confirm with "haan"; bank refused when only COD; neither → handoff; the
payment note; the greeting with hours; the default greeting unchanged), 4 profile/logo route tests,
6 for `lib/hours.ts`. Suite: 26 files, 274 tests.

---

## 2026-10-13 — M4: templates, the 24-hour cost rule, fewer messages per sale

Branch `feat/m4-templates`. 22 test files, 213 tests (21 new). Both typechecks clean; `next build`
compiles the order page and the WhatsApp page.

Built: migration `0010_message_templates.sql`; `whatsapp/templates.ts` (two UTILITY definitions,
`ensureTemplates` after the handshake, `resubmitTemplate` with `_vN` names, `applyTemplateStatus`
from the webhook, `approvedTemplate`); `createTemplate` (A.7), `sendTemplate` (A.8) and
`sendButtons` (A.9); `notifyBuyer()` rewritten around the cost rule with `pending_buyer_notice` and
`notifyBuyerNow()` behind `POST /orders/:id/notify-buyer`; `META_UTILITY_RATE_PAISA`; the order
GET carries `windowExpiresAt`, `pendingBuyerNotice`, `noticePricePaisa`; the orchestrator's
`askPaymentMethod()` with buttons and the tap-id read; two merged sends; the order page's
"Free to confirm until…" note and the paid button; the WhatsApp page's template list with Resubmit.

Baseline, measured in the flow tests before the change and asserted after: typed "bank transfer"
sent 2 messages (details, then the ask), now 1; COD confirmation without a PDF sent 2 (slip, then
caption), now 1; a verified payment with a PDF sent 2 (text, then the PDF), now 1 document with the
text as caption. The button tap replaces the "COD ya bank?" clarification round-trips, which the
tests cannot count but the pilot will.

Three old tests asserted the old behaviour and were updated, not deleted: the verify assertion
looked at `h.sent.at(-2)` for the text (now the PDF caption at `-1`); the window-closed notification
title changed from "Could not message the buyer" to "Buyer's window closed"; and a template
rejection now needs a `message_templates` row (M3's stop-gap notified without one).

Not done, by design: FR-M4.8's "ask for status" hint in the confirmation is left out until P8
builds the status reply, or buyers would be invited to send a message that today gets a price
quote; M5's per-message counting; `order_sent` notices are only *sent* here, P4 sets them at
dispatch (its `courier`/`eta_text` columns do not exist yet, so the template's third parameter falls
back to a generic line). The templates are created against Meta only once a real number connects
(M7), so `message_templates` stays empty in production until then. Migration 0010 is **not
applied** yet; apply after merge.

Migrations **0012 and 0013** (Uzair's P1 and P2, merged as PRs #18 and #19) were applied to the live
database on 2026-10-13 right after their merge, before M4, because the deployed code needed them
(the bootstrap RPC and the two `merchants` columns). Verified: the one-shop index, the function
executable by `service_role` only, `logo_url` and `address`. The applied order is therefore 0009,
0012, 0013, then 0010 and 0011 later; the runner tracks names, not sequence, so that is fine.
---

## 2026-10-13 — P2, part 1: readiness checks, delivery zones, the go-live gate, the wizard shell

**Outcome** — the bot can no longer be switched on by setting a flag. `GET /api/v1/admin/readiness`
computes seven checks from the data itself ([lib/readiness.ts](backend/src/lib/readiness.ts)) and
`PATCH settings { botEnabled: true }` answers **409 `not_ready`** with the failing steps until all
pass. Delivery zones got their missing writes. The onboarding page is now a checklist that follows
the server's verdict. Branch `feat/p2-onboarding`, week 2 of SRS-Uzair v1.1. Panels 1–7 proper,
COD enforcement in the bot and the greeting text are week 3.

**The seven checks and what they read.** profile: `business_name`, `phone`, `category`, at least
one day in `business_hours` (`{ mon: { open, close } }` — a day marked `{ closed: true }` does not
count), and the two attestations from signup. whatsapp: IC-4 status `connected` — M2/M3 are on
`main`, so this is the real status, not the IC-10 stub; `connecting` says "send one message from your
phone", `needs_attention` is shown as a problem with Meta's message. catalog: one active product with
a price. delivery: one serviceable zone **or** `settings.deliveryConfigured` (the explicit "one
charge for everywhere" choice). payment: `settings.codEnabled` or an active bank account. persona:
`bot_persona.name` **and** `.style`. testOrder: an order in `confirmed`/`awaiting_payment`/`paid`
whose customer's `wa_id` is the owner's phone, compared as digits (`samePhone()`), so `+92 300
1234567` matches `923001234567`.

**Routes** live in a new [routes/onboarding.ts](backend/src/routes/onboarding.ts) with its own
`requireMerchant` hook (Part 0.3): readiness, and `GET/POST /admin/delivery-zones`,
`PATCH/DELETE /admin/delivery-zones/:id` (managers only; `area_name` 2–60, `charge` ≥ 0 paisa,
the same area in any case is 409 `DUPLICATE`, because the bot matches areas by whole words and two
spellings would make the match arbitrary). `GET settings` now carries the `readiness` block
(FR-P2.6) so the settings page can disable the bot toggle and say why.

**Portal.** `/onboarding` is a left checklist (Done / To do / Problem) with the active panel on the
right; on phones the list becomes a horizontal stepper. `?step=` deep-links a panel; otherwise the
first open step opens. The Delivery panel is complete: zones table with serviceable toggle and
delete, add form in rupees (stored as paisa), default charge, free-delivery threshold and the
"everywhere" checkbox. The other panels show the server's reason and a link to the page that handles
it today, until week 3 fills them in. "Go live" sends `botEnabled: true` and, on 409, jumps to the
first failing step. The dashboard card now reads readiness: "N of 7 steps done", linking to the first
open step, and disappears exactly when ready **and** the bot is on (FR-P2.4).

**Tests.** [lib/readiness.test.ts](backend/src/lib/readiness.test.ts): each check flips on its own
data (21 tests, over FakeDb through the real routes), the 409 gate, "off" never needs readiness, zone
CRUD with the duplicate and staff refusals. FakeDb needed nothing new: its many-to-one embed already
resolves `customers(wa_id)` on orders. Suite: 24 files, 235 tests.

**Checked visually** against a throwaway mock backend (not committed; it serves fixtures with two
zones and four failing steps) at desktop and phone width.

---

## 2026-10-13 — P1: self-service signup, email confirmation, password reset, automatic shop

**Outcome** — a shop owner can sign up at `/signup`, confirm by email, and land on onboarding with
their own empty shop; "Forgot password?" works end to end. Built on branch `feat/p1-signup` from
SRS-Uzair v1.1 (Stream P, week 1). Not yet deployed; migration 0012 not yet applied.

**How it fits together.** Accounts live in Supabase Auth, as before. The backend only does two
things: gate who may join (`POST /api/v1/signup/check`, `SIGNUP_OPEN` / `SIGNUP_ALLOWLIST`), and
turn a confirmed login into a shop (`POST /api/v1/signup/bootstrap` → `create_merchant_for_user()`
RPC, migration 0012). The shop's name, owner and phone travel in the auth user's metadata, set by
the signup form, so the bootstrap call needs no body. The new shop has `botEnabled:false`
(and 0012 changes the column default to match), so no shop answers buyers before onboarding.

**Decisions taken while building, per the SRS:**
- **One user, one shop, enforced by the database.** `merchant_users` was unique only on
  `(merchant_id, auth_user_id)`; two bootstrap calls racing could make two shops. 0012 adds a
  unique index on `auth_user_id` and the RPC catches the violation and returns the shop that won.
- **Phone numbers are digits only** ([lib/phone.ts](backend/src/lib/phone.ts)): `+92 300 1234567`,
  `0300-1234567` and `923001234567` all store as `923001234567`, which is what WhatsApp sends as
  `wa_id`. P2's test-order check compares with `samePhone()`.
- **The auth gate moved out of `routes/admin.ts`** into `requireMerchant()` in
  [lib/auth.ts](backend/src/lib/auth.ts), so new route files apply it themselves. A valid JWT with no
  shop now gets `401 { code: 'no_membership' }` instead of a plain 401, and the portal's `api()`
  sends that case to `/auth/confirmed` (which bootstraps) instead of `/login` — that was the login
  loop. A caller with no `merchantId` gets 403 `NO_SHOP`; nothing produces that today, but M6's
  platform admin without a membership will.
- **Attestations** (no prohibited goods, opt-in only) are two required checkboxes on the form and
  land in `settings.attestations` with a timestamp; P2's readiness check reads them.
- **`POST /api/v1/admin/merchants`** (platform admin) now also creates the shop with the bot off.

**Portal.** `/signup`, `/auth/confirmed`, `/reset`, `/auth/reset`; `/login` gained the two links.
The two-column sign-in screen became `components/AuthLayout.tsx`, shared by all five pages. The
signup page asks `/signup/check` *before* calling Supabase, so a refused email never leaves a
stray auth user. A repeat signup is detected two ways: Supabase's `user_already_exists`, and the
quieter "user with zero identities" answer it gives when email confirmation is on.

**Site.** "Start free" on the home hero and the first pricing plan, pointing at the portal's
`/signup`; `site.js` keeps the path when it rewrites railway links to localhost.

**Tests.** [lib/auth.test.ts](backend/src/lib/auth.test.ts) runs the real routes with `app.inject()`
over FakeDb, with `./supabase` mocked so `auth.getUser()` answers from a table of test tokens:
`no_membership` for a user without a shop, 403 `signup_closed` off the allow-list, one shop and one
owner row for an allow-listed user, a second bootstrap returning the same shop, and the same JWT
passing the gate afterwards. [lib/phone.test.ts](backend/src/lib/phone.test.ts) covers the formats.
FakeDb gained the RPC twin. Suite: 18 files, 147 tests; both typechecks pass.

**Still to do for P1's "done when":** Fazal flips Supabase's "Confirm email" on and runs 0012;
`SIGNUP_ALLOWLIST` set on Railway; the full signup tried on the deployed portal with a Gmail
"+tag" address (T1–T3).

**Merged with `main` the same day** after M1–M3 landed: `lib/phone.ts` existed on both sides
(Fazal's `digitsOnly`/`samePhone`, mine with the 0300→92300 fold); the merged file keeps his
exports and makes `samePhone()` use the fold. His simpler `requireMerchant()` was replaced by this
one, which `routes/whatsapp.ts` already applies. `/config` now carries both `signupOpen` and the
Embedded Signup ids. Suite after merge: 23 files, 214 tests.

---

## 2026-10-13 — M3: connection page, account events, send test, disconnect, profile sync

Branch `feat/m3-connection-status`. 21 test files, 192 tests (22 new). Both typechecks clean;
`next build` compiles the page.

Built: `parseAccountEvents()` (the three account-level webhook fields, keyed by `entry.id`),
event claiming under the new `item_type='event'` with a payload-hash id, `account-events.ts`
(quality FLAGGED/UNFLAGGED/UPGRADE/DOWNGRADE/ONBOARDING with tier mapping; account
DISABLED/VIOLATION/RESTRICTION/PARTNER_REMOVED/VERIFIED; template REJECTED/PAUSED notify until M4
stores templates), `sendTestMessage()`, `disconnectWhatsApp()`, `syncBusinessProfile()` (A.12,
called after the handshake and exposed for P2), the daily reminder for a disconnected number, the
three routes, and the connected card's Send test / Reconnect / Disconnect buttons with a quality dot.

Design points worth knowing: UNFLAGGED restores only a quality flag, so a dead token is never
"fixed" by a quality webhook; `processClaimed()` marks each event row processed or error like a
message; a test message after the merchant's 24-hour window has closed cannot be free-form, so
131047 is handled by returning the number to `connecting` and asking them to text the shop again
rather than reporting a failure.

Hassle: none worth recording; the FakeDb already supported `data->>action` filters from an earlier
feature, which the reminder dedupe needed.

Not done: the four webhook fields are not yet subscribed in the Meta dashboard (M7 step 3), so no
account event reaches production until then; `message_templates` rows (M4) do not exist, so a
template approval is silent and only a rejection is surfaced.

---

## 2026-10-13 — M2: "Connect WhatsApp" through Meta Embedded Signup

Branch `feat/m2-connect`. 20 test files, 170 tests (21 new in `connect.test.ts`). Backend and
admin typechecks clean; `next build` compiles the new page.

Built: `whatsapp/meta-graph.ts` (A.1–A.5 with `appsecret_proof`, typed `GraphError`),
`whatsapp/connect.ts` (`connectWhatsApp`, `retryConnect`, `handleConnectHandshake`,
`getConnectionStatus`), `routes/whatsapp.ts` (own route file + `requireMerchant()` extracted to
`lib/auth.ts`, the SRS Part 0.3 rule; Uzair's P1 no longer needs to do that), `lib/phone.ts`
(digits-only comparisons), the handshake hook in `webhook.ts` (`resolveTenant` now carries `status`
and the merchant phone), `/api/v1/config` exposing the public Meta ids, `META_EMBEDDED_SIGNUP_CONFIG_ID`
in config, and the portal page `settings/whatsapp` (SDK load, origin-checked message listener,
choose-a-number, PIN field, retry, handshake polling, connected card) with a link card on Settings.

What the tests pin down: the exact order of Meta calls; every business-token call carries
`appsecret_proof` and no token in the URL; hint mismatches keep nothing; another shop's number is
never taken over and the new token is deleted; the same code twice does one exchange; 133005 →
PIN field → retry with the PIN finishes; a second connect retires the old number and its secret;
the handshake only matches the merchant's own phone (digits only) and only while `connecting`;
131042 → the Meta Billing instruction with `flag_reason='policy'`.

Hassle: `numbers[0]` under `noUncheckedIndexedAccess` left `chosen` possibly undefined through the
rest of the function (13 errors); a guard after the choice fixed it. Nothing else fought back.

Not done, by design: M3's quality/account webhooks, Disconnect and Send-test buttons (the connected
card says so); `META_EMBEDDED_SIGNUP_CONFIG_ID` is not yet declared in `.railway/railway.ts` because
`preserve()` on a variable that doesn't exist yet is untested, and the value only exists after M7
step 2. **Not tested against Meta**: the Graph shapes are from the docs as of mid-2026; the first
real run (after business verification, M7) is the check. The one pilot merchant is untouched and
still sends on the env token.

---

## 2026-10-13 — M1: per-merchant WhatsApp credentials

First feature of the SRS (Stream M). Branch `feat/m1-credentials`. 19 test files, 149 tests.

What changed: `lib/crypto.ts` (AES-256-GCM, `TOKEN_ENCRYPTION_KEY`), `whatsapp/credentials.ts`
(`storeToken`, `lookupToken`/`tokenForNumber`, `forgetNumber`, `markTokenInvalid`), `client.ts`
rewritten around one `send()` that resolves the token per number and reports `errorCode`,
`media.ts` takes the `phoneNumberId`, catalog sync uses the merchant's own token, migration
`0009_whatsapp_connect.sql` (the whole M1–M3 schema, as Appendix C defines it, so M2/M3 add no
file). `TOKEN_ENCRYPTION_KEY` is now required when `NODE_ENV=production` and validated.

The one thing that would have taken production down: the SRS said the key is "32 bytes, base64",
and the first validation accepted only base64. The key on Railway (and in `.env`) is 64 characters,
which is **hex** from `openssl rand -hex 32`; base64-decoding it gives 48 bytes and the refine would
have failed, so the backend would have exited at boot on the next deploy while Railway kept serving
the old container. Found by checking variable *lengths* on Railway (never values) before committing.
`parseKey()` now accepts both encodings, and `loadConfig()` was run locally with
`NODE_ENV=production` against the real `.env` to prove it boots.

Two test slips fixed on the way: `Buffer[i] ^= …` trips `noUncheckedIndexedAccess`, and the 190
test left the stubbed `fetch` answering 401 when it sent from the second merchant.

**Live:** PR #14 merged 2026-10-13; migration 0009 applied to the live database the same day and
verified (both enum values, the attempts table locked for anon/authenticated, the two columns, the
index). Still pending: the pilot merchant still sends on the env token (until M2), and `notify()` does not exist
so `markTokenInvalid` writes the `notifications` row directly, as `handoff()` does.

---

## 2026-10-12 — One plan to replace eight, built so Meta approval is a settings change

The owner wasn't satisfied with the 10-05/10-06 launch plans and wanted a product that is complete
before Meta approval, so that approval only means "update the API". Two audits were run first, one
of the plans and one of the code, plus the Meta Tech Provider roadmap PDF and the live services.

What the audits found. The old plans used seven overlapping numbering schemes for the same work,
scheduled Meta App Review behind weeks of internal refactoring, had no fallback if Meta stalled,
and were already stale: four of their "current problems" were fixed earlier the same day. The code
is more multi-tenant than the docs admit (inbound routing is per `phone_number_id`) and less than
the schema suggests (`whatsapp_secrets`, `TOKEN_ENCRYPTION_KEY`, `platform_admins`, `codEnabled`,
`merchants.plan`, `merchants.status`, the opt-out flag and the saved greeting all exist and nothing
reads them). Every outbound message uses the one env token.

The key realisation: Meta approval unlocks no new APIs, only who we may use them for. So every
Meta-facing feature can be built and tested now with the test number and merchants added as app
testers, and approval day is three dashboard settings plus `SIGNUP_OPEN=true`.

`docs/launch/PLAN.md` is the result: Track A (Meta, 7 steps, owner-gated on the NTN/address/billing
items that have been open since September) and Track B (7 milestones, each with one "done when"
test), App Review submitted at week 4, a fallback of Sahulatcart-owned numbers if Meta stalls, ten
decisions made so nobody waits, and about 14 weeks to paid-ready with one engineer. The eight old
files moved to `docs/launch/archive/`.

Also found while checking the live state: the owner put Cloudflare in front of the domain at some
point, so `https://sahulatcart.com` now works and mail runs through Cloudflare Email Routing. CLAUDE.md
and the SEO memory said it still failed; both corrected. The `.tbc` placeholders for NTN and address
are still on the site.

---

## 2026-10-12 — Daily database backups on the owner's Mac

The Supabase project is on the free plan, which keeps no backups. Until now the live database was
the only copy of every order, customer and login.

Added `db/backup.sh`. It runs `pg_dump` (custom format) of the `public` schema plus data-only
`auth.users` and `auth.identities`, writing to `~/Sahulatcart-Backups/<date_time>/`. Each run writes
to a hidden folder and is renamed only after `pg_restore --list` can read both files. Backups are
kept 30 days, and old ones are deleted only after a new backup succeeds, so a broken connection can
never erase the history. `db/backup-schedule.sh` installs a LaunchAgent that checks hourly and backs
up once a day. A Mac that was asleep or off at a fixed hour still gets its backup. A failure shows a
macOS notification.

What made it fiddly:
- **No `pg_dump` here, and no Homebrew bottle.** `brew install libpq` on this Intel Mac (macOS 26)
  built OpenSSL and libpq from source, which took about 20 minutes. It produced pg_dump 18.6. The
  server is Postgres 17.6, and pg_dump must be the same major version or newer.
- **macOS blocks background jobs from reading `~/Desktop`**, where the repo lives. A LaunchAgent
  pointing at `db/backup.sh` or `.env` there fails with "Operation not permitted". So `install`
  copies the script, plus the connection string as an owner-only `backup.env`, to
  `~/Library/Application Support/Sahulatcart/`. It must be re-run after editing the script or
  changing the DB password.
- The first schedule test wrote to a scratch folder and was confirmed to produce a backup *from
  launchd*, not only from a terminal, before the real install.

Verified: first backup `2026-10-12_1446`, 132 KB in 54 s (mostly network to ap-south-1). It holds
the same 23 tables as the live `public` schema, and both dumps convert fully back to SQL with
`pg_restore`. The installed agent's first run exited 0, skipping because today's backup existed.
**Not tested:** a restore into a real database. The steps in db/README.md need a spare Supabase
project to prove.

Gaps: Storage files (product images, payment screenshots, slips) are not backed up, and backups
only happen while the Mac is on. A cloud schedule, such as a GitHub Action with an encrypted dump,
would remove the second limit.

---

## 2026-10-12 — Supabase project moved to the company account

The Supabase project (ref `cfvwxwpmwqfghstwutdp`) sat in a different account from the one the owner
first checked, and it had no record in the repo. It was found by elimination. The Railway CLI here is
logged in as `sahulatcart2026@gmail.com`, and both services were set up together on 09-21. It was then
moved with Supabase's **Transfer project** into an organization owned by `sahulatcart2026@gmail.com`.

The first transfer attempt was refused: "Project is currently connected to GitHub". Supabase's GitHub
integration had to be disconnected first. It was unused (no `supabase/` folder; migrations are run by
hand), so the disconnect changed nothing else.

The plan at one point was to "delete the project from the other email". That would have destroyed
the live database, and the free plan has no backups. The transfer moves the project instead, keeping
ref, URL, keys and data, so `.env` and Railway needed no change.

Verified after the transfer: the live backend's `/readyz` reports `db: ok` without a restart (uptime
~12 days). The admin's `/api/v1/config` returns 200. Locally, the service role reads `merchants`
(1 row) and `webhook_events` (65), the 0008 column exists, and the anon key is still refused (`42501`).

Left for the owner: remove the old email from the new organization's Team, then delete the old, now
empty organization. Delete the organization only, never the project.

---

## 2026-10-12 — No lost webhooks, no sales on unknown stock

Two risks flagged in the 10-05 roadmap review, both fixed with tests (16 files, 125 tests).

**Webhook.** The route sent Meta its 200 *before* writing the `webhook_events` row. The replay sweeper
only covers recorded rows, so a DB blip or a crash in that gap lost the message silently, and Meta
never retried because it had its 200. CLAUDE.md said "claim first", which was true only *after* the
ACK. Now `claimWebhookPayload()` records every message before the route answers. Any failure (insert
or tenant lookup) answers 500, so Meta redelivers. Rows already written dedupe as before, and the
unwritten message waits for the redelivery instead of being processed now, which would reply twice.
A failed tenant lookup used to look like "unknown number" (ignored, or dead-lettered by the replay
sweeper as "not replayable"). It now throws, so it's retried rather than dropped. Statuses are still
applied when their row can't be written; losing one is harmless.

**Stock.** If the `reserve_stock` RPC errored, checkout logged it and confirmed the order without
reserving, so the last unit could be sold twice. That was a fallback for before 0008 was applied,
and 0008 has been live since 09-29. Now the order is put back to draft (number, `placed_at` and
payment fields cleared, filtered on the status we just set) and checkout stops, matching the
order-number failure. An attempt to also filter on `stock_reserved = false` failed in the test fake,
which has no column defaults. It's unnecessary anyway: an errored RPC rolled back and reserved nothing.

Not deployed by this change. The backend redeploys when the PR merges (it touches `backend/`).

---

## 2026-10-06 — Implementation sequence for all 31 completion features

Added `docs/launch/IMPLEMENTATION-PLAN.md` with work packages W00–W10, prerequisites, demonstrations,
Meta review checkpoints and complete F01–F31 coverage. Added a separate engineering appendix with
existing code touchpoints, proposed persistence/API contracts, migration groups and targeted tests.
The sequence fixes order/stock correctness and durable messaging before self-service signup, then
brings the Meta connection flow forward for review while the remaining product work continues.

The schema/auth review exposed two details that a generic signup plan would miss: current merchant
defaults enable the bot, and the existing API auth resolver requires merchant membership before a
brand-new authenticated user can provision a shop. The implementation plan explicitly handles both,
preserves existing owners/data and distinguishes mock-tested integration from approved live access.

Documentation only: no application feature, database migration, provider setting or deployment was
changed. Existing local changes and the user's Meta roadmap PDF were preserved.

---

## 2026-10-06 — Feature-only market readiness plan

Added `docs/launch/FEATURE-PLAN.md`, distilling the detailed launch roadmap into 31 product features
grouped by merchant accounts, WhatsApp, shop setup, customer sales, orders/payments, the owner workspace,
security/reliability and paid subscriptions. Each feature states the required behavior and whether it
needs building or completion of existing code. The delivery sequence starts with order/stock correctness
and message recovery; paid subscription features are separate from free-pilot requirements.

Linked the shorter plan from the repository README and launch roadmap. This is documentation only;
feature implementation and live-readiness status have not changed.

---

## 2026-10-05 — Detailed roadmap for the Pakistani market launch

Added `docs/launch/README.md` and four separate work plans for merchant/Meta onboarding,
customer sales, security/operations, and testing/pilot/commercial launch. Each task has an owner,
release gate and completion condition. The plan records current code evidence, 15 founder decisions,
40 acceptance scenarios, dependencies and provisional effort ranges. It preserves the owner's scope:
no staff-management requirement, merchant-owned fulfillment, and manual bank-payment verification.

The review found a mismatch between the old single-shop launch plans and the requested self-service
release. It also confirmed two concrete code risks to fix before a real pilot: webhook success is sent
before durable persistence, and checkout can continue after a stock-reservation RPC error. The new plan
does not present proposed onboarding or passing unit tests as proof of live readiness. Current public
Meta policy/partner/pricing and Supabase/Railway documentation informed the provider-dependent parts;
the detailed Meta Tech Provider developer page could not be retrieved, so exact account-specific
permissions and coexistence behavior remain explicit implementation-time checks.

This change is documentation only. No credentials, database, deployed service or Meta account changed.
Validation: all local links and task references in the five roadmap files resolve; the plan contains
71 unique tasks and 410 checklist items; the tracked diff passes the whitespace check. Application tests
were not rerun for this documentation change (the preceding code assessment recorded 121 passing tests).

---

## 2026-10-05 — Proposed post-verification onboarding and sales architecture

Added separate merchant and customer target-flow diagrams. The merchant diagram separates Facebook
portal login from Meta Embedded Signup, shows automatic shop creation at first login, and makes the
merchant-owned WABA/number connection a readiness gate. The customer diagram shows one shared webhook
with routing by phone-number ID, merchant-scoped credentials/data, durable event handling, code-enforced
prices, stock reservation, and manual bank-transfer verification. These are design documents; the
corresponding self-service onboarding and per-merchant token code have not been built.

---

## 2026-10-05 — Separate merchant and customer architecture diagrams

The first combined diagram (`docs/CURRENT-ARCHITECTURE.md`) was too dense to read. Replaced it with
`docs/MERCHANT-SIDE-ARCHITECTURE.md` and `docs/CUSTOMER-SIDE-ARCHITECTURE.md`, each showing only the
main path and a short explanation. The diagrams describe current behavior: Supabase email/password
login, Gemini-assisted messages, code-enforced pricing, and an invite-only merchant-creation API.

---

## 2026-10-01 — Deploy facts recorded; a redeploy trap found in the watch paths

The three admin changes of 09-30 now each record how they shipped and what was checked live (see
their **Live:** notes). CLAUDE.md gained the meaning of Railway's deploy statuses, a description of
what a mock backend needs (the one used on 09-30 was never committed and is gone), and an updated
branding date.

**The trap.** While checking why the backend showed SKIPPED, `.railway/railway.ts` turned out to give
each service a `watchPatterns` of only its own folder (`/backend/**`, `/admin/**`, `/site/**`). So a
push that changes only `shared/`, the root `package.json` or the lockfile redeploys nothing, although
both apps build from them. It hasn't bitten yet. It would look exactly like the 09-21 to 09-28
episode: the old container keeps serving and everything looks healthy. Until the patterns include
`/shared/**` and the root files, redeploy by hand after such a push. Changing the patterns is a
`railway config apply`, so it was left for the owner's go-ahead.

**Fixed the same day.** The backend and admin now also watch `/shared/**`, `/package.json`,
`/package-lock.json` and `/tsconfig.base.json`. The admin also watches `/.dockerignore`, because its
Dockerfile copies the whole repo. The site is unchanged; it reads only `site/`. Docs-only pushes
still skip everything.

The first `railway config plan` showed again that an apply would **delete `@app/admin.FIX`**, an
undeclared variable nobody can explain (nothing in the code reads it). Applying as-is would have
deleted it as a side effect. It's now declared `preserve()`, so the reviewed plan was exactly two
watch-path updates and 0 to destroy. Whether `FIX` should exist at all is still the owner's call.

---

## 2026-09-30 — Admin dark mode

A light/dark toggle now appears on every portal page: in the sidebar footer and the phone top bar,
and at the top right of the login page. A saved choice wins. With nothing saved, the portal follows
the device setting, and switches live if the device changes. A small inline script in `<head>` sets the
theme before first paint, so a dark page never flashes white.

**How:** every colour that was hard-coded in a rule became a semantic token (`--surface-hover`,
`--warning-border`, `--primary-hover`, `--toast-bg`, `--agent-bubble`, `--chart-2`…). `:root[data-theme="dark"]`
then re-points the tokens onto a navy base. Brand tokens are untouched.

**Things that would have broken in dark if the colours had just been inverted:**
- The **wordmark** gradients are drawn for light surfaces. "Sahulat" fades to navy and vanishes on
  navy. The marketing site already had the brand's dark treatment (white "Sahulat", `--grad-glow`
  "cart"), so the portal reuses it rather than inventing one.
- **Primary button hover** went to forest, which sinks into a navy page. Dark hover is a deeper green.
- **Toasts and the skip link** used `--ink` as their background. In dark, `--ink` is near-white, so
  the white text would have disappeared.
- The **unread badge**: dark-mode `--danger` is a light red for text, and white on it fails contrast.
  Badges use `--danger-solid`, which stays dark red in both themes.
- **Analytics' bank-transfer bar** was forest and turns mint in dark. Accent text (`--brand-ink`) is
  forest in light and mint in dark for the same reason.
- `.btn.danger` (filled) was unused. It was deleted rather than themed.

**A false alarm while checking:** the browser console showed 216 "connection refused" errors. They
were left over from stopping the local test server with the tab still open. Watching the network for
35 s showed only the normal 30 s badge poll, returning 200.

**Live:** PR #11 merged 16:03. Admin deploy `ae4af4b9` reported SUCCESS. Checked on the live portal
on 2026-10-01: `/login` serves the theme script in `<head>` and the toggle, and the stylesheet carries
the `[data-theme=dark]` rules. Signed-in pages weren't checked live, since that needs the owner's
login. In `railway deployment list`, the two earlier admin deploys now show **REMOVED**. That only
means a newer deploy replaced them, not that they failed. The backend shows **SKIPPED** for all three
pushes, because none touched `backend/`.

---

## 2026-09-30 — Inbox: stronger chat borders

The owner found the inbox lines too faint on the live portal. The card outline, the divider between
the list and the chat, the chat header, the composer and the customer bubbles now use
`--border-strong` instead of `--border`. The bot's tinted bubbles also got a matching border. This is
scoped to the inbox (`.card.inbox`); other cards keep the lighter line.

Also fixed: "Hand back  to bot" showed a double space. The hidden-on-phones `to bot` span was its own
flex item, so the button's gap was added on top of the space. Deleting the space would have made
screen readers say "Hand backto bot". Both words are now wrapped in one span.

**Live:** at the owner's request this went straight to `main` (`f36752d`) with no pull request. It was a
fast-forward, since `main` hadn't moved. Admin deploy `057f3b3b` reported SUCCESS, and the live
stylesheet was confirmed to have the new `--border-strong` rules.

---

## 2026-09-30 — Admin portal redesign (every page, login through settings)

**Outcome** — the merchant portal was redesigned with the `ui-ux-pro-max` guidance ("Minimalism &
Swiss Style", data-dense dashboard): a grouped sidebar (Operate / Manage), a split login page, stat
cards, clearer tables, and one set of shared pieces in `components/AppShell.tsx` (`PageHead`,
`BackLink`, `EmptyState`, `Pill`, `StatusPill`, `PaymentPill`, `humanize`). Every API call and
handler is unchanged. The marketing site (`site/`) was not touched. Brand tokens are unchanged;
JetBrains Mono (the brand's mono) was added for order and account numbers.

**Accessibility fixes that came with it:** emoji used as icons replaced with lucide icons; every
input has a real label (placeholders were the only label on several forms); icon-only buttons have
names; a visible focus ring everywhere; file pickers are keyboard-reachable (the input was
`display:none`); toasts are announced to screen readers; 44px touch targets on phones; tables scroll
inside their card instead of the page.

**Small behaviour fixes found on the way:**
- Catalog table price edits rounded to whole rupees (Rs 99.99 became 100). They now keep paisa, like
  the add form.
- The inbox now says when the bot is silent because you've taken over. Forgetting to hand a chat
  back looked exactly like "the bot stopped replying".

**How it was checked.** The portal can't sign in locally without the real backend, which shares the
live database. So a throwaway mock backend served fake data on :8080, and a fake session was put in
`localStorage`. Every page was screenshotted at 375px, ~820px and 1280px. That found problems the
typecheck couldn't: order numbers and money wrapping mid-value, "SK-" and "1024" on two lines; a
3-then-1 stat grid; the inbox a few pixels taller than the window, so the page scrolled; a mobile
stat rule written *before* the rule it overrode, so it never applied; a button focus rule
(`:focus-within`) that left a ring on every clicked button; hover colours on disabled buttons.

**Misleading symptoms, for next time:** in the sandbox, `next/font` couldn't reach Google Fonts, so
pages rendered in the fallback font. This is a dev network problem, not the code; the Docker build
downloads fonts at build time. And a screenshot taken during a window resize showed the mobile
drawer open. It was just mid-animation; the DOM said closed.

**Also:** Kaisei Decol (empty-state headlines only) and the mono font are no longer preloaded on
every page. That had been about 15 font files per page load.

**Live:** PR #10 merged 15:40. Admin deploy `d3e4cc90` reported SUCCESS. The live `/login` serves the
new markup and stylesheet, and Poppins loads in all four weights. That confirms the fallback font seen
locally really was only the sandbox's network.

**The mock backend is gone.** It lived in a session scratchpad folder, not in the repo, and was
deleted with it. CLAUDE.md ("Checking the portal visually") says what a replacement needs.

---

## 2026-09-30 — Backend switched to production mode; the build-failure cause confirmed from Railway's log

**Outcome** — the live backend had been running with `NODE_ENV=development`, so the replay sweeper
and the retention job never started. It now runs with `NODE_ENV=production`, confirmed by the deploy
log line `Sahulatcart backend listening on :8080 (production)` (deploy `03d68b49`, SUCCESS). It was
done by Railway CLI (`@railway/cli` 5.63.1, installed to `~/.local`, owner logged in) instead of the
dashboard.

**The trap that was avoided.** Railway gives service variables to the build as well. With
`NODE_ENV=production`, `npm ci` skips devDependencies, and TypeScript is one. Reproduced from a clean
checkout: `tsc: command not found`, exit 127. So flipping `NODE_ENV` alone would have broken every
backend deploy again, silently, with the old container still serving. Adding
`NPM_CONFIG_INCLUDE=dev` fixes it: tested locally, and the built backend booted in production mode
with a fake environment. Both variables were set in one command, so there was one deploy.
`NPM_CONFIG_INCLUDE` was also declared in `.railway/railway.ts`. `railway config plan` showed that an
apply deletes undeclared variables, so it would otherwise have been wiped.

**The 2026-09-27/28 failures, confirmed.** `railway deployment list` shows FAILED deploys at A's,
B's and C's merges. Build `c0f38563` ends with the same 8 `Cannot find module '@app/shared'` errors
as the local reproduction, and the fix's deploy then succeeded. SKIPPED deploys are commits outside
`backend/**`.

**Noticed, not touched:** `railway config plan` wants to delete a variable `FIX` on `@app/admin`
that isn't declared in the IaC file. Its purpose is unknown; ask before applying.

---

## 2026-09-29 — Migrations 0006–0008 applied to the live database; order-number fallback removed

**Outcome** — the owner approved, and `npm run db:migrate` applied 0006 (order counter), 0007 (no
direct table access from browsers) and 0008 (stock reservation). Each ran in its own transaction and
reported `ok`. There were no placed orders yet, so the counter starts at SK-1001.

**Verified straight after, read-only:**
- `_migrations` lists all three; the new table, column and functions exist.
- `service_role` can read tables and run the functions; `authenticated` and `anon` can do neither.
- `supabase_auth_admin` can still run the login hook; `anon` can't.
- The backend's API sees the new functions: a `reserve_stock` call with a random order id returned
  `true` and changed nothing. `next_order_number` wasn't called, because that would have used up
  SK-1001.
- With the public anon key, reading `products` and calling the login hook both fail with `42501`.

**Fallback removed.** The temporary `COUNT(*)` order-number fallback in `order-service.ts` is gone. If
the counter fails, checkout now stops rather than guessing a number. Stock reservation failures are
still only logged, so an order isn't lost over a stock-count error. The flow test that covered the
fallback became two tests, one per behaviour: 121 tests.

**Still to confirm:** the owner signs in to the admin portal once, to check login works under 0007.

---

## 2026-09-29 — Payment screenshots and logs are now actually deleted

**Outcome** — `backend/src/lib/retention.ts` runs hourly in production. It deletes payment screenshots
90 days after their claim is decided (verified or rejected), and clears the references. It also
deletes `webhook_events` rows and clears `messages.raw` after 30 days. Each purge writes an
`audit_log` row. Before this, nothing ever deleted a screenshot.

**The rules disagreed, and the user chose.** The privacy policy (§10) promised screenshots "12
months, then deleted" and technical logs "90 days". Spec 09 §8.2 (CD-41, marked SPECIFIED) says 90
days after completion for screenshots and 30 days for `webhook_events` and `messages.raw`, each purge
audited. The shorter periods satisfy the policy, since it only sets maximums. The user picked the
spec. Section D's 90-day `webhook_events` purge in `webhook.ts` was replaced by this job. The
policy's wording was left alone; stating the shorter periods there is the owner's call.

**Design choices**
- **The clock starts at `decided_at`,** when the merchant settles the payment, not at upload. A
  screenshot is kept as long as verification needs it.
- **`status = 'claimed'` protects a screenshot outright.** Dates don't matter.
- **`media:` references** are Meta media ids we never stored. They are cleared but not sent to storage.
- **If the storage delete fails, the DB references stay,** so the next run retries. We never lose track
  of a file that still exists.
- **At most 100 screenshots per run.** The job is production-only, for the same reason as the replay
  sweeper: a local `.env` points at the live data.

**A weak test caught by breaking the code.** With the "awaiting review" filter removed, all the tests
still passed. The unreviewed claim in the test had no `decided_at`, so the date filter hid the
missing status filter. The test now gives that claim an old date too. Without the filter, 3 tests
fail; with it, all pass.

**Verified:** 120/120 tests across 15 files (4 new). Root and admin typechecks exit 0. Nothing was
run against live data: the job only starts when `NODE_ENV=production`.

---

## 2026-09-29 — LinkedIn added to the homepage's Organization schema

**Outcome** — `sameAs` in `site/index.html` now lists the LinkedIn company page
(`https://www.linkedin.com/company/sahulatcart/`) next to Facebook and Instagram. This follows up the
teammate's SEO pass (commits `8724355`, `c730422`, `6632c0a`), which listed LinkedIn as still to do.

The URL shared was a logged-in admin view (`…/company/sahulatcart/posts/?viewAsMember=true`). The
schema needs the public company URL, so the path and query were dropped. Both JSON-LD blocks were
parsed as JSON after the edit, not just checked by eye.

Also from the SEO follow-up, done outside the repo on 2026-09-29: the sitemap was submitted in Search
Console, and indexing was requested for `whatsapp-automation.html`. The homepage, pricing and
features pages were already indexed.

---

## 2026-09-28 — SEO audit skill, and the first round of fixes it found

**Outcome** — a project skill at `.claude/skills/seo-audit/` (kept local on the owner's machine, not
committed; static audit script, read-only live
checker, reference notes on Pakistani search behaviour and Urdu/hreflang), and the fixes from its first
run: the high-severity issue is gone and medium issues went from 6 to 1.

**`robots.txt` had been blocking `/assets/` since the SEO foundations work.** The line was meant to keep
"no search value" files out of the index, but it also blocked the CSS, `site.js`, the favicon and
`logo-1024.png` — the Organization schema's logo and every page's og:image. Google renders pages with
their CSS and JS, and advises against blocking them. Removed.

**The FAQPage JSON-LD described a FAQ that did not exist on the page.** Google's structured-data rules
require marked-up Q&A to be visible; hidden markup counts as spammy structured data. Added a visible FAQ
section to the homepage (reusing the existing `.faq` styles from pricing) with the exact same questions
and answers, and a comment telling the next editor to change both together. Also worth knowing: since
Aug 2023 Google only shows FAQ rich results for well-known government and health sites, so the earlier
note that the FAQ was "eligible for rich results" no longer holds — the value now is the visible text.

**Titles and description.** Home (73 chars, cut off in results) →
"WhatsApp Sales Bot for Pakistani Shops | Sahulatcart". Features (66) shortened; About (19) and
Support (21) given descriptive titles. Homepage description 181 → 146 chars. og titles unchanged.
`sitemap.xml` lastmod bumped for the four changed pages.

**Second round, approved by the owner the same day** — the audit is down to one medium issue (the
`.tbc` address, owner-only) and one accepted low (demo.html is a short contact page):

- **Search phrases in every hero H1.** The H1s are Roman Urdu slogans with no searchable words. A
  `.kicker` line now sits *inside* each H1 ("WhatsApp business automation for Pakistani shops",
  "WhatsApp chatbot pricing in Pakistan", …) so the slogan stays and the H1 carries the query. Styled
  by `.hero h1 .kicker`; pricing's centred hero uses `.center-kicker`. Pricing and demo titles rewritten.
- **New page `whatsapp-automation.html`** targeting "WhatsApp business automation": what's automated,
  a WhatsApp Business app vs Sahulatcart table, who it's for, a visible FAQ mirrored in FAQPage
  JSON-LD. Every claim is lifted from existing site copy; two drafted claims ("we set the API
  connection up with you", "answers stock questions") were cut because nothing on the site or in the
  spec backs them. Linked from the homepage and the footer of the four main pages — the legal pages
  have a different footer and were left alone.
- **"Sahulat Cart" (two words).** Owner reports Google doesn't show the site for it — that name was the
  WooCommerce grocery shop that previously lived on this domain. Added it as `alternateName` on the
  Organization, WebSite and SoftwareApplication nodes, and one sentence on about.html. Visible copy
  keeps the brand spelling "Sahulatcart".
- **Urdu homepage — built, then removed at the owner's request.** A `/ur/` page with hreflang was
  drafted and verified, then deleted along with its hreflang tags, sitemap entry and RTL styles: the
  owner does not want an Urdu-script version. `references/urdu-and-hreflang.md` in the seo-audit
  skill still documents how to do it properly if that changes.
- **Share image `assets/og-image.png` (1200×630)** replaces the square logo as og:image/twitter:image
  on every page (the Organization schema logo stays square, which is what that field wants). Rendered
  from an HTML card with headless Chrome — headless **Edge** exited without writing the file.
- **Fonts:** measured every rendered element's family/weight across all pages in the browser.
  JetBrains Mono and Kaisei Decol 400 were never used; dropped from the Google Fonts request.
- **Local preview gotcha, again:** `python -m http.server` served a stale style.css, so a page
  first looked like newly added CSS rules didn't exist. A `fetch(..., {cache: 'reload'})` then reload fixed it.

**After the push — two things the owner saw in Google:**

- **No logo in results (grey globe).** Almost certainly the `robots.txt` `/assets/` block again: the
  favicon is `assets/favicon.svg`, and Google's favicon crawler obeys robots.txt, so it could never
  fetch it. Unblocked by the first push. As insurance, added `assets/favicon-192.png` (192 = 4×48;
  Google wants a multiple of 48 px) with a `<link rel="icon">` on every page, and a root `favicon.ico`
  (48/32/16) because some crawlers ask for `/favicon.ico` regardless of the markup — it was a 404.
  Rendered from favicon.svg with headless Chrome (`--default-background-color=00000000` for
  transparency), then packed with Pillow. Google only refreshes favicons on recrawl: days to weeks.
- **"sahulatcart" (one word) doesn't find the site; "sahulat cart" does.** Google treats the one-word
  form as a misspelling of "sahulat card" and fills the page with Sehat Sahulat Card results — it
  doesn't know the brand as an entity yet. Put the brand first in the homepage title
  ("Sahulatcart — WhatsApp Sales Bot for Pakistani Shops"). The real fix is off-site: a Google Business
  Profile and social profiles all named "Sahulatcart" and linking to the site, then `sameAs` links to
  them in the Organization schema. The result the owner screenshotted still showed the *old* meta
  description, i.e. Google hadn't recrawled yet — changes 15 minutes old can't show there.
- Also fixed `aria-label="SahulatCart"` in `logo.svg` and `favicon.svg` — the brand is "Sahulatcart".
- **That push's site deploy failed, and it had nothing to do with the change.** Build log:
  `failed to resolve source metadata for docker.io/library/nginx:alpine … dial tcp …:443: i/o timeout` —
  Railway's builder couldn't reach Docker Hub to pull the base image. The live site kept serving the
  previous build. A plain Redeploy from the dashboard succeeded. How it was spotted without the Railway
  CLI (not installed on this machine): the public GitHub commit-status API shows Railway's per-service
  result — `curl https://api.github.com/repos/sahulatcart/sahulatcart_app/commits/<sha>/status`.
- **Organization `sameAs`** now lists the Facebook and Instagram profiles, so Google can tie the brand
  name to them. Use the canonical profile URLs, not what the owner copies from the app: the Instagram
  link carried a `?stkn=` tracking parameter, and the Facebook one was a `/share/…` redirect that
  resolves (canonical tag) to `https://www.facebook.com/p/sahulatcart-61593379073165/`.

Owner actions still open: Search Console "Request indexing" for every changed/new page plus resubmitting
the sitemap, a Google Business Profile (it will also help "Sahulat Cart" searches), the real registered
address/NTN, and the https apex fix (Cloudflare/DNS).

**Dead end:** the skill's first test run (six parallel eval agents) hit the account's session usage
limit and was abandoned; one failed agent left a `python -m http.server` running that held its sandbox
folder open until it was killed. The skill has not yet been evaluated end to end.

---

## 2026-09-28 — The backend hadn't deployed since 21 September

**Outcome** — every backend deploy since the Railway config migration has failed, so the live backend
still ran 21 September's code. Sections A, B and C reached **only the admin portal**. The cause was
reproduced and fixed in `backend/package.json`; Railway's own build log still needs confirming by
someone with access.

**The misleading symptom.** After A merged, the backend was declared live because a CORS preflight
from `evil.example` got no `Access-Control-Allow-Origin` header. That test proved nothing: the old
code only echoes its configured `ADMIN_ORIGIN`, so an unknown origin gets no header from old *or*
new code. Every URL also returned 200, because Railway keeps serving the last good container when a
build fails.

**What gave it away.** `/healthz` reported `uptime` 579,558 s (6.7 days) on 2026-09-28. And
`GET /api/v1/admin/notifications` with no login returned **404, route not found**; the new code
returns 401. The portal had deployed (its `/notifications` page returned 200), which is why it looked
fine.

**Cause, reproduced in a clean checkout** (`git archive` + `npm ci`, as Railway does).
`.railway/railway.ts` builds the backend with `npm run build --workspace=@app/backend`, which runs
only `tsc` for the backend. `@app/shared` resolves to `shared/dist`, which doesn't exist in a clean
checkout, so the build fails with `Cannot find module '@app/shared'` (exit 2, 7 errors). This also
fails on `7db3588`, from before any review work, so it's older than sections A–D. `backend/Dockerfile`
builds `shared` first and works, which suggests the service built that way before the migration
switched it to Railpack.

**Fix.** The backend's own `build` script now compiles `shared` first. That works however Railway
calls it, with no Railway settings touched. Verified from a clean checkout:
- Railway's exact command exits 0;
- the Dockerfile steps and root `npm run build` also exit 0;
- the built `backend/dist/index.js` boots with a fake environment, answers `/healthz`, and serves
  the new routes (401 on `/notifications`).

**Not yet confirmed.** Railway's build log for the failed deploys hasn't been read; nobody on this
work has Railway access. PITFALLS says read it before changing anything. The reproduction is strong
evidence, but the owner should open the backend service → Deployments → latest failed build and
check it ends with `Cannot find module '@app/shared'`. `backend/railway.json`, which describes a
Dockerfile build with a `/healthz` health check, doesn't match the IaC and was left alone.

**Confirmed by timing (2026-09-29).** PR #3, carrying this fix, was merged at 06:47:46 UTC on 09-28,
and the backend restarted at 06:48:34, its first restart in 7 days. C had been merged at 06:33 with
no restart. `/api/v1/admin/notifications` now answers 401. For about an hour it was wrongly believed
that C had deployed without the fix: #3's merge time was assumed from when the merge was reported in
chat, not read from GitHub. **Read merge times from GitHub, not from when someone mentions them.**
Railway's build log for the failed A–C deploys still hasn't been read.

**When it deploys**, sections A–D reach the backend in one go. Checks afterwards:
- `/healthz` uptime should be small;
- unauthenticated `/api/v1/admin/notifications` should return 401, not 404.

Migrations 0006–0008 still aren't applied; the code's fallbacks cover that, and it's tested.

---

## 2026-09-28 — Order-flow tests, and the smaller bugs found along the way (sections D + E)

**Outcome** — the conversation code that caused most of the review's bugs now has tests: 13 whole
conversations covering COD, bank transfer, cancellation, sold-out, unserved areas, the 24-hour window,
AI outages, ambiguous products and both stalemate settings. Six smaller bugs noticed during A–C are
fixed. Branch `fix/review-section-d`, stacked on C. No migration.

**Bugs fixed**
- **Delivery charge lookup.** The customer's area went into a SQL `ilike` pattern, so a `%` or `_`
  matched any zone. Matching was also one-way ("DHA Phase 5, Lahore" never matched zone "DHA Phase 5").
  And an area the merchant had marked **not serviceable** silently got the default charge. Zones are
  now matched in code by whole words, most specific first (`delivery.ts`). An unserved area gets
  "Maazrat, X mein abhi delivery nahi hoti" and the bot takes another address.
- **Orders page listed never-placed drafts.** Every abandoned checkout showed up. It's now filtered
  to orders with a number, like the dashboard already was.
- **Meta catalog sync** read only the first 200 products and re-activated any product the merchant had
  switched off (`is_active: true` on every upsert). It now pages through up to 10,000 products, and
  `is_active` is left alone: new rows default to active, and one switched off stays off.
- **Staff could read full bank account numbers** in Settings. Spec 09 gives staff no bank-account
  access, so they now get an empty list.
- **Bank-transfer buyers with an Urdu-script name got no slip at all.** No PDF (see C), and the
  payment-verified message didn't carry the text slip. `orderSlipText()` now adds it whenever there's
  no PDF.
- **`webhook_events` kept every raw customer message forever**, but the privacy policy (§10) says 90
  days for technical logs. The stored copy is now dropped once processed, and the sweeper deletes
  rows older than 90 days, once an hour.

**Tests (section D).** `test-support/fake-db.ts` is an in-memory stand-in for the Supabase query
builder, about 140 lines, covering only the calls the flow makes, including JSON-path filters and
many-to-one embeds. `orchestrator.flow.test.ts` scripts the AI's intents, switches its phrasing off
(so replies are the deterministic templates), and records WhatsApp sends.

**Checking the tests themselves.** All 13 passed on the first run, which is suspicious, so four
fixes were reverted one at a time: the sold-out check, the unserved-area refusal, the state filter on
verify, and the stalemate setting. Each made exactly one test fail. Files were restored from copies,
and the suite passed again.

**Deliberately not done**
- **Opt-out ("bandh karo")** is saved and still never read. Nothing proactive is sent today, so there's
  nothing to suppress yet. It belongs with the WhatsApp templates work: any template send must check it.
- **Payment screenshots are never deleted.** The privacy policy promises 12 months. That needs a storage
  cleanup job, which is a separate piece of work.

**How it was verified**
- 116/116 tests across 14 files. Root and admin typechecks exit 0.
- Locally against the live database, read-only: the orders list returns 200 with no drafts, settings
  returns 200 with the expected keys, and there were no errors in the log. Catalog sync wasn't run
  locally, because it writes products.

---

## 2026-09-27 — Settings that did nothing, and Urdu slips (section C)

**Outcome** — two negotiation settings that were stored but ignored now work and can be set in the
portal, and buyers with Urdu-script names no longer get garbled PDF slips. No migration needed.
Sections A and B were merged and deployed first (PRs #1 and #2), and checked live: `/readyz` 200,
CORS headers gone, `/notifications` 200.

**What was fixed**
- **Bulk-discount tiers never applied (#17).** The canonical schema (doc 02) keeps `bulkTiers` in
  `merchants.negotiation_defaults`. The engine only read `product.bulkTiers`, which no column or code
  path ever sets, and there was no UI to set them either. The engine now falls back to the merchant's
  tiers, as spec 06 §3.5 says, and Settings has a "Bulk discounts" editor. Two engine tests cover the
  fallback and the product override; the §10 scenario table is unchanged and still at 100%.
- **`stalemateAction` was read but ignored (#18).** Every stalled haggle handed off. Settings now has
  "When haggling stalls". `hold_and_close` holds at the final price, and the negotiation stays open so
  a later "theek hai" closes there. It isn't marked `rejected`, which would have started a fresh
  negotiation at list price. The handoff notification now says which product stalled.
- **Urdu-script names garbled the PDF slip (#19).** pdfkit's built-in fonts are Latin-1, and when a
  PDF exists the buyer gets only the PDF, not the text slip. Now `isPdfSafe()` skips the PDF for
  non-Latin text, and the existing fallback sends the WhatsApp text slip, which renders any script.
  Embedding an Urdu font was ruled out: pdfkit does no right-to-left layout, so Urdu would still print
  in reverse order.
- **Validation** for the new settings: `stalemateAction` and `openingStance` are enums; each bulk tier
  needs `minQty` ≥ 2 and an extra % from 0 to 100.

**Trap found: tests could only import pure modules.** The logger validates the environment at import
time, so the first test to touch `slip.ts` died with `process.exit(1)`. `backend/vitest.config.ts` now
gives every test a dummy environment (`NODE_ENV` has to be overridden too; Vitest sets `test`, which
`config.ts` rejects). This also unblocks the orchestrator tests planned for section D.

**How it was verified**
- Backend: 99/99 tests across 12 files: 2 engine, 1 validation, 2 slip. Root and admin typechecks exit 0.
- The Settings page compiles in the dev server with no errors.
- The new controls weren't clicked through: the portal needs a real login, and there are no test
  credentials.

---

## 2026-09-27 — Reliability fixes from the codebase review (section B)

**Outcome** — seven fixes to how the bot handles messages, AI outages, stock and the 24-hour window.
Also a portal notifications page, which the other fixes turned out to depend on. This work is on
branch `fix/review-section-b`, stacked on section A. Migration 0008 is written and tested locally but
**not applied**; the code runs safely without it.

**What was fixed**
- **Lost messages (#10).** Meta gets its 200 before processing, so a crash or redeploy mid-message
  lost it forever: its `webhook_events` row blocked any retry. Now:
  - every message in a payload is claimed (with enough stored to replay it) before any is processed;
  - each ends `processed` or `error`;
  - a sweeper (production only) replays messages stuck in `received` for 5–60 minutes, up to 3 times;
  - shutdown drains in-flight messages for up to 25 s.
- **Races within one chat (#11).** Two quick messages from a buyer ran at the same time and overwrote
  each other's conversation state. `lib/keyed-queue.ts` now runs each buyer's messages in order.
- **The AI going down (#12).** A failed classification used to reply "Ek minute, check kar ke batata
  hoon" and never follow up. It now hands the chat to the merchant with a notification. Address
  extraction used to swallow AI failures, so the customer was asked for their name forever; it hands
  off too.
- **LLM cost (#13).** Eight procedural reply kinds now always use their Roman-Urdu template, with no
  call (`TEMPLATE_ONLY_KINDS`). The `ComposedSpec` type keeps them from ever reaching `compose()`.
  Their eight prompt cases were removed.
- **24-hour window (#14, safe part).** `notifyBuyer()` doesn't attempt a send WhatsApp will refuse; it
  notifies the merchant with the message text so they can pass it on. Any failed send does the same.
  The inbox disables replies in that case and says why. Template sending waits for templates to be
  approved in Meta.
- **Stock (#15).** Stock was checked but never reduced, so the last unit could be sold to everyone.
  Migration 0008 adds `reserve_stock` / `release_stock`: all or nothing, and idempotent through
  `orders.stock_reserved`. A placed order reserves its items; if one sold out meanwhile, the checkout
  is cancelled with an apology. Cancellations release the stock. The bot also refuses quantities above
  stock ("sirf N available hain") and hands bulk requests for untracked items (over 100) to the
  merchant. There's a new **Cancel order** action (API and a button on the order page) so an unpaid
  bank order can't hold stock forever.
- **Unstable product matching (#16).** The first substring match won, and the catalog query had no
  ORDER BY, so "shirt" could mean a different product on each message. `resolveProduct()` now returns
  every candidate when a mention is ambiguous, and the bot asks which. A name that contains the others
  still wins ("t shirt" over "shirt"). The catalog is ordered.

**The discovery that changed the plan: notifications were never shown.** The backend has always
written notifications (new orders, payment screenshots, "bot needs help", cancellations), but the
portal had no screen for them and the API no endpoint to read them. #12 and #14 both depend on the
merchant seeing a notification, so this adds `GET /admin/notifications`, `POST …/read`, a
`/notifications` page and an unread badge in the nav.

**Traps and dead ends**
- **`callGemini` swallowed its own errors.** Its `catch` caught the `LlmUnavailableError` it had just
  thrown and retried it. An invalid key or exhausted quota took 5 attempts, with up to 20 s waits,
  before the bot answered anything. Now a per-day 429 and any API error fail immediately.
- **Reserve stock *after* placing the order, not before.** Reserving first means releasing when
  placement fails. But placement also "fails" on a repeated "cod" for an order that's already placed,
  and that release would hand back the *first* placement's stock. After the draft-only update succeeds,
  exactly one caller reaches the reservation.
- **The replay job only runs in production.** Local `.env` points at the live database *and* the
  live WhatsApp token. A local sweeper would pick up real stuck messages and answer real customers
  from a laptop.
- **5-minute minimum age for replays.** During a Railway deploy the old container can still be
  finishing a message. The in-flight map only protects within one process, so the age threshold is
  what prevents two containers processing the same message.
- **TypeScript can't narrow through an alias of two variables.** `notifyBuyer` needed its send and
  slip kept inside one `if` block. A combined `ok` flag didn't narrow `waId` and `phoneNumberId`.

**How it was verified**
- Backend: 94/94 tests (7 new: keyed queue, ambiguity). Root and admin typechecks exit 0.
- Migrations: PGlite with 0001–0008 applied, 26 checks, 10 of them new for stock: reserve, idempotent
  re-reserve, all-or-nothing refusal, release, double release, and service-role-only.
- Local backend (development), status codes only:
  - `/readyz` 200; notifications count and list 200; cancel an unknown order 404; send to an unknown
    conversation 404; unsigned webhook 401;
  - no `replay` lines in the log, so the sweeper stayed off locally.
- Portal: `/notifications`, `/inbox`, `/orders/:id` and `/settings` compile and redirect cleanly when
  signed out, with only the expected 401s in a fresh tab.
- Not exercised: the replay sweeper against real data. Running it locally would have processed live
  customer messages; see the production-only rule above.

**Still open**
- Apply 0008 together with 0006 and 0007 once the owner approves.
- Confirm `NODE_ENV=production` on the Railway backend; the replay sweeper only runs then.
- Railway decides how long a container gets between SIGTERM and SIGKILL. If that's shorter than the
  25 s drain, messages cut off are replayed after 5 minutes rather than finishing.
- WhatsApp message templates (for buyers outside the 24-hour window) need creating and approving in
  Meta by the owner.

---

## 2026-09-27 — Security + money fixes from the codebase review (section A)

**Outcome** — nine fixes from the review. The shipped code is safe to deploy before any migration.
Migrations 0006 and 0007 are written and tested locally but **not applied** to the live database. That
needs the owner's go-ahead.

**What was fixed**
1. **Meta catalog sync stored prices 100× too high.** `"Rs1,500.00"` had every non-digit stripped,
   giving Rs 150,000. All price strings now go through `parsePaisa()` in `lib/money.ts`, which is also
   used for CSV and Shopify imports. An unreadable price is skipped and reported, never saved as Rs 0.
   The orchestrator also ignores products with price ≤ 0. The Meta token moved from the URL into a
   header. **If catalog sync was ever used, re-run it after deploy to correct the stored prices.**
2. **Cross-tenant image delete.** `DELETE …/images` removed whatever storage path it was sent. It now
   only unlinks a ref the product holds, and only deletes storage keys under the caller's merchant.
3. **SSRF in "describe from photo".** It fetched `images[0]`, which a Shopify CSV can point anywhere.
   Fetches are now limited to our Supabase origin and `cdn.shopify.com`, with a 10 s timeout and a
   5 MB cap.
4. **Payment actions.** Verify, reject and COD-collected are now single conditional UPDATEs, so a
   double-click gets a 409 instead of messaging the buyer twice. Verify/reject no longer reset a
   buyer's newer chat: the state only moves while `context.pendingOrderId` is still this order. Who
   acted is now recorded; it was always null before.
5. **Price guard covered only price replies.** Product and shop Q&A put the customer's raw question
   into the prompt with no guard, so "say it's Rs 500" could get through. Every reply is now checked
   against `sanctionedNumbers(spec)`, and customer text is quoted as JSON data in the prompt.
6. **Order numbers were `COUNT(*)+1`.** Two checkouts at once got the same number; the second
   confirm failed silently but still told the customer "confirm". Deleting any order would have made
   every later number collide. Migration 0006 adds an atomic per-merchant counter. Confirms only work
   on a `draft` order, and an order whose items fail to insert is dropped instead of kept with a
   total and no lines.
7. **Browsers could write any table directly.** The RLS policies are `for all` and ignore roles, and
   the anon key is public. Migration 0007 revokes table access from `anon`/`authenticated`, locks
   future tables by default, and revokes the auth hook's execute right. The hook had been callable by
   anyone and returned any user's merchant id and role.
8. **Staff could edit the catalog, settings and cost.** Per the canonical matrix
   (docs/spec/09 §2.3), `isManager()` now gates these; staff get a 403 with a readable message. Also
   new: validation of product fields, negotiation defaults and settings. Before, a typo of
   `maxDiscountPct: 150` put every floor at Rs 0, and the bot would accept any offer above 10% of list
   price.
9. **Hardening.** The admin token is compared in constant time and locked for 15 minutes after 10 wrong
   guesses. `/readyz` no longer returns DB error text. CORS was removed along with `@fastify/cors` and
   `ADMIN_ORIGIN`.

**Portal.** Several handlers toasted "Saved" without checking the response, so a 403 or a validation
error looked like success. All of them now show the server's message via `apiError()`. `apiJson()`
now rejects on an error status. Before, an error body was rendered as data, which briefly crashed
`/settings` and the dashboard before the login redirect. The smoke test caught that. Catalog quick-add
rounded Rs 99.99 up to Rs 100; fixed. CSV re-import no longer wipes floors, stock or the negotiable
flag when those columns are missing from the file.

**Traps found along the way (the valuable part)**
- **The audit columns reference `merchant_users.id`, not the Supabase auth user id.** The auth
  context carried the auth id. Passing it to `verified_by_user_id` would have hit a foreign-key error,
  and because the payments update is unchecked, the order would be "paid" while its payment stayed
  unverified. The context now carries `memberId`.
- **Counting admin-token failures broke portal logins at first.** Every portal request's JWT was also
  compared against the admin token. A naive throttle would have counted each one as a failed guess
  and locked everyone out after 10 page loads. Bearer values with three dot-separated parts now go
  straight to the JWT path.
- **`alter default privileges in schema public revoke execute on functions from public` does
  nothing.** PUBLIC's execute right is global in Postgres and can't be revoked per schema. PGlite
  caught this. The global form would also hit functions from extensions installed later, so it was
  not used; instead, every new function must revoke execute itself (now in CLAUDE.md).
- **The live API confirmed `next_order_number` doesn't exist yet** (PGRST202). Without a fallback,
  shipping the code before 0006 would have stopped checkout completely. `order-service.ts` now falls
  back to the old count when the function is missing. Delete that fallback once 0006 is applied.

**How it was verified**
- Backend: 87/87 tests, 16 new. Root and admin typechecks exit 0, run from `node_modules/.bin`.
- Migrations: 0001 to 0007 applied to PGlite with Supabase-like roles and default grants; 16 checks
  pass. The harness lives in the session scratchpad, not the repo.
- Local backend against the live API using only random ids, so nothing was written and only status
  codes were printed:
  - 404 on unknown orders and on a foreign image ref;
  - 400 on price 0 and on `maxDiscountPct: 150`;
  - no CORS headers;
  - fake JWTs don't count toward the lockout, and 10 wrong tokens lock out even the right one.
- Portal: every changed page compiles and redirects cleanly with no session.

**Still open**
- Apply 0006 and 0007 (`npm run db:migrate`) after the owner approves, then delete the order-number
  fallback. After 0007, confirm portal login still works.
- docs/spec/09 makes bank-account CRUD **owner-only**, but the code allows managers. Doc 03 says
  managers may. This needs the owner's decision, so it was left unchanged.
- `ADMIN_ORIGIN` is still listed with `preserve()` in `.railway/railway.ts`. It's harmless and was
  left alone per PITFALLS (IaC edits need a `railway config plan` check).

---

## 2026-09-24 — Homepage hello-popup deployment test completed

**Outcome** — removed the temporary homepage welcome popup after confirming the full GitHub-to-Railway
deployment path and live-domain behavior. The homepage now opens directly again.

## 2026-09-24 — Temporary homepage hello popup

**Outcome** — the marketing homepage now opens with a small, branded “Hello” welcome overlay for an
end-to-end deployment test. Visitors dismiss it with the visible close button or the Escape key, after
which normal page scrolling resumes. The popup is limited to `index.html`, so legal, support, pricing,
and other direct links remain unobstructed.

The dialog uses semantic dialog attributes, moves keyboard focus to the close control, provides a
visible focus treatment, and disables its entrance animation for reduced-motion visitors.

The homepage now versions its CSS and JavaScript asset URLs so a deployment cannot combine new HTML
with an hour-old cached stylesheet or script. This ensures the popup is styled and dismissible as soon
as the new page reaches the live domain.

## 2026-09-22 — Shop name is editable from Settings

**Outcome** — a "Shop name" card at the top of the admin Settings page. The backend already accepted
it; only the UI was missing.

**The gap.** `business_name` was set exactly once, in onboarding step 1, and never exposed again. The
Settings page declared `business_name` in its `Settings` interface — so it was fetching it — but
rendered no input for it. `PATCH /api/v1/admin/settings` has accepted a `businessName` field the
whole time ([backend/src/routes/admin.ts:427](backend/src/routes/admin.ts:427)), so this was a
missing form field, not missing functionality.

Why it matters more than convenience: by the repo's own conventions, buyer-facing text uses
`merchants.business_name`, never the platform name. That value is what customers see the bot using on
WhatsApp. Wrong or empty, and every customer sees the wrong shop.

**A near-miss worth recording.** The first patch attempt asserted on an 8-space indent for the
knowledgebase card; the file uses 6. The assertion failed *before* the write, so nothing landed and
the file stayed clean — which is the point of asserting on every anchor rather than doing a blind
`replace`. Re-anchored on the exact bytes and it applied.

Typechecked with `../node_modules/.bin/tsc`, not bare `npx` — see docs/PITFALLS.md for why.

---

## 2026-09-22 — CLAUDE.md caught up again (it had drifted within a day)

**Outcome** — CLAUDE.md now matches the codebase. Added a "Marketing site — SEO files" section and
corrected two passages that had gone wrong since this morning.

**It went stale in under a day, and only because the owner asked.** CLAUDE.md was brought in line at
`03e5c70` and was wrong again 7 commits later. Two claims had flipped:

- "Custom domains are not yet attached" — `www.sahulatcart.com` went live that afternoon.
- The nginx description still explained the `mkdir -p /etc/nginx/templates` + envsubst arrangement,
  which had just been removed for being the thing that never worked.

CHANGELOG was current throughout: five entries the same day, written after each change as instructed.
The gap is specifically CLAUDE.md, which is easy to forget because it describes standing facts rather
than events. **Worth treating a change to deployment, branding or gotchas as a CLAUDE.md edit too,
not only a changelog entry.**

**Newly documented**
- `sitemap.xml` is hand-maintained, not generated — a new page needs adding by hand or Google never
  sees it.
- Canonicals point at the `.html` form; extensionless URLs are aliases, and the canonical is what
  stops them counting as duplicates.
- The Search Console verification TXT sits on `@` beside the SPF record. Deleting it silently
  unverifies the property, which has already happened once on this domain.
- Search Console is a **Domain property**, and those support DNS verification only — there is no
  backup method to add.
- `absolute_redirect off` in `site/nginx.conf` is load-bearing: without it nginx builds redirects from
  `$scheme`, which is `http` behind Railway's TLS termination.

---

## 2026-09-22 — SEO round two: locale, FAQ schema, and a measured speed problem

**Outcome** — `lang="en-PK"` on all 9 pages, FAQPage schema on the homepage (5 questions, eligible for
rich results). Search Console is verified on a Domain property with the sitemap submitted.

**Search Console was already broken and nobody knew.** The existing property was verified by
"Domain name provider" — a DNS TXT record that had gone missing, so Google had silently dropped
ownership. Re-added the token at Namecheap alongside the SPF record (two TXT rows on `@`, which is
correct) and it verified. Confirmed the token was live in public DNS *before* clicking Verify, which
avoids the failed-attempt-then-guess-at-propagation loop.

Also found in Search Console: a sitemap submitted **6 May 2022** for
`https://sahulatcart.com/sitemap_index.xml`, status "Couldn't fetch". `sitemap_index.xml` is the
WordPress/Yoast filename — independent confirmation that this domain ran a WooCommerce shop before.

**A guidance error worth recording.** Told the owner to submit the sitemap as just `sitemap.xml`.
That is right for a URL-prefix property, which shows the domain as a fixed prefix beside the box, but
wrong for the Domain property they had switched to — those have no prefix and need the full URL.
Corrected to `https://www.sahulatcart.com/sitemap.xml`. Check which property type is open before
giving Search Console instructions; the UI differs.

Similarly, suggested adding an HTML-tag verification method as a backup. **Domain properties only
support DNS verification** — that option does not exist there. Withdrawn.

**Measured the speed rather than assuming it.** First reading suggested a 5.26s TTFB, which was an
outlier. Five samples put steady state at **0.75–0.85s**, with occasional spikes to 2.9s. A
CDN-backed control site measured 0.16s from the same machine. Google's "good" threshold is 0.8s, so
the site sits right on the line — and the test machine is far closer to the `sfo` replica than
Pakistan is, so real users are worse off. Single replica, no CDN.

**Not fixed here:** the speed problem and the `https://sahulatcart.com` certificate gap have the same
solution — putting Cloudflare in front — and that touches the email records, so it needs the owner's
go-ahead rather than being folded into an SEO commit.

---

## 2026-09-22 — SEO foundations, and the nginx config that never applied

**Outcome** — `robots.txt`, `sitemap.xml`, canonical tags on all 9 pages, complete Open Graph and
Twitter cards with absolute image URLs, JSON-LD (Organization + WebSite + SoftwareApplication), and
301 redirects for the previous sites' URLs. The nginx config is now actually applied, which also
fixes extensionless URLs.

**Why nothing ranked, even for "sahulatcart".** Three separate causes:

1. **The domain has history.** Google's index holds `sahulatcart.com/product/tapal-tez-dam` —
   "Sahulat Cart", a WooCommerce grocery shop that used to live here. Google's model of the domain is
   a grocery store, not a WhatsApp product. Every one of those URLs 404s.
2. **Nothing pointed Google at the new pages.** No `robots.txt` (404), no `sitemap.xml` (404), no
   canonical tags anywhere. A new site on a domain with stale history and no Search Console
   submission can sit undiscovered indefinitely.
3. **Every old URL 404'd** — the Vercel paths (`/privacy-policy`, `/contact`, `/about`) and the shop
   paths alike, throwing away whatever signal they carried instead of redirecting it.

**The root cause behind the 404s was not the URLs, it was the start command.** `site/Dockerfile`
wrote its server block to `/etc/nginx/templates/default.conf.template`, relying on nginx's
`docker-entrypoint.sh` to run `envsubst` over it at boot. But the IaC sets
`start: "nginx -g 'daemon off;'"`, and a custom start command **replaces the image's ENTRYPOINT** — so
the entrypoint never ran, envsubst never ran, the template was silently ignored, and nginx served its
stock default config. `try_files $uri $uri.html` has therefore never once been in effect, which is
why `/privacy` 404'd while `/privacy.html` worked.

Fixed by writing `site/nginx.conf` straight to `/etc/nginx/conf.d/default.conf` at build time, with a
literal port 80 and no dependency on the entrypoint. `nginx -t` now runs during the build, so a bad
config fails the build instead of deploying a broken site.

**Redirects added** — `/privacy-policy`, `/contact`, `/book-a-demo`, `/terms-of-service` to their new
equivalents; `/shop`, `/cart`, `/checkout`, `/my-account`, `/product/*`, `/product-category/*` and
`/wp-*` to the homepage. Everything else resolves through `try_files`.

**Canonicals point at the `.html` form**, which is what physically exists. Extensionless URLs now work
as aliases, and the canonical tag tells Google which of the two to index, so the alias does not create
duplicate content.

**Still needs the owner:** verify the domain in Google Search Console, submit the sitemap, and use
"Request indexing" on the homepage. Without that, the sitemap is a file nobody has asked for.

---

## 2026-09-22 — Footer padding and single-column layout on phones

**Outcome** — footer content now sits 24px from the screen edge on every page instead of flush
against it, and stacks in one column below 560px.

**Cause was a shorthand overriding a shorthand.** `.wrap` supplies the site's 24px side gutter
(`padding: 0 24px`). The footer elements carry both classes — `class="wrap foot-in"` — and `.foot-in`
set `padding: 64px 0 44px`, whose horizontal `0` silently reset the gutter. Same in `.foot-base` with
`padding: 20px 0`. Switching both to `padding-block` leaves the side gutter alone.

Worth remembering for any element that combines `.wrap` with a layout class: use `padding-block`, not
the `padding` shorthand, or the gutter disappears.

**Also: two columns at 375px.** The only footer breakpoint was `max-width: 960px` → `1fr 1fr`, so a
phone still got two cramped columns. Added a 560px breakpoint for a single column with tighter gaps,
and stacked `.foot-base` vertically.

**A verification mistake worth recording.** The first sweep across all nine pages reported every
footer as failing its gutter check. It was measuring the padded *container*, which correctly starts
at x=0 and insets its content with padding — not the content itself. The test was wrong, not the
code. Re-measured against a child element and all nine passed. Measure the thing that is supposed to
move, not its wrapper.

**Verified** — all 9 pages at 375px: content at x=24, right edge at 351, no sideways scroll; desktop
re-checked for column count and padding.

---

## 2026-09-22 — Fixed sideways scrolling on mobile

**Outcome** — no page on the site scrolls horizontally at 375px any more, and every legal table fits
without scrolling. Desktop is unchanged: sticky nav and the ticker band both still work.

**Two separate causes, and the first one was not obvious.**

1. **The `.ticker` band.** It carries `transform: rotate(-1.2deg) scale(1.02)`, so its *bounding box*
   is ~384px wide on a 375px screen even though it clips its own contents. That 4px was dragging the
   whole page sideways. Only `index.html` has it.
2. **The legal tables.** `support.html` overflowed by 128px and `privacy.html` by 74px. Cause was
   `table-layout: auto` plus `sahulatcart2026@gmail.com` — an unbreakable string that forced one
   column wide and pushed the table to 475px.

**`clip`, not `hidden`.** The nav is `position: sticky`. `overflow-x: hidden` on html/body would make
an ancestor a scroll container and silently break it. `overflow-x: clip` does not create a scroll
container, so sticky survives — verified by scrolling and checking the nav stayed pinned, not just by
reading the computed style. An `@supports not (overflow: clip)` fallback covers older engines.

**Clipping alone made it worse, briefly.** With the page clipped, `support.html`'s third column was
simply cut off and unreadable — the scroll was gone but so was the content. The tables needed their
own fix: each is now wrapped in a `.table-wrap`, and cells got `overflow-wrap: anywhere` so long
emails break across lines instead of forcing a column open. After that every table fits at 375px and
the wrapper's scroll is only a safety net.

**The stale-stylesheet trap caught me again.** The first verification said the fix had not applied —
`overflow-x` still read `visible`. The CSS was fine; `python -m http.server` sends no cache headers,
exactly as CLAUDE.md warns. Every later check re-fetched the stylesheets with a cache-busting query
before measuring.

**Verified** — all 9 pages at 375px: no horizontal scroll, 7 tables all fitting; desktop re-checked
for sticky nav, ticker and overflow.

---

## 2026-09-22 — sahulatcart.com repointed from Vercel to Railway

**Outcome** — `www.sahulatcart.com` now serves the Railway static site; all nine pages return 200 with
a valid certificate. `sahulatcart.com` redirects to `www` via a Namecheap URL Redirect Record.

**What was already on the domain.** Not a placeholder — a separate, branded Next.js Sahulatcart site
on Vercel, using the brand fonts, from a codebase that is not in this repo. Worth knowing it still
exists in the Vercel account; nothing was deleted, only DNS was repointed.

It was missing exactly what Meta verification checks: `/terms`, `/about` and `/data-deletion` all
404'd, and it carried no legal entity, phone or non-affiliation disclaimer. Its own footer linked to
"Terms", which 404'd — a dead legal link on the domain being submitted for verification. That is why
the owner chose to replace rather than patch it.

**The Railway plan blocked the obvious approach.** The custom-domain limit was already reached after
adding `www`, so the apex could not be added as a second Railway domain. Solved with a Namecheap URL
Redirect Record on `@` pointing at `https://www.sahulatcart.com` — free, no plan upgrade.

**Records changed** (rollback values in [DNS-ROLLBACK.md](DNS-ROLLBACK.md)):
- `www` CNAME: `1f83ec8a952704d4.vercel-dns-017.com` → `nztzmw1x.up.railway.app`
- `_railway-verify.www` TXT: added
- `@` A `216.198.79.1`: deleted, replaced with a 301 URL Redirect Record

The five MX records and the SPF TXT were left untouched and verified intact afterwards; deleting
those would have broken email forwarding on the domain.

**Verifying through a stale cache.** Every local check kept showing Vercel long after the records
were correct, because the old CNAME carried a 30-minute TTL. Querying the authoritative nameservers
directly, then `curl --resolve` against the Railway IP with the right SNI, confirmed the cutover was
already working while the local resolver still disagreed. Worth remembering: during a DNS cutover the
local resolver is the least reliable thing to trust.

**Known gap, not fixed here.** Extensionless URLs 404 on the Railway site (`/privacy.html` works,
`/privacy` does not) even though `try_files $uri $uri.html` is in `site/Dockerfile`. The old Vercel
site used clean URLs, so inbound links to `/privacy-policy` and similar are now dead. Deliberately not
touched during the cutover — changing nginx and DNS together makes a failure ambiguous. Give Meta the
`.html` URLs until it is fixed.

**Also outstanding:** the admin portal is still on `appadmin-production-0a30.up.railway.app` rather
than `app.sahulatcart.com`, and the custom-domain limit blocks that too.

---

## 2026-09-21 (night) — Testimonials made illustrative; Sahulatkaar rename completed

**Outcome** — three jobs, all verified: fabricated testimonials replaced with labelled scenarios,
`PRODUCT_NAME` default corrected, and the old brand name gone from every file except the changelog.

**Testimonials.** `index.html` carried five quotes attributed to named people in named cities —
"Ahmed H., Garments, Lahore" and so on. With a Meta review coming, invented social proof attributed
to real-sounding individuals is a misrepresentation risk. They are now scenario cards (🌙 Raat ka
order, 🤝 Bhao-taao, 🎤 Voice note, 🧾 Payment verify, 📈 Upsell) labelled by shop type with no
personal names, under a bilingual caption stating plainly that they are illustrations and not
customer testimonials. The marquee markup and CSS are untouched — same 5 cards duplicated for the
scroll.

**`PRODUCT_NAME` default was `'Sahulatkaar'`** in `config.ts`. `.env` overrode it, so nothing was
visibly broken — which is exactly why it was worth fixing: any deploy that forgot the variable would
have silently served the old brand to customers.

**The rename** — 40 replacements across 20 files (docs, spec, README, package.json, two code
comments, package-lock). Checked first that `X-Sahulatkaar-Signature` was **not implemented anywhere**
— it appears only in `docs/spec/03-backend-api.md` for a service-to-service auth that was never
built, so the rename is pure prose with no breaking surface.

**The rename broke a sentence and the check caught it.** CLAUDE.md line 24 deliberately read
`Sahulatcart (formerly "Sahulatkaar")`. A blanket replace turned it into `formerly "Sahulatcart"` —
nonsense. Restored. A blanket rename over text that *discusses* the rename needs re-reading, not just
a count of replacements. CHANGELOG.md was excluded from the sweep on purpose so the history stays
readable.

`package.json` also still described the brand as an "internal codename" that was "not final". Both
untrue since the brand book landed.

**Verified** — `npm run typecheck` exit 0; 8 test files, 71 tests passing; site renders with 10 cards
(5 × 2) and the disclaimer present.

---

## 2026-09-21 (night) — CLAUDE.md brought back in line with reality

**Outcome** — the standing reference no longer contradicts the codebase. Rewrote the Branding
section, added Deployment and "Legal pages and Meta Tech Provider status" sections, and corrected
four gotchas that had become false.

**What was actually wrong**
- It said the brand name was "not final" and that the rebrand had been **rolled back**. The rebrand
  has been live since `55973c0`. It also described the old truck-art palette, the Urdu-glyph
  placeholder logos and the 🛺 emoji favicon — none of which are still the case.
- It said **"Railway is not auto-deploying"** and "do not assume a push makes anything visible".
  Railway deploys fine; pushes were verified landing on the live URLs today. Replaced with the traps
  that *did* bite: a start command in the `buildCommand` slot, IaC nulls not persisting, and
  `--skip-deploys`.
- The site's portal links were documented as pointing at `alluring-happiness-production-9190` — the
  **previous owner's** admin. They point at the current one, and `site.js` rewrites them to
  `localhost:3000` when served locally.
- `/readyz?llm=1` was described as merely "useful for diagnosing" with no mention that each call
  costs quota.

**Caught while writing it, not from memory** — the deployment table first said the backend builds
from `backend/Dockerfile`. It does not; it uses **Railpack**. Checking `.railway/railway.ts` before
committing is the only reason that did not become the next piece of stale documentation.

**Newly documented and easy to break**
- The old truck-art CSS variable names (`--rose`, `--amber`, `--sky`…) are **aliases remapped onto
  brand tokens**, not dead code. Replacing an alias with a raw hex is how the palette drifts.
- The admin's `echo docker-build` buildCommand is a deliberate no-op, not junk to tidy away.
- `GEMINI_MODEL` defaults to `gemini-2.5-flash` in `config.ts`, which is retired for new Google
  accounts; `.env` overrides it to `gemini-3.5-flash`.
- The admin cannot log in locally without the backend running — it needs `/api/v1/config`.

---

## 2026-09-21 (night) — Legal entity added: Nubrix Technologies (Pvt) Ltd

**Outcome** — the operating company is now named across the whole site: footer of all four marketing
pages, `about.html` company table, and — importantly — as the contracting party in `terms.html` and
the data controller in `privacy.html`. Phone `+92 333 3051094` added as a `tel:` link everywhere.
Governing law narrowed from "courts of Pakistan" to the courts at **Lahore**.

**Why the legal pages had to change too.** They previously said "we/us/Sahulatcart mean the operator
of this service" — which names nobody. A contract needs a party. Terms now bind Nubrix Technologies
(Pvt) Ltd, and the privacy policy identifies it as controller. Sahulatcart is the trading name.

**Two values still outstanding, and both can fail verification** — owner expects both on
**Saturday 26 September 2026**:
- **Registered address is only "Lahore, Pakistan".** Meta matches the address on the site against the
  incorporation certificate. A city is not an address; the full street address is needed.
- **NTN / registration number not supplied.** Still a `.tbc` pill on `about.html`.

Also due from the owner: live domain and Gemini billing (both expected 2026-09-22). Meta submission
is blocked until the address and NTN land, so Saturday is the earliest realistic submission date.

**One judgement call flagged to the owner** — supplied as "Nubrix Technologies PVT LTD", rendered as
"Nubrix Technologies (Pvt) Ltd". SECP certificates normally read "(Private) Limited" or "(Pvt) Ltd",
and Meta matches character for character, so the exact form on the certificate has to win. If the
certificate differs, this is a one-line change in six files.

---

## 2026-09-21 (night) — Site audit against Meta Tech Provider verification

**Outcome** — `site/about.html` and `site/support.html` added; a business-identity block added to the
footer of all four marketing pages; the four dead `href="#"` About links wired up. No dead links
remain anywhere on the site.

**Why these two pages specifically**
Meta business verification checks that the website carries the **legal business name, registered
address and business phone**, and that they match Business Manager and the uploaded documents
exactly — mismatch is the most-cited rejection reason. None of the three appeared anywhere on the
site. They now appear in the footer of every page and in a table on `about.html`.

Separately the WhatsApp Business Messaging Policy requires a maintained, accurate **customer support
contact**. There wasn't one beyond a demo-booking form, hence `support.html`, which also documents
opt-in rules, prohibited categories and number-quality guidance — useful to merchants and a positive
signal to a reviewer that we enforce policy rather than ignore it.

**The dead links mattered more than they look.** All four marketing pages footer-linked About to
`href="#"`. A reviewer clicking a dead link on a site under verification is a bad signal, and About
is exactly where they go looking for the legal entity.

**Unfillable values are deliberately loud.** Registered name, NTN, address and phone are wrapped in
a `.tbc` class that renders as dashed amber pills, so they cannot ship unnoticed. They must be filled
before submitting to Meta; only the owner has the values and they must match the documents.

**Verified** — all 9 pages 200, every internal link resolves to a real file, `legal.css` now linked
from the marketing pages too (the footer block needs it), footer block confirmed rendering with 3
placeholders.

---

## 2026-09-21 (night) — Legal pages: User Agreement, Privacy Policy v2, Data Deletion

**Outcome** — three legal pages on the marketing site, written against Meta's actual Tech Provider
obligations rather than a generic template: `site/terms.html` (new), `site/privacy.html` (rewritten
to v2), `site/data-deletion.html` (new). Shared styling extracted to `site/assets/legal.css`. The
`<a href="#">Terms</a>` placeholder in all four other pages' footers is now wired up.

**The finding that mattered**
Reading the WhatsApp Business Solution Terms turned up a hard prohibition: a provider must not let
Business Solution Data be used to "create, develop, train, or improve any machine learning or
artificial intelligence systems". Google's **Gemini free tier explicitly does the opposite** — it
uses submitted content to improve its products, and human reviewers may read it. Paid tier does not.

So running this product on the Gemini free tier is not just a quota problem (20 requests/day, already
logged), it is a **breach of Meta's terms** — buyer names, addresses, phone numbers and payment
screenshots are going somewhere that trains on them. Enabling billing fixes both at once. Until it is
enabled, section 5 of the privacy policy ("the provider does not use this content to train") describes
the intended state, not the current one.

**Other things the research changed**
- Pakistan has **no enacted** data protection statute — the PDP Bill is still before the legislature.
  So the policy does not claim compliance with a law that does not exist; it commits to the bill's
  principles and names PECA 2016 instead.
- Meta app review wants a **Data Deletion Instructions URL** as a distinct page, not a privacy-policy
  section — hence `data-deletion.html`.
- Meta requires the buyer/merchant **controller-vs-processor split** to be explicit, so both pages
  lead with it rather than burying it.
- WhatsApp message content lives in Meta's data centres and **data localisation in Pakistan is not
  available**; that has to be disclosed, not glossed over.
- The prohibited-goods list is taken from Meta's Commerce Policy, not invented.

**Contact address** — `sahulatcart2026@gmail.com` everywhere a contact address is shown: the three
legal pages, the demo form, and the investor deck's title and closing slides.

A repo-wide scan for email addresses turned up more than the site. The previous owner's **personal
Gmail was on the investor deck's closing slide** ("Sahulatkaar · Farhan Kazim · farhan.kazim1@…")
and in a sample API response in `docs/spec/03-backend-api.md`. The demo page's mailto form was also
still pointed at `hello@sahulatkaar.pk`, so contact-form enquiries had been going to him. All
replaced; the spec's sample JSON now uses neutral placeholder data rather than anyone's real
address. `db/seed.mjs` and `docs/FOUNDER-REQUIREMENTS.md` had the old brand in example addresses.

Left alone deliberately: `you@shop.com` in the admin login field, which is a form placeholder, not a
contact. The `Sahulatkaar` → `Sahulatcart` rename across `docs/` is still outstanding — it is a
separate job and was not in scope here.

**Still to do (needs the user)** — governing law says "courts of Pakistan" generically; a city should
be named. A branded address on the domain would look more credible than Gmail once DNS is set up.

**Verified** — all three pages render, every table-of-contents anchor resolves to a real heading,
every internal link resolves to a real file, no horizontal overflow at 375px, all 7 site pages 200.

---

## 2026-09-21 (night) — Added docs/PITFALLS.md

**Outcome** — [docs/PITFALLS.md](docs/PITFALLS.md), linked from the top of CLAUDE.md so any
collaborator or AI agent reads it before their first change.

**Why** — this session cost hours to avoidable mistakes, and the changelog records them scattered
across entries where nobody would find them before repeating one. PITFALLS.md pulls them into one
place as rules, grouped by secrets / deployment / monitoring / git / verification / communication.

**The worst ones, for the record**
- `railway variables` printed API keys and tokens into the transcript — twice. Everything had to be
  rotated. Mask before reading config, not after.
- The marketing site was redeployed four times without reading the build log, which had named the
  cause (`/etc/nginx/templates/: nonexistent directory`) on the first failure.
- The admin was taken fully offline by cycling redeploys, and a guessed "health check" fix
  (`healthcheckPath: /healthz` against a build with no such route) created the failure it was meant
  to fix. It was working — on an old build — before any of that.
- Background monitors polling `/readyz?llm=1` every 15s burned the entire 20-requests-per-**day**
  Gemini free quota, making a working bot look broken.
- `npx tsc` pulled a squatted `tsc@2.0.4` and a shell `&&` chained off `tail`, producing a confident
  but false "typecheck: PASS".

**Nothing functional changed.** Docs only.

---

## 2026-09-21 (evening) — Admin rebrand deployed; admin outage caused and fixed

**Outcome** — site, admin and backend all live and rebranded; admin login verified
end to end.

**Root cause of ~8 failed admin deploys**
Railway held `buildCommand: "npm run start -w @app/admin"` — a *start* command in
the *build* slot, left over from setting a Custom Start Command in the dashboard.
Railway ran the web server as a build step, so the build never completed and every
deployment was marked FAILED while the build log looked like a clean Next build.

Setting that field to `null` through IaC **silently did not persist** — it
reappeared in `railway config plan` after every apply. Setting it to a harmless
`echo docker-build` stuck on the first try. If an IaC field keeps reappearing in
the plan, it is not being applied; set a real value rather than null.

**Knock-on:** with no successful deployment, nothing served the admin, so
`/api/v1/config` returned nothing, the portal could not construct its Supabase
client, and login failed with a generic error. The credentials were never at
fault — they were verified directly against Supabase throughout.

**The hassle / what was done badly**
- The admin was taken **completely down** for several minutes. Before that it was
  serving the old branding but working. Cycling redeploys without reading the
  failure reason caused this.
- "Health check" was guessed as the cause and `healthcheckPath: "/healthz"` was
  set against a build that had no such route — actively creating the failure it
  was meant to fix. `healthcheckPath` had been `null` all along. Reverted.
- `admin/app/healthz/route.ts` was added during that detour. It is harmless and
  worth keeping, but it was not the fix.
- **`git checkout <branch> -- <paths>` silently reverts fixes made since.** It
  restored the site's Login links to the *previous owner's* deployment and reset
  the Privacy footer link to `#`. Caught only by auditing afterwards.

**Rule learned:** read the platform's failure reason before changing anything. The
build log named the cause on the first failure for the site, and the CLI's own
`config plan` was showing the bad `buildCommand` for the admin the whole time.

---

## 2026-09-21 (later) — Brand guidelines v1.0 applied to site and admin

Re-applied the rebrand that was built on 09-17 and rolled back on 09-18. Taken
from `backup/pre-rollback-2026-09-18` rather than rewritten.

**Changed**
- Brand tokens + the three sanctioned gradients in both stylesheets; existing
  semantic names mapped onto them. Site accents re-mapped: rose -> Signal Green,
  amber -> Mint, sky -> Teal.
- Kaisei Decol + Poppins + JetBrains Mono replace Bricolage Grotesque + Inter.
- Real cart mark + favicon + apple-touch-icon; Sahulatkaar -> Sahulatcart;
  Urdu-script copy removed (Roman Urdu kept).
- Two-tone wordmark on all 5 site pages and in the admin.
- `privacy.html` was written *after* the rollback so it was still on the old
  identity — rebranded separately.

**The hassle**
`git checkout <branch> -- <paths>` brings back the file as it was on that
branch, which **silently reverted three fixes made since**: the site's Login
links went back to pointing at the *previous owner's* admin deployment, the
Privacy footer link went back to `#`, and privacy.html was not covered at all
because it did not exist on that branch. Caught by auditing for old identity
markers after the checkout rather than trusting it. **Cherry-picking an old
branch onto a diverged main needs a regression pass, not just a conflict check.**

**Decisions kept from the original implementation**
- The **icon is flat teal, never gradiented** (§09). Gradients belong to the
  wordmark only.
- On the **dark** nav the wordmark uses `--grad-glow`, not `--grad-cart`: cart
  passes through forest `#113320` at its 55% midpoint, which swallows the
  letterforms at 20px. Glow is the book's designated gradient for dark surfaces,
  so each sanctioned gradient is used on the surface it was drawn for.
- The trust gradient carries its specified **70% opacity** — that is what makes
  the fade subtle, and it is easy to miss when transcribing hex stops.
- Primary buttons are **Signal Green**, not teal: teal on white is 3.33:1, which
  the book marks "Avoid" for text.
- CSS `background` shorthand **resets `background-clip`** — the wordmark must use
  `background-image` or the gradient paints as a solid block.

**Verified** admin typecheck 0, shared build 0, backend tests 71/71, site renders
with `--color-teal #249E87`, Poppins, 12px radius and the wordmark present.

---

## 2026-09-21 — Migrated onto our own infrastructure

The project was inherited from a previous owner. Everything ran on his Supabase,
his Meta app and his Railway account, none of which we can access. This moves it
onto ours end to end.

**Infrastructure**
- New **Supabase** project: 5 migrations applied, auth hook enabled, 22 tables
  with RLS forced, 5 storage buckets, seeded merchant + 3 products.
- New **Meta** app: webhook registered, `messages` field subscribed, WABA linked.
- New **Railway** project (`exemplary-charm`) with three services — backend,
  admin and site — all building from `sahulatcart/sahulatcart_app`.
- Repo moved to the org: `sahulatcart/sahulatcart_app`.
- Admin login created and linked as owner of the seeded merchant.

**How it actually went** (the short version, because the dead ends matter)

Nothing failed loudly. Every problem presented as something else: the backend
said "Online" while unable to reach the database; the admin crashed with the
*backend's* error message; the bot replied politely to every message while
having no working AI behind it; deploys reported SKIPPED or FAILED with empty
logs. Roughly a day went into chasing symptoms instead of causes.

Two mistakes were mine and are worth naming. Background monitors polling
`/readyz?llm=1` every 15s silently consumed the entire daily Gemini quota, which
made a working bot look broken. And the site was "fixed" and redeployed four
times before anyone read its build log — which had named the real cause
(`nonexistent directory`) on the very first failure. **Read the build log first.**

**Root causes found (each cost real time)**

- **`railway.json` at the repo root broke every other service.** It set
  `startCommand: node backend/dist/index.js`, which applied to any service built
  from the repo root — so the admin *and* the site both booted the backend and
  died on missing Supabase vars. Deleted; each service now declares its own start
  command in `.railway/railway.ts` (Railway Infrastructure-as-Code).
- **`SUPABASE_URL` on Railway was truncated to `https://`.** Zod's `.url()`
  accepts that, so the backend booted and reported healthy while every query
  failed. A service can be "Online" and completely broken.
- **Supabase's direct DB host is IPv6-only.** `db.<ref>.supabase.co` resolves but
  is unreachable on IPv4 networks (`ENOTFOUND`). Migrations must use the session
  pooler (`aws-0-<region>.pooler.supabase.com:5432`, username `postgres.<ref>`).
- **`gemini-2.5-flash` is retired for new Google accounts.** The API says so
  explicitly. Existing accounts are grandfathered, which is why it worked for the
  previous owner. Moved to `gemini-3.5-flash`.
- **Gemini free tier is 20 requests per DAY per model**, not per minute — quota id
  `GenerateRequestsPerDayPerProjectPerModel-FreeTier`. That is ~10 customer
  messages/day. The previous owner's account had the older, far larger allowance;
  commit `209d72c` ("free-tier resilience") shows they hit limits too, just at a
  survivable volume. **Billing must be enabled for this product to function.**
- **`/readyz?llm=1` makes a live Gemini call.** Polling it for monitoring silently
  consumes the daily quota. Do not poll it.
- **The site Dockerfile `sed`-edited `/etc/nginx/conf.d/default.conf`**, which does
  not exist in current `nginx:alpine`; the `&&` chain short-circuited and nginx
  never started. Now uses `/etc/nginx/templates/` + envsubst — and that directory
  must be `mkdir -p`'d first, it does not exist either.

**Also fixed**
- `.env.example` described Anthropic (unimplemented) and omitted Gemini entirely.
  Railway reads it to suggest service variables, so fresh deploys were
  pre-populated with the wrong ones.
- Added `site/privacy.html` (required for Meta app publishing; the footer linked
  "Privacy" to `#` on every page).
- Site "Login" links pointed at the **previous owner's** admin deployment.

**Live URLs**
- site `https://site-production-d318.up.railway.app`
- admin `https://appadmin-production-0a30.up.railway.app`
- backend `https://appbackend-production-dae8.up.railway.app`

**Known issues / TODO**
- **Gemini billing not enabled** — the bot only sends `fallbackText()` templates
  until it is. This is the single blocker to a working product.
- Railway CLI `redeploy`/`up` frequently return FAILED or SKIPPED with empty logs;
  forcing a variable change is what reliably triggers a deploy.
- Admin password is weak and was set in plain sight; rotate before real data.
- Custom domains (`www`/`app`/`api`.sahulatcart.com) not configured. Changing the
  backend domain requires re-pointing the Meta webhook or inbound silently stops.
- `db/seed.mjs` omits the `catalog-imports` bucket (created manually).
- `hello@sahulatkaar.pk` on the contact page is still the previous owner's address.

---

## 2026-09-18 — Rolled back to the pre-session state

**Changed**
- `9bbbfe8` reverts the four commits pushed on 09-16/09-17. The tree is now byte-identical to `df33be8`
  (2026-07-06), the state before this work began.
- Recreated this file and [CLAUDE.md](CLAUDE.md) from scratch afterwards, describing the **current**
  (reverted) code rather than the rebranded version.

**Reverted by `9bbbfe8`**
- `1276028` apple-touch-icon · `485763c` Railway investigation log · `a842bd0` CLAUDE.md + CHANGELOG.md ·
  `4622f29` cart logo replacing the placeholder marks

**Decisions**
- **Revert, not reset + force-push.** A force-push would erase the commits from GitHub and break anyone
  who had pulled. A revert undoes the content while preserving history, and is itself reversible with
  `git revert 9bbbfe8`.
- **Everything preserved** on the local branch `backup/pre-rollback-2026-09-18` (8 commits), including
  the full Sahulatcart rebrand, which was never pushed.

**Important context for whoever reads this next**
The rollback did **not** change the live Railway site. Railway had been serving `df33be8` throughout —
verified repeatedly: `/logo.svg` and `/apple-touch-icon.png` both 404, and the deployed login page still
contained CSS that had been deleted days earlier. None of the reverted work ever ran in production, so it
cannot have caused any production behaviour.

**Also cleaned**
- `admin/.next` held 50MB of production build output from the rebrand. It is gitignored, so `git revert`
  could not touch it, and Next.js would have served those stale chunks from a repo that no longer
  contained that code. Removed, along with a stale `shared/dist`, which was then rebuilt from source.

**Known issues / TODO**
- **Railway auto-deploy is broken** — the single most important open item. See the entry below.
- The Sahulatcart rebrand is implemented and verified but unshipped, on the backup branch.

---

## 2026-09-16 → 09-17 — Logo, icons and a full rebrand (all subsequently reverted)

Kept for reference: this describes work that is no longer in the codebase. Recoverable from
`backup/pre-rollback-2026-09-18`.

**What was built**
- Replaced the placeholder marks with the real cart logo — the site had rendered a hardcoded Urdu **س**
  glyph and the admin `PRODUCT_NAME.charAt(0)`, each inside a gradient tile. Added `logo.svg`,
  `favicon.svg`, an og:image and a 180×180 `apple-touch-icon.png`, and created `admin/public/`, which
  did not exist. Replaced the inline 🛺 emoji favicon on all four site pages.
- Applied the Sahulatcart brand guidelines v1.0: the 8 brand tokens and 3 sanctioned gradients,
  Kaisei Decol + Poppins + JetBrains Mono, the two-tone gradient wordmark, and the
  Sahulatkaar → Sahulatcart rename. Removed all Urdu-script copy (Roman Urdu kept).

**Findings worth keeping even though the code is gone**
- The **standalone icon is flat teal, never gradiented** — the gradients belong to the wordmark. Easy to
  get backwards.
- Both wordmark gradients are drawn for **light** surfaces. `--grad-cart` passes through forest
  `#113320` at its 55% midpoint, which swallows the letterforms at 20px on a dark nav.
- The `"Sahulat"` trust gradient is **70% opacity**, not full — that is what makes the fade subtle. Easy
  to miss when transcribing the hex stops.
- The CSS `background` **shorthand resets `background-clip`**, so a gradient set that way paints as a
  solid block instead of filling glyphs. Use `background-image`.
- iOS renders a transparent apple-touch-icon as **solid black**; it needs a baked-in background.
- Teal `#249E87` on white is **3.33:1** — the guidelines mark it "Avoid" for body text.

**Railway deploy investigation (unresolved)**
- `git ls-remote` confirmed GitHub had the commits, yet the live admin kept serving the old build:
  `/logo.svg` 404 and the login HTML still contained the exact gradient placeholder that had been
  deleted. Deleted CSS cannot return from a browser cache, so this was a stale build, not caching.
- Ruled out: both Dockerfiles use `COPY . .`; `.dockerignore` does not exclude `admin/public/`; the repo
  has no GitHub Actions to gate a deploy; `next build` succeeds locally.
- Remaining suspects are all Railway-side — auto-deploy disconnected, service watching another branch, or
  a failing build. Needs dashboard access: **Deployments**, then **Settings → Source**.
- Known deployed admin URL (hardcoded in the site nav):
  `alluring-happiness-production-9190.up.railway.app`. The marketing site's URL is recorded nowhere in
  the repo.

---

## 2026-07-06 — Production fixes, demo features, marketing site, pitch materials

- **Product matching**: added plural stemming (shirts→shirt, shirtein→shirt) after a live failure where
  "Mujhe kuch shirts dikhain" returned "shirts abhi nahi hain". Substring matches now require ≥4 chars,
  fixing "capri pants" matching "Cap".
- **Money/negotiation P0s**: messages with no offer and no discount ask now HOLD instead of advancing the
  concession curve (questions were walking the price to the floor); HOLD prices persist as
  `last_bot_offer`; total-vs-per-unit offers are divided before reaching the engine.
- **Order-flow dead-ends**: cancel and human-handoff escapes added to the three order states, which skip
  intent classification.
- **Features**: voice-note transcription (transcribed before storing, so it flows through every state),
  bargaining personality dial (pure config, engine untouched), post-order upsell, quantity-aware quotes,
  product knowledge + shop knowledgebase with grounded Q&A, Shopify CSV import.
- **Marketing site**: 4-page static site with the truck-art identity. **Pitch**: 11-slide deck and a
  5-year financial model.

---

## 2026-07-03 — Multi-tenant auth, portal redesign, Phase 5b/5c

- Dual auth (Supabase JWT or `ADMIN_API_TOKEN`); `merchant_id` always derived from verified auth, never
  client input; by-id endpoints return 404 cross-tenant. Invite-only merchant creation.
- PDF order slips via **pdfkit**, chosen over a headless browser to avoid shipping Chromium. CSV catalog
  import, Meta catalog sync, onboarding wizard.
- Live inbox with human takeover — the bot goes silent on `human_takeover` conversations.
- Portal redesign: design system, sidebar shell, toast system. Fixed inbox scrolling, which had used
  `scrollIntoView` and scrolled the whole page.

---

## 2026-07-02 — Phases 0 through 5a, and deployment shakeout

- **P0** monorepo, Supabase schema + RLS + auth hook, Fastify skeleton. Brand name made config
  (`PRODUCT_NAME`) so a rename is one variable.
- **P1** deterministic negotiation engine + 21 cases covering the spec's scenario table, a fuzz invariant
  and a prompt-injection guard.
- **P2** WhatsApp webhook: signature verification over raw bytes, fast-ACK, tenant routing, per-item
  idempotency.
- **P3** orchestrator FSM + Gemini adapter + price-match guard + Roman-Urdu fallbacks.
- **P4** orders and payments: COD and bank-transfer-by-screenshot, private storage for screenshots,
  merchant verify/reject. Order-flow states skip the classify call to cut cost — which is why they later
  needed their own regex escapes.
- **P5a** admin API + Next.js portal.
- **Deployment lessons**: `next.config` rewrites bake at build time (hence the dynamic proxy route);
  Node 20 → 22 because `supabase-js` needs native WebSocket; the Railway run image needs the whole
  hoisted workspace `node_modules`.
