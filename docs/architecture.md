# Architecture (for new developers)

Start here if you are new to this repo. This page explains **what the app is**,
**how a request moves through the code**, and **where to change things** without
breaking the booth kiosk.

Related files:

- `README.md` — how to run it
- `AGENTS.md` — path cheat-sheet for agents and humans
- `.cursor/rules/project.mdc` — conventions
- `.cursor/rules/security.mdc` — secrets, public vs staff routes
- `src/lib/site-config.ts` — visitor-facing names and copy (change branding here)

---

## What this app is

A small **Next.js App Router** site. A visitor types name, work email, company,
and website, and gets a **free AEO/GEO discoverability brief**.

AEO/GEO here means: “how would ChatGPT, Gemini, Perplexity, and similar
assistants talk about this brand?” The brief includes personas, topics,
competitors, sample buyer prompts, and a visibility scorecard.

There is a second public page, **AI Marketing Skills**, which is a static
prompt library (no model call).

Staff have two hidden pages (not in the nav):

| URL | Who | What |
|-----|-----|------|
| `/stand-desk` | Booth AE or stand admin | Leads list, rerun, Scrunch connect |
| `/adhoc` | Same passcodes | Batch-generate reports from a URL list |
| `/stand-desk/settings` | Stand admin only | Azure vs Gemini, model, optional keys |

Live staff URL: `https://tfmscrunch.vercel.app/adhoc` (Vercel Authentication **and**
the app passcode).

---

## What this app is not

- It is **not** a live Scrunch mention-rate monitor. Numbers are **hypotheses**
  from a language model that read the homepage. The UI and the system prompt
  both say this. Do not change copy to claim we “checked ChatGPT”.
- It is **not** Richard’s Cursor skill `scrunch-brand-setup-v1`. That skill can
  **create** a brand over Scrunch MCP after a human says go. This Next app
  **plans** a sheet and, for super admin, **syncs** via REST. It does not call
  MCP `create_brand`.
- Visitors **never** see a login screen. Staff unlock is a shared passcode
  cookie, not Firebase Auth.

---

## First day

1. Copy `.env.example` to `.env.local`. You need at least one model key
   (Azure or Gemini) and Firebase Admin JSON to persist leads.
2. `npm install` then `npm run dev`. Open http://localhost:3000.
3. Submit the home form with a real public website. Watch `/audit` stream
   progress and render personas + prompts.
4. Unlock `/stand-desk` and `/adhoc` with `LEADS_ADMIN_SECRET`.

If the model call fails, check `/stand-desk/settings` (super admin): live
provider/model/keys live in Firestore `tmf_scrunch_settings/app`. Env vars are
**fallbacks** until something is saved there.

---

## Stack in one paragraph

Next.js (App Router) + React 19 + Tailwind 4. Model calls go through the
Vercel AI SDK (`generateObject`) from **server** code only
(`src/server/audit/`, `src/server/scrunch/`). Persistence is **Firebase Admin**
(no client Firestore SDK). Bot protection on the public generate route is
Vercel BotID. Email sending is disabled until there is a verified sender.

---

## Folder map

```
src/
  app/                    # routes (pages + API)
    page.tsx              # public landing + lead form
    audit/                # results page
    adhoc/                # staff batch reports
    stand-desk/           # staff leads + settings
    api/audit/generate    # PUBLIC paid-model route
    api/admin/adhoc/      # staff batch generate + list
    api/admin/leads/      # staff unlock, list, rerun
  components/             # React UI ("use client" when it needs state)
  lib/                    # shared types and config (safe for client)
    site-config.ts        # branding — edit here
    audit-types.ts        # AeoAuditReport, StoredBoothLead
    adhoc.ts              # MonthYear_Adhoc report helpers
  server/                 # server-only (import from route handlers)
    audit/                # generate, persist leads, fetch homepage
    ai/                   # Firestore runtime settings
    scrunch/              # PLAN sheet + REST connect/sync
    admin/                # passcode cookie
    security/             # BotID + rate limit
```

Rule of thumb:

- **`src/lib`** — types and copy. Client components may import these.
- **`src/server`** — secrets, Firestore Admin, model calls. **Never** import
  from a `"use client"` file.

---

## How a public audit runs

```mermaid
sequenceDiagram
  actor Visitor
  participant Home as /
  participant API as POST /api/audit/generate
  participant Fetch as fetch-public-page
  participant Model as Azure or Gemini
  participant DB as Firestore tmf_scrunch_leads
  participant Audit as /audit

  Visitor->>Home: name, email, company, website
  Home->>Audit: navigate with form state
  Audit->>API: NDJSON stream
  API->>API: consent, email, honeypot, BotID, rate limit
  API->>Fetch: GET homepage (block localhost)
  Fetch->>Model: generateObject(auditReportSchema)
  Model-->>API: personas, prompts, visibility, …
  API->>DB: lastAudit + lastReport + lastVisibility
  API-->>Audit: progress then report
```

The same `generateAeoAudit()` function is reused by staff `/adhoc` and
**Regenerate**. Staff routes skip BotID/public rate limits because they sit
behind the passcode cookie.

---

## What gets saved on a lead

Each Firestore document in `tmf_scrunch_leads` holds **three nested blobs**.
Juniors mix these up — that is how personas “disappeared” once.

| Field | What it is | Used for |
|-------|------------|----------|
| `lastAudit` | Full `AeoAuditReport` | Personas, topics, prompts, hypotheses (`AuditBriefView`) |
| `lastVisibility` | Scorecard | Presence / position / citation lookalike |
| `lastReport` | Mention-rate snapshot | Compact table + PDF share card |

