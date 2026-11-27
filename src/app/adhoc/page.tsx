/** Staff-only batch reports. Same passcode as /stand-desk. Not in the public nav. */
import type { Metadata } from "next";
import { AdhocReportsView } from "@/components/adhoc-reports-view";
import { adhocEventName } from "@/lib/adhoc";
import { SITE } from "@/lib/site-config";

export const metadata: Metadata = {
  title: `${adhocEventName()} · ${SITE.companyName} + ${SITE.productName}`,
  robots: { index: false, follow: false },
};

export default function AdhocReportsPage() {
  return <AdhocReportsView />;
}
