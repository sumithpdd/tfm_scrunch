# TFM Scrunch

A small Next.js microsite for a free, light-touch **Sitecore + Scrunch AEO/GEO
discoverability audit**.

Visitors enter name, work email, company, and website. The app researches the
public site and returns personas, topics, competitors, sample buyer prompts, and
a visibility scorecard. A second page, **AI Marketing Skills**, is a prompt
library.

This is **research and hypothesis generation**, not a live citation check
against ChatGPT or Scrunch. The UI says so; keep it that way.

**New to the repo?** Read [`docs/architecture.md`](docs/architecture.md) first
(request flow, Firestore shape, public vs staff, what not to break).

## How the audit works

1. Visitor submits the form on `/`.
2. `/audit` calls `POST /api/audit/generate`, which:
   - fetches the homepage (SSRF-safe — no localhost),
   - asks Azure OpenAI or Gemini for a structured brief (12–18 sample prompts),
   - writes the lead to Firestore `tmf_scrunch_leads` (`lastAudit` = full brief).
3. Results render on `/audit` (CSV + PDF download). Email sending is disabled.

Staff can batch the same generator from `/adhoc` (passcode). Same function,
different document ids so history is kept.

## Run locally

```bash
npm install
cp .env.example .env.local   # Azure and/or Gemini keys + Firebase Admin
npm run dev
```

Open http://localhost:3000.

Live provider/model (and optional keys) can be saved later at
`/stand-desk/settings`. `.env.local` is the fallback until that document exists.

## Stand desk and adhoc reports

Staff-only (not in the public nav). Unlock with `LEADS_ADMIN_SECRET` (booth AE)
or `LEADS_SUPER_ADMIN_SECRET` (stand admin).

- **`/stand-desk`** — leads, search, filter, CSV, rerun. Super admin:
  **`/stand-desk/settings`** for Azure vs Gemini.
- **`/adhoc`** — paste comma-separated URLs. Saved under **MonthYear_Adhoc
  report** (e.g. `Nov2026_Adhoc report`) as `spd@sitecore.net` by default.
  Regenerating updates that row in place and keeps personas + prompts.
  Live: `https://tfmscrunch.vercel.app/adhoc`.

Do not commit `data/` (local `leads.jsonl` fallback and scratch scripts).

## Branding

Visitor-facing copy lives in `src/lib/site-config.ts` only.

## Deploy

Vercel: set provider keys, `FIREBASE_SERVICE_ACCOUNT_JSON`,
`NEXT_PUBLIC_FIREBASE_PROJECT_ID`, `LEADS_ADMIN_SECRET`, and
`LEADS_SUPER_ADMIN_SECRET`. Bot protection is Vercel BotID (no extra keys).
See `.env.example`.

## Docs

- [`docs/architecture.md`](docs/architecture.md) — junior-friendly walkthrough
- `AGENTS.md` — paths and conventions
- `.cursor/rules/project.mdc`, `.cursor/rules/security.mdc`
