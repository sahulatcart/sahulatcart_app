import { z } from 'zod';

/**
 * The Meta Graph API version used outside production (local runs, tests). Production must set
 * META_GRAPH_API_VERSION explicitly (M7 step 4): Meta retires each version about two years after
 * release, and a silent fallback to a stale default is how messages would start failing with no
 * clear cause. v25.0 is the version set on Railway since 2026-10-13.
 */
export const DEV_GRAPH_API_VERSION = 'v25.0';
const GRAPH_VERSION_RE = /^v\d+\.\d+$/;

/**
 * Environment config with FAIL-FAST validation (docs/spec/09 §1.2).
 * Required-at-boot vars are validated here; the process exits if any are missing.
 * Phase-gated secrets (Meta, Anthropic) are optional until their phase lands, but
 * are validated as a group when their feature is enabled.
 */
const schema = z.object({
  PRODUCT_NAME: z.string().min(1).default('Sahulatcart'),
  NODE_ENV: z.enum(['development', 'staging', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(8080),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

  // Supabase — required at boot
  SUPABASE_URL: z.string().url(),
  SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),

  // Meta WhatsApp — optional until Phase 2
  META_APP_ID: z.string().optional(),
  META_APP_SECRET: z.string().optional(),
  META_WEBHOOK_VERIFY_TOKEN: z.string().optional(),
  META_SYSTEM_USER_TOKEN: z.string().optional(),
  // Required in production and checked for shape (refined below); DEV_GRAPH_API_VERSION elsewhere.
  META_GRAPH_API_VERSION: z.string().optional(),
  META_DEFAULT_PHONE_NUMBER_ID: z.string().optional(),
  META_EMBEDDED_SIGNUP_CONFIG_ID: z.string().optional(), // Facebook Login for Business → Configurations (M7 step 2)
  // Meta's per-message utility rate for Pakistan, in paisa, shown wherever a paid notice is offered
  // (US$0.015 ≈ Rs 4.20 on 2026-10-13; Meta changes it — check the rate card).
  META_UTILITY_RATE_PAISA: z.coerce.number().int().positive().default(420),

  // LLM provider: 'gemini' does everything; 'anthropic' is Claude for text and images with Gemini
  // kept for voice notes only (Claude takes no audio), so GEMINI_API_KEY is still wanted then.
  LLM_PROVIDER: z.enum(['gemini', 'anthropic']).default('gemini'),
  GEMINI_API_KEY: z.string().optional(),
  // 2.5-flash is closed to new accounts; 3.5-flash took 19-98 s per call on 2026-11-18 (CHANGELOG).
  GEMINI_MODEL: z.string().default('gemini-3.5-flash-lite'),
  // Required in production when LLM_PROVIDER=anthropic (refined below).
  ANTHROPIC_API_KEY: z.string().optional(),
  // A current model (5.5 family): the client sends `effort`, which older models refuse. Thinking
  // is switched off per model in llm/anthropic.ts claudeThinking().
  ANTHROPIC_MODEL: z.string().default('claude-haiku-5-5'),

  // Billing (P7): plan prices in paisa and the bank account merchants transfer to. Config, not code,
  // so the pilot can change them without a deploy. PLATFORM_BANK_DETAILS is multi-line ("\n").
  PLAN_BASIC_PRICE_PAISA: z.coerce.number().int().nonnegative().default(500000),
  PLAN_PRO_PRICE_PAISA: z.coerce.number().int().nonnegative().default(1200000),
  WEBSITE_PACK_PRICE_PAISA: z.coerce.number().int().positive().default(100000), // WEBSITE_PACK_MESSAGES extra website messages
  PLATFORM_BANK_DETAILS: z.string().default('').transform((s) => s.replace(/\\n/g, '\n')),

  // Error reporting (P6): a missing DSN means Sentry is never initialised.
  SENTRY_DSN: z.string().url().optional(),

  // Merchant alerts (P3): Web Push (VAPID keys) and email through Resend. A missing key skips that channel.
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().default('mailto:support@sahulatcart.com'),
  RESEND_API_KEY: z.string().optional(),
  ALERT_EMAIL_FROM: z.string().default('Sahulatcart <onboarding@resend.dev>'), // Resend's test sender until the domain is verified
  // The portal's origin, for links in alert emails. Optional on purpose: the variable has existed on
  // Railway since the CORS days, and a stray value must not stop the backend booting (review P3-1).
  ADMIN_ORIGIN: z.string().url().optional(),

  // Self-service signup (P1): closed to all but the allow-list until SIGNUP_OPEN=true.
  SIGNUP_OPEN: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  SIGNUP_ALLOWLIST: z.string().default(''), // comma-separated emails, case-insensitive

  // Secrets. TOKEN_ENCRYPTION_KEY seals whatsapp_secrets (lib/crypto.ts): 32 bytes, hex or base64.
  // Required in production (refined below); tests get a dummy from vitest.config.ts.
  TOKEN_ENCRYPTION_KEY: z.string().optional(),
  SERVICE_HMAC_SECRET: z.string().optional(),
  // Temporary pilot merchant-action auth (until the Phase-5 portal + JWT). Gates verify/reject.
  ADMIN_API_TOKEN: z.string().optional(),

  // Storage buckets
  STORAGE_BUCKET_PRODUCT_IMAGES: z.string().default('product-images'),
  STORAGE_BUCKET_PAYMENT_SCREENSHOTS: z.string().default('payment-screenshots'),
  STORAGE_BUCKET_INBOUND_MEDIA: z.string().default('inbound-media'),
  STORAGE_BUCKET_ORDER_SLIPS: z.string().default('order-slips'),
  STORAGE_BUCKET_CATALOG_IMPORTS: z.string().default('catalog-imports'),

  WEBHOOK_MAX_BODY_BYTES: z.coerce.number().int().positive().default(131072),
}).superRefine((env, ctx) => {
  if (env.NODE_ENV === 'production' && !env.TOKEN_ENCRYPTION_KEY) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['TOKEN_ENCRYPTION_KEY'], message: 'required in production' });
  }
  if (env.TOKEN_ENCRYPTION_KEY) {
    // Same rule as lib/crypto.ts parseKey(): 64 hex characters or base64, decoding to 32 bytes.
    const raw = env.TOKEN_ENCRYPTION_KEY;
    const key = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
    if (key.length !== 32) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['TOKEN_ENCRYPTION_KEY'], message: 'must be 32 bytes: 64 hex characters or base64' });
  }
  // Without the key every AI call fails and every chat is handed to the merchant, which looks like
  // a working bot. Refusing to boot fails the deploy instead, and Railway keeps the old container.
  if (env.NODE_ENV === 'production' && env.LLM_PROVIDER === 'anthropic' && !env.ANTHROPIC_API_KEY) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['ANTHROPIC_API_KEY'], message: 'required in production when LLM_PROVIDER=anthropic' });
  }
  if (env.NODE_ENV === 'production' && !env.META_GRAPH_API_VERSION) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['META_GRAPH_API_VERSION'], message: `required in production (e.g. ${DEV_GRAPH_API_VERSION}; use the newest in the Meta dashboard)` });
  }
  if (env.META_GRAPH_API_VERSION !== undefined && !GRAPH_VERSION_RE.test(env.META_GRAPH_API_VERSION)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['META_GRAPH_API_VERSION'], message: 'must look like v25.0' });
  }
}).transform((env) => ({ ...env, META_GRAPH_API_VERSION: env.META_GRAPH_API_VERSION ?? DEV_GRAPH_API_VERSION }));