**Always write `lastAudit` when you generate.** `lastReport` is a slice, not
the whole brief. Helper: `reportFromStoredLead()` in `src/lib/audit-types.ts`.

Other collections:

| Collection | Purpose |
|------------|---------|
| `tmf_scrunch_leads` | Booth + public + adhoc rows |
| `tmf_scrunch_reports` | One visibility doc per **website** (booth/public) |
| `tmf_scrunch_audit_events` | Public generate attempts (hashed IP) |
| `tmf_scrunch_settings/app` | Live provider, model, optional keys |
| `tmf_scrunch_pdfs` | Official Scrunch PDFs uploaded by staff |

Local fallback: gitignored `data/leads.jsonl`. Do not commit `data/`.

---

## Document ids (why adhoc looks different)

Booth / public visitor (same site + event **overwrites**):

```
{eventCode}_{host}     e.g. martech_adyen.com
TFM event is special:  host only, e.g. adyen.com
```

Adhoc staff batch (same URL in a later batch is a **new** row):

```
adhoc_{host}_{batchStamp}     e.g. adhoc_adyen.com_20261127T100742863Z
```

**Regenerate** on `/adhoc` updates that same id (`saveLeadAuditResult`) so you
do not duplicate the row. A brand-new paste of URLs uses a new `batchId`.

Event name for adhoc is computed: `Nov2026_Adhoc report` from the current month
(`adhocEventName()` in `src/lib/adhoc.ts`). Default owner email is
`SITE.adhocOwnerEmail` (editable on the form).

---

## Staff roles

Unlock `POST /api/admin/leads/session` sets httpOnly cookie `tfm_stand_desk`.

| Role | Env var | Can do |
|------|---------|--------|
| AE | `LEADS_ADMIN_SECRET` | View, add, run audits, `/adhoc` |
| Super | `LEADS_SUPER_ADMIN_SECRET` | Archive, hide, remove, Scrunch connect/sync, Settings |

AEs cannot open Settings or push to Scrunch. This is a booth passcode, not a
user account.

---

## How the model is chosen

1. Super admin saves provider + model (+ optional keys) to
   `tmf_scrunch_settings/app`.
2. `getRuntimeAiSettings()` in `src/server/ai/runtime-settings.ts` reads
   Firestore first, then `.env.local`.
3. `generateAeoAudit` uses that for every run (public and staff).

Keys in Firestore are so the stand can switch without a Vercel redeploy. **Never
commit keys.** Never put them in README. AEs cannot read Settings.

Tune **what** the model writes in
`src/server/audit/prompts/audit-brief.ts`:

- Schema mins: 3–5 personas, 4–6 topics, **12–18 prompts**, 3–6 hypotheses.
- A 3–5 prompt set is invalid. Azure `generateObject` needs every schema
  property listed in `required` (the AI SDK does this from Zod).

Stand-desk **brand setup** uses a denser sheet
(`src/server/scrunch/prompts/brand-setup.ts`, ~36–42 prompt seeds). That path
is PLAN only — it must not claim the brand was created in Scrunch.

---

## Scrunch in this app vs the Cursor skill

| | This Next app | scrunch-brand-setup skill |
|--|---------------|---------------------------|
| Output | JSON plan + optional REST sync | MCP `create_brand` after “go” |
| Topics | REST PATCH `/key_topics` currently 500; add in Scrunch UI | Created in the wizard |
| Prompts | CSV download; human uploads in Scrunch | CSV upload + land-check |
| Who | Super admin on stand-desk | Whoever installed the skill in Cursor/Claude |

Do not add MCP writes to the kiosk. Connect/sync stays REST
(`src/server/scrunch/rest-client.ts`).

---

## Public vs staff API (security)

Public (must stay bot-resistant):

- `POST /api/audit/generate` — paid model. Consent, email, honeypot, BotID,
  IP + email rate limits.
- `GET /api/marketing-skills` — read-only, from code.

Staff (cookie):

- `/api/admin/leads*`, `/api/admin/adhoc*`, `/api/admin/settings*`,
  `/api/admin/scrunch*`

Disabled:

- Email routes return 503 until a verified sender exists.

Homepage fetch **must** keep `isSafePublicUrl()` so visitors cannot make the
server request localhost (`src/lib/url-safety.ts`).

---

## Common tasks

| I want to… | Go here |
|------------|---------|
| Change CTA / presenter / adhoc owner email | `src/lib/site-config.ts` |
| Change audit tone or prompt count | `src/server/audit/prompts/audit-brief.ts` |
| Change how generate works | `src/server/audit/audit.service.ts` |
| Show the brief in the UI | `src/components/audit-brief-view.tsx` |
| Batch reports UI | `src/components/adhoc-reports-view.tsx` |
| Add a marketing skill | `src/lib/marketing-skills-seed.ts` |
| Switch Azure / Gemini | `/stand-desk/settings` (not a code change) |

---

## Things that will hurt if you skip them

- Do not import `src/server/**` from a client component.
- Do not add Firebase Auth to `/` or `/audit`.
- Do not link `/stand-desk` or `/adhoc` in the visitor nav.
- Do not commit `.env.local`, `data/`, `_debug-*`, or real keys.
- Do not drop one-off `.mjs` helpers in `data/` — use `/adhoc`.
- When you generate, persist **`lastAudit`**, not only the mention snapshot.
- Keep saying the brief is research, not a live assistant check.
