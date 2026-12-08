// Cloudflare Worker "themoat-api" on themoat.hard2beat.vc/api/*  (the page itself stays on GitHub Pages).
// Mirrors guidebook-api. POST /api/signup:
//   content-type -> origin -> JSON -> honeypot -> validation -> rate limit -> Turnstile -> Airtable (automation webhook).
// Airtable: automation "TheMoat27 Signups: website signup" (webhook trigger -> create row). No Airtable token needed;
// the webhook URL can only add a row to TheMoat27 Signups and lives only in the Worker secret AIRTABLE_WEBHOOK_URL.
// Secrets: AIRTABLE_WEBHOOK_URL, TURNSTILE_SECRET_KEY. Vars: ALLOWED_ORIGINS. Binding: RATE_LIMITER.

const MAX = { name: 120, email: 254, source: 80 };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
const clean = (v, max) =>
  typeof v === 'string' ? v.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().replace(/\s+/g, ' ').slice(0, max) : '';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/api/signup') return json({ error: 'not_found' }, 404);
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
    return handleSignup(request, env);
  },
};

export async function handleSignup(request, env) {
  if (!(request.headers.get('Content-Type') || '').includes('application/json')) {
    return json({ error: 'unsupported_media_type' }, 415);
  }
  const origin = request.headers.get('Origin');
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return json({ error: 'forbidden' }, 403);
  if (Number(request.headers.get('Content-Length') || 0) > 8192) return json({ error: 'too_large' }, 413);

  let data;
  try {
    data = await request.json();
  } catch {
    return json({ error: 'invalid_json' }, 400);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return json({ error: 'invalid_json' }, 400);
  if (data.website) return json({ ok: true }); // honeypot: pretend success

  const signup = {
    name: clean(data.name, MAX.name),
    email: clean(data.email, MAX.email).toLowerCase(),
    newsletter: data.newsletter === true,
    source: clean(data.source, MAX.source) || 'themoat-next-edition',
  };
  const errors = [];
  if (!signup.name) errors.push('name');
  if (!EMAIL_RE.test(signup.email)) errors.push('email');
  if (errors.length) return json({ error: 'validation', fields: errors }, 422);

  const ip = request.headers.get('CF-Connecting-IP') || '';
  if (env.RATE_LIMITER) {
    try {
      const { success } = await env.RATE_LIMITER.limit({ key: ip || 'unknown' });
      if (!success) return json({ error: 'rate_limited' }, 429);
    } catch (e) {
      console.error('rate limiter error', e);
    }
  }

  // Turnstile is required: fail closed if the secret is missing.
  if (!env.TURNSTILE_SECRET_KEY) {
    console.error('TURNSTILE_SECRET_KEY is not set');
    return json({ error: 'not_configured' }, 500);
  }
  const form = new FormData();
  form.append('secret', env.TURNSTILE_SECRET_KEY);
  form.append('response', typeof data.turnstileToken === 'string' ? data.turnstileToken.slice(0, 2048) : '');
  if (ip) form.append('remoteip', ip);
  const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
  const v = await r.json().catch(() => ({}));
  if (!v.success) return json({ error: 'captcha_failed' }, 403);

  if (!env.AIRTABLE_WEBHOOK_URL) {
    console.error('AIRTABLE_WEBHOOK_URL is not set');
    return json({ error: 'not_configured' }, 500);
  }
  try {
    const res = await fetch(env.AIRTABLE_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...signup, consentAt: new Date().toISOString() }),
    });
    if (!res.ok) throw new Error(`airtable ${res.status}: ${(await res.text()).slice(0, 300)}`);
  } catch (e) {
    console.error('airtable failed', e);
    return json({ error: 'save_failed' }, 502);
  }
  return json({ ok: true });
}
