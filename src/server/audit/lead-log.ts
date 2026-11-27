import "server-only";
import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { FieldValue, type DocumentData, type Timestamp } from "firebase-admin/firestore";
import {
  emptyAuditReport,
  type AeoAuditCompetitor,
  type AeoAuditHypothesis,
  type AeoAuditPersona,
  type AeoAuditPrompt,
  type AeoAuditReport,
  type AeoAuditTopic,
  type AeoLead,
  type MentionRateSnapshot,
  type StoredBoothLead,
  type VisibilityBrief,
} from "@/lib/audit-types";
import { ADHOC_EVENT_CODE, adhocEventName } from "@/lib/adhoc";
import { parseGeminiUsage } from "@/lib/gemini-usage";
import type { ScrunchBrandSetupDoc } from "@/lib/scrunch-setup-types";
import {
  type BoothEventCode,
  boothEventName,
  DEFAULT_BOOTH_EVENT,
  parseBoothEventCode,
} from "@/lib/booth-events";
import { emailLooksValid, normalizeEmail } from "@/lib/email";
import { SITE } from "@/lib/site-config";
import { LEADS_COLLECTION, LEGACY_LEADS_COLLECTION } from "@/lib/tmf-store";
import { getAdminDb, isServerFirestoreAvailable } from "@/server/db/firestore-admin";

/**
 * Lead + report persistence. Primary store is Firestore `tmf_scrunch_leads`.
 *
 * Document ids:
 * - Public / booth (`logLead`) — `boothLeadDocId(website, event)`. Same site +
 *   event overwrites the row (keeps `createdAt`, bumps `updatedAt` / `auditCount`).
 * - Adhoc staff batch (`logAdhocLead`) — `adhocLeadDocId(website, batchId)`.
 *   A later batch of the same URL is a **new** document so history is kept.
 *   Regenerate (`saveLeadAuditResult`) updates that same id in place.
 *
 * Always write `lastAudit` (full brief). `lastReport` and `lastVisibility` are
 * slices of the same generate call — they are not a substitute for personas/prompts.
 *
 * Local `data/leads.jsonl` is a booth-day fallback if Firebase is misconfigured.
 * Public audit writes never fail the visitor response.
 */
export { LEADS_COLLECTION };

const LOG_DIR = path.join(process.cwd(), "data");
const LOG_FILE = path.join(LOG_DIR, "leads.jsonl");

export function matchHostFromUrl(url: string): string {
  try {
    const host = new URL(url.startsWith("http") ? url : `https://${url}`).hostname;
    return host.replace(/^www\./i, "").toLowerCase();
  } catch {
    return url
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/^www\./i, "")
      .replace(/\/.*$/, "");
  }
}

/** Firestore doc id for a booth lead / report — one document per website. */
export function websiteDocId(website: string): string {
  const host = matchHostFromUrl(website);
  return (host || "unknown-site").replace(/\//g, "_");
}

/** TFM keeps the existing website id so current records stay put. Other events prefix the host. */
export function boothLeadDocId(website: string, eventCode: BoothEventCode = DEFAULT_BOOTH_EVENT): string {
  const host = websiteDocId(website);
  if (eventCode === "TFM") return host;
  return `${eventCode.toLowerCase()}_${host}`;
}

/** One Firestore doc per adhoc run so timestamps and history are kept. */
export function adhocLeadDocId(website: string, batchId: string): string {
  const host = websiteDocId(website);
  const stamp = batchId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40) || "batch";
  return `adhoc_${host}_${stamp}`;
}

