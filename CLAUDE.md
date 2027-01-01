# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Read this first

[docs/PITFALLS.md](docs/PITFALLS.md) — rules distilled from real mistakes made on this repo: leaked
secrets, an admin outage caused by blind redeploys, a burned API quota, a falsely reported passing
typecheck. **Read it before your first change**, whether you are a person or an AI agent. It is short.

## Project History

See [CHANGELOG.md](CHANGELOG.md) for a chronological log of changes and decisions. Read it at the start
of every session before making changes.

**Update it after every change — not at the end of the session.** And record the *hassle*, not just the
outcome: what was tried that failed, what the misleading symptom was, and what the real cause turned out
to be. A note saying "the site now deploys" is nearly worthless; "the site failed four times because the
root railway.json overrode its start command, and the build log said so on the first attempt" is what
saves the next person hours. Dead ends are the most valuable thing in this file.

## What this is

Sahulatcart (formerly "Sahulatkaar" — see Branding below) is a multi-tenant
SaaS that gives a Pakistani merchant an autonomous **WhatsApp sales agent**. The bot chats with buyers in
**Roman Urdu**, negotiates price within merchant-set floors, builds and confirms orders, handles COD or
bank-transfer-by-screenshot payments, generates an order slip, and notifies the merchant. Merchants
configure and oversee everything from a web admin portal, including manual takeover of any chat.

### Product invariants (non-negotiable)

Per [docs/spec/00-overview.md](docs/spec/00-overview.md):

1. **Deterministic pricing** — the negotiation floor and all discount logic live in code
   ([backend/src/negotiation/engine.ts](backend/src/negotiation/engine.ts)). The LLM never decides
   prices; it reads the buyer's message, answers questions from the merchant's facts and phrases
   the engine's price. It also never places, changes or cancels an order: only code does, after
   the buyer confirms a read-back (see "Conversation orchestrator").
2. **Never touch money** — no payment gateway, no fund custody. COD, or the merchant's own bank account
   with manual merchant verification. This keeps the product clear of SBP/EMI licensing.
3. **Merchant always in control** — human takeover on any chat; the bot must never trap a customer with
   no way to cancel or reach a human.
4. **Roman-Urdu native** — real Pakistani code-switched WhatsApp language, not formal English.
5. **Multi-tenant from the schema up**, even though launch is single-merchant (Path C).
6. **Never invent facts** — the same philosophy as the price guard extends to product and shop Q&A: the
   bot answers only from merchant-supplied description/attributes/knowledgebase, otherwise it defers
   ("malik se confirm kar ke batata hoon").

The **spec in `docs/spec/`** (10 numbered docs) is the source of truth for product behavior. When
behavior is ambiguous, check the relevant spec doc before guessing.

## Repository layout

npm workspaces: `shared`, `backend`, `admin`. The other top-level directories are not workspaces.

```
backend/   Node + TypeScript (Fastify) — webhook, admin API, orchestration, negotiation engine
admin/     Next.js (App Router) — merchant admin portal
shared/    TS enums + types, single source consumed by both backend & admin (@app/shared)
db/        Supabase SQL migrations (schema, RLS, auth hook) — plain SQL, applied in filename order
site/      Static marketing site + legal pages (pure HTML/CSS/JS, no deps; nginx Dockerfile)
pitch/     Investor/competition deck + financial model, plus their generator scripts
docs/      spec (docs/spec/) + dev and founder plans
```

## Commands

```bash
cp .env.example .env              # fill Supabase keys; Meta/LLM keys optional until needed
npm install                       # installs all workspaces
npm run build:shared              # compile @app/shared — run after changing shared types
npm run dev:backend               # backend on :8080 (tsx watch); GET /healthz, /readyz
npm run dev:admin                 # admin portal on :3000
npm run build                     # build shared then backend
npm run typecheck                 # typecheck shared + backend
npm run db:migrate                # node --env-file=.env db/migrate.mjs
```

Admin typechecks separately: `cd admin && npm run typecheck`. Root `npm run lint` is a placeholder
("lint not configured yet") — there is no linter in this repo.

**Do not run `npm run build -w @app/admin` while the admin dev server is running.** The production build
overwrites `admin/.next`, after which the dev server 404s on its client chunks and pages render but never
hydrate — they look fine and respond to nothing. Fix: `rm -rf admin/.next` and restart.

### Tests

Vitest. Nearly all of it is the backend's; the admin has three files, for the Supabase relay,
logging out, and whose fault a missing answer is (`npm run test -w @app/admin`). Test files sit next to their source as `*.test.ts`.

```bash
npm run test -w @app/backend                                   # all backend tests once
npm run test:watch -w @app/backend                             # watch mode
cd backend && npx vitest run src/negotiation/engine.test.ts    # a single file
cd backend && npx vitest run -t "accepts at floor"             # a single test by name
```

Current suite: **59 files, 1,024 tests**. `src/negotiation/engine.test.ts` mirrors the scenario table in
[docs/spec/06-negotiation-engine.md](docs/spec/06-negotiation-engine.md) §10 and is expected to stay at
100% — treat a failure there as a product-behavior regression, not a flaky test.

Run tests via the npm script, not bare `npx vitest`: without `node_modules` installed, `npx` silently
fetches a different major version than the pinned `^2.1.1`.

[backend/vitest.config.ts](backend/vitest.config.ts) gives every test a dummy environment. `config.ts`
validates env the moment the logger is imported, so without it only pure modules were testable. The
values are fake on purpose — a test must never reach the real database, WhatsApp or Gemini.

**Whole conversations are tested** in
[orchestrator/orchestrator.flow.test.ts](backend/src/orchestrator/orchestrator.flow.test.ts) and
[orchestrator.cases.test.ts](backend/src/orchestrator/orchestrator.cases.test.ts) (the 19 audit cases
of 2026-12-17, numbered as in the changelog): what the model read in, replies and DB rows out, over
[test-support/fake-db.ts](backend/src/test-support/fake-db.ts), an in-memory stand-in for the
Supabase query builder. Both use [test-support/flow-harness.ts](backend/src/test-support/flow-harness.ts):
`say(text, read)` sends a buyer message with the read the model would return (`askPrice()`, `buy`,
`offer(700)`, `address()`; an empty read is "the model saw nothing"), `tap('pay_cod')` taps the
button the bot last showed and `tapExact(id)` a stale or forged one. **`say()` stores the inbound
message first, as the webhook does.** Before it did, "thank only once" passed in tests and failed in
production, where the buyer's own unanswered "ok" sits between the bot's lines. The mocks live in
`flow-mocks.ts` because `vi.mock` is hoisted per test file. **These tests script the model; they do
not show what the model returns.** A change to `turnPrompt()` is measured on the live model (see
"Conversation orchestrator"). The fake implements only the builder calls the
order flow uses — a new call (`.or()`, …) needs adding there — and its RPCs are JS twins
of the SQL in migrations 0006/0008. Change one, change the other. **This suite never runs the SQL**: try a new function in a scratch
Postgres before it ships (db/README.md, "Trying SQL in a scratch Postgres").
`test-support/migrations.test.ts` only reads the migration files for one known mistake.

### Database

Migrations are plain SQL applied in filename order, either via `npm run db:migrate` or `psql` against the
Supabase connection string (see [db/README.md](db/README.md)). After `0002_rls_and_auth_hook.sql`, the
Supabase **Custom Access Token Hook** must be enabled in the dashboard (Authentication → Hooks →
`public.custom_access_token_hook`) or every tenant query fail-closes to zero rows by design.

Storage buckets: `product-images` (public-read), `payment-screenshots`, `inbound-media`, `order-slips`,
`catalog-imports` (all private).

**Backups** (since 2026-10-12): the project is on Supabase's free plan, which has **no automatic
backups**. `db/backup.sh` dumps `public` (schema + data) and the portal logins to
`~/Sahulatcart-Backups/` on the owner's Mac and keeps 30 days. `db/backup-schedule.sh install` runs it
daily through a LaunchAgent. It only runs while that Mac is on, and Storage files are not included.
Details and restore steps are in [db/README.md](db/README.md).

**Browsers get no direct table access** (`0007_lock_direct_table_access.sql`, live since 2026-09-29). The portal uses Supabase
only to sign in; all reads and writes go through the backend's service role, where roles are enforced.
RLS stays on as defence in depth. Two rules follow for every new migration:
- New tables are locked for `anon`/`authenticated` automatically (default privileges) — keep it that way.
- New **functions** are not: Postgres grants `EXECUTE` to `PUBLIC` globally and that cannot be revoked
  per schema. End every new function with `revoke execute on function … from public, anon, authenticated;`
  (see 0006) or anyone can call it through `/rest/v1/rpc`.
- **In a PL/pgSQL function that `returns table(…)`, every output column is a variable in the body.**
  Qualify each column reference, and if the function has an `on conflict (…)` target (which cannot be
  qualified) start the body with `#variable_conflict use_column`. 0011 did not, so
  `bump_message_usage()` failed on every call ("column reference "merchant_id" is ambiguous") and the
  meter counted nothing for six weeks, silently, because the caller only logs a warning (fixed in 0021).

**Order numbers** come from `next_order_number()`, an atomic per-merchant counter (0006, live since
2026-09-29). If it can't allocate a number, checkout stops rather than guessing one. The prefix is `SC-` since
migration **0023** (2026-12-17); orders placed before it keep `SK-`, and the counter carries on
(SK-1042, then SC-1043). The prefix lives only in that function and its twin in `fake-db.ts`.

**Stock** (0008): a placed order (COD confirmed, or bank transfer awaiting payment) reserves its items
with `reserve_stock()` — all or nothing, so a sold-out item cancels the checkout instead of overselling.
Any cancellation calls `release_stock()`. Both are idempotent via `orders.stock_reserved`. Only products
with `track_stock` and a known count are touched. If the reservation call itself fails, the order goes
back to draft and checkout stops, as with a missing order number. Unknown stock never sells (since
2026-10-12; before that the order went through untracked).

## Architecture

### Inbound message pipeline

[backend/src/whatsapp/webhook.ts](backend/src/whatsapp/webhook.ts) verifies `X-Hub-Signature-256` over
the exact raw bytes (a scoped content-type parser preserves `rawBody`), records each message, ACKs, then
processes out of band: dedupes by `wa_message_id` via a `webhook_events` insert (the unique-constraint
violation *is* the idempotency check), transcribes voice notes, upserts customer + conversation,
persists the message, and calls `runOrchestrator`.

Nothing Meta was told we received may be lost:
- **Claim before the 200.** `claimWebhookPayload()` records every message in a payload (`webhook_events`
  row, storing `{ phoneNumberId, msg }`) *before* the route answers; `processClaimed()` runs them after.
  Each row is then marked `processed` or `error`. If a row can't be written, or the tenant lookup fails,
  the route answers **500** and Meta redelivers. Rows already written come back as duplicates, and the
  unwritten message isn't processed now. Before 2026-10-12 the 200 went out first, so a DB blip at
  that moment lost the message for good.
- **One at a time per buyer.** [lib/keyed-queue.ts](backend/src/lib/keyed-queue.ts) `serialize()` keys on
  merchant + sender, so a burst ("hi", "ye kitne ka?") can't race over one conversation's state. It is
  in-process: correct while the backend runs as **one instance**; more replicas need a DB lock instead.
  So are the admin-token lockout, the rate-limit store (P6) and the remembered logins (`lib/auth.ts`). Railway exposes `RAILWAY_REPLICA_ID`
  but no count, so the boot only warns when the id is present; a second replica needs all three
  moved to Postgres (advisory locks / a counter table) or Redis first.
- **Replay.** `startReplaySweeper()` re-runs messages left `received` for 5–60 minutes (a crash or
  redeploy killed them), at most 3 times, then `dead_letter`. It runs **only when `NODE_ENV=production`**:
  a local backend shares the live DB and WhatsApp token via `.env` and must never answer real customers.
  A replay can repeat a reply that was already sent — a duplicate beats silence.
- **Shutdown** stops taking webhooks, then waits up to 25 s for queued messages (`drainWebhooks`).
- **Job heartbeats** (F1, since 2026-10-14): the four background jobs (replay sweeper, retention,
  unpaid expiry, billing) run through `runJob()` in [lib/job-runs.ts](backend/src/lib/job-runs.ts),
  which upserts one `job_runs` row per job at the start and end of every run (migration 0020). The
  console's Jobs tab reads it. The write may fail (the table lags the deploy by a few minutes); it
  is logged once and the job still runs. Uzair's U2 adds the founders' inbox call on failure there.
- **Retention** ([lib/retention.ts](backend/src/lib/retention.ts), spec 09 §8.2): a message's stored copy
  is dropped once it's processed. Hourly, in production only, `webhook_events` rows and `messages.raw`
  are purged after **30 days**, and payment screenshots **90 days after the claim is decided**. A claim
  still awaiting review is never touched, whatever its dates. Each purge writes an `audit_log` row. Both
  periods are shorter than the privacy policy's maximums (§10: 90 days for logs, 12 months for
  screenshots), which is allowed. The policy wording hasn't been changed.

