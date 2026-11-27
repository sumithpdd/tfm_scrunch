/**
 * Firestore collection ids. The `tmf_` prefix is historical (the original booth
 * name). Public audits, adhoc batches, and stand-desk data all share these.
 */
export const TMF_EVENT_CODE = "TMF";

export const LEADS_COLLECTION = "tmf_scrunch_leads";
export const REPORTS_COLLECTION = "tmf_scrunch_reports";
export const PDFS_COLLECTION = "tmf_scrunch_pdfs";
export const AUDIT_EVENTS_COLLECTION = "tmf_scrunch_audit_events";
export const SETTINGS_COLLECTION = "tmf_scrunch_settings";
export const SETTINGS_DOC_ID = "app";
export const PDFS_STORAGE_PREFIX = "tmf_scrunch_pdfs";

/** Previous names — reads still fall back here so older booth docs are not lost. */
export const LEGACY_LEADS_COLLECTION = "TFM_Scrunch_leads";
export const LEGACY_REPORTS_COLLECTION = "TFM_Scrunch_reports";
