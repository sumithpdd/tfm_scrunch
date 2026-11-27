import { NextRequest, NextResponse } from "next/server";
import { getStandDeskRole } from "@/server/admin/stand-desk-auth";
import { listAdhocLeads, presentLeadForRole } from "@/server/audit/lead-log";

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