Tenant routing: one backend, one webhook endpoint; inbound is routed to a merchant by looking up
`phone_number_id` in `whatsapp_numbers`. Unknown numbers are logged and ignored.

### Outbound credentials (M1, since 2026-10-13)

Every send and media download uses the credentials of the **number it acts for**:
[whatsapp/credentials.ts](backend/src/whatsapp/credentials.ts) `lookupToken()` goes
`whatsapp_numbers.access_token_ref` → `whatsapp_secrets` → AES-256-GCM decrypt
([lib/crypto.ts](backend/src/lib/crypto.ts), key `TOKEN_ENCRYPTION_KEY`, 32 bytes as hex or
base64, **required in production**). Callers (`sendText`, `sendImage`, `sendDocument`,
`downloadWhatsAppMedia`, catalog sync) never see a token. Rules that are easy to break:
- **Every Graph call carries `appsecret_proof`.** Build the URL with `graphUrl()` (or call `graph()`)
  from [whatsapp/meta-graph.ts](backend/src/whatsapp/meta-graph.ts); never a raw
  `graph.facebook.com` fetch. Once the app went live (2026-11-03) Meta answered every unsigned call
  with code 100 "appsecret_proof is required", and the bot's replies sat at `queued`.
- **The env token `META_SYSTEM_USER_TOKEN` is used only for `META_DEFAULT_PHONE_NUMBER_ID`** (the
  pilot number) until that merchant reconnects through Embedded Signup (M2). Any other number
  without a secret is refused (`errorCode: 'no_credentials'`), never sent with the platform token.
- A number that is `disconnected`, or `needs_attention` with `flag_reason='token'`, is refused.
  This one function is the whole guarantee that a disconnected shop stops sending.
- Meta error **190** (dead token) on any send calls `markTokenInvalid()`: the number is flagged, the
  cache dropped, and a `system` notification written. `SendResult.errorCode` carries Meta's code.
- Lookups are cached 10 minutes per number; `forgetNumber()` after connect, reconnect, disconnect.
- `whatsapp_secrets` bytea columns go through supabase-js as `\x<hex>` strings (`toBytea`/`fromBytea`).
- The flow test harness mocks `whatsapp/client` wholesale; client behaviour is tested in
  `client.test.ts` with a mocked `fetch` and `credentials.test.ts` over `FakeDb`.
- Migration **0009** (`whatsapp_connect`) adds `attention_message`, `last_test_at`, the connect
  attempts table and two enum values; it must be applied before a 190 error can be recorded.

### Connect WhatsApp (M2, since 2026-10-13)

[whatsapp/connect.ts](backend/src/whatsapp/connect.ts) runs Meta Embedded Signup server-side;
[whatsapp/meta-graph.ts](backend/src/whatsapp/meta-graph.ts) holds the Graph calls (every one with
`appsecret_proof`); [routes/whatsapp.ts](backend/src/routes/whatsapp.ts) is its own route file with
`requireMerchant()` from `lib/auth.ts` (the hook inside `adminRoutes` is encapsulated there, so new
route files apply their own); the page is `admin/app/settings/whatsapp/`. Rules:
- **The browser sends only the single-use `code` plus hints.** The backend verifies the hinted WABA
  and number against `debug_token` and `/{waba}/phone_numbers`; a hint that doesn't match is a 400.
- **Connected is proven by a handshake, not an outbound test.** A free-form text to the merchant's
  phone would be refused (131047: no window open). After the upsert the number is `connecting`;
  `handleConnectHandshake()` in `webhook.ts` answers the merchant's own first text (phones compared
  as digits only, `lib/phone.ts`) and sets `connected` only when the reply got a message id. A
  131042 on that reply means "no payment method on the WABA" → `needs_attention`, `policy`.
- **133005 is PIN mismatch, not "already registered".** The page asks for the merchant's existing
  PIN and `POST /whatsapp/retry {pin}` registers with it. 133006 (re-verify) and 133016 (limit) get
  their own messages. Registration with the same PIN again just succeeds.