/** @deprecated Email was the old key. Kept to read leftover docs. */
export function leadDocId(email: string): string {
  return email.trim().toLowerCase().replace(/\//g, "_");
}

async function upsertFirestoreLead(
  lead: AeoLead,
  brandName: string,
  website: string,
  lastReport?: MentionRateSnapshot | null,
  eventCode: BoothEventCode = DEFAULT_BOOTH_EVENT,
  lastAudit?: AeoAuditReport | null,
) {
  if (!isServerFirestoreAvailable()) {
    console.warn("[lead-log] Firestore not configured — skipping tmf_scrunch_leads write");
    return;
  }

  const email = lead.email.trim().toLowerCase();
  const matchHost = matchHostFromUrl(website);
  const code = parseBoothEventCode(eventCode);
  const ref = getAdminDb().collection(LEADS_COLLECTION).doc(boothLeadDocId(website, code));
  const existing = await ref.get();
  const now = FieldValue.serverTimestamp();

  await ref.set(
    {
      name: lead.name.trim(),
      company: lead.company.trim(),
      email,
      auditedBrand: brandName.trim(),
      auditedWebsite: website.trim(),
      matchHost,
      eventCode: code,
      eventName: boothEventName(code),
      consentAccepted: true,
      marketingUse: false,
      dataRetentionDays: SITE.dataRetentionDays,
      updatedAt: now,
      auditCount: FieldValue.increment(1),
      ...(existing.exists ? {} : { createdAt: now }),
      ...(existing.exists && existing.data()?.consentAt
        ? {}
        : {
            consentAt: now,
            retainUntil: new Date(
              Date.now() + SITE.dataRetentionDays * 24 * 60 * 60 * 1000,
            ).toISOString(),
          }),
      ...(lastReport ? { lastReport } : {}),
      ...(lastAudit ? { lastAudit: toFirestoreJson(lastAudit) } : {}),
      ...(lastAudit?.visibility ? { lastVisibility: toFirestoreJson(lastAudit.visibility) } : {}),
    },
    { merge: true },
  );
}

async function appendLocalLead(lead: AeoLead, brandName: string, website: string) {
  await mkdir(LOG_DIR, { recursive: true });
  const at = new Date().toISOString();
  const row = {
    at,
    createdAt: at,
    updatedAt: at,
    name: lead.name,
    company: lead.company,
    email: lead.email,
    auditedBrand: brandName,
    auditedWebsite: website,
    eventCode: DEFAULT_BOOTH_EVENT,
    consentAccepted: true,
    marketingUse: false,
    dataRetentionDays: SITE.dataRetentionDays,
  };
  await appendFile(LOG_FILE, `${JSON.stringify(row)}\n`, "utf8");
}

function toIso(value: unknown): string {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (typeof value === "object" && value !== null && "toDate" in value) {
    try {
      return (value as Timestamp).toDate().toISOString();
    } catch {
      return "";
    }
  }
  return "";
}

function asCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function asSnapshot(value: unknown): MentionRateSnapshot | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Record<string, unknown>;
  const citationPrompts = Array.isArray(data.citationPrompts)
    ? data.citationPrompts
        .map((item) => {
          if (!item || typeof item !== "object") return null;
          const row = item as Record<string, unknown>;
          const prompt = String(row.prompt ?? "").trim();
          if (!prompt) return null;
          return { prompt, note: String(row.note ?? "") };
        })
        .filter((row): row is MentionRateSnapshot["citationPrompts"][number] => Boolean(row))
    : [];
  const mentionRates = Array.isArray(data.mentionRates)
    ? data.mentionRates
        .map((item) => {
          if (!item || typeof item !== "object") return null;
          const row = item as Record<string, unknown>;
          const name = String(row.name ?? "").trim();
          if (!name) return null;
          return {
            name,
            website: String(row.website ?? ""),
            estimatedPct: asCount(row.estimatedPct),
            isAuditedBrand: Boolean(row.isAuditedBrand),
          };
        })
        .filter((row): row is MentionRateSnapshot["mentionRates"][number] => Boolean(row))
    : [];
  if (!citationPrompts.length && !mentionRates.length) return null;
  const usage = parseGeminiUsage(data.usage);
  return {
    brandName: String(data.brandName ?? ""),
    website: String(data.website ?? ""),
    citationPrompts,
    mentionRates,
    generatedAt: String(data.generatedAt ?? ""),
    ...(usage ? { usage } : {}),
  };
}

function asVisibility(value: unknown): VisibilityBrief | null {
  if (!value || typeof value !== "object") return null;
  const data = value as VisibilityBrief;
  if (typeof data.score !== "number" || !Number.isFinite(data.score)) return null;
  return data;
}

