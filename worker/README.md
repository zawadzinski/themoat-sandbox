# themoat-api: "Join the next edition" signups

Same pattern as guidebook-api. The page stays on GitHub Pages (behind the Cloudflare proxy).
This Worker answers only on `themoat.hard2beat.vc/api/*`.

POST /api/signup → origin check → honeypot → validation → rate limit (5/min/IP) → Turnstile → Airtable webhook.

- Airtable: base Hard2beat Intranet, table "TheMoat27 Signups", automation "TheMoat27 Signups: website signup"
  (webhook trigger → create row). There's no Airtable token: the webhook can only add rows.
- Worker secrets: AIRTABLE_WEBHOOK_URL, TURNSTILE_SECRET_KEY (set in Cloudflare, never in git).
- Turnstile widget: "themoat.hard2beat.vc next-edition form". Its public site key is in index2.html (NE_CONFIG).
- Deploy changes: `cd worker && npx wrangler deploy` (secrets stay as they are).
