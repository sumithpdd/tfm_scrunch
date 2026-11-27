# TFM Scrunch — project skill

Use when working on the TFM Scrunch booth microsite: the free AEO/GEO audit, the AI marketing
skills catalog, or deployment.

## Read first

- `docs/architecture.md` — junior-friendly architecture (read this if you are new)
- `AGENTS.md` — paths and conventions
- `.cursor/rules/project.mdc` and `.cursor/rules/security.mdc`
- `src/lib/site-config.ts` — every piece of visitor-facing branding/copy

## Security (always)

- No real keys in docs, `.env.example`, or commits
- Server-only: Firebase Admin JSON and passcodes stay in env. Azure/Gemini keys
  may be saved by super admin in Firestore `tmf_scrunch_settings/app` via
  `/stand-desk/settings` (env is the fallback). Never commit keys or expose them
  on public routes. AEs cannot read Settings.
- `/api/audit/generate` and `/api/marketing-skills` are intentionally public — do not add auth
  without a real login flow to back it
- `/stand-desk` and `/adhoc` are staff-only (same passcode). Do not add them to the visitor nav.
- Keep the in-process rate limit on `/api/audit/generate`
- Do not commit `data/` (PII or one-off scripts), `_debug-*`, or `*.unused` files
- Persist `lastAudit` (full brief) on generate — `lastReport` is only the mention snapshot
- Do not implement Scrunch MCP `create_brand` in this app

## Common edits

| Task | Files |
|------|-------|
| Branding / CTA / contact info | `src/lib/site-config.ts` |
| Landing page copy / hero | `src/app/page.tsx`, `src/components/lead-capture-hero.tsx` |
| Audit tone, scope, schema | `src/server/audit/prompts/audit-brief.ts` (keep 12–18 prompts) |
| Audit generation logic | `src/server/audit/audit.service.ts` |
| Audit results UI | `src/components/audit-workspace.tsx`, `mention-rate-report.tsx`, `audit-brief-view.tsx` |
| Marketing skill content | `src/lib/marketing-skills-seed.ts` |
| Marketing skills UI | `src/components/marketing-skills-view.tsx`, `marketing-skill-modal.tsx` |
| Stand desk leads list | `src/app/stand-desk/page.tsx`, `src/components/stand-desk-view.tsx` |
| Adhoc batch reports | `/adhoc`, `src/components/adhoc-reports-view.tsx` |
| Switch Azure / Gemini | `/stand-desk/settings`, `src/server/ai/runtime-settings.ts` |

## Verify before shipping

```bash
npm run lint
npm run build
```

Then smoke-test locally with `npm run dev`: submit the landing form, confirm `/audit` auto-runs
and renders personas + prompts, and confirm a doc appears in Firestore `tmf_scrunch_leads`
with `lastAudit` set (and a new line in gitignored `data/leads.jsonl`). Unlock `/stand-desk`
and `/adhoc` with `LEADS_ADMIN_SECRET` and confirm the lead lists.