function asNamedRows<T extends { name: string }>(
  value: unknown,
  mapRow: (row: Record<string, unknown>) => T | null,
): T[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      return mapRow(item as Record<string, unknown>);
    })
    .filter((row): row is T => Boolean(row));
}

/** Rehydrate `lastAudit` from Firestore JSON. Returns null if personas/prompts/topics are all empty. */
function asAuditReport(value: unknown, brandName: string, website: string): AeoAuditReport | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Record<string, unknown>;
  const personas = asNamedRows<AeoAuditPersona>(data.personas, (row) => {
    const name = String(row.name ?? "").trim();
    if (!name) return null;
    return { name, description: String(row.description ?? "") };
  });
  const topics = asNamedRows<AeoAuditTopic>(data.topics, (row) => {
    const name = String(row.name ?? "").trim();
    if (!name) return null;
    return { name, description: String(row.description ?? "") };
  });
  const competitors = asNamedRows<AeoAuditCompetitor>(data.competitors, (row) => {
    const name = String(row.name ?? "").trim();
    if (!name) return null;
    return { name, website: String(row.website ?? ""), whyInScope: String(row.whyInScope ?? "") };
  });
  const prompts = Array.isArray(data.prompts)
    ? data.prompts
        .map((item) => {
          if (!item || typeof item !== "object") return null;
          const row = item as Record<string, unknown>;
          const prompt = String(row.prompt ?? "").trim();
          if (!prompt) return null;
          return {
            prompt,
            persona: String(row.persona ?? ""),
            topic: String(row.topic ?? ""),
            stage: (String(row.stage ?? "Other") || "Other") as AeoAuditPrompt["stage"],
            branded: Boolean(row.branded),
          };
        })
        .filter((row): row is AeoAuditPrompt => Boolean(row))
    : [];
  if (!personas.length && !prompts.length && !topics.length) return null;

  const hypotheses: AeoAuditHypothesis[] = Array.isArray(data.hypotheses)
    ? data.hypotheses
        .map((item) => {
          if (!item || typeof item !== "object") return null;
          const row = item as Record<string, unknown>;
          return {
            expect: String(row.expect ?? ""),
            because: String(row.because ?? ""),
            confirmedBy: String(row.confirmedBy ?? ""),
            refutedBy: String(row.refutedBy ?? ""),
          };
        })
        .filter((row): row is AeoAuditHypothesis => Boolean(row?.expect))
    : [];

  const empty = emptyAuditReport(String(data.brandName ?? brandName), String(data.website ?? website));
  const snapshot = asSnapshot(data);
  const counts = data.counts && typeof data.counts === "object" ? (data.counts as Record<string, unknown>) : {};
  const readiness = String(data.readiness ?? "");
  return {
    ...empty,
    brandName: String(data.brandName ?? brandName),
    website: String(data.website ?? website),
    primaryCountry: String(data.primaryCountry ?? ""),
    primaryCountryLabel: String(data.primaryCountryLabel ?? ""),
    description: String(data.description ?? ""),
    readiness: readiness === "Strong" || readiness === "At risk" ? readiness : "Developing",
    readinessSummary: String(data.readinessSummary ?? ""),
    competitors,
    personas,
    topics,
    prompts,
    hypotheses,
    citationPrompts: snapshot?.citationPrompts ?? empty.citationPrompts,
    mentionRates: snapshot?.mentionRates ?? empty.mentionRates,
    visibility: asVisibility(data.visibility),
    counts: {
      topics: asCount(counts.topics) || topics.length,
      personas: asCount(counts.personas) || personas.length,
      competitors: asCount(counts.competitors) || competitors.length,
      prompts: asCount(counts.prompts) || prompts.length,
      nonBrandedPct: asCount(counts.nonBrandedPct),
      platforms: asCount(counts.platforms) || 9,
    },
    source: data.source === "gemini" || data.source === "azure-openai" ? data.source : empty.source,
    ...(typeof data.fetchWarning === "string" && data.fetchWarning ? { fetchWarning: data.fetchWarning } : {}),
    ...(snapshot?.usage ? { usage: snapshot.usage } : {}),
  };
}

