"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { adhocEventName, compactBatchId, MAX_ADHOC_URLS, parseAuditUrls } from "@/lib/adhoc";
import { emptyAuditReport, type AeoAuditReport, type StoredBoothLead } from "@/lib/audit-types";
import { emailLooksValid } from "@/lib/email";
import { SITE } from "@/lib/site-config";
import type { StandDeskRole } from "@/lib/stand-desk";
import { AuditBriefView } from "@/components/audit-brief-view";
import { GenerationWaitPanel } from "@/components/generation-wait-panel";
import { MentionRateReportFromSnapshot } from "@/components/mention-rate-report";
import { VisibilityBriefView } from "@/components/visibility-brief";

type VisitFilter = "all" | "today";
type SortKey = "generated" | "created" | "updated" | "website";
type SortDir = "asc" | "desc";
type RunStatus = "queued" | "running" | "ok" | "error" | "stopped";

type RunItem = {
  website: string;
  status: RunStatus;
  error?: string;
  leadId?: string;
  generatedAt?: string;
};

const inputClass =
  "w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm text-zinc-900 outline-none focus:border-[#6e3fff] focus:ring-2 focus:ring-[#6e3fff]/20";

function isToday(iso: string): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  const now = new Date();
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

function formatWhen(iso: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });
}

function hostLabel(website: string): string {
  return website.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/$/, "") || "—";
}

function stampOf(lead: StoredBoothLead): string {
  return lead.generatedAt || lead.createdAt || lead.updatedAt;
}

function inDateRange(iso: string, from: string, to: string): boolean {
  if (!from && !to) return true;
  if (!iso) return false;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return false;
  if (from) {
    const start = new Date(`${from}T00:00:00`).getTime();
    if (t < start) return false;
  }
  if (to) {
    const end = new Date(`${to}T23:59:59.999`).getTime();
    if (t > end) return false;
  }
  return true;
}

function statusStyle(status: RunStatus): string {
  if (status === "ok") return "bg-emerald-50 text-emerald-800 border-emerald-200";
  if (status === "running") return "bg-violet-50 text-violet-800 border-violet-200";
  if (status === "error") return "bg-red-50 text-red-800 border-red-200";
  if (status === "stopped") return "bg-amber-50 text-amber-900 border-amber-200";
  return "bg-zinc-50 text-zinc-600 border-zinc-200";
}

