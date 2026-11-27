"use client";

import type { ReactNode } from "react";
import type { AeoAuditReport } from "@/lib/audit-types";

function readinessStyle(rating: AeoAuditReport["readiness"] | undefined) {
  switch (rating) {
    case "Strong":
      return { dot: "bg-emerald-500", text: "text-emerald-800", bg: "bg-emerald-50 border-emerald-200" };
    case "At risk":
      return { dot: "bg-red-500", text: "text-red-800", bg: "bg-red-50 border-red-200" };
    default:
      return { dot: "bg-amber-500", text: "text-amber-900", bg: "bg-amber-50 border-amber-200" };
  }
}

function promptsToCsv(report: AeoAuditReport): string {
  const cell = (value: string) => `"${value.replace(/"/g, '""')}"`;
  const header = "Prompt,Persona,Topic,Stage,Branded";
  const rows = report.prompts.map((p) =>
    [cell(p.prompt), cell(p.persona), cell(p.topic), cell(p.stage), cell(p.branded ? "yes" : "no")].join(","),
  );
  return [header, ...rows].join("\n");
}

export function downloadPromptsCsv(report: AeoAuditReport) {
  const csv = promptsToCsv(report);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${report.brandName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-aeo-audit-prompts.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** Personas, topics, competitors, and sample prompts from a saved audit. */
export function AuditBriefView({ report }: { report: AeoAuditReport }) {
  const style = readinessStyle(report.readiness);
  const hasBrief =
    report.personas.length > 0 ||
    report.prompts.length > 0 ||
    report.topics.length > 0 ||
    report.competitors.length > 0 ||
    Boolean(report.description);

  if (!hasBrief) return null;

  return (
    <div className="space-y-6">
      {report.readinessSummary ? (
        <section className={`rounded-2xl border p-5 ${style.bg}`}>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`h-2.5 w-2.5 rounded-full ${style.dot}`} />
            <p className={`text-sm font-semibold ${style.text}`}>AEO/GEO readiness: {report.readiness}</p>
          </div>
          <p className="mt-2 text-sm leading-6 text-zinc-700">{report.readinessSummary}</p>
        </section>
      ) : null}

      <section className="rounded-2xl border border-[#ece4ff] bg-white p-5">
        <h2 className="font-serif text-xl font-semibold">
          {report.brandName}
          {report.primaryCountryLabel ? (
            <span className="ml-2 text-sm font-normal text-zinc-500">· {report.primaryCountryLabel}</span>
          ) : null}
        </h2>
        {report.description ? <p className="mt-2 text-sm leading-7 text-zinc-600">{report.description}</p> : null}
        <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <Stat label="Topics" value={report.counts.topics} />
          <Stat label="Personas" value={report.counts.personas} />
          <Stat label="Competitors" value={report.counts.competitors} />
          <Stat label="Sample prompts" value={report.counts.prompts} />
          <Stat label="Non-branded %" value={`${report.counts.nonBrandedPct}%`} />
          <Stat label="AI platforms" value={report.counts.platforms} />
        </dl>
      </section>

      <TableBlock
        title="Who's asking about you"
        subtitle="Personas an AI assistant would infer from your market"
        headers={["Persona", "Description"]}
        rows={report.personas.map((p) => [p.name, p.description])}
      />

      <TableBlock
        title="Topics you'd be asked about"
        headers={["Topic", "Description"]}
        rows={report.topics.map((t) => [t.name, t.description])}
      />

      <TableBlock
        title="Who AI names alongside you"
        headers={["Competitor", "Website", "Why they'd come up"]}
        rows={report.competitors.map((c) => [c.name, c.website, c.whyInScope])}
      />

      <TableBlock
        title="Sample prompts people actually type"
        headers={["Prompt", "Persona", "Topic", "Stage", "Branded"]}
        rows={report.prompts.map((p) => [p.prompt, p.persona, p.topic, p.stage, p.branded ? "yes" : "no"])}
        action={
          report.prompts.length > 0 ? (
            <button
              type="button"
              onClick={() => downloadPromptsCsv(report)}
              className="rounded-[0.625rem] border border-zinc-200 px-3 py-1.5 text-xs font-semibold"
            >
              Download sample prompts (CSV)
            </button>
          ) : null
        }
      />

      <TableBlock
        title="Hypotheses to test with a live Scrunch monitor"
        headers={["We'd expect", "Because", "Confirmed by", "Refuted by"]}
        rows={report.hypotheses.map((h) => [h.expect, h.because, h.confirmedBy, h.refutedBy])}
      />
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-xl bg-zinc-50 px-3 py-2">
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className="font-semibold text-[#212121]">{value}</dd>
    </div>
  );
}

function TableBlock({
  title,
  subtitle,
  headers,
  rows,
  action,
}: {
  title: string;
  subtitle?: string;
  headers: string[];
  rows: string[][];
  action?: ReactNode;
}) {
  if (rows.length === 0) return null;
  return (
    <section className="rounded-2xl border border-[#ece4ff] bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-serif text-xl font-semibold">{title}</h2>
          {subtitle ? <p className="mt-1 text-sm text-zinc-500">{subtitle}</p> : null}
        </div>
        {action}
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead>
            <tr className="border-b text-xs uppercase tracking-wide text-zinc-500">
              {headers.map((h) => (
                <th key={h} className="py-2 pr-3 font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i} className="border-b border-zinc-100 align-top">
                {row.map((cell, j) => (
                  <td key={j} className="py-2 pr-3 text-zinc-700">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