function mapLeadDoc(id: string, data: DocumentData): StoredBoothLead {
  const lastReport = asSnapshot(data.lastReport);
  return {
    id,
    name: String(data.name ?? ""),
    company: String(data.company ?? ""),
    email: String(data.email ?? ""),
    aeName: String(data.aeName ?? ""),
    aeEmail: String(data.aeEmail ?? ""),
    auditedBrand: String(data.auditedBrand ?? ""),
    auditedWebsite: String(data.auditedWebsite ?? ""),
    eventCode: parseBoothEventCode(String(data.eventCode ?? "")),
    eventName: String(data.eventName ?? boothEventName(parseBoothEventCode(String(data.eventCode ?? "")))),
    scrunchOrgId: String(data.scrunchOrgId ?? ""),
    scrunchBrandId: String(data.scrunchBrandId ?? ""),
    scrunchBrandName: String(data.scrunchBrandName ?? ""),
    createdAt: toIso(data.createdAt),
    updatedAt: toIso(data.updatedAt),
    generatedAt: toIso(data.generatedAt) || lastReport?.generatedAt || "",
    batchId: String(data.batchId ?? ""),
    auditCount: asCount(data.auditCount),
    lastReport,
    lastVisibility: asVisibility(data.lastVisibility),
    lastAudit: asAuditReport(data.lastAudit, String(data.auditedBrand ?? ""), String(data.auditedWebsite ?? "")),
    hasScrunchPdf: Boolean(data.hasScrunchPdf),
    scrunchPdfFilename: String(data.scrunchPdfFilename ?? ""),
    scrunchPdfUploadedAt: toIso(data.scrunchPdfUploadedAt) || String(data.scrunchPdfUploadedAt ?? ""),
    archived: Boolean(data.archived),
    reportHidden: Boolean(data.reportHidden),
    scrunchSetup: asScrunchSetup(data.scrunchSetup),
  };
}

function asScrunchSetup(value: unknown): ScrunchBrandSetupDoc | null {
  if (!value || typeof value !== "object") return null;
  const data = value as ScrunchBrandSetupDoc;
  if (!String(data.brandName ?? "").trim()) return null;
  return data;
}

export function presentLeadForRole(
  lead: StoredBoothLead,
  role: "ae" | "super",
): StoredBoothLead | null {
  if (role === "ae") {
    lead = { ...lead, scrunchSetup: null };
  }
  if (role === "ae" && lead.archived) return null;
  if (role === "ae" && lead.reportHidden) {
    return {
      ...lead,
      lastReport: null,
      lastVisibility: null,
      lastAudit: null,
      hasScrunchPdf: false,
      scrunchPdfFilename: "",
      scrunchPdfUploadedAt: "",
      scrunchSetup: null,
    };
  }
  return lead;
}

async function readLeadsFrom(collection: string): Promise<StoredBoothLead[]> {
  const snap = await getAdminDb().collection(collection).get();
  return snap.docs.map((doc) => mapLeadDoc(doc.id, doc.data()));
}

export async function listLeads(): Promise<StoredBoothLead[]> {
  if (!isServerFirestoreAvailable()) {
    throw new Error("Firestore is not configured");
  }

  await migrateUncodedLeadsToTfm();

  const byId = new Map<string, StoredBoothLead>();
  for (const lead of await readLeadsFrom(LEADS_COLLECTION)) {
    byId.set(lead.id, lead);
  }
  for (const lead of await readLeadsFrom(LEGACY_LEADS_COLLECTION)) {
    if (!byId.has(lead.id)) byId.set(lead.id, lead);
  }

  const leads = [...byId.values()];
  leads.sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt));
  return leads;
}

export async function getLeadById(id: string): Promise<StoredBoothLead | null> {
  if (!isServerFirestoreAvailable()) {
    throw new Error("Firestore is not configured");
  }
  const db = getAdminDb();
  const primary = await db.collection(LEADS_COLLECTION).doc(id).get();
  if (primary.exists) return mapLeadDoc(primary.id, primary.data() ?? {});
  const legacy = await db.collection(LEGACY_LEADS_COLLECTION).doc(id).get();
  if (legacy.exists) return mapLeadDoc(legacy.id, legacy.data() ?? {});
  return null;
}

