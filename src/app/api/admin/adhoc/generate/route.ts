/**
 * Staff-only. Generates one AEO brief from a URL and stores a new adhoc lead
 * (`adhoc_{host}_{batchId}`) under event MonthYear_Adhoc report.
 * Unlock cookie required. Sequential from the UI so we stay under maxDuration.
 */
import { NextRequest, NextResponse } from "next/server";
import { ADHOC_EVENT_CODE, adhocEventName, brandGuessFromUrl, compactBatchId } from "@/lib/adhoc";
import { snapshotFromReport } from "@/lib/audit-types";
import { emailLooksValid, normalizeEmail } from "@/lib/email";
import { SITE } from "@/lib/site-config";
import { isSafePublicUrl } from "@/lib/url-safety";
import { getStandDeskRole } from "@/server/admin/stand-desk-auth";
import { generateAeoAudit } from "@/server/audit/audit.service";
import { logAdhocLead } from "@/server/audit/lead-log";

export const maxDuration = 60;

function normalizePublicUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const href = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    return new URL(href).toString();
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest) {
  const role = getStandDeskRole(request);
  if (!role) {
    return NextResponse.json({ success: false, error: "Unlock required." }, { status: 401 });
  }

  try {
    const body = (await request.json()) as { website?: string; batchId?: string; brandName?: string; email?: string };
    const website = normalizePublicUrl(body.website ?? "");
    const batchId = String(body.batchId ?? "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40) || compactBatchId();
    const email = normalizeEmail(body.email || SITE.adhocOwnerEmail);
    if (!website || !isSafePublicUrl(website)) {
      return NextResponse.json({ success: false, error: "Enter a public http(s) website." }, { status: 400 });
    }
    if (!emailLooksValid(email)) {
      return NextResponse.json({ success: false, error: "Enter a valid email." }, { status: 400 });
    }

    const brandName = body.brandName?.trim() || brandGuessFromUrl(website);
    const { report, error } = await generateAeoAudit({ brandName, website });
    if (error && report.source === "fallback") {
      return NextResponse.json({ success: false, error, website, batchId }, { status: 502 });
    }

    const snapshot = snapshotFromReport(report);
    const lead = await logAdhocLead({
      website,
      brandName: report.brandName || brandName,
      batchId,
      email,
      lastReport: snapshot,
      lastVisibility: report.visibility,
      lastAudit: report,
    });

    return NextResponse.json(
      {
        success: true,
        eventCode: ADHOC_EVENT_CODE,
        eventName: adhocEventName(),
        ownerEmail: email,
        lead,
        report,
        snapshot,
        usage: report.usage ?? snapshot.usage ?? null,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
