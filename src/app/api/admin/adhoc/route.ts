import { NextRequest, NextResponse } from "next/server";
import { getStandDeskRole } from "@/server/admin/stand-desk-auth";
import { getLeadById, listAdhocLeads, presentLeadForRole, retagLeadAsAdhoc } from "@/server/audit/lead-log";
import { getVisibilityReportByWebsite } from "@/server/audit/report-store";

export async function GET(request: NextRequest) {
  const role = getStandDeskRole(request);
  if (!role) {
    return NextResponse.json({ success: false, error: "Unlock required." }, { status: 401 });
  }

  try {
    const leads = (await listAdhocLeads())
      .map((lead) => presentLeadForRole(lead, role))
      .filter((lead): lead is NonNullable<typeof lead> => Boolean(lead));
    return NextResponse.json(
      { success: true, role, leads },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ success: false, error: msg }, { status: 502 });
  }
}

export async function POST(request: NextRequest) {
  const role = getStandDeskRole(request);
  if (!role) {
    return NextResponse.json({ success: false, error: "Unlock required." }, { status: 401 });
  }

  try {
    const body = (await request.json()) as { fromLeadId?: string; brandName?: string };
    const fromLeadId = body.fromLeadId?.trim() ?? "";
    if (!fromLeadId) {
      return NextResponse.json({ success: false, error: "fromLeadId is required." }, { status: 400 });
    }

    const existing = await getLeadById(fromLeadId);
    if (!existing) {
      return NextResponse.json({ success: false, error: "Report not found." }, { status: 404 });
    }

    const visibilityReport = existing.auditedWebsite
      ? await getVisibilityReportByWebsite(existing.auditedWebsite, existing.email).catch(() => null)
      : null;

    const lead = await retagLeadAsAdhoc({
      id: fromLeadId,
      brandName: body.brandName,
      lastVisibility: existing.lastVisibility ?? visibilityReport?.visibility ?? null,
    });
    return NextResponse.json({ success: true, lead }, { headers: { "Cache-Control": "no-store" } });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ success: false, error: msg }, { status: 400 });
  }
}
