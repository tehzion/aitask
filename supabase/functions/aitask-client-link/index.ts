import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.117.3';
import { openClientLink, type ClientLinkAdmin } from './openLink.ts';

// Public by design (verify_jwt = false): the person opening a client link is
// not signed in yet. The private link and the phone digits are the check.
const staticAllowedOrigins = new Set([
  'https://aitask-virid.vercel.app',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:5178',
  'http://127.0.0.1:5181',
]);
const isAllowedOrigin = (origin: string) => {
  if (staticAllowedOrigins.has(origin)) return true;
  const publicUrl = (Deno.env.get('AITASK_PUBLIC_URL') || '').replace(/\/$/, '');
  if (publicUrl && origin === publicUrl) return true;
  return (Deno.env.get('AITASK_ALLOWED_ORIGINS') || '')
    .split(',').map(value => value.trim().replace(/\/$/, '')).filter(Boolean).includes(origin);
};

const MAX_BODY_BYTES = 2_000;
// Bounds memory even when Content-Length is missing or wrong.
const readBoundedJson = async (request: Request): Promise<Record<string, unknown> | null> => {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.byteLength; }
    const parsed = JSON.parse(new TextDecoder().decode(merged));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

Deno.serve(async request => {
  const origin = request.headers.get('Origin');
  const headers: Record<string, string> = {
    ...(origin && isAllowedOrigin(origin) ? { 'Access-Control-Allow-Origin': origin } : {}),
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
    'Cache-Control': 'no-store',
  };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { ...headers, 'Content-Type': 'application/json' },
  });
  if (request.method === 'OPTIONS') return new Response('ok', { headers });
  if (request.method !== 'POST') return json({ ok: false, reason: 'unavailable' }, 405);
  if (!origin || !isAllowedOrigin(origin)) return json({ ok: false, reason: 'unavailable' }, 403);

  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) return json({ ok: false, reason: 'retry' }, 500);
  const body = await readBoundedJson(request);
  if (!body) return json({ ok: false, reason: 'unavailable' }, 400);
  try {
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    // Expected refusals are answered with 200 so the page can explain them.
    return json(await openClientLink(admin as unknown as ClientLinkAdmin, body.token, body.digits));
  } catch {
    // The error is not logged: it could carry request details.
    console.error('Unhandled client link error');
    return json({ ok: false, reason: 'retry' }, 500);
  }
});