- Steps A.2–A.5 run with the raw token (the `whatsapp_numbers` row doesn't exist yet); only sends
  after the upsert go through `credentials.ts`. The PIN is stored as a `whatsapp_secrets` row of
  kind `pin`.
- **Meta's popup requires a website when it creates a business portfolio, and that screen is
  Meta's** (since 2026-12-17). The connect card asks once for "website or Facebook / Instagram
  page" (`PUT /api/v1/admin/whatsapp/website` → `merchants.settings.website`, tidied by
  `normalizeWebsite()` in `lib/website.ts`), and `signupPrefill()` in
  [whatsapp/signup-prefill.ts](backend/src/whatsapp/signup-prefill.ts) builds `extras.setup.business`
  for `FB.login`. It is **all four or nothing**: name, email, link and country (`PK` from the
  owner's phone) must all be known, else the popup opens with `setup: {}` as before. Never pre-fill
  our own website for a merchant, and keep the link in `settings`, not a new column:
  `GET /admin/settings` reads a fixed column list.
- One number per merchant: a second connect sets the old row `disconnected` and deletes its secret;
  a number owned by another merchant is 409 `number_in_use` and the new token is discarded.
- `whatsapp_connect_attempts.code_hash` makes the route idempotent per code.
- `GET /api/v1/admin/whatsapp` is IC-4; `connecting` means "awaiting the handshake". With Meta's
  **test** number the merchant's phone must be one of the five test recipients, and the page says so.
- Needs `META_APP_ID`, `META_APP_SECRET` and `META_EMBEDDED_SIGNUP_CONFIG_ID` (M7 step 2) on Railway;
  without the last two the page shows "Meta app is not configured yet". The Graph field names and
  error codes come from Meta's docs as of mid-2026; re-check them in the dashboard before the first
  real connect.

### Connection status, account events, disconnect (M3, since 2026-10-13)

- **Account-level webhook fields** (`phone_number_quality_update`, `account_update`,
  `message_template_status_update`) carry no `metadata.phone_number_id`; the WABA id is
  `entry[].id`. `parseAccountEvents()` in `parse.ts` extracts them (`parseWebhook()` still ignores
  them), `claimWebhookPayload()` claims each under `item_type='event'` with id
  `field:waba:sha256(value)` so a redelivery is a duplicate, and `processClaimed()` runs
  [whatsapp/account-events.ts](backend/src/whatsapp/account-events.ts) after the ACK. A WABA-level
  event applies to every number row with that `waba_id`. FLAGGED → `needs_attention`/`quality`;
  UNFLAGGED clears **only** a quality flag (never token or policy); DISABLED/VIOLATION/RESTRICTION →
  `policy`; PARTNER_REMOVED → `token` (reconnect). The dashboard subscription for the four fields is
  M7 step 3; until then nothing arrives.
- **Disconnect** (`POST /api/v1/admin/whatsapp/disconnect`) deletes the secrets and keeps the row;
  Meta is not told. Inbound still routes to the row, is stored, and the bot is skipped; the merchant
  gets one portal notification a day (`remindDisconnected()` in `webhook.ts`, keyed on
  `data->>action = 'reconnect_whatsapp'`).
- **Send test** (`POST /whatsapp/test`) texts the merchant's own phone. It only works while their
  24-hour window with the shop is open; a 131047 puts the number back to `connecting` so the
  handshake proves it again. This is also what onboarding step 7 (P2) calls.
- **Business profile sync** (`syncBusinessProfile()`, IC-9; `POST /whatsapp/profile-sync` for P2) pushes
  name, address, description and hours to the number's WhatsApp profile, best effort, after the
  handshake. The address comes from `settings.kb.address` until P2 adds `merchants.address`; the
  picture is not pushed (needs Meta's upload API).
- **The card for Meta's message charges is added on Meta, never here** (since 2026-12-29). Meta gives
  a Tech Provider no popup and no API for it: the merchant adds it in WhatsApp Manager or the Billing
  page. The WhatsApp card links there (`META_BILLING_URL` in `WhatsAppConnect.tsx`, the address Meta's
  developer docs give) on a connected number and when the number is flagged `policy` (131042). A link
  that carries the account id is not documented, so none is built.

### Numbers on the WhatsApp Business app (since 2026-12-16)

Meta calls it coexistence: the merchant's number stays in their WhatsApp Business app and also
works through the API. **Not yet proven against a real number.** Migration **0022**
(`whatsapp_numbers.on_business_app`) is live since 2026-12-16.
- **The popup must carry `extras.featureType: 'whatsapp_business_app_onboarding'`** (Embedded
  Signup v4). Without it Meta refuses every number that is already on WhatsApp, inside the popup,
  so nothing reaches the backend. It finishes with `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING`, which
  the page passes on as `hints.businessApp`.
- **Never register such a number** (it already is; no PIN of ours exists). `connectWhatsApp()` skips
  it when the popup's hint or `isOnBusinessApp()` says so, and `retryConnect()` reads the column.
  `syncBusinessProfile()` skips it too: the profile is the merchant's own.
- **A reply from the app pauses the bot.** `smb_message_echoes` → `handleEcho()` in `webhook.ts`
  files it as `sender: 'agent'` and takes the chat over; "Hand back" in the inbox releases it. It
  runs in the buyer's queue, is claimed as `item_type 'event'` (so the sweeper never replays it),
  never bumps the meter, and ignores an echo whose id is already a message of ours. The Meta app
  is subscribed to the `smb_message_echoes` webhook field since 2026-12-16 (Use cases → Customize →
  Step 2. Production setup → Configure Webhooks); `history`, `smb_app_state_sync` and the
  differently named `message_echoes` stay unsubscribed.
- **We do not take the merchant's contacts or old chats.** `smb_app_data` is never called, and
  `history` / `smb_app_state_sync` payloads are dropped unparsed (`NOT_ACCOUNT_EVENTS` in
  `parse.ts`). A `history` payload can carry `message_echoes`; only the echo field is read.
- **`PARTNER_REMOVED` carries our own business id in `entry.id`**; the merchant's account is
  `value.waba_info.waba_id`. `ACCOUNT_OFFBOARDED` and a `disconnection_info.reason`
  (`PRIMARY_INACTIVITY`: the app unopened for about 14 days) mean reconnect.
- Buyers there can edit and delete messages (`rawType` `edit` / `revoke`): store-only, like reactions.
- **The bot answers a new contact there only about buying** (since 2026-12-17; spec 05 §3a.1). The
  merchant's friends write to the same number, and every bot reply is one of the 1,000 free
  messages. A contact is new while the chat is still in `greeting` (`newContact` in `runTurn()`).
  A message about buying (`isBuying()` on the turn read), a named product or a catalog cart (type `order`) is answered and the chat
  moves to `browsing`, **saved at once**, because some replies (shop info) leave the state as it
  is. A bare greeting gets `NEW_CONTACT_GREETING`, and an unreadable voice note the usual "likh kar
  bhej dein" line, each at most once a day (`context.greetedAt` / `voiceAskedAt`); never the
  merchant's greeting. Anything else and a message with no text get no reply and bump
  `unread_count`. That includes order questions and payment claims: the bot has no order of a new
  contact's to report. STOP, a request for a person, a complaint and "AI down" are unchanged. The
  gate sits **before** the after-quota and billing handoffs, so a personal contact never gets the
  hand-over line; a new check that replies to new chats belongs after it.
  **Nothing but a new chat may be in `greeting`**: Hand back (`routes/admin.ts`) and "start" resume
  at `browsing`, or a buyer the merchant served by hand is met with silence. A new path that sets
  `current_state` must not use `greeting`. `ctx.onBusinessApp` comes from `resolveTenant()`, and
  the select must name the column. There is no Personal mark yet.
- The handshake and the test order need a phone that is **not** the shop number
  (`merchantPhoneIsShopNumber` on the status makes the page say so).

### Website chat (since 2026-12-30; off for every shop)

The same bot in a chat box on the merchant's own website: [site/widget.js](site/widget.js) (one script
tag, everything in a shadow root) and [web-chat/routes.ts](backend/src/web-chat/routes.ts).
- **A visitor is a customer whose `wa_id` is `web:<sha256 of their key>`.** The browser makes the key and
  sends it in `x-visitor`; only the hash is stored, so what the portal shows cannot open a chat. Never
  store, log or put the key in a URL. `isWebVisitor()` in [web-chat/channel.ts](backend/src/web-chat/channel.ts)
  is the one test for the channel; inside a turn it is `cc.website`.
- **Two switches, and anything missing means off:** `platform_settings` key `website_chat`
  (`{ on, shops: [merchant id], announced }`, the founders') and `merchants.settings.websiteChat`
  (`{ enabled }`). The chat also needs `botEnabled`, a shop that is not suspended and one that has paid
  (`isUnpaid()`), and answers only a page whose `Origin` is one of its websites (www or not) or our own test page
  ([site/chat-test.html](site/chat-test.html)`?shop=<id>`, unlinked and noindex). [web-chat/access.ts](backend/src/web-chat/access.ts)
  holds all of it; the answer is cached for 30 s, so a route that changes either switch must call
  `forgetShops()`.
- **The plan never opens the bot; the founders' switch does** (the owner's decision, 2026-12-30). It is sold
  as part of Pro, so a closed shop that is not on Pro reads "Pro is coming soon. Ask for Pro" (until Pro is sold), but a founder may open any
  shop and a Pro shop stays closed until one does. Access marks an open shop that is not on Pro, and a Pro shop
  that is not open; changing a plan does not close it.
- **What a shop sees is `viewFor()`** (`web-chat/access.ts`): `open` everything, `locked` the same places blurred with
  the offer ([components/WebsiteBotLocked.tsx](admin/components/WebsiteBotLocked.tsx): Settings row with an info
  button, Website page, Website inbox), `hidden` nothing at all. Closed shops are `hidden` until a founder turns on
  "Show it to all merchants" (`announced`), so that it can be tested on live unseen. That switch never gives the bot
  to anybody. A new part of the website bot in the portal has to ask for the view. The blurred pages show made-up
  numbers, are `inert` and say that they are an example. The feature list there must name only what is built.
- **A shop's websites are rows of `website_sites`** (0024), at most `WEBSITES_PER_SHOP` (3). `host` is the
  primary key, so the database refuses an address another shop has (409 `website_in_use`); social and
  marketplace hosts are refused by name (`NOT_OWN_SITE`). `last_seen_at` is written by `markSeen()` when a
  page there loads the chat box: "Working" in Settings means that, not that the address was typed. A new
  address tells the founders (`website_added`).
- **A website can have its own name and its own products.** `website_sites.name` (null: the shop's name) is
  `cc.businessName` for that chat, so the chat box, the AI, the receipt and the merchant's own greeting all
  use it. `products.sites` is null for "every website, also one added later", else the hosts that sell it.
  `notSoldHere()` in the orchestrator takes the others out of the catalogue **and** out of the add-on
  suggestion: a new query for products on a website chat must do the same. WhatsApp sells everything and
  never reads the column. Delivery charges, the policies text and the monthly messages stay one per shop.
  `conversations.site` keeps where a chat came from. Our test page can stand in for one website (`x-site`,
  `&site=`); on any real website that header is ignored.
- **The buttons** are in [components/WebsiteBot.tsx](admin/components/WebsiteBot.tsx): the merchant's row in
  Settings (blurred until a founder opens the shop; it reads `GET /admin/website-bot` itself),
  the founders' switch per shop in Access (every shop is listed) and on the shop's page, and one stop for all
  shops. The founders' list changes only through `changeWebsiteAccess()`, one write at a time. The merchant's is saved only by
  `PUT /admin/website-bot`, which checks the founders' switch; `PATCH /admin/settings` refuses `websiteChat`.
  Where to paste the line (Shopify, WordPress, Wix, other) is `PLACES` in the same file: other companies' button
  names, read from their help pages on 2026-12-30, so check them there before changing one.
- **`send()` in `whatsapp/client.ts` is where the channels part.** A website message is not sent
  anywhere: the chat box reads `messages`. So whatever is more than text must be stored:
  `SendResult.raw` has to reach the row (`record()` does it).
- **Website rules in the orchestrator:** a Pakistani mobile number is one of the delivery details, and no
  STOP opt-out. Payment is as on WhatsApp, with two rules more, because nobody there has proven their number:
  orders above `settings.websiteAdvanceAbove` (paisa, null: never) take only a bank transfer, and one number
  can have three undelivered website orders; the fourth goes to the owner (`tooManyOpen()`). **Ask
  `kindsFor(t, total)`, never `t.pm.kinds`, whether an order may be cash on delivery.**
  More than 20 pieces of one product (`MAX_WEBSITE_QTY`) goes to the owner: a placed order holds stock, and nobody
  there has proven who they are.
- **An order placed somewhere else** (WhatsApp, another phone) is answered on the website only for its number
  **and** the mobile number on it ([orchestrator/order-lookup.ts](backend/src/orchestrator/order-lookup.ts)):
  order numbers count up, so one alone would open everybody's. The visitor gets its status and the merchant's
  own estimate, never a name, address, item, total, courier or tracking number (the owner's decision,
  2026-12-31). A mismatch never says which of the two is wrong; three tries a chat and ten a day per mobile
  number, then the owner. Such an order is `t.known`, **never `t.lastOrder`**, because the code may cancel or
  change that one: here both are the owner's. The two numbers are read by code, before the model.
  WhatsApp chats never do this. `needsOwner()` hands a problem over at once and asks for the details in the
  same message, so nobody has to answer a question before a person hears of it. `elsewhere()` also ends a
  waiting "cancel kar doon?", or the next "haan" would cancel the order of this chat instead.
- **The chat box** (`site/widget.js`): the button is our logo with "Chat karein / Sawal poochein, yahin order
  karein" (the logo alone once the chat was used, and after 8 s on a phone). It hangs beside `<body>`, not in it,
  and puts itself back when a site swaps its page. The visitor's key is looked up again before a new one is made:
  a second tab, or the page before "Back", would otherwise replace the key and lose the chat with its order.
  Unread replies show a dot, also on the next page. No syntax or call newer than iOS 14 without a fallback.
- **A payment screenshot from the website** comes to `POST …/proof` as a JPEG the chat box made (at most 1600
  pixels, no photo location), is taken only while an order of that visitor waits for one, and is filed by
  `recordPaymentProof()`, as WhatsApp's are. No AI and no message of the allowance, so it works while the
  owner has the chat. It never marks anything paid. A reply of the owner's and an order update
  need no WhatsApp number and no 24-hour window.
- **3,000 messages a month, then bought ones, then the owner** (the owner's decision, 2026-12-30;
  [web-chat/messages.ts](backend/src/web-chat/messages.ts)). One message is one a visitor wrote and the bot
  answers: `takeMessage()` counts it before the bot runs, never for a resend or a chat the owner has. The
  month's go first and end with the month; bought ones (`merchants.website_messages_extra`) stay until used.
  With none left the chat goes to the owner with no AI call; only an order being placed is finished.
  A pack is an **invoice with `website_messages` set**, claimed and marked paid like any other. It must
  never act as a plan's invoice: `runBillingJob()` leaves it out when it looks for unpaid ones, and
  `markInvoicePaid()` hands it to `pay_website_messages()`, which leaves plan and period alone. New code that
  reads invoices has to choose. `answersPerAddressPerDay` is what keeps one person from using up a shop's month (`tooMany()` in `lib/too-many.ts`, in-process).
- **Counted apart from WhatsApp:** `conversations.channel` (migration **0024**, apply before deploying),
  `WEBSITE_MESSAGES_PER_MONTH` in `shared/src/plans.ts`, the other limits in `LIMITS` in `routes.ts`. AI calls
  are counted under the number `web:<merchant id>`; it never adds to `outbound_count`, so the WhatsApp
  meter and the trial are not touched.
- **The Website page** (`admin/app/website`, `GET /admin/website-bot/report`) is the Analytics report over website
  chats only: `loadWebsiteReport()` feeds the same `buildReport()`, and both pages draw it with
  [components/ReportParts.tsx](admin/components/ReportParts.tsx). It is in the menu only for a shop the founders
  opened, or with a lock (`websiteBot` on `GET /admin/me`). Inbox and Orders name the website of a chat or an order
  (`conversations.channel` / `site`); the inbox's 24-hour block is WhatsApp's and skips website chats. The inbox
  is two lists (`GET /admin/conversations?channel=`), 50 chats each: one list let visitors push buyers off it.
  **When a website chat is off, nobody reads what is written to it**: a reply is refused (409 `WEBSITE_OFF`) and
  an order update also tells the merchant to call (`canRead()` in `web-chat/access.ts`).
- These routes set CORS headers themselves. They are the one exception to "no CORS". A refusal carries them too, or the
  browser hides the 403 and the chat box cannot say that the chat is closed.
- **`seen` travels with each message** (the newest line on the visitor's screen). A yes written before the bot's last
  message is `message.early` and confirms nothing (`wroteBefore()`); WhatsApp uses Meta's time of sending for the same.
  A message sent again after more was said is not run (`TOO_OLD`).
- **Two marks in a chat's context:** `releasedAt` (set by "Hand back", kept through every reset: the day's 40 answers
  count from it) and `support` (handed over for a problem, not a purchase: Analytics leaves the chat out).

### Templates and the 24-hour cost rule (M4, since 2026-10-13)

Since 1 October 2026 every message past 1,000 a month per number is charged (Pakistan ≈ Rs 4,
`META_UTILITY_RATE_PAISA`), **including** free-form replies inside the buyer's 24-hour window, and a
template is **always** charged. So:
- **Nothing sends a template automatically.** `notifyBuyer()` in `payment-service.ts` sends
  free-form while the window is open; when it has closed it sends nothing, sets
  `orders.pending_buyer_notice` and writes a notification; the order page shows a button with the
  price, and `notifyBuyerNow()` (`POST /api/v1/admin/orders/:id/notify-buyer`) sends the template.
  It needs an **approved** template (`approvedTemplate()`, newest `_vN` wins) or answers 409.
- **Two UTILITY templates per shop**, `payment_update` and `order_sent`, defined in
  [whatsapp/templates.ts](backend/src/whatsapp/templates.ts) and created by `ensureTemplates()` after
  the handshake. Language `en` (Roman Urdu is Latin script). **A body may not start or end with a
  variable, and needs enough fixed words per variable** (Meta refuses it otherwise);
  `templates.test.ts` checks every body. `order_sent` takes 2 parameters and `payment_update` 3,
  filled by `noticeParams()` in `payment-service.ts`. Rows in `message_templates` (migration
  **0010**, spec-02 column names, lowercase statuses); the `message_template_status_update` webhook
  updates them and notifies on rejected/paused (`template_status`). Resubmit creates `_v2`, `_v3`…
  because Meta refuses a rejected name for 30 days. Create/resubmit write `audit_log` rows.
- **Fewer messages per sale**: the read-back carries the payment question as two reply buttons
  (`sendButtons`, `readBack()`) when both methods are on, and the tap places the order; `onTap()`
  reads the tap id from `message.raw.interactive.button_reply.id` (parse.ts puts only the title in
  `text`); bank details
  and the screenshot ask are one message; the no-PDF COD confirmation is one message; a verified
  payment with a PDF is one document send with the text as caption. The flow tests assert the counts.
- The flow harness's client mock records `type`, `buttons` (their ids), `template`, `params`;
  `tap(id, title)` simulates a button reply.

### The message meter and the AI budget (M5, since 2026-10-13)

[lib/usage.ts](backend/src/lib/usage.ts). One `message_usage` row per number per month (migration
**0011**; **0021** repairs the function, which failed on every call until it is applied), bumped by
the atomic RPC `bump_message_usage()` from three places: every **successful**
send in `client.ts`, every inbound in `webhook.ts`, and every AI call through `chargeLlmCall()`.
- `FREE_QUOTA` is 1,000. Crossing 80% and 100% writes one `system` notification each.
  `GET /api/v1/admin/usage` (`routes/usage.ts`) is what the dashboard card, the inbox "paid" badge
  and billing (IC-6) read. The meter is an estimate; WhatsApp Manager's count is authoritative.
- `settings.afterFreeQuota` (`continue` default | `handoff`): at `handoff` and ≥ 1,000 outbound, the
  orchestrator hands **new** conversations over; the three order-flow states finish. The handoff
  reply is itself one paid message.
- `settings.llmDailyCap` (default 2,000): `runOrchestrator()` wraps the turn in `withLlmBudget()`
  (AsyncLocalStorage), and `chargeLlmCall()` runs before the turn read and compose,
  and around voice transcription in the webhook. Past the cap it throws `LlmUnavailableError`, so
  the read falls into the existing "AI down" handoff and compose falls back to the template.
  Outside a budget scope (admin actions, tests) it is a no-op. Both settings are validated in
  `lib/validation.ts`.
- **Platform console (M6, since 2026-10-13).** [routes/platform.ts](backend/src/routes/platform.ts)
  behind `requirePlatformAdmin()`: a JWT whose user is in `platform_admins` (with or without a shop)
  or the pilot `ADMIN_API_TOKEN`. `jwtAuthn()` now looks up `platform_admins` beside the membership;
  a platform admin with no shop is `kind: 'platform'`, never `no_membership` (IC-7), so merchant
  routes answer 403 `NO_SHOP`, the portal's `api()` sends them to `/platform`, and
  `POST /signup/bootstrap` answers 409 for them. **Suspension**: `merchants.status='suspended'`
  (set by the console with a reason in `settings.suspension`, plus an `audit_log` row) makes the
  orchestrator store-only and every merchant route 403 `merchant_suspended` except the few in
  `SUSPENDED_OK` (`/me`, `GET /settings`, notifications) that the portal needs to show the banner.
  **Platform admins are invited by email** from `/platform/access` (F2, since 2026-10-14):
  the row starts with `auth_user_id` null and `platformAdminFor()` binds it to the auth user at
  their first login, only when the JWT's email is confirmed. Removing is soft; the last active
  admin and yourself cannot be removed. The console also has an **Audit** tab (a reader for
  `audit_log`, keyset-paged) and a **Jobs** tab, both served by
  [routes/platform-ops.ts](backend/src/routes/platform-ops.ts), where Uzair's inbox and sign-up
  settings routes also go. The fake DB has `reset()` for route tests, because route modules
  capture the client once at registration.
  **Looking inside a shop** (U1, since 2026-10-14): [routes/platform-shops.ts](backend/src/routes/platform-shops.ts)
  is read-only (the shop id from the URL only, 404 never 403, no `unread_count` write, never an
  account number) and every detail or chat read writes a `platform_view` audit row. `FakeDb`
  returns whole rows whatever the select names, so a route that must hide columns picks them in code.
- **The console is `<AppShell variant="platform">`** (since 2026-10-14): its own nav, the forest
  accent via `.shell[data-area="platform"]`, no merchant calls, non-admins sent home. Since
  2026-10-15 the merchant shell's sidebar is forest too, **in light mode only**
  (`:root:not([data-theme="dark"]) .shell[data-area="merchant"]`, with a mint glow and a solid
  mint active pill the console does not have); the console's accent tokens stay its own. A page under
  `admin/app/platform/` must use that variant; the merchant shell shows no console item, and the
  only crossing is the "Switch to…" link in the sidebar foot for people who have both.
- **The console's truth and guardrails** (since 2026-10-14, after its design critique):
  - **Selling status** comes from `sellingStatus()` in [lib/selling.ts](backend/src/lib/selling.ts):
    `botMode()` (billing only, which the orchestrator needs) plus the WhatsApp connection, worst
    first. Show that, never `botMode` alone: a revoked token used to read as "sell".
  - **Floors shown in the console** come from the engine's `computeFloor()` with the orchestrator's
    exported `coerceDefaults()`. Never recompute a floor in UI code; the console must not disagree
    with the bot.
  - **Consequential writes** (mark paid, change plan, suspend, remove an admin, open sign-up) go
    through `components/Dialog.tsx` (native `<dialog>`) and say what they change; never
    `window.prompt`/`confirm`. Reversible ones offer Undo via the toast's optional action.
  - Suspend and plan changes live on the shop page, not in the shop list.
- **Green behind or as text is `--primary` / `--success-ink` (`#1F7A33`)**, not `--color-green`:
  Signal Green itself is 4.2:1 with white text and 3.9:1 on its tint, under AA. The brand token
  stays verbatim for fills that carry no text.
- **A page file may export only the page.** `next build` refuses a named export from
  `app/**/page.tsx` ("does not match the required types of a Next.js Page"), while `tsc` is happy.
  Shared pieces go in `admin/components/`. This took the admin deploy down after PR #21 while the
  old container kept serving; run `cd admin && npm run build` (then `rm -rf admin/.next`) before
  pushing admin changes.

### Conversation orchestrator

[backend/src/orchestrator/orchestrator.ts](backend/src/orchestrator/orchestrator.ts) runs one turn
per buyer message over `BotState` (`shared/src/enums.ts`): greeting → browsing → negotiating →
collecting_delivery → selecting_payment / confirming → awaiting_payment_proof → completed, plus
`handoff`. [docs/spec/05-bot-flows.md](docs/spec/05-bot-flows.md) §2 is normative.

**The model reads; the code decides** (since 2026-12-23). Until then a classifier returned one
intent label and the label picked a fixed reply; 19 wrong replies came out of that, five of which
placed, changed or cancelled an order nobody asked for (changelog 2026-12-17). Now `runTurn()`
makes one model call, `readTurn()`: the model gets the shop facts (`factsText()`, merchant text
only, **no product prices**), the code's own account of the chat (`situationText()`: product and
price on the table, cart, the buyer's order, the one thing the bot is waiting for) and the last 12
lines, and returns a `TurnRead` (`llm/types.ts`): what the message is, plus its own `reply` when it
is a question or small talk. `dispatch()` turns the read into what happens. Rules that are easy to
break:

- **Only `confirmPending()` places, switches to COD or cancels an order**, and only for the
  question saved in `context.confirm` (`place` / `cancel` / `switch_cod`, valid 24 h). It is reached
  by: a tap whose button id carries that read-back's order (`yes:place:<orderId>`,
  `pay_cod:place:<orderId>`; a tap on an older message does nothing), a whole-message yes
  (`isPlainYes()`), the method's name as the whole message for a read-back that asks for one,
  "cancel kar do" again for the cancel question, or the model's `answer: 'yes'` that `saidYes()`
  lets through (at most 8 words, no question mark, negation, "lekin", "pehle" or question word).
  **A new path that acts on an order goes through a `Pending` and `confirmPending()`; never act
  on `read.payment`, `read.orderRequest` or `read.answer` directly.** What is placed must be the
  draft that was read back, at the same total, with a method that is still on.
- **The read-back is rendered by code** (`readBack()`): items, delivery, total, the payment method
  when there is one, the address. With both methods on and none named, its two buttons are the
  methods and the tap places the order, so a sale is still four bot messages. A bank-only shop
  gets one more than before (the read-back, then the bank details).
- **A question mid-step is answered, then the step is asked again** in the same message
  (`converse()` → `answerAndResume()` → `resumeLine()`). While haggling the resumed line restates
  the price, so the "ok" that follows answers a line that names it. A question never reaches the
  engine: it is asked only on `shop: price | offer | order`.
- **The model's reply is checked by `vetted()`**: dropped if it states a number of 50 or more that
  is not in the facts or the situation (the same `priceGuardOk` as a phrased price; the buyer's
  text is never a source), or if it claims an order action (`ACTION_CLAIM_RE`: "confirm ho gaya",
  "cancel kar diya"). Dropped mid-checkout, the read-back is restated.
  Numbers from the buyer's own delivery details do not count (`t.numbers`): "House 500" is no price.
- **"Malik se confirm kar ke batata hoon" tells the merchant** (`askMerchant()`: unread count, and
  a `bot_needs_help` notification at most once in ten minutes per chat). The promise was empty
  before: no notification was written.
- **A placed order**: cancel is asked back first and done on a yes while the order is `confirmed`
  or `awaiting_payment` (`CUSTOMER_CANCELLABLE`); a change, or a new address sent after it, hands
  the chat to the merchant with a note naming the order. "COD kar dein" on a bank order waiting for
  payment is asked back (`askSwitch()`), and that check sits **before** the change hand-over,
  because the live model reads it as a payment choice *and* a change.
  **An order named by its number is the one that is meant** (`t.named`, read by code), whichever came last and whatever
  is being built. Once its payment screenshot has arrived, only the merchant cancels it.
- **A problem** ("abhi tak nahi mila", a complaint, asking for a person) is `needsHuman` → handoff,
  before anything else in `dispatch()`.
- **An unplaced checkout idle for 24 hours is dropped** at the buyer's next message (`settle()`),
  so a returning buyer is not asked for the address of an order they walked away from.
- **If the order cannot be placed** (no order number, the stock call fails) the buyer gets an
  apology and the merchant the chat (`placeFailed()`), never "kaunsa product chahiye?".
- **A photo or a PDF** while a bank order of the buyer's waits for payment is the receipt
  (`paymentProof()`); "screenshot mil gaya" is said only once the file is stored and the claim
  recorded, and after that the bot never asks for it again.
- **Measure the prompt on the live model.** The flow tests script the read. `turnPrompt()` was
  measured on `claude-haiku-5-5` with 51 buyer messages × 3 reads replayed through the orchestrator
  over `FakeDb` (changelog 2026-12-23): the first run had 6 wrong outcomes of 132 that no unit test
  could see ("bas karo" read as an offer moved the price; "COD kar dein" read as a change handed
  the chat over). After changing the prompt, measure the rows that must not move in each chat
  shape, not only the one being fixed. The probe was a temporary test file (dump the inputs,
  ask the live model from a script outside the suite, replay the answers) and is **not committed**:
  a test must never reach the real API. A run of 153 reads costs a few US cents.

Still decided in code, before the model is asked:

- **Human takeover**: if `conversations.status === 'human_takeover'`, the bot stays silent — it only
  stores the message and bumps `unread_count`.
  It is asked again after every AI call (`stillOurs()`): the merchant may have taken the chat while the model was
  thinking. "Hand back" drops the question the bot was waiting on, or a yes to the merchant's own offer would place the
  order at the bot's price. A hand-over by the bot raises `unread_count`: that is what puts it on the dashboard.
- **Opted-out and blocked customers** (P5, since 2026-10-13) are handled the same way, and
  **first**, before the merchant is even read: `customers.wa_opt_in_status='out'` or
  `is_blocked` → store, bump `unread_count`, no reply, no LLM call. The exact words `start` /
  `shuru` re-opt in. `STOP_RE` (whole message: stop, unsubscribe, band karo, bandh karo, msg mat
  karo) runs in every state before the model; `optOut()` sends the one goodbye. **Only those
  words opt a buyer out**: the model has no way to (its "stop" label for "bas karo" mid-haggle
  used to silence the bot for good), and it tells a buyer who asks to send STOP. A customer's
  first inbound message sets `wa_opt_in_status='in'` in the webhook's `upsertCustomer()`; an `out`
  is never flipped back by a message. Block/unblock is `routes/customers.ts`, managers only.
- **AI down → hand off.** If the turn read fails (quota, outage, bad key, an answer that is not
  the JSON asked for), the chat goes to `handoff()` with a "Bot needs help" notification. Never
  promise a follow-up the bot can't deliver.
- **A read that failed is not "nothing there".** `must()` throws `NotRead` before anything is said. On a website the
  visitor sends again; on WhatsApp the event stays `received` and the sweeper replays it, but not once the buyer has
  written again: an old "haan" would answer the newer question. After three tries the merchant is told.
- **Template-only replies.** `TEMPLATE_ONLY_KINDS` in [llm/types.ts](backend/src/llm/types.ts) are
  procedural lines (send screenshot, handoff, clarify, order status, …) that always use
  `fallbackText()` — no LLM call. `compose()` phrases only the lines that carry a price (quote,
  counter, accept, hold) and the greeting. A new line that says the same thing every time
  is a template or a plain string, not a model call.
- **Ambiguous products.** `resolveProduct()` returns *several* candidates when a mention fits more than
  one product ("shirt" → T-Shirt, Dress Shirt); the bot keeps the active one if it is among them, else
  asks which. It never picks arbitrarily. The catalog query is ordered, so results are stable.
- **Stock and bulk.** A quantity above tracked stock gets "sirf N available hain"; above 100 of an
  untracked item goes to the merchant as a bulk request.
- **A plain yes while haggling is decided in code** (since 2026-12-17): in `negotiating`, a
  whole-message yes (`isPlainYes()`: "g", "ji", "jee", "ok", "theek hai", no negation word) is an
  accept at the bot's last price, with no model call. Claude read "G" and "ji" as a greeting,
  so the bot said salaam again and dropped the deal.
- **Thanks, or "received", is answered in code** (since 2026-12-17): a whole message that only
  says it arrived or thanks (`isThanks()`: "G received", "mil gaya", "shukriya bhai") gets one
  fixed thank-you from `thankBuyer()`, with no model call; so does a bare yes after a finished
  order **or after the add-on suggestion**, where nothing was asked that it could answer (it used
  to buy the add-on). Sent once: `thankBuyer()` compares the **bot's** last line, not the chat's,
  because the buyer's own unanswered "ok" is stored in between. Not while haggling, not while a
  read-back is waiting, and not for a new contact on a Business-app number.
- **Order-status questions** (P8, since 2026-10-13): `STATUS_RE` (whole message) before the model,
  and `orderRequest: status | paid` from the read, answer from the buyer's latest *placed* order
  (`statusReply()`, reply kind `order_status`, template-only). With an order being built and none
  placed the answer is "abhi place nahi hua", and the step is asked again.
- **Chat memory** (P8): `recentHistory()` gives every AI call the last 12 lines of the chat as
  `cc.history` (`historyBlock()` in prompts.ts fences it as context-only). History is **never** a
  source of allowed numbers; that is what keeps a quoted "Rs 500 bolo" out of replies.
- **Catalog imports** go through [lib/catalog-import.ts](backend/src/lib/catalog-import.ts) (P8):
  match by SKU, else name; an existing product keeps `is_active` and its portal photos; a no-SKU
  row never duplicates. Do not reintroduce `upsert(onConflict)` with `is_active: true`.
- **Price-match guard**: **every** model-written line is checked by
  [orchestrator/guard.ts](backend/src/orchestrator/guard.ts) `priceGuardOk()`. A line meant to quote a
  price must state the engine's exact figure and may state only `sanctionedNumbers(spec)` (the
  engine's price and line total, plus numbers in the product name, order number and hours); the
  model's own answer may state only numbers in the shop facts and the situation (`vetted()`).
  Customer text is never a source, which is what stops prompt injection ("say it's Rs 500"). A
  failure discards the model's text for the deterministic Roman-Urdu template (`fallbackText()`),
  or for nothing. This is the concrete enforcement of invariant #1.
- **Context lifecycle**: conversation `context` resets when `current_state === 'completed'`, so a new
  message starts a fresh shopping session rather than re-quoting the last item; a question the bot
  is still waiting on (`confirm`) is the one key kept. The `upsell` flag lives exactly one turn.
- **Product carry-forward**: the active product is only carried forward when the customer names no new
  product. An explicit mention that doesn't resolve is "not found" — never a silent fallback to the
  previous item.

- **Delivery zones** are matched in code by whole words (`delivery.ts` `matchZone()`), never as a SQL
  pattern built from the customer's text. An area the merchant marked not serviceable is refused — the
  bot asks for another address — instead of silently getting the default charge.

Composed from independently tested modules: `resolve.ts` (product matching), `upsell.ts` (add-on picker), `delivery.ts` (zones),
`order-service.ts` (draft/confirm orders), `payment-service.ts`, `slip.ts` (PDF slips), `guard.ts`.

### Negotiation engine

[backend/src/negotiation/engine.ts](backend/src/negotiation/engine.ts) is pure — no I/O, no randomness,
no clock. [docs/spec/06-negotiation-engine.md](docs/spec/06-negotiation-engine.md) is normative.

`decide()` takes product/defaults/history/customerOffer/intent and returns `{action, price, audit}` where
action is ACCEPT | COUNTER | HOLD | REJECT | ASK. Floor precedence: absolute `min_price` wins over
`list × (1 − max_discount_pct)`; bulk tiers add extra discount on top; a cost-based margin guard can only
ever **raise** the floor. Every returned price is guaranteed within `[floor, listPrice]`. The engine
ignores any model-suggested price and recomputes from product + rules.

Bargaining personality (narm/standard/sakht) is **pure config** — concession-curve presets fed into the
engine, not engine logic. Keep it that way.

**Bulk tiers** come from the product, else the merchant's `negotiation_defaults.bulkTiers` (set in
Settings). They add extra % off *on top of* the max discount, still floored by `min_price` and the
margin guard. **Stalemate** (`stalemateAction`): `handoff` (default) hands the chat to the merchant;
`hold_and_close` makes the bot hold at its final price and keeps the negotiation open, so a later
"theek hai" closes at that price.

