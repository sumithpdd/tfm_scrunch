/**
 * Staff-only batch reports (`/adhoc`). Not a booth event — `visitor: false`.
 * Event label is `MonthYear_Adhoc report` (e.g. Nov2026_Adhoc report).
 * Default owner email is `SITE.adhocOwnerEmail`.
 */
export const ADHOC_EVENT_CODE = "ADHOC" as const;
export const MAX_ADHOC_URLS = 20;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** e.g. Nov2026_Adhoc report */
export function adhocEventName(at = new Date()): string {
  return `${MONTHS[at.getMonth()]}${at.getFullYear()}_Adhoc report`;
}

export function compactBatchId(at = new Date()): string {
  return at.toISOString().replace(/[-:.]/g, "");
}

export function brandGuessFromUrl(url: string): string {
  try {
    const host = new URL(url.startsWith("http") ? url : `https://${url}`).hostname.replace(/^www\./i, "");
    const stem = host.split(".")[0] ?? host;
    if (!stem) return host || url;
    return stem.charAt(0).toUpperCase() + stem.slice(1);
  } catch {
    return url;
  }
}

/** Comma, newline, or semicolon separated public websites. */
export function parseAuditUrls(raw: string, limit = MAX_ADHOC_URLS): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\n,;]+/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const href = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    let normalized: string;
    try {
      const parsed = new URL(href);
      if (!["http:", "https:"].includes(parsed.protocol)) continue;
      normalized = parsed.toString();
    } catch {
      continue;
    }
    const key = normalized.replace(/\/$/, "").toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(normalized);
    if (out.length >= limit) break;
  }
  return out;
}