export function AdhocReportsView() {
  const [unlocked, setUnlocked] = useState<boolean | null>(null);
  const [role, setRole] = useState<StandDeskRole | null>(null);
  const [secret, setSecret] = useState("");
  const [leads, setLeads] = useState<StoredBoothLead[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [rawUrls, setRawUrls] = useState("");
  const [running, setRunning] = useState(false);
  const [runItems, setRunItems] = useState<RunItem[]>([]);
  const [batchId, setBatchId] = useState("");
  const [query, setQuery] = useState("");
  const [visitFilter, setVisitFilter] = useState<VisitFilter>("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("generated");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [ownerEmail, setOwnerEmail] = useState<string>(SITE.adhocOwnerEmail);
  const [selectedEmail, setSelectedEmail] = useState<string>(SITE.adhocOwnerEmail);
  const [rerunningId, setRerunningId] = useState<string | null>(null);
  const stopRef = useRef(false);

  const parsedUrls = useMemo(() => parseAuditUrls(rawUrls), [rawUrls]);

  const loadLeads = useCallback(async () => {
    const res = await fetch("/api/admin/adhoc", { cache: "no-store" });
    const data = (await res.json()) as {
      success?: boolean;
      leads?: StoredBoothLead[];
      error?: string;
      role?: StandDeskRole;
    };
    if (res.status === 401) {
      setUnlocked(false);
      setLeads([]);
      return;
    }
    if (!res.ok || !data.success) throw new Error(data.error ?? "Could not load adhoc reports");
    setLeads(data.leads ?? []);
    if (data.role) setRole(data.role);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/admin/leads/session");
        const data = (await res.json()) as { unlocked?: boolean; role?: StandDeskRole | null };
        if (cancelled) return;
        setUnlocked(Boolean(data.unlocked));
        setRole(data.role ?? null);
        if (data.unlocked) await loadLeads();
      } catch {
        if (!cancelled) setUnlocked(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadLeads]);

  useEffect(() => {
    const lead = leads.find((row) => row.id === selectedId);
    if (!lead) return;
    setSelectedEmail(lead.email || SITE.adhocOwnerEmail);
  }, [selectedId, leads]);

  async function onUnlock(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/leads/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret }),
      });
      const data = (await res.json()) as { success?: boolean; role?: StandDeskRole; error?: string };
      if (!res.ok || !data.success) throw new Error(data.error ?? "That passcode doesn't match.");
      setUnlocked(true);
      setRole(data.role ?? null);
      setSecret("");
      await loadLeads();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function onRefresh() {
    setBusy(true);
    setError(null);
    try {
      await loadLeads();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function onGenerate() {
    const urls = parseAuditUrls(rawUrls);
    const email = ownerEmail.trim();
    if (!urls.length) {
      setError("Paste one or more public websites, separated by commas or new lines.");
      return;
    }
    if (!emailLooksValid(email)) {
      setError("Enter a valid email for these reports.");
      return;
    }
    const nextBatch = compactBatchId();
    stopRef.current = false;
    setRunning(true);
    setError(null);
    setBatchId(nextBatch);
    setRunItems(urls.map((website) => ({ website, status: "queued" })));

    for (let i = 0; i < urls.length; i += 1) {
      if (stopRef.current) {
        setRunItems((rows) =>
          rows.map((row, idx) => (idx >= i && row.status === "queued" ? { ...row, status: "stopped" } : row)),
        );
        break;
      }
      const website = urls[i];
      setRunItems((rows) => rows.map((row, idx) => (idx === i ? { ...row, status: "running" } : row)));
      try {
        const res = await fetch("/api/admin/adhoc/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ website, batchId: nextBatch, email }),
        });
        const data = (await res.json()) as {
          success?: boolean;
          error?: string;
          lead?: StoredBoothLead;
        };
        if (!res.ok || !data.success || !data.lead) {
          throw new Error(data.error ?? "Generate failed");
        }
        setRunItems((rows) =>
          rows.map((row, idx) =>
            idx === i
              ? {
                  ...row,
                  status: "ok",
                  leadId: data.lead?.id,
                  generatedAt: data.lead?.generatedAt || data.lead?.lastReport?.generatedAt,
                }
              : row,
          ),
        );
        setLeads((current) => {
          const next = [data.lead as StoredBoothLead, ...current.filter((lead) => lead.id !== data.lead?.id)];
          next.sort((a, b) => stampOf(b).localeCompare(stampOf(a)));
          return next;
        });
        setSelectedId(data.lead.id);
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e);
        setRunItems((rows) => rows.map((row, idx) => (idx === i ? { ...row, status: "error", error: message } : row)));
      }
    }

    setRunning(false);
    try {
      await loadLeads();
    } catch {
      /* keep local rows */
    }
  }

  async function onRegenerate(lead: StoredBoothLead) {
    setRerunningId(lead.id);
    setError(null);
    setSelectedId(lead.id);
    try {
      const email = (lead.id === selectedId ? selectedEmail : lead.email || ownerEmail).trim();
      if (email && !emailLooksValid(email)) {
        throw new Error("Enter a valid email for this report.");
      }
      const res = await fetch("/api/admin/leads/rerun", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: lead.id, email }),
      });
      const data = (await res.json()) as { success?: boolean; error?: string };
      if (!res.ok || !data.success) throw new Error(data.error ?? "Regenerate failed");
      await loadLeads();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRerunningId(null);
    }
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = leads.filter((lead) => {
      const stamp = stampOf(lead);
      if (visitFilter === "today" && !isToday(stamp)) return false;
      if (!inDateRange(stamp, fromDate, toDate)) return false;
      if (!q) return true;
      const hay = [
        lead.auditedBrand,
        lead.auditedWebsite,
        lead.company,
        lead.email,
        lead.batchId,
        lead.generatedAt,
        lead.createdAt,
        formatWhen(stamp),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
    const dir = sortDir === "asc" ? 1 : -1;
    rows.sort((a, b) => {
      if (sortKey === "website") {
        return dir * hostLabel(a.auditedWebsite).localeCompare(hostLabel(b.auditedWebsite));
      }
      const left =
        sortKey === "created" ? a.createdAt : sortKey === "updated" ? a.updatedAt : stampOf(a);
      const right =
        sortKey === "created" ? b.createdAt : sortKey === "updated" ? b.updatedAt : stampOf(b);
      return dir * left.localeCompare(right);
    });
    return rows;
  }, [leads, query, visitFilter, fromDate, toDate, sortKey, sortDir]);

  const selected = filtered.find((lead) => lead.id === selectedId) ?? leads.find((lead) => lead.id === selectedId) ?? null;
  const shareLead = selected
    ? { name: selected.name, company: selected.company, email: selectedEmail || selected.email }
    : null;
  const shareReport: AeoAuditReport | null = selected
    ? selected.lastAudit ?? {
        ...emptyAuditReport(
          selected.lastReport?.brandName || selected.auditedBrand,
          selected.lastReport?.website || selected.auditedWebsite,
        ),
        citationPrompts: selected.lastReport?.citationPrompts ?? [],
        mentionRates: selected.lastReport?.mentionRates ?? [],
        visibility: selected.lastVisibility,
        usage: selected.lastReport?.usage,
      }
    : null;

  const okCount = runItems.filter((row) => row.status === "ok").length;
  const failCount = runItems.filter((row) => row.status === "error").length;

  if (unlocked === null) {
    return <p className="text-sm text-zinc-500">Checking stand desk…</p>;
  }

  if (!unlocked) {
    return (
      <section className="mx-auto max-w-md rounded-[1.75rem] border border-[#ece4ff] bg-white p-8 shadow-[0_18px_45px_-28px_rgba(67,0,173,0.35)]">
        <p className="text-xs font-semibold uppercase tracking-[0.26em] text-[#6e3fff]">Stand desk</p>
        <h1 className="mt-2 font-serif text-2xl font-semibold text-[#212121]">{adhocEventName()}</h1>
        <p className="mt-3 text-sm leading-6 text-zinc-600">
          Staff only. Same passcode as the leads desk. Reports stay locked until you unlock.
        </p>
        <form onSubmit={(e) => void onUnlock(e)} className="mt-6 space-y-3">
          <label className="block text-sm font-medium text-zinc-700">
            Passcode
            <input
              type="password"
              autoComplete="current-password"
              className={`${inputClass} mt-1`}
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              required
            />
          </label>
          {error ? <p className="text-sm text-red-700">{error}</p> : null}
          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-[0.625rem] bg-[#212121] px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
          >
            {busy ? "Unlocking…" : "Unlock"}
          </button>
        </form>
      </section>
    );
  }

  return (
    <div className="space-y-5">
      <section className="rounded-[1.75rem] border border-[#ece4ff] bg-white/90 p-6 shadow-[0_18px_45px_-28px_rgba(67,0,173,0.35)]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#6e3fff]">
              Stand desk · {role === "super" ? "Super admin" : "Booth AE"}
            </p>
            <h1 className="mt-2 font-serif text-3xl font-semibold text-[#212121]">{adhocEventName()}</h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-600">
              Paste comma-separated URLs to generate one report per site. Each run is saved under
              event <span className="font-medium text-zinc-800">{adhocEventName()}</span> using the
              email below (defaults to {SITE.adhocOwnerEmail}). Regenerating a row updates that
              report in place and keeps its created timestamp.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              href="/stand-desk"
              className="rounded-[0.625rem] border border-zinc-200 px-4 py-2 text-sm font-semibold text-zinc-700"
            >
              Leads
            </Link>
            <Link
              href="/stand-desk/events"
              className="rounded-[0.625rem] border border-zinc-200 px-4 py-2 text-sm font-semibold text-zinc-700"
            >
              Audit log
            </Link>
            <button
              type="button"
              onClick={() => void onRefresh()}
              disabled={busy || running}
              className="rounded-[0.625rem] border border-zinc-200 px-4 py-2 text-sm font-semibold disabled:opacity-50"
            >
              Refresh
            </button>
          </div>
        </div>
        {error ? <p className="mt-3 text-sm text-red-700">{error}</p> : null}

        <label className="mt-5 block text-sm font-medium text-zinc-700">
          Email
          <input
            type="email"
            className={`${inputClass} mt-1`}
            value={ownerEmail}
            onChange={(e) => setOwnerEmail(e.target.value)}
            disabled={running}
            placeholder={SITE.adhocOwnerEmail}
            autoComplete="email"
          />
        </label>
        <label className="mt-4 block text-sm font-medium text-zinc-700">
          Websites
          <textarea
            className={`${inputClass} mt-1 min-h-[120px] font-mono text-[13px]`}
            placeholder="https://www.thefa.com, https://www.sitecore.com, https://scrunch.com"
            value={rawUrls}
            onChange={(e) => setRawUrls(e.target.value)}
            disabled={running}
          />
        </label>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500">
          <p>
            {parsedUrls.length} unique URL{parsedUrls.length === 1 ? "" : "s"}
            {parsedUrls.length >= MAX_ADHOC_URLS ? ` (max ${MAX_ADHOC_URLS})` : ""} · one report each ·
            sequential so we stay inside the 60s generate limit
          </p>
          {batchId ? <p className="font-mono">batch {batchId}</p> : null}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={running || parsedUrls.length === 0 || !emailLooksValid(ownerEmail)}
            onClick={() => void onGenerate()}
            className="rounded-[0.625rem] bg-[#6e3fff] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {running ? "Generating…" : `Generate ${parsedUrls.length || ""} report${parsedUrls.length === 1 ? "" : "s"}`}
          </button>
          {running ? (
            <button
              type="button"
              onClick={() => {
                stopRef.current = true;
              }}
              className="rounded-[0.625rem] border border-zinc-200 px-4 py-2 text-sm font-semibold text-zinc-700"
            >
              Stop after this URL
            </button>
          ) : null}
        </div>

        {runItems.length ? (
          <div className="mt-4 rounded-2xl border border-[#ece4ff] bg-[#faf8ff] p-4">
            <p className="text-sm font-medium text-zinc-800">
              This batch · {okCount} saved{failCount ? ` · ${failCount} failed` : ""}
            </p>
            <ul className="mt-3 space-y-2">
              {runItems.map((item) => (
                <li key={item.website} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="min-w-0 truncate font-medium text-zinc-800">{hostLabel(item.website)}</span>
                  <span className="flex flex-wrap items-center gap-2">
                    {item.generatedAt ? (
                      <span className="font-mono text-xs text-zinc-500">{formatWhen(item.generatedAt)}</span>
                    ) : null}
                    <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${statusStyle(item.status)}`}>
                      {item.status === "ok" ? "Saved" : item.status === "running" ? "Running" : item.status === "error" ? "Failed" : item.status === "stopped" ? "Stopped" : "Queued"}
                    </span>
                  </span>
                  {item.error ? <p className="w-full text-xs text-red-700">{item.error}</p> : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      <section className="rounded-[1.75rem] border border-[#ece4ff] bg-white/90 p-6 shadow-[0_18px_45px_-28px_rgba(67,0,173,0.35)]">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-6">
          <label className="text-sm font-medium text-zinc-700 xl:col-span-2">
            Search
            <input
              className={`${inputClass} mt-1`}
              placeholder="Website, brand, batch, timestamp"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <label className="text-sm font-medium text-zinc-700">
            From
            <input
              type="date"
              className={`${inputClass} mt-1`}
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
            />
          </label>
          <label className="text-sm font-medium text-zinc-700">
            To
            <input
              type="date"
              className={`${inputClass} mt-1`}
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
            />
          </label>
          <label className="text-sm font-medium text-zinc-700">
            When
            <select
              className={`${inputClass} mt-1`}
              value={visitFilter}
              onChange={(e) => setVisitFilter(e.target.value as VisitFilter)}
            >
              <option value="all">All dates</option>
              <option value="today">Today</option>
            </select>
          </label>
          <label className="text-sm font-medium text-zinc-700">
            Sort
            <select
              className={`${inputClass} mt-1`}
              value={`${sortKey}:${sortDir}`}
              onChange={(e) => {
                const [key, dir] = e.target.value.split(":") as [SortKey, SortDir];
                setSortKey(key);
                setSortDir(dir);
              }}
            >
              <option value="generated:desc">Generated · newest</option>
              <option value="generated:asc">Generated · oldest</option>
              <option value="created:desc">Created · newest</option>
              <option value="created:asc">Created · oldest</option>
              <option value="updated:desc">Updated · newest</option>
              <option value="website:asc">Website A–Z</option>
            </select>
          </label>
        </div>
        <p className="mt-3 text-xs text-zinc-500">
          {filtered.length} of {leads.length} adhoc report{leads.length === 1 ? "" : "s"}
        </p>

        <div className="mt-4 overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead>
              <tr className="border-b border-zinc-200 text-xs uppercase tracking-wide text-zinc-500">
                <th className="py-2 pr-3 font-semibold">Website</th>
                <th className="py-2 pr-3 font-semibold">Brand</th>
                <th className="py-2 pr-3 font-semibold">Event</th>
                <th className="py-2 pr-3 font-semibold">Generated</th>
                <th className="py-2 pr-3 font-semibold">Created</th>
                <th className="py-2 pr-3 font-semibold">Updated</th>
                <th className="py-2 pr-3 font-semibold">Batch</th>
                <th className="py-2 pr-3 font-semibold">Owner</th>
                <th className="py-2 font-semibold"> </th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-zinc-500">
                    No adhoc reports yet. Paste URLs above to generate the first batch.
                  </td>
                </tr>
              ) : (
                filtered.map((lead) => {
                  const active = lead.id === selected?.id;
                  return (
                    <tr
                      key={lead.id}
                      className={`cursor-pointer border-b border-zinc-100 ${active ? "bg-[#f5f0ff]" : "hover:bg-zinc-50"}`}
                      onClick={() => setSelectedId(lead.id)}
                    >
                      <td className="py-2.5 pr-3 font-medium text-zinc-900">{hostLabel(lead.auditedWebsite)}</td>
                      <td className="py-2.5 pr-3 text-zinc-700">{lead.auditedBrand || lead.company || "—"}</td>
                      <td className="py-2.5 pr-3 text-zinc-700">{lead.eventName || adhocEventName()}</td>
                      <td className="py-2.5 pr-3 font-mono text-xs text-zinc-700">{formatWhen(stampOf(lead))}</td>
                      <td className="py-2.5 pr-3 font-mono text-xs text-zinc-500">{formatWhen(lead.createdAt)}</td>
                      <td className="py-2.5 pr-3 font-mono text-xs text-zinc-500">{formatWhen(lead.updatedAt)}</td>
                      <td className="py-2.5 pr-3 font-mono text-[11px] text-zinc-500">{lead.batchId || "—"}</td>
                      <td className="py-2.5 text-zinc-500">{lead.email || SITE.adhocOwnerEmail}</td>
                      <td className="py-2.5">
                        <button
                          type="button"
                          disabled={Boolean(rerunningId) || running}
                          onClick={(event) => {
                            event.stopPropagation();
                            void onRegenerate(lead);
                          }}
                          className="rounded-lg border border-zinc-200 px-2.5 py-1 text-xs font-semibold text-zinc-700 disabled:opacity-50"
                        >
                          {rerunningId === lead.id ? "Regenerating…" : "Regenerate"}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {selected ? (
        <section className="space-y-4 rounded-[1.75rem] border border-[#ece4ff] bg-white/90 p-6 shadow-[0_18px_45px_-28px_rgba(67,0,173,0.35)]">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#6e3fff]">Selected report</p>
              <h2 className="mt-2 font-serif text-2xl font-semibold text-[#212121]">
                {selected.auditedBrand || hostLabel(selected.auditedWebsite)}
              </h2>
              <p className="mt-1 text-sm text-zinc-600">{selected.auditedWebsite}</p>
              <p className="mt-2 font-mono text-xs text-zinc-500">
                Generated {formatWhen(stampOf(selected))}
                {selected.createdAt ? ` · created ${formatWhen(selected.createdAt)}` : ""}
                {selected.batchId ? ` · batch ${selected.batchId}` : ""}
              </p>
            </div>
            <button
              type="button"
              disabled={Boolean(rerunningId) || running}
              onClick={() => void onRegenerate(selected)}
              className="rounded-[0.625rem] bg-[#6e3fff] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              {rerunningId === selected.id ? "Regenerating…" : "Regenerate"}
            </button>
          </div>
          <label className="block max-w-md text-sm font-medium text-zinc-700">
            Email
            <input
              type="email"
              className={`${inputClass} mt-1`}
              value={selectedEmail}
              onChange={(e) => setSelectedEmail(e.target.value)}
              disabled={Boolean(rerunningId) || running}
              placeholder={SITE.adhocOwnerEmail}
              autoComplete="email"
            />
          </label>
          {running && runItems.some((row) => row.status === "running" && row.leadId === selected.id) ? (
            <GenerationWaitPanel active compact />
          ) : null}
          {selected.lastReport ? (
            <MentionRateReportFromSnapshot
              snapshot={selected.lastReport}
              rerunning={rerunningId === selected.id}
              onRerun={() => void onRegenerate(selected)}
              lead={{
                name: selected.name,
                company: selected.company,
                email: selectedEmail || selected.email,
              }}
              report={shareReport ?? undefined}
            />
          ) : (
            <p className="text-sm text-zinc-600">This row has no micro-audit snapshot yet.</p>
          )}
          {selected.lastVisibility ? (
            <VisibilityBriefView
              brandName={selected.auditedBrand}
              website={selected.auditedWebsite}
              visibility={selected.lastVisibility}
              lead={shareLead ?? undefined}
              report={shareReport ?? undefined}
            />
          ) : null}
          {selected.lastAudit ? (
            <AuditBriefView report={selected.lastAudit} />
          ) : (
            <p className="rounded-2xl border border-dashed border-zinc-300 bg-zinc-50 p-5 text-sm text-zinc-600">
              Personas and sample prompts were not stored on this run. Click Regenerated to restore
              them.
            </p>
          )}
        </section>
      ) : null}
    </div>
  );
}