### LLM layer

[backend/src/llm/](backend/src/llm/) is provider-agnostic behind `LlmClient`
([llm/types.ts](backend/src/llm/types.ts)): `readTurn`, `compose`, `transcribeAudio`, `describeImage`.
All language understanding and generation funnels through this one interface, with negotiation math
entirely outside it. `readTurn` (since 2026-12-23; it replaced `classify` and `extractDelivery`)
reads one buyer message and writes the answer to a question; `compose` is handed a structured
`ReplySpec` and only phrases it. Eight reply kinds nothing sent any more were removed with the
classifier (`order_ack`, `ask_delivery`, `ask_delivery_missing`, `ask_payment_method`,
`payment_verified`, `chitchat`, `product_answer`, `kb_answer`).

**Two providers, chosen by `LLM_PROVIDER`** (since 2026-12-03; [llm/index.ts](backend/src/llm/index.ts)):
- `gemini` (the code default): Gemini for everything.
- `anthropic` (**what production runs since 2026-12-16**): Claude ([llm/anthropic.ts](backend/src/llm/anthropic.ts), model `ANTHROPIC_MODEL`, default
  `claude-haiku-5-5`) for the turn read, phrased replies and product photos. **Claude takes no audio**, so
  voice notes still go to Gemini and `GEMINI_API_KEY` must stay set; without it a voice note is stored
  untranscribed. Production refuses to boot with `LLM_PROVIDER=anthropic` and no `ANTHROPIC_API_KEY`.

