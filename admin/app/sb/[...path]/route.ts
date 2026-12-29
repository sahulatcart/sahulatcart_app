// The browser's way to Supabase, through the portal: see lib/relay.ts.
import { relay } from '../../../lib/relay';

export const dynamic = 'force-dynamic';

let supabaseUrl: string | undefined; // the project's address does not change while this server runs

async function handle(req: Request): Promise<Response> {
  if (!supabaseUrl) {
    const cfg = await fetch(`${process.env.BACKEND_URL || 'http://localhost:8080'}/api/v1/config`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) })
      .then((r) => r.json() as Promise<{ supabaseUrl?: string }>)
      .catch(() => null);
    if (!cfg?.supabaseUrl) return Response.json({ error_code: 'unreachable', message: 'The login service did not answer. Try again.' }, { status: 502 });
    supabaseUrl = cfg.supabaseUrl;
  }
  return relay(req, supabaseUrl);
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