export type Config = z.infer<typeof schema>;

let cached: Config | undefined;

/** Validate an environment without exiting (loadConfig exits on failure); tests use it directly. */
export function parseEnv(env: Record<string, string | undefined>) {
  return schema.safeParse(env);
}

export function loadConfig(): Config {
  if (cached) return cached;
  const parsed = parseEnv(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    // Fail fast — do not boot with an invalid environment.
    console.error(`[config] Invalid environment:\n${issues}`);
    process.exit(1);
  }
  cached = parsed.data;
  return cached;
}

/** Where the portal lives, for links the backend writes (alert emails). */
export function portalOrigin(cfg: Config = loadConfig()): string {
  return cfg.ADMIN_ORIGIN ?? 'https://appadmin-production-0a30.up.railway.app';
}

/** Assert a phase's secret group is present (call when enabling that feature). */
export function assertMetaSecrets(cfg: Config): void {
  const missing = (['META_APP_ID', 'META_APP_SECRET', 'META_WEBHOOK_VERIFY_TOKEN', 'META_SYSTEM_USER_TOKEN'] as const)
    .filter((k) => !cfg[k]);
  if (missing.length) throw new Error(`Meta WhatsApp secrets missing: ${missing.join(', ')}`);
}

export function assertAnthropicSecrets(cfg: Config): void {
  if (!cfg.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY missing');
}