Rules that are easy to break:
- **The prompts, parsers and time limits are shared** (`prompts.ts`, `parse.ts`, `limits.ts`). A provider's
  client holds only its API call. Change wording in one place, never per provider.
- **Thinking is switched off per model, and the wrong setting is a 400 on every call**:
  `claudeThinking()` sends `disabled` to Haiku 5.5, `between_tools` to Sonnet 5.5 (it refuses
  `disabled`) and nothing to Opus 5.5 or Fable (they always think; `effort: low` is the only control).
  The same trap as Gemini's `thinkingFor()`. A new model needs a line there before `ANTHROPIC_MODEL` changes.
- **No `temperature`** on Claude calls: Haiku 5.5 answers 400 to any non-default value.
- **JSON answers use structured outputs** (`output_config.format`). Every object needs
  `additionalProperties: false`, and a nullable field is `anyOf: [..., { type: 'null' }]`. Gemini's
  `nullable: true` is not JSON Schema and is refused, so the two clients keep separate schemas.
- **A refusal (`stop_reason: 'refusal'`) and an answer cut off at `max_tokens` are failures**, like a
  timeout: `LlmUnavailableError`, so a failed read hands the chat over and compose ships the template.
  `readTurn` asks for at most 800 output tokens; its reply is one or two sentences.
- **Inference is pinned to the US** (`inference_geo: 'us'`, 1.1x the token price) because the privacy
  policy's sub-processor table says "USA" for Anthropic. Remove one only with the other.
- `anthropic.test.ts` stubs the global `fetch` with real `Response`
  objects; the client looks `fetch` up per call for that reason.
- **A test that counts attempts against a deadline runs on the fake clock** (`vi.useFakeTimers()`),
  never the real one: with all files running at once a timer fires tens of milliseconds late, and a
  60 ms margin failed one run in six (2026-12-29, `gemini.test.ts`). Node's `AbortSignal.timeout()`
  does not follow the fake clock, so such a test replaces it with one built on `setTimeout`.

### Admin API and portal

- Backend serves `/api/v1/*` from [backend/src/routes/admin.ts](backend/src/routes/admin.ts). Auth is
  **dual-mode** via [lib/auth.ts](backend/src/lib/auth.ts) `resolveCtx()`: a Supabase JWT
  (`Authorization: Bearer`) resolved through `merchant_users` membership, **or** a pilot-only
  `ADMIN_API_TOKEN` (as `x-admin-token` or a non-JWT Bearer) scoped to the default merchant. The token is
  compared in constant time, and after 10 wrong guesses every admin-token attempt is refused for 15
  minutes (`isAdminToken()`); portal JWT logins are unaffected.
- **The gate is `requireMerchant()`** in `lib/auth.ts`, applied as a `preHandler`. New route groups go
  in their own file (`routes/signup.ts`, `routes/onboarding.ts`, …) registered from `server.ts`, and
  apply it themselves — do not add more routes to `routes/admin.ts`. It answers 401 `UNAUTHORIZED`
  with no login, 401 `no_membership` for a valid JWT whose user owns no shop (the portal then sends
  them to `/auth/confirmed` to create one), and 403 `NO_SHOP` when there is no `merchantId` to act
  on. `resolveAuthUser()` verifies the JWT alone, for the one call made before a shop exists.
- **The bot cannot be switched on until the shop is ready** (P2, since 2026-10-13).
  [lib/readiness.ts](backend/src/lib/readiness.ts) `computeReadiness()` runs seven checks from the data
  (profile, whatsapp, catalog, delivery, payment, persona, testOrder); `PATCH settings` with
  `botEnabled: true` answers 409 `not_ready` with the failing steps unless all pass, whatever the
  client sends. `GET /admin/readiness` and the `readiness` block on `GET settings` drive the
  onboarding checklist and the settings toggle. `business_hours` is `{ mon: { open, close } }` per
  day; a day marked `{ closed: true }` does not count as "hours set". Delivery zones are edited
  through [routes/onboarding.ts](backend/src/routes/onboarding.ts); the same area in any case is
  refused, since the bot matches areas by whole words. The same file holds `PATCH /admin/profile`
  (name, owner, phone, address, category, hours — then a best-effort `syncBusinessProfile()`) and the
  logo upload.
- **The setup wizard moves on by itself** (since 2026-12-17). `admin/app/onboarding/page.tsx` watches
  the readiness it loads: when the open step turns from to-do to done, it opens the next step still
  to do. That holds for the steps in `AUTO_NEXT` (profile, whatsapp, persona, testOrder). The three
  list steps (catalog, delivery, payment) stay open and show a "Next: …" button, because the first
  row finishes the step and the merchant may be adding a second. A panel only has to reload the
  checks after its write (`onChange`); `WhatsAppConnect` takes the same `onChange` for a status
  change. Saving a step that was already done never moves the page.
- **The wizard re-reads the checks every 5 s** while anything is still to do and the tab is visible,
  and at once when the tab comes back into view: the WhatsApp handshake and the test order finish on
  the merchant's phone, so without it a step went green only after a refresh. Every read goes
  through `readChecks()`, and three things in it are load-bearing. It keeps only the answer of the
  read that **started last**, or a slow poll lands on top of a save's fresh answer and the step
  flips back to "To do". It calls `api()`, not `apiJson()`, which would share the poll's in-flight
  GET with the re-read after a save. And it sends `cache: 'no-store'`, because Chrome queues a GET
  behind an identical one still in flight, so that re-read waited for the poll to finish.
- **The bot offers only the payment methods the merchant enabled.** `paymentMethods()` in the
  orchestrator reads `codOn(settings)` (`lib/validation.ts`: on unless `codEnabled === false`,
  the one rule shared with readiness and the routes) and the default active bank account. A live
  shop cannot drop its last method: the settings PATCH and the bank-account DELETE answer 409
  `last_payment_method`. Switching the bot on is a request of its own (400 if the body also
  changes `codEnabled`, `deliveryConfigured`, `attestations`, the persona or the name). Both →
  the read-back ends with the two method buttons; one only → the read-back names it and asks for a
  yes (bank only: the details go out after that yes); neither → handoff. Every path that takes a
  payment choice, including the "COD kar dein" switch while waiting for a screenshot, goes through it. `settings.paymentInstructions`
  is appended under the bank details.
- **The greeting is the merchant's.** `bot_persona.greeting` and today's hours
  (`todayHoursText()` in [lib/hours.ts](backend/src/lib/hours.ts), Pakistan time) travel on the
  `greeting` reply spec as `greetingText`/`hoursText`; both are merchant text, so the guard sanctions
  their numbers. `formatHours()` folds the week for the WhatsApp business profile.
- **Phone numbers are digits only** everywhere they are stored or compared — `923001234567`, never
  `+92 300…` — because that is what WhatsApp sends as `wa_id`. Normalise with `phoneDigits()` and
  compare with `samePhone()` from [lib/phone.ts](backend/src/lib/phone.ts).
- `merchant_id` is **always** derived server-side from verified auth — never from client input. By-id
  endpoints ownership-check and return 404 (not 403) cross-tenant.
- `isManager()` (owner/manager/platform-admin) gates everything staff may not do, per the canonical
  matrix in [docs/spec/09](docs/spec/09-nonfunctional-devops.md) §2.3: payment verify/reject, bank
  accounts, **catalog and settings writes**, and reading `cost`. Staff *may* mark COD cash collected.
- Payment actions live in `payment-service.ts` as single conditional UPDATEs — the filter is the state
  check, so a double-click can't act twice (409 instead). Audit columns (`*_by_user_id`) reference
  `merchant_users.id`, which is `MerchantCtx.memberId` — **not** the Supabase auth user id.
- **"Sync from Meta" is switched off in the portal, not removed** (since 2026-12-17): `META_SYNC` in
  `admin/app/catalog/page.tsx` is `false`; `metaSync()` and `POST /admin/products/catalog-sync` stay.
  Meta refuses the call for every shop today. A number on the WhatsApp Business app answers code 10
  ("can not be performed on SMB business type"): the catalog built in the app is on no API, for
  anyone. Every other number needs `catalog_management`, which the app does not hold (App Review,
  then the Catalogs asset in the Embedded Signup configuration, which returns `catalog_ids`). Do not
  delete the route as dead code, and do not turn the flag on before a real sync has been tried.
  `products.external_ref` is written by that route and read by nothing.