export async function getLeadByWebsite(website: string): Promise<StoredBoothLead | null> {
  return getLeadById(websiteDocId(website));
}

export async function findLeadByWebsite(website: string): Promise<StoredBoothLead | null> {
  for (const code of ["TFM", "DMEXCO", "USERGROUP"] as BoothEventCode[]) {
    const found = await getLeadById(boothLeadDocId(website, code));
    if (found) return found;
  }
  return null;
}

/** Booth AEs can correct the visitor email without changing the website-keyed doc. */
export async function updateLeadEmail(id: string, email: string): Promise<StoredBoothLead> {
  if (!isServerFirestoreAvailable()) {
    throw new Error("Firestore is not configured");
  }
  const cleaned = email.trim().toLowerCase();
  if (!emailLooksValid(cleaned)) {
    throw new Error("A valid email is required.");
  }

  const existing = await getLeadById(id);
  if (!existing) throw new Error("Company not found.");

  const db = getAdminDb();
  const primary = await db.collection(LEADS_COLLECTION).doc(id).get();
  const collection = primary.exists ? LEADS_COLLECTION : LEGACY_LEADS_COLLECTION;
  await db.collection(collection).doc(id).set(
    { email: cleaned, updatedAt: FieldValue.serverTimestamp() },
    { merge: true },
  );

  const saved = await getLeadById(id);
  if (!saved) throw new Error("Could not save email.");
  return saved;
}

async function migrateUncodedLeadsToTfm() {
  const snap = await getAdminDb().collection(LEADS_COLLECTION).get();
  const pending = snap.docs.filter((doc) => {
    const code = String(doc.data().eventCode ?? "").trim();
    return !code;
  });
  if (pending.length === 0) return;
  const db = getAdminDb();
  const patch = { eventCode: "TFM", eventName: boothEventName("TFM") };
  for (let i = 0; i < pending.length; i += 400) {
    const batch = db.batch();
    for (const doc of pending.slice(i, i + 400)) {
      batch.set(doc.ref, patch, { merge: true });
    }
    await batch.commit();
  }
}

