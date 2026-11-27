# AGENTS.md

Guidance for AI coding agents working in this repository.

## Project

**TFM Scrunch** — a public Next.js microsite for a free, light-touch **AEO/GEO
discoverability audit**. Visitors enter name, work email, company, website, and
optional extra page URLs. Azure OpenAI (org IT sandbox, default) or Gemini
researches the public site. Live switch is `/stand-desk/settings` (Firestore
`tmf_scrunch_settings/app`); `AI_PROVIDER` in `.env.local` is a fallback.
A second page, **AI Marketing Skills**, is a Claude-ready prompt library.

Forked from `/scrunch` and `/ai-marketing-skills` in `SitecoreAiDemoSenario`.
No visitor login. Firebase Admin persists leads in `tmf_scrunch_leads` (full
brief on `lastAudit`) and request logs in `tmf_scrunch_audit_events`. Hidden
`/stand-desk` and `/adhoc` are staff-only.

**Humans new to the repo:** read `docs/architecture.md` first.

## Audience

Anyone who wants a research-based AEO/GEO snapshot of a public website.
Secondary: Sitecore/Scrunch sellers reusing the Claude skill pack. Staff use
`/adhoc` for batch reports.

## Before you change code

1. Read `docs/architecture.md`, `.cursor/rules/project.mdc`, and
   `.cursor/rules/security.mdc`
2. Branding lives in `src/lib/site-config.ts` — change it there
3. Never commit secrets or real keys to docs

## Key paths

| Area | Path |
|------|------|
| Junior architecture | `docs/architecture.md` |
| Branding / copy config | `src/lib/site-config.ts` |
| Landing page + lead form | `src/app/page.tsx`, `src/components/lead-capture-hero.tsx` |
| Audit results UI | `src/app/audit/page.tsx`, `src/components/audit-workspace.tsx`, `src/components/mention-rate-report.tsx` |
| Personas / prompts UI | `src/components/audit-brief-view.tsx` |
| Audit types | `src/lib/audit-types.ts` (`lastAudit` vs `lastReport` vs `lastVisibility`) |
| Audit model prompt/schema | `src/server/audit/prompts/audit-brief.ts` (12–18 prompts) |
| Audit generation service | `src/server/audit/audit.service.ts` |
| Audit API route | `src/app/api/audit/generate/route.ts` |
| Lead capture | `src/server/audit/lead-log.ts` (Firestore `tmf_scrunch_leads` + `data/leads.jsonl`) |
| Visibility reports + PDFs | `src/server/audit/report-store.ts` (Firestore `tmf_scrunch_reports`) |
| Firebase Admin | `src/lib/firebase-admin.ts`, `src/server/db/firestore-admin.ts` |
| Marketing skills catalog | `src/lib/marketing-skills-seed.ts`, `src/components/marketing-skills-view.tsx` |
| Marketing skills API | `src/app/api/marketing-skills/route.ts`, `src/app/api/marketing-skills/email/route.ts` |
| Stand desk (hidden leads UI) | `src/app/stand-desk/page.tsx`, `src/components/stand-desk-view.tsx` |
| Adhoc batch reports | `src/app/adhoc/page.tsx`, `src/components/adhoc-reports-view.tsx`, `src/app/api/admin/adhoc/` |
| Scrunch PDF store | `src/server/audit/pdf-store.ts`, `src/app/api/admin/reports/pdf/route.ts` |
| Stand desk API | `src/app/api/admin/leads/route.ts`, `src/app/api/admin/leads/session/route.ts`, `src/app/api/admin/leads/rerun/route.ts` |
| Scrunch brand setup (super) | `src/server/scrunch/brand-setup.service.ts` — PLAN sheet, not MCP create |
| Report PDF | `src/lib/report-pdf.ts`, `src/components/report-share-actions.tsx` |
| Email report | `src/app/api/audit/email/route.ts` (disabled until a verified sender exists) |
| Audit request log | `src/server/audit/event-log.ts` (Firestore `tmf_scrunch_audit_events`) |
| Runtime AI settings | `src/lib/ai-settings.ts`, `src/server/ai/runtime-settings.ts`, `/stand-desk/settings` |
| Public bot guards | `src/server/security/botid.ts`, `src/server/security/rate-limit.ts` |

## Common tasks

- **Change branding / CTA / contact info**: edit `src/lib/site-config.ts` only.
- **Add/edit a marketing skill**: edit `src/lib/marketing-skills-seed.ts` (ships
  in code — no admin UI).
- **Tune the audit's tone/scope**: edit `AUDIT_SYSTEM_PROMPT` in
  `src/server/audit/prompts/audit-brief.ts`. Keep 12–18 sample prompts.
- **Export booth leads**: hidden `/stand-desk` (`LEADS_ADMIN_SECRET`) or
  Firestore `tmf_scrunch_leads`. `data/leads.jsonl` is a local fallback.
- **Batch-generate reports**: hidden `/adhoc` (same passcode; live
  `https://tfmscrunch.vercel.app/adhoc`). Paste comma-separated websites.
  Each URL is its own timestamped doc, default email `spd@sitecore.net`, event
  **MonthYear_Adhoc report**. Regenerate updates that row in place and must
  save `lastAudit`. Do not drop helper scripts in `data/`.
- **Email the visitor a PDF**: disabled until a verified sender exists.
  Download PDF still works.
- **Switch Azure vs Gemini / model**: `/stand-desk/settings` (super admin).
  Keys may live in Firestore settings; env is the fallback. Never commit keys.
- **Deploy**: provider keys, `FIREBASE_SERVICE_ACCOUNT_JSON`,
  `NEXT_PUBLIC_FIREBASE_PROJECT_ID`, `LEADS_ADMIN_SECRET`,
  `LEADS_SUPER_ADMIN_SECRET`. Bot checks use Vercel BotID. See `.env.example`.

## Do not

- Put API keys (Azure OpenAI, Gemini, Firebase, Scrunch) or Scrunch org/brand
  ids in markdown, UI placeholders, or committed env files.
- Commit `data/` (PII fallback `leads.jsonl`, one-off `*.mjs` helpers),
  `_debug-*`, `*.unused`, or broken lockfile copies. Use `/adhoc` and
  `/stand-desk` instead of scratch scripts.
- Call the model provider from client components (server routes / server-only
  modules only).
- Add a login/auth layer on the visitor kiosk without a reason — booth visitors
  should never see a sign-in screen. `/stand-desk` and `/adhoc` stay off the nav.
- Persist only `lastReport` after a generate — personas live on `lastAudit`.
- Claim the audit is a live Scrunch/AI-assistant check. It is model-driven
  research (`AUDIT_SYSTEM_PROMPT` enforces this).
- Implement Scrunch MCP `create_brand` in this Next app. Brand setup is PLAN +
  REST sync; a human still uploads the prompt CSV.