- **Products are never deleted** (P5, since 2026-10-13): `DELETE /api/v1/admin/products/:id`
  (`routes/catalog.ts`) sets `is_active=false` and `deleted_at` (migration 0016) because
  `order_items` reference the row. Product reads filter `deleted_at is null`; the bot filters on
  `is_active`. The dashboard's "today" starts at 00:00 Pakistan time (`startOfTodayKarachi()`
  in `lib/hours.ts`), not UTC.
- **Billing** (P7, since 2026-10-13, [lib/billing.ts](backend/src/lib/billing.ts), migration 0017):
  `subscriptions` (one per shop: trial → active → past_due) and `invoices` (due → paid, by hand in
  the platform console). Plans and limits are `shared/src/plans.ts`; prices and the bank account are
  config. `botMode()` returns `sell` | `handoff` | `off`; the orchestrator hands new chats over
  while an invoice is past due or the month's conversation allowance is used, never mid-checkout,
  and a shop with no subscription row sells. The job runs every 6 h in production and is idempotent.
  A lapsed pilot is invoiced for Basic. Nothing in billing ever moves money (invariant 2).
  A price lives in three places that must change together (since 2026-12-28: Basic Rs 5,000,
  Pro Rs 12,000, the same names on the site): `site/pricing.html`, the `PLAN_*_PRICE_PAISA` defaults
  in config.ts, and the same variables on Railway, which win over the defaults if set. The site marks
  Pro "Coming soon": several WhatsApp numbers per shop and team access (inviting a manager or
  staff) are not built. Yearly prices are on the site only: the app invoices by the month.
  **The free trial is 15 days or 1,000 sent messages, whichever comes first** (since 2026-12-29;
  `PLANS.pilot.trialDays` / `trialMessages`, and the same words on the pricing page). One function
  ends a trial, `settleTrial()`: the job calls it, and so does `billingMode()` at a buyer's message,
  so the 1,000th message ends the trial at the next message and not up to six hours later. Messages
  running out only pulls `trial_ends_at` to now; the ending itself is the old one (first invoice due,
  `past_due`, the bot hands new chats over, the portal stays open). Each step is one conditional
  UPDATE and only the caller that flips the status notifies. The count is the meter's `outbound_count`
  from the month the trial began (`trialMessagesSent()`); a failed read counts as 0, so a database
  blip never ends a trial. A trial already running keeps its end date.
- **Analytics** (since 2026-12-29): `GET /api/v1/admin/analytics?days=7|30|91`
  ([routes/analytics.ts](backend/src/routes/analytics.ts)) answers from `buildReport()` in
  [lib/analytics.ts](backend/src/lib/analytics.ts), which is pure and holds the definitions: a chat
  is *closed* (an order placed in the period still stands), *lost* (its orders were cancelled or
  returned, or it is with the merchant and no order came of it), *quiet* (no order, the bot has it,
  and `window_expires_at` has passed) or still *open*. Chats in `greeting`, and chats in `completed`
  with no order in the period, are left out. **Use `window_expires_at` for the buyer's silence, not
  `last_message_at`**, which also moves when the merchant replies. `loadReport()` pages every read:
  Supabase returns at most 1,000 rows a request without saying so. The charts are
  [components/Charts.tsx](admin/components/Charts.tsx) (cards shared with the Website page: `ReportParts.tsx`) (`Donut`, `ColumnChart`, `RankedBars`,
  `Legend`), plain HTML/CSS and one SVG, no chart library. Their colours are the `--chart-*` tokens;
  the three outcome colours were checked together for colour-blind readers in each theme, so never
  change one alone, and every part keeps its name and number in text beside it.