export async function saveScrunchIds(input: {
  id: string;
  orgId: string;
  brandId: string;
  brandName?: string;
}): Promise<StoredBoothLead> {
  if (!isServerFirestoreAvailable()) {
    throw new Error("Firestore is not configured");
  }
  const ref = getAdminDb().collection(LEADS_COLLECTION).doc(input.id);
  const existing = await ref.get();
  if (!existing.exists) throw new Error("Company not found.");
  await ref.set(
    {
      scrunchOrgId: input.orgId.trim(),
      scrunchBrandId: input.brandId.trim(),
      scrunchBrandName: input.brandName?.trim() ?? existing.data()?.scrunchBrandName ?? "",
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  const saved = await getLeadById(input.id);
  if (!saved) throw new Error("Could not save Scrunch ids.");
  return saved;
}

export async function upsertCompanyRecord(input: {
  company: string;
  website: string;
  name?: string;
  email?: string;
  eventCode?: string;
  aeName?: string;
  aeEmail?: string;
  scrunchOrgId?: string;
  scrunchBrandId?: string;
  scrunchPdf?: { filename: string; storagePath: string };
}): Promise<StoredBoothLead> {
  if (!isServerFirestoreAvailable()) {
    throw new Error("Firestore is not configured");
  }

  const website = input.website.trim();
  const company = input.company.trim();
  if (!website || !company) {
    throw new Error("Company and website are required.");
  }

  const eventCode = parseBoothEventCode(input.eventCode);
  const id = boothLeadDocId(website, eventCode);
  const ref = getAdminDb().collection(LEADS_COLLECTION).doc(id);
  const existing = await ref.get();
  const now = FieldValue.serverTimestamp();
  const uploadedAt = new Date().toISOString();

  await ref.set(
    {
      company,
      auditedBrand: company,
      auditedWebsite: website,
      matchHost: matchHostFromUrl(website),
      eventCode,
      eventName: boothEventName(eventCode),
      ...(input.scrunchOrgId?.trim() ? { scrunchOrgId: input.scrunchOrgId.trim() } : {}),
      ...(input.scrunchBrandId?.trim() ? { scrunchBrandId: input.scrunchBrandId.trim() } : {}),
      updatedAt: now,
      ...(existing.exists ? {} : { createdAt: now, auditCount: 0 }),
      ...(input.name?.trim() ? { name: input.name.trim() } : {}),
      ...(input.email?.trim() ? { email: input.email.trim().toLowerCase() } : {}),
      ...(input.aeName?.trim() ? { aeName: input.aeName.trim() } : {}),
      ...(input.aeEmail?.trim() ? { aeEmail: input.aeEmail.trim().toLowerCase() } : {}),
      ...(input.scrunchPdf
        ? {
            hasScrunchPdf: true,
            scrunchPdfFilename: input.scrunchPdf.filename,
            scrunchPdfStoragePath: input.scrunchPdf.storagePath,
            scrunchPdfUploadedAt: uploadedAt,
          }
        : {}),
    },
    { merge: true },
  );

  const saved = await getLeadById(id);
  if (!saved) throw new Error("Could not save company record.");
  return saved;
}

export async function updateLeadAe(
  id: string,
  input: { aeName: string; aeEmail: string },
): Promise<StoredBoothLead> {
  if (!isServerFirestoreAvailable()) {
    throw new Error("Firestore is not configured");
  }
  const existing = await getLeadById(id);
  if (!existing) throw new Error("Company not found.");
  const db = getAdminDb();
  const primary = await db.collection(LEADS_COLLECTION).doc(id).get();
  const collection = primary.exists ? LEADS_COLLECTION : LEGACY_LEADS_COLLECTION;
  await db.collection(collection).doc(id).set(
    {
      aeName: input.aeName.trim(),
      aeEmail: input.aeEmail.trim().toLowerCase(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  const saved = await getLeadById(id);
  if (!saved) throw new Error("Could not save AE.");
  return saved;
}

function toFirestoreJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function createdByEmailForLead(lead: { aeEmail?: string; email?: string }): string {
  return (lead.aeEmail || lead.email || "").trim().toLowerCase();
}

export async function saveLeadScrunchSetup(
  id: string,
  setup: ScrunchBrandSetupDoc,
): Promise<StoredBoothLead> {
  if (!isServerFirestoreAvailable()) {
    throw new Error("Firestore is not configured");
  }
  const existing = await getLeadById(id);
  if (!existing) throw new Error("Company not found.");
  const db = getAdminDb();
  const primary = await db.collection(LEADS_COLLECTION).doc(id).get();
  const collection = primary.exists ? LEADS_COLLECTION : LEGACY_LEADS_COLLECTION;
  const createdBy = setup.createdByEmail || setup.createdByUid || createdByEmailForLead(existing);
  const cleanSetup = toFirestoreJson({
    ...setup,
    createdByUid: createdBy,
    createdByEmail: createdBy,
    scrunchOrgId: setup.scrunchOrgId || existing.scrunchOrgId || "",
    scrunchBrandId: setup.scrunchBrandId || existing.scrunchBrandId || "",
  });
  await db.collection(collection).doc(id).set(
    {
      scrunchSetup: cleanSetup,
      scrunchOrgId: cleanSetup.scrunchOrgId || existing.scrunchOrgId || "",
      scrunchBrandId: cleanSetup.scrunchBrandId || existing.scrunchBrandId || "",
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  const saved = await getLeadById(id);
  if (!saved) throw new Error("Could not save Scrunch setup.");
  return saved;
}

export async function setLeadModeration(input: {
  id: string;
  archived?: boolean;
  reportHidden?: boolean;
}): Promise<StoredBoothLead> {
  if (!isServerFirestoreAvailable()) {
    throw new Error("Firestore is not configured");
  }
  const ref = getAdminDb().collection(LEADS_COLLECTION).doc(input.id);
  const existing = await ref.get();
  if (!existing.exists) throw new Error("Company not found.");
  const now = FieldValue.serverTimestamp();
  const patch: Record<string, unknown> = { updatedAt: now };
  if (input.archived !== undefined) {
    patch.archived = input.archived;
    patch.archivedAt = input.archived ? now : FieldValue.delete();
  }
  if (input.reportHidden !== undefined) {
    patch.reportHidden = input.reportHidden;
    patch.reportHiddenAt = input.reportHidden ? now : FieldValue.delete();
  }
  await ref.set(patch, { merge: true });
  const saved = await getLeadById(input.id);
  if (!saved) throw new Error("Could not update company.");
  return saved;
}

export async function removeLead(id: string): Promise<void> {
  if (!isServerFirestoreAvailable()) {
    throw new Error("Firestore is not configured");
  }
  const ref = getAdminDb().collection(LEADS_COLLECTION).doc(id);
  const existing = await ref.get();
  if (!existing.exists) throw new Error("Company not found.");
  await ref.delete();
}

export async function listAdhocLeads(): Promise<StoredBoothLead[]> {
  if (!isServerFirestoreAvailable()) {
    throw new Error("Firestore is not configured");
  }
  const snap = await getAdminDb().collection(LEADS_COLLECTION).where("eventCode", "==", ADHOC_EVENT_CODE).get();
  const leads = snap.docs.map((doc) => mapLeadDoc(doc.id, doc.data()));
  leads.sort((a, b) =>
    (b.generatedAt || b.createdAt || b.updatedAt).localeCompare(a.generatedAt || a.createdAt || a.updatedAt),
  );
  return leads;
}

export async function retagLeadAsAdhoc(input: {
  id: string;
  brandName?: string;
  lastVisibility?: VisibilityBrief | null;
}): Promise<StoredBoothLead> {
  if (!isServerFirestoreAvailable()) {
    throw new Error("Firestore is not configured");
  }
  const existing = await getLeadById(input.id);
  if (!existing) throw new Error("Report not found.");

  const db = getAdminDb();
  const primary = await db.collection(LEADS_COLLECTION).doc(input.id).get();
  const collection = primary.exists ? LEADS_COLLECTION : LEGACY_LEADS_COLLECTION;
  const brandName = input.brandName?.trim() || existing.auditedBrand || existing.company;
  const generatedAt = existing.generatedAt || existing.lastReport?.generatedAt || "";
  const batchId =
    existing.batchId ||
    generatedAt.replace(/[-:.]/g, "") ||
    existing.updatedAt.replace(/[-:.]/g, "");
  const lastReport = existing.lastReport
    ? { ...existing.lastReport, brandName: brandName || existing.lastReport.brandName }
    : existing.lastReport;

  await db.collection(collection).doc(input.id).set(
    {
      name: SITE.adhocOwnerName,
      company: brandName,
      email: SITE.adhocOwnerEmail,
      aeName: SITE.adhocOwnerName,
      aeEmail: SITE.adhocOwnerEmail,
      auditedBrand: brandName,
      eventCode: ADHOC_EVENT_CODE,
      eventName: adhocEventName(),
      batchId,
      updatedAt: FieldValue.serverTimestamp(),
      ...(generatedAt ? { generatedAt } : {}),
      ...(lastReport ? { lastReport } : {}),
      ...(input.lastVisibility ? { lastVisibility: toFirestoreJson(input.lastVisibility) } : {}),
    },
    { merge: true },
  );

  const saved = await getLeadById(input.id);
  if (!saved) throw new Error("Could not update adhoc report.");
  return saved;
}

export async function saveLeadAuditResult(input: {
  id: string;
  brandName: string;
  lastReport: MentionRateSnapshot;
  lastVisibility?: VisibilityBrief | null;
  lastAudit?: AeoAuditReport | null;
  email?: string;
}): Promise<StoredBoothLead> {
  if (!isServerFirestoreAvailable()) {
    throw new Error("Firestore is not configured");
  }
  const existing = await getLeadById(input.id);
  if (!existing) throw new Error("Report not found.");
  const db = getAdminDb();
  const primary = await db.collection(LEADS_COLLECTION).doc(input.id).get();
  const collection = primary.exists ? LEADS_COLLECTION : LEGACY_LEADS_COLLECTION;
  const generatedAt = input.lastReport.generatedAt || new Date().toISOString();
  const email = input.email?.trim() ? normalizeEmail(input.email) : "";
  if (email && !emailLooksValid(email)) {
    throw new Error("Enter a valid email.");
  }
  await db.collection(collection).doc(input.id).set(
    {
      auditedBrand: input.brandName.trim() || existing.auditedBrand,
      lastReport: input.lastReport,
      generatedAt,
      updatedAt: FieldValue.serverTimestamp(),
      auditCount: FieldValue.increment(1),
      ...(input.lastVisibility ? { lastVisibility: toFirestoreJson(input.lastVisibility) } : {}),
      ...(input.lastAudit ? { lastAudit: toFirestoreJson(input.lastAudit) } : {}),
      ...(email
        ? { email, aeEmail: email }
        : {}),
    },
    { merge: true },
  );
  const saved = await getLeadById(input.id);
  if (!saved) throw new Error("Could not save report.");
  return saved;
}

export async function logAdhocLead(input: {
  website: string;
  brandName: string;
  batchId: string;
  lastReport: MentionRateSnapshot;
  lastVisibility?: VisibilityBrief | null;
  lastAudit?: AeoAuditReport | null;
  email?: string;
}): Promise<StoredBoothLead> {
  if (!isServerFirestoreAvailable()) {
    throw new Error("Firestore is not configured");
  }

  const website = input.website.trim();
  const brandName = input.brandName.trim() || brandGuessFallback(website);
  const batchId = input.batchId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);
  const email = normalizeEmail(input.email || SITE.adhocOwnerEmail);
  if (!website || !batchId) {
    throw new Error("Website and batch id are required.");
  }
  if (!emailLooksValid(email)) {
    throw new Error("Enter a valid email.");
  }

  const id = adhocLeadDocId(website, batchId);
  const generatedAt = input.lastReport.generatedAt || new Date().toISOString();
  const now = FieldValue.serverTimestamp();
  const lead: AeoLead = {
    name: SITE.adhocOwnerName,
    company: brandName,
    email,
  };

  await getAdminDb()
    .collection(LEADS_COLLECTION)
    .doc(id)
    .set({
      name: lead.name,
      company: lead.company,
      email: lead.email.trim().toLowerCase(),
      aeName: lead.name,
      aeEmail: lead.email.trim().toLowerCase(),
      auditedBrand: brandName,
      auditedWebsite: website,
      matchHost: matchHostFromUrl(website),
      eventCode: ADHOC_EVENT_CODE,
      eventName: boothEventName(ADHOC_EVENT_CODE),
      batchId,
      consentAccepted: true,
      marketingUse: false,
      dataRetentionDays: SITE.dataRetentionDays,
      createdAt: now,
      updatedAt: now,
      generatedAt,
      auditCount: 1,
      lastReport: input.lastReport,
      ...(input.lastVisibility ? { lastVisibility: toFirestoreJson(input.lastVisibility) } : {}),
      ...(input.lastAudit ? { lastAudit: toFirestoreJson(input.lastAudit) } : {}),
      consentAt: now,
      retainUntil: new Date(Date.now() + SITE.dataRetentionDays * 24 * 60 * 60 * 1000).toISOString(),
    });

  try {
    await appendLocalLead(lead, brandName, website);
  } catch (err) {
    console.error("[lead-log] could not write local leads.jsonl", err);
  }

  const saved = await getLeadById(id);
  if (!saved) throw new Error("Could not save adhoc report.");
  return saved;
}

function brandGuessFallback(website: string): string {
  const host = matchHostFromUrl(website);
  const stem = host.split(".")[0] ?? host;
  if (!stem) return host || website;
  return stem.charAt(0).toUpperCase() + stem.slice(1);
}

export async function logLead(
  lead: AeoLead,
  brandName: string,
  website: string,
  lastReport?: MentionRateSnapshot | null,
  eventCode: BoothEventCode = DEFAULT_BOOTH_EVENT,
  lastAudit?: AeoAuditReport | null,
) {
  try {
    await upsertFirestoreLead(lead, brandName, website, lastReport, eventCode, lastAudit);
  } catch (err) {
    console.error("[lead-log] could not write tmf_scrunch_leads", err);
  }

  try {
    await appendLocalLead(lead, brandName, website);
  } catch (err) {
    console.error("[lead-log] could not write local leads.jsonl", err);
  }
}
