'use client';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { watch } from './connection';

// The publishable anon key is fetched from the backend at RUNTIME (via /api/v1/config through the
// proxy) so nothing depends on build-time NEXT_PUBLIC vars. The browser never talks to supabase.co
// itself: some mobile networks cannot reach it, so every call goes to the portal's own /sb (lib/relay.ts).
let clientPromise: Promise<SupabaseClient> | undefined;

export function getSupabase(): Promise<SupabaseClient> {
  if (!clientPromise) {
    clientPromise = (async () => {
      // Cached per tab: the config never changes within a session, and fetching it was the first of two
      // serial round trips before any page could show data (2026-10-15).
      let cfg: { supabaseAnonKey: string } | null = null;
      try { cfg = JSON.parse(sessionStorage.getItem('sk_cfg') || 'null'); } catch { /* storage blocked */ }
      if (!cfg?.supabaseAnonKey) {
        const r = await fetch('/api/v1/config');
        if (!r.ok) throw new Error(`config: ${r.status}`);
        cfg = (await r.json()) as { supabaseAnonKey: string };
        try { sessionStorage.setItem('sk_cfg', JSON.stringify({ supabaseAnonKey: cfg.supabaseAnonKey })); } catch { /* storage blocked */ }
      }
      return createClient(`${window.location.origin}/sb`, cfg.supabaseAnonKey, {
        auth: { persistSession: true, autoRefreshToken: true, storageKey: 'sk_auth' },
        global: { fetch: (input, init) => watch(fetch(input, init)) },
      });
    })();
    clientPromise.catch(() => { clientPromise = undefined; }); // a failed start is tried again, not kept until the next reload
  }
  return clientPromise;
}

export async function accessToken(): Promise<string | null> {
  const { data } = await (await getSupabase()).auth.getSession();
  return data.session?.access_token ?? null;
}