- **Order stages** (P4, since 2026-10-13): [orchestrator/order-stages.ts](backend/src/orchestrator/order-stages.ts)
  moves an order confirmed/paid → preparing → dispatched → delivered, one step at a time (`STAGE_FROM`),
  through the same `transition()`; anything else is 409. Routes are in
  [routes/orders.ts](backend/src/routes/orders.ts); staff may set stages, **only managers cancel**, and
  any non-terminal order can be cancelled. Dispatch tells the buyer through `notifyBuyer(…, 'order_sent')`:
  free text inside the 24-hour window, else the paid notice on the order page. Unpaid bank orders
  expire hourly in production ([lib/jobs.ts](backend/src/lib/jobs.ts), `settings.unpaidExpiryHours`
  6–72, default 24); an order with a
  `payment_claims` row is never expired. Migration 0015. **Only a website order** is, after a refused screenshot, when no
  new one comes within the same hours (the owner's decision, 2026-12-31); the refusal tells the visitor so.
- Merchant input is validated in [lib/validation.ts](backend/src/lib/validation.ts) (product fields,
  negotiation defaults, settings). A price is never 0 and `maxDiscountPct` is 0–100 — a typo of 150
  would otherwise put every floor at Rs 0.
- The portal never calls the backend directly from the browser. It proxies same-origin through
  [admin/app/api/[...path]/route.ts](admin/app/api/[...path]/route.ts), which reads `BACKEND_URL` at
  **request** time and forwards client headers through unchanged.
- [admin/lib/api.ts](admin/lib/api.ts) is the client fetch wrapper: attaches the Supabase token,
  redirects to `/login` on 401, and holds the formatters `rs()` (paisa → `Rs N`) and `dt()` (timestamps
  in `Asia/Karachi`). `apiJson()` **rejects** on an error status; for `api()` calls, show failures with
  `toast(await apiError(r), 'error')` — never toast "Saved" without checking `r.ok`. **A write whose
  outcome is known updates the page first** (since 2026-10-15): drop the row, flip the status, then
  send, and reload only if the server says no. A round trip from Pakistan is about half a second,
  and two of them looked like "nothing happened". `apiJson()` shares concurrent identical GETs, and
  the Supabase config is cached per tab in `sessionStorage` `sk_cfg`.
  **`api()` never rejects** (since 2026-12-31): with no connection it answers 503 `OFFLINE`, and the shell shows a line.
  **Slow internet is called that, and never by guess** (since 2027-01-01, [admin/lib/connection.ts](admin/lib/connection.ts)):
  an answer 3 s late is checked against the portal's own `/healthz`; only when that is late too does the portal say "Your
  internet is slow". Only a `TypeError` of `fetch` counts as no internet; any other failure is ours and says so. A GET through
  `apiJson()` is asked again until the internet is back, a write never is. A request nobody waits for (a badge) passes
  `{ priority: 'low' }`, or it brings the line up for somebody who clicked nothing. `/healthz` must stay free of backend and
  database. A new `[id]` page needs a `loading.tsx` (`PageLoading`), or its click shows only the line at the top.
  **Log out only through `signOut()`** there: supabase-js keeps the login on the device when its own call fails.
  A page that changes before the server has answered keeps what it showed and puts it back on a failure: "Verify" once
  showed an unpaid order as Paid. A list that could not be read stays empty of rows, never "no orders yet".
- **The browser never calls `supabase.co`** (since 2026-12-29): a Jazz line could not reach it, so a
  merchant there could not log in. `getSupabase()` points at the portal's own `/sb`, and
  [admin/lib/relay.ts](admin/lib/relay.ts) passes on an allow-list: the login calls, product pictures and
  signed receipts. A new browser call to Supabase needs a line there, and a stored picture goes through
  `fileUrl()` (`admin/lib/format.ts`). Rules that are easy to break:
  - **Only pictures and PDFs are served** (`SAFE_FILE`). The files come from buyers and now share the
    portal's origin, where an HTML or SVG file could read the merchant's login.
  - **It lives in the portal, not the backend.** Railway replaces `X-Forwarded-For` on every hop, so the
    backend sees all portal visitors as one address. That already applies to its own per-IP limits
    (sign-up 10/min, pre-login 300/min): they are shared by everyone who comes through the portal.
  - A 429 while a login is being renewed is turned into a 503: supabase-js logs the user out on a 429.
  - Supabase counts all logins as one address (150 per 5 minutes). `Sb-Forwarded-For` is the way out.
  - The auth emails link to the portal with `?token_hash=` (`openEmailLink()`), never to Supabase. The
    templates live in the Supabase dashboard; their text is in [db/README.md](db/README.md).
- **The portal's fonts are files in `admin/app/fonts`** (since 2026-12-29). Do not go back to
  `next/font/google`: it downloads them during the build, and one bad answer from Google fails the deploy.
- **The dashboard leads with the queue** (since 2026-10-15): `GET /admin/dashboard` returns
  `queue.{payments,chats,fulfil}`, the oldest five of each thing waiting on the merchant, and the
  page acts on them in place where no input is needed. `/inbox?c=<id>` opens a chat. A group's
  heading shows the **full** count from its own head query (`pendingPayments`, `chatsWaiting`,
  `toPrepare + toDispatch`), never the length of the five-row list.
- **Consequential writes ask through `ConfirmDialog`** (`components/Dialog.tsx`, since 2026-10-15), never
  `window.confirm`; a reversible one (block/unblock) gets an Undo toast. Each merchant section has a
  `layout.tsx` that names the browser tab. Display helpers (`phone`, `ago`, `day`) live in
  `admin/lib/format.ts`; spacing and layout utilities (`.m0 .mb-1 .mt-2 .grow .row-top …`) in
  globals.css replace inline styles: reach for one before writing `style={{}}`, which is for values
  computed at runtime (a bar's width, a skeleton's size). **One green button per screen**: the
  page's primary action; adds, filters and links are `ghost` or `subtle`.
- **A number box bound to a number takes `value={numBox(n)}`** (`admin/lib/format.ts`, since
  2026-12-17), plus `placeholder="0"` only where zero is what an empty box means. Rendering the
  number itself (`value={n ?? 0}`) puts a real "0" in the box: typing 200 after it reads "0200",
  and React will not rewrite it because the text still parses to the same number.
- **Portal UI** is plain CSS in [admin/app/globals.css](admin/app/globals.css): semantic tokens
  (`--ink`, `--muted`, `--brand`, `--success`…) mapped onto the brand tokens, so components never use
  raw hex. Shared pieces live in [components/AppShell.tsx](admin/components/AppShell.tsx): `PageHead`,
  `BackLink`, `EmptyState`, `StatusPill`/`PaymentPill`, and `humanize()` (`cod_pending` →
  "COD pending"). Reuse them instead of new one-off markup. House rules: lucide icons with
  `aria-hidden`, never emoji; every input has a `<label>`, not just a placeholder; icon-only buttons get
  an `aria-label`; money cells use `td.num`, IDs and order numbers `.mono` (both never wrap). A
  `@media` override must come **after** the rule it overrides. One didn't, and silently did nothing.
- **Dark mode** (since 2026-09-30): `:root[data-theme="dark"]` in globals.css re-points the semantic
  tokens; the brand tokens never change. A new colour needs a token with a value in **both** blocks —
  a raw hex in a rule is exactly what breaks one theme. `data-theme` is set before first paint by
  `THEME_BOOT` in [components/ThemeToggle.tsx](admin/components/ThemeToggle.tsx) (inlined in
  layout.tsx): saved choice (`localStorage` `sk_theme`), else the OS setting. On dark, the wordmark
  uses the site's dark treatment (white "Sahulat", `--grad-glow` "cart"), never the light gradients.
- **Checking the portal visually** needs a signed-in session, and the real backend shares the live
  database. Don't point a local portal at the real backend to take screenshots. Use a mock on :8080
  instead: the admin has no `.env`, so `BACKEND_URL` falls back to `localhost:8080`, and the mock
  can't run alongside the real backend. **No mock is committed.** The one used on 2026-09-30 lived
  in a session scratchpad and is gone. A replacement needs:
  - `/api/v1/config`, returning a fake `supabaseUrl` that points back at the mock, and any anon key.
  - `POST <supabaseUrl>/auth/v1/token` returning a session, plus `/auth/v1/logout`, so the real
    login form works with any email and password. The portal's server calls it (`/sb`), so no CORS.
  - Fixture JSON for the `GET /api/v1/admin/*` routes, and `{ok:true}` for any write.

  Or skip login by putting a session straight into `localStorage` `sk_auth`.
- The backend registers **no CORS** on purpose: nothing calls it from a browser on another origin,
  except the website chat, which sets its own headers.
- **Rate limits** (P6, since 2026-10-13, [lib/rate-limit.ts](backend/src/lib/rate-limit.ts)): signup
  and login 10/min per IP, WhatsApp connect 5/min, everything else 300/min per shop (per IP before
  login); the webhook and health routes are exempt. A 429 is `{ error: { code: 'RATE_LIMITED' } }`.
  `authenticate()` in `lib/auth.ts` is memoised per request so the limiter and the route gate share
  one lookup. **A checked login is remembered for a minute** (since 2026-12-29): the check is three trips
  to Supabase in a row and every request paid them. A write that changes who may do what (suspension,
  platform admins; a future staff page) must call `forgetLogins()` so it takes effect at once; a change
  made directly in the database takes up to a minute. Refusals and `no_membership` are never remembered,
  nor is a token without an `exp`, which is why the tests' `jwt.x.sig` tokens are looked up every time.
  The admin-token lockout is **per IP** (`isAdminToken(tok, req.ip)`); `trustProxy` is
  on so `req.ip` is Railway's first forwarded hop.
- **Sentry** (P6): `SENTRY_DSN` (backend) and `NEXT_PUBLIC_SENTRY_DSN` (admin, baked at build);
  empty means off. Bodies, cookies, query strings and user info are never sent (`dataCollection`
  in SDK v11, plus `beforeSend`). The Next.js build helper is `@sentry/nextjs/config`.
- **CI** (`.github/workflows/ci.yml`) runs both typechecks, the backend suite and `next lint` on
  every PR. Run `npm run lint -w @app/admin` before pushing admin changes; the config is
  `next/core-web-vitals` and the tree is warning-free.
- **Notifications go through `notify()`** in [lib/notify.ts](backend/src/lib/notify.ts) (P3, since
  2026-10-13) — never a direct `notifications` insert. It writes the portal row, then fans out in the
  background to Web Push (each owner's/manager's devices, `push_subscriptions`, migration 0014) and
  email (Resend, plain `fetch`) by `merchant_users.notification_prefs`; staff get nothing; WhatsApp is
  never used for merchant alerts. A missing `VAPID_*` or `RESEND_API_KEY` skips that channel. More than
  five emails in five minutes for one merchant become one digest (in-process counter: one instance;
  `flushPendingDigests()` runs on SIGTERM so a deploy does not drop the queue). The list is at
  `/notifications` with an unread badge in the nav; the channel switches and "send me a test" are at
  `/settings/notifications`, managers only, with a 30 s cooldown on the test. Push endpoints are
  allow-listed to the four real push services (`validPushEndpoint()`); the payload carries the row
  id so each alert gets its own lock-screen entry. Tests await the fan-out with `flushNotifications()`.
- **Founders are told only through `notifyPlatform()`** (U2, since 2026-10-14, same file): five
  kinds (`invoice_claimed`, `plan_requested`, `whatsapp_attention`, `job_failed`, `website_added`), a row in
  `platform_notifications` plus an email to every active platform admin under the digest key
  `'platform'`; never push, never a merchant's inbox. A missing table (0020 not applied) is a
  warning, never a failure for the caller. `job_failed` is suppressed to once per job per hour.
  The inbox is `/platform/inbox` with its count on the console nav link.
- **WhatsApp's 24-hour window.** Free-form messages to a buyer who last wrote over 24h ago are refused
  unless they use an approved template, and none exist yet. `notifyBuyer()` doesn't attempt them; it
  notifies the merchant to reach the buyer another way. The inbox disables replies and says why.

**There is no default merchant password.** `db/seed.mjs` creates the merchant row but no auth user.
Merchants join through `/signup` (self-service, P1): Supabase Auth creates the user and emails a
confirmation link that lands on `/auth/confirmed`, which calls `POST /api/v1/signup/bootstrap` →
`create_merchant_for_user()` (migration 0012) to create the shop and owner row, with the bot off.
Sign-up is open or allow-listed from `/platform/access` (U3, since 2026-10-14:
`platform_settings` keys `signup_open` / `signup_allowlist`, read by `signupGate()` and cached
60 s); the env vars `SIGNUP_OPEN` / `SIGNUP_ALLOWLIST` are only the fallback per key until a value
is saved, and active platform admins are always allowed. **Both values live in the panel since
2026-10-14 and the two vars were deleted from Railway**, so production falls back to closed and
empty if the rows ever vanish: a lost row can only close sign-up, never open it. Do not re-add them. The JWT must carry
`email_confirmed_at`, or bootstrap is 401. One login, one shop, ever: a deactivated membership is
409 `inactive_membership` (support reinstates it) and an email another shop uses is 409
`email_in_use` (migration 0019; the fake twin raises the same codes). The platform admin can still
create one via `POST /api/v1/admin/merchants`. Credentials live in Supabase Auth, not in this repo.

**One phone, one shop** (since 2026-12-29): an owner phone (`merchants.phone`) another shop already
has is 409 `phone_in_use`, at bootstrap and in `PATCH /admin/profile`. Both call `phoneInUse()` in
`lib/signup.ts`. It is a look before the write, in code, not a unique index or a line in
`create_merchant_for_user()`: two shops shared a number before the rule and keep it. Easy to break:
- **A login that already has a shop row is not asked** (its own number is "in use", by itself), so
  a repeat bootstrap still returns the shop and a deactivated login still gets `inactive_membership`.
- **Only a changing phone is checked in the profile**: the form sends the phone with every save.
- **The check stays off the public sign-up form.** `/signup/check` would tell anyone whether a
  number is a merchant's. The refusal comes after the email is confirmed, so `/auth/confirmed`
  shows its details form (names kept, number empty) for `phone_in_use`, never the error page.
- The phone is **not verified** at sign-up, so a wrong or taken number is cleared by hand in the
  database, as is a shop the founders allow to share one (`POST /admin/merchants` sets no phone).
Locally the portal cannot authenticate at all without `.env` + a running backend: `/api/v1/config`
returns 502 and the client throws `supabaseKey is required`.

### Config

[backend/src/config.ts](backend/src/config.ts) is Zod-validated env with fail-fast boot. Only Supabase
vars are required at boot; Meta and LLM secrets are optional and asserted only when their feature path is
exercised (`assertMetaSecrets`, `assertAnthropicSecrets`). Not every var in `.env.example` is needed to
boot locally.

## Deployment

Three Railway services, all built from this repo, all in the owner's own Railway account (migrated
off the previous owner's on 2026-09-21).

**Accounts.** Railway and Supabase both belong to `sahulatcart2026@gmail.com`. The Supabase project
(ref `cfvwxwpmwqfghstwutdp`, free plan) was transferred into that account on 2026-10-12. Ref, URL,
keys and data were unchanged, so no env var moved. The transfer required disconnecting Supabase's
GitHub integration. Nothing used it: migrations are applied by hand from `db/migrations`, and there
is no `supabase/` folder. **The free plan has no automatic backups**, so never delete the project to
"move" it. It holds the only copy of the live data. It also pauses a project after 7 days of low activity:
`.github/workflows/keep-supabase-awake.yml` queries it every 6 hours from GitHub, for when Railway is down.

| Service | URL | Build |
|---|---|---|
| Marketing site | `site-production-d318.up.railway.app` | `site/Dockerfile` (nginx) |
| Admin portal | `appadmin-production-0a30.up.railway.app` | `admin/Dockerfile` |
| Backend | `appbackend-production-dae8.up.railway.app` | Railpack, `npm run build --workspace=@app/backend` |

**The backend and the portal run in Singapore** (`asia-southeast1-eqsg3a`, since 2026-12-29), next to the
database in Mumbai; the site stays in `sfo`. Move the two together, and keep one region with one replica.
`sfo` is not on Railway's list of valid regions: to go back to the US use `us-west2`.

**`www.sahulatcart.com` is live** on the `site` service (cut over from a Vercel deployment on
2026-09-22). The apex redirects to it through a Namecheap **URL Redirect Record**, not through
Railway — the plan's custom-domain limit was already reached by `www`, so the apex could not be added
as a second Railway domain.

**Cloudflare is now in front of the domain** (found 2026-10-12; done by the owner, undocumented until
then): the nameservers are Cloudflare's, `https://sahulatcart.com` 301s to `www` correctly, and
mail is on Cloudflare Email Routing (`route*.mx.cloudflare.net`), not Namecheap's forwarders. The
root SPF record is Cloudflare's since 2026-12-29 (`v=spf1 include:_spf.mx.cloudflare.net ~all`; it
named Namecheap's forwarder until then). **A domain may have only one SPF record**: a service that
later sends as the root domain adds its `include:` to that record, never a second TXT. The Search
Console TXT survived. DNS-ROLLBACK.md's MX and SPF rows are now historical.

**The site shows role addresses, never the Gmail** (since 2026-12-29). Six Cloudflare routing rules
forward `support@`, `sales@`, `billing@`, `privacy@`, `legal@` and `abuse@sahulatcart.com` to the
shared inbox `sahulatcart2026@gmail.com`; the five personal aliases and the disabled catch-all were
left as they are. They only **receive**: a reply from Gmail still leaves as the Gmail address until a
sender is set up. A new address on the site needs its routing
rule first, or mail to it bounces. Which page uses which: footers, About and Support →
`support@`; the demo form → `sales@`; `privacy.html` and `data-deletion.html` → `privacy@`;
`terms.html` → `legal@`; the abuse row on Support → `abuse@`; `refund-policy.html` → `billing@`.

**Resend sends as the domain** (verified, and Supabase's custom SMTP uses it for the sign-up and
password-reset emails, since 2026-12-29). Four records: TXT `resend._domainkey` (DKIM), CNAMEs `send` and
`rsend` → `send.forge.rmta.net` / `rsend.forge.rmta.net`, and TXT `_dmarc` (`v=DMARC1; p=none;`).
**The two CNAMEs must stay "DNS only"** (grey cloud); proxied, Resend never verifies them. They
replace the MX + SPF pair on `send` that older Resend guides show, so do not add those as well: a
name with a CNAME can hold nothing else. The zone lives in Fazal's personal Cloudflare account;
`sahulatcart2026@gmail.com` is a member of it with the Administrator role (invited 2026-12-29).

The same limit blocks `app.sahulatcart.com` for the admin portal, which stays on its Railway URL. The
site's 8 Login links point at it directly.

**The plan for everything still to build is [docs/launch/PLAN.md](docs/launch/PLAN.md)** (2026-10-12):
two tracks, Meta paperwork and product, built so that Meta approval day is a settings change and not a
code change. Read it before planning any feature work; the older plans in `docs/launch/archive/` are
superseded.

Previous DNS values, and the MX/SPF rows that must not be touched, are in
[DNS-ROLLBACK.md](DNS-ROLLBACK.md). The Google Search Console verification TXT also lives on `@` —
**do not delete it**; losing it silently unverifies the property, which has already happened once.

Infrastructure is declared in [.railway/railway.ts](.railway/railway.ts) and applied with
`railway config plan` / `railway config apply`. **Always re-run `railway config plan` after an apply**
— if a field is still listed, it did not persist.

**The backend's `build` script compiles `@app/shared` first** (`tsc -p ../shared/tsconfig.json && …`).
Railway runs `npm run build --workspace=@app/backend`, and `@app/shared` resolves to `shared/dist`,
which doesn't exist in a clean checkout. Without this, every backend deploy fails while Railway keeps
serving the old container. That happened from 2026-09-21 to 2026-09-28 and looked healthy the whole time.

**To check what's actually deployed**, don't trust a 200. Look at `/healthz` `uptime` (it resets on
deploy), or probe a route that only the new code has. A CORS preflight is *not* a test: the old code
answered unknown origins with no header too.

For the admin, fetch `/login` and grep its stylesheets for a rule only the new code has.
`railway deployment list --service <name>` shows each deploy's status:
- **REMOVED** — a newer deploy replaced it. Normal, not a failure.
- **SKIPPED** — the push didn't match that service's `watchPatterns` in `.railway/railway.ts`. The
  backend and admin watch their own folder **plus** `shared/` and the root workspace files
  (`package.json`, the lockfile, `tsconfig.base.json`), since both build from them; the site watches
  only `site/`. A docs-only push (CHANGELOG, CLAUDE.md) skips all three. A new root file a build reads
  needs adding to `workspace` there, or changing it alone won't redeploy.
- **FAILED** — read the build log before changing anything.

The admin's `buildCommand` is deliberately `echo docker-build` — a harmless no-op. It is **not**
leftover junk: Railway previously held a *start* command in that slot, which failed every deploy, and
setting the field to `null` silently would not persist. Do not "tidy" it away.

**There must be no `railway.json` at the repo root.** One used to sit there setting
`startCommand: node backend/dist/index.js` for *every* service built from the root, so the admin and
the site both booted the backend. Each service declares its own start command in the IaC file.

**The nginx config must go in `/etc/nginx/conf.d/`, never `/etc/nginx/templates/`.** The image runs
`envsubst` over templates from `/docker-entrypoint.sh`, but Railway's custom start command
(`start: "nginx -g 'daemon off;'"`) **replaces the image's ENTRYPOINT**, so that script never runs. A
template there is silently ignored and nginx serves its stock default config.

This cost weeks: `try_files $uri $uri.html` sat in a template and was never once in effect, so
`/privacy` 404'd while `/privacy.html` worked, and nobody could see why. The config now lives in
[site/nginx.conf](site/nginx.conf), copied straight to `conf.d/default.conf`, with `nginx -t` run at
build time so a broken config fails the build instead of deploying.

`site/nginx.conf` also holds the 301s from the previous Next.js site's paths and the WooCommerce
shop URLs that Google still has indexed, plus `absolute_redirect off` — without it nginx builds
redirects from `$scheme`, which is `http` behind Railway's TLS termination, sending every redirect
through a pointless extra hop.

## Conventions

- **Money is paisa** (integer, 1/100 rupee) everywhere in the backend and DB. Convert to rupees only at
  the reply/UI edge — `rupees()` in orchestrator.ts, `rs()` in admin. Parse every price *string* (CSV,
  Shopify, Meta catalog) with `parsePaisa()` in [lib/money.ts](backend/src/lib/money.ts): exact decimals
  (99.99 → 9999), formatted prices ("Rs1,500.00" → 150000), and null for anything not above zero.
- **Brand name is config** (`PRODUCT_NAME`). Never hardcode a brand name in new code. Buyer-facing text
  uses the merchant's own `merchants.business_name`, not the platform name.
- **Every `ReplySpec` kind needs a deterministic Roman-Urdu fallback** in `fallbackText()` — it is what
  ships when the LLM is down or the price guard trips. Adding a reply kind without a fallback is a bug.
- **Free-text regexes are dangerous here.** `CANCEL_RE`, `HUMAN_RE`, `COD_RE`, `BANK_RE` run against text
  that may be an address or a person's name ("Malik" is a common name, "Band Road" is a real street).
  Keep new patterns multi-word or unambiguous.
- **Shared enums mirror the DB.** `shared/src/enums.ts` must stay in lockstep with the Postgres enums in
  `db/migrations/0001_core.sql`.
- Prefer dependency-free implementations where practical — the CSV parser, the marketing site, and PDF
  slips (pdfkit rather than a headless browser) all follow this. pdfkit's built-in fonts are Latin-only,
  so a slip with Urdu script or emoji skips the PDF and the buyer gets the text slip (`isPdfSafe()`).

## Branding — current state

The **Sahulatcart** brand guidelines v1.0 are **implemented and live** across the marketing site and
the admin portal (commit `55973c0`, deployed 2026-09-21). An earlier attempt was rolled back on
09-18 and then re-applied; the changelog has that history. `backup/pre-rollback-2026-09-18` is a
local-only branch preserving the pre-rollback tree. On 2026-09-30 the admin was redesigned on the
same tokens and gained dark mode (PRs #10 and #11; see "Portal UI" and "Dark mode" above).

- The name is **"Sahulatcart"** — one word, capital S, lowercase c. Explicitly *not* "SahulatCart".
- The legal entity is **Nubrix Technologies (Private) Limited**, Lahore (NTN K521056, SECP 0362390), spelled
  as on the FBR certificate; never "(Pvt) Ltd", which Meta's verification would treat as a mismatch. "Sahulatcart" is the trading name.
  The terms name the company as the contracting party and the privacy policy as data controller.
- Brand tokens: teal `#249E87`, green `#268D3C`, mint `#C2FFB4`, forest `#113320`, navy `#0A0D13`,
  slate `#6D7486`, border `#E7E9ED`, surface `#F6F7F9`. Kaisei Decol / Poppins / JetBrains Mono.
- Three sanctioned gradients only. `--grad-trust` carries a deliberate **70% opacity** on both stops —
  that is part of the mark, not a styling choice, and transcribing it as solid hex is wrong.
- The **standalone icon is flat teal, never gradiented**; the gradients belong to the wordmark.
- Teal on white is 3.33:1 — "Avoid" for body text. Signal Green is for primary buttons; body text is
  navy or slate.

**The old truck-art variable names still exist and are aliases, not dead code.** `--rose`, `--amber`,
`--sky`, `--ink`, `--cream` and friends are re-mapped onto brand tokens at the top of
[site/assets/style.css](site/assets/style.css) so the existing rules keep working
(`--rose` → Signal Green, `--amber` → Mint, `--sky` → Teal). Changing a rule to a raw hex instead of
an alias is how the palette drifts. The admin does the same: `--brand: var(--color-teal)` in
[admin/app/globals.css](admin/app/globals.css).

**Wordmark gradient:** the `.wordmark` split ("Sahulat" + "cart") uses `background-clip: text`. Use
`background-image`, never the `background` shorthand — the shorthand resets `background-clip` and the
gradient paints as solid blocks. `admin/components/Wordmark.tsx` does the split for the portal.

## Legal pages and Meta Tech Provider status

`site/` carries `terms.html`, `privacy.html`, `data-deletion.html`, `about.html` and `support.html`,
written against Meta's actual Tech Provider obligations rather than a generic template, plus
`refund-policy.html` (2026-12-29), which a payment provider asks for before it opens a merchant account.
**Status: approved.** Business verification 2026-11-02, app live 2026-11-03, App Review approved
2026-11-28 (advanced access for `whatsapp_business_messaging` and `whatsapp_business_management`), so
merchants can connect their own numbers through Embedded Signup. If you edit
them, these points are load-bearing and were put there for a reason:

- **Controller/processor split.** For buyer data the merchant is controller, we are processor. For
  merchant account data we are controller. Both legal pages lead with this.
- **The WhatsApp Business Solution Terms forbid** using Business Solution Data to build profiles of
  WhatsApp users, to train or improve any ML/AI model, or to share it with third parties. The privacy
  policy states each of these as a binding commitment. Do not soften them.
- **Meta business verification matches the website against Business Manager and the uploaded
  documents, character for character.** The legal name, address and phone appear in the footer of
  every page and in the `about.html` table. Since 2026-11-02 they are the FBR Taxpayer Registration
  Certificate's values, copied with its spelling ("House Number 7 wasa Colony Mohalla Nowan Kot Gulshan
  Ravi Lahore, Pakistan", lowercase "wasa" included). Change them only together with the certificate
  and the Business Manager entry.
- `data-deletion.html` exists because Meta wants a **separate** Data Deletion Instructions URL, not a
  privacy-policy section.
- `refund-policy.html` restates sections 9 and 13 of the terms (fees in advance, no refund for unused
  time, cancel any time to the end of the paid period) and adds the cases an overpayment is returned
  and the time limits. **Its numbers appear twice**, in the summary table and in the section; change
  both, and keep `terms.html` in step. It says to cancel by email or phone because the portal has no
  cancel button, although terms section 13 says "from your admin portal".
- Pakistan has **no enacted** data protection statute; the PDP Bill is still before the legislature.
  The policy commits to its principles and cites PECA 2016 — it must not claim compliance with a law
  that does not exist.

## Marketing site — SEO files

`site/` carries `robots.txt` and `sitemap.xml`. **`sitemap.xml` lists 11 URLs and is not generated** —
adding or renaming a page means editing it by hand, or Google never learns about the page.

Canonical tags point at the **`.html`** form, which is what physically exists. Extensionless URLs work
as aliases via `try_files`; the canonical tag is what stops the two counting as duplicate content.
Keep them consistent if you add pages.

The homepage carries two JSON-LD blocks: Organization/WebSite/SoftwareApplication, and a FAQPage.
Both are validated at commit time only by eye — check them if you edit the head.

**Context worth knowing:** this domain previously hosted a WooCommerce grocery shop ("Sahulat Cart"),
then a separate Next.js marketing site on Vercel. Google indexed both. Their URLs are 301'd in
`site/nginx.conf` rather than left to 404. Search Console is verified as a **Domain property** —
DNS TXT is the only verification method those support, so there is no backup method to add.

## Known gotchas

- **Node 22+ required at runtime.** `supabase-js` needs native WebSocket, absent in Node 20. The root
  `engines.node` says `>=22`, and it matters: Railpack chooses its Node version from it (it said `>=20`
  until 2026-09-28).
- **The backend runs with `NODE_ENV=production` (since 2026-09-30), which needs `NPM_CONFIG_INCLUDE=dev`.**
  Railway gives service variables to the build too, and with `NODE_ENV=production` npm skips
  devDependencies. TypeScript is one, so the build dies with `tsc: command not found`. Both variables
  are declared in `.railway/railway.ts`; never remove one without the other. Before 2026-09-30 the
  backend ran with `NODE_ENV=development`, so the replay sweeper and retention job never ran.
- **Next.js `next.config` rewrites bake at build time** and cannot be used for `BACKEND_URL`. That is why
  the API proxy is a dynamic route handler.
- **Railway run image needs the whole workspace `node_modules`** — npm hoists deps (e.g. `@fastify/helmet`)
  to the root, so copying only `backend/node_modules` breaks at runtime.
- **Railway auto-deploys again** (verified 2026-09-21 — pushes land on the live URLs). The old
  "not auto-deploying" note is obsolete. The traps that actually bit, all logged in the changelog:
  a **start command sitting in the `buildCommand` slot** fails every deploy while the build log looks
  like a clean Next build; setting an IaC field to `null` **silently does not persist** (use a real
  value like `echo docker-build`); and `railway variables --skip-deploys` means no container ever
  picks the change up. **Read the build log before changing anything** — see
  [docs/PITFALLS.md](docs/PITFALLS.md).
- **Gemini free tier is 20 requests per DAY**, not per minute — the quota id is
  `GenerateRequestsPerDayPerProjectPerModel-FreeTier`. Once exhausted, replies fall back to
  `fallbackText()` templates and every new chat is handed to the merchant (see "AI down → hand off").
  The client fails fast on a per-day 429 and on API errors, and honors `RetryInfo` delays otherwise.
- **The free tier also breaches Meta's terms.** Google's free tier uses submitted content to improve
  its models and human reviewers may read it; the WhatsApp Business Solution Terms forbid Business
  Solution Data being used to train or improve any ML/AI system. **Billing must be enabled** — it
  fixes the quota and the compliance problem together. Until it is, the privacy policy's "the provider
  does not use this content to train" describes the intended state, not the current one.
- **With `LLM_PROVIDER=anthropic` the two Gemini notes above apply to voice notes only**, and still
  apply: more than 20 voice notes a day are stored untranscribed, and real buyers' audio on the free
  tier breaches Meta's terms. Google's billing is prepaid for new accounts (minimum US$5, credits
  expire after a year, and at US$0 every key stops with HTTP 402 instead of dropping to the free
  tier; checked 2026-12-03). A voice note costs about US$0.001.
- **The model is `gemini-3.5-flash-lite`** (since 2026-11-18; config.ts default and Railway's
  `GEMINI_MODEL`). `gemini-3.5-flash`, which Google now serves as 3.6-flash, took 19-98 s per call,
  so a reply waited 50 s+; the newer flash models answered 503 "high demand" after 80-95 s. Time a
  model before switching to it (one `readTurn`-shaped call, check `ms` and `modelVersion`). Gemini 3+
  takes `thinkingLevel`, 2.x takes `thinkingBudget: 0`; 3.5-flash-lite refuses the latter with a 400,
  so **deploy code that picks the right one (`thinkingFor()`) before changing the variable**.
  `callGemini()` gives up at a deadline (15 s, compose 8 s, voice notes 30 s) and logs
  `slow gemini call` above 5 s, so the next slowdown shows up in the logs by itself.
- **`META_GRAPH_API_VERSION` is required in production** (M7 step 4, since 2026-10-14): the backend
  refuses to boot without it or with a value not shaped like `v25.0`, so a lost variable fails the
  deploy (Railway keeps the old container) instead of silently calling an old version. Outside
  production it falls back to `DEV_GRAPH_API_VERSION` in config.ts. Railway runs **v25.0, available
  until 29 July 2028** (Meta's changelog, checked 2026-10-14; v26.0 came out 29 July 2026, v21.0 —
  the old code default — ends 21 January 2027). Move to a newer version only after testing a real
  connect and send against it, and update both the Railway value and `DEV_GRAPH_API_VERSION`.
- **`/readyz?llm=1` makes a live AI call (one `readTurn`; it reports `read` and `kind`) — never poll it.** Background monitors hitting it every
  15s once consumed an entire day's quota and sent hours into chasing a fault the monitoring caused.
  Use plain `/readyz` for liveness.
- **Reactions (👍) are store-only.** Never generate a reply to a reaction.
- **The site's portal links are hardcoded** to `appadmin-production-0a30.up.railway.app/login` (the
  current admin). [site/assets/site.js](site/assets/site.js) rewrites any `*.railway.app` link to
  `localhost:3000` when the site is served from localhost, so local "Login" stays local.
- **The admin cannot log in locally unless the backend is running too.** It fetches `/api/v1/config`
  for the Supabase URL and anon key; with nothing on `:8080` that fetch fails and the Supabase client
  is never built. Start both (`.claude/launch.json` has entries for backend, admin and site).
- **`python -m http.server` sends no cache headers**, so the marketing site's CSS caches hard during
  local work. Hard-refresh (`Cmd+Shift+R`) after style changes or you will debug a stale stylesheet.
