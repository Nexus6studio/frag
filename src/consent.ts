// Analytics consent. One localStorage key, written only when the player
// chooses. A load does not write. A corrupt record is removed and treated as
// no choice. The region list is the legal gate; the title strip is only an
// opt-in prompt for Europe time zones.

export const CONSENT_KEY = "frag:consent:v1";

/** How long Consent Mode waits for a choice before applying the regional default. */
export const CONSENT_WAIT_MS = 500;

/**
 * ISO 3166-1 alpha-2 codes of the EEA member states, then GB and CH.
 * EU 27, plus Iceland, Liechtenstein, and Norway.
 */
export const CONSENT_REGIONS: readonly string[] = [
  "AT",
  "BE",
  "BG",
  "HR",
  "CY",
  "CZ",
  "DK",
  "EE",
  "FI",
  "FR",
  "DE",
  "GR",
  "HU",
  "IE",
  "IT",
  "LV",
  "LT",
  "LU",
  "MT",
  "NL",
  "PL",
  "PT",
  "RO",
  "SK",
  "SI",
  "ES",
  "SE",
  "IS",
  "LI",
  "NO",
  "GB",
  "CH",
];

export type AnalyticsChoice = "granted" | "denied";

export interface ConsentStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface ConsentHost {
  readonly localStorage: ConsentStorage;
}

export interface RegionalConsentDefault {
  ad_storage: "denied";
  ad_user_data: "denied";
  ad_personalization: "denied";
  analytics_storage: "denied";
  region: readonly string[];
  wait_for_update: number;
}

export interface BaselineConsentDefault {
  ad_storage: "denied";
  ad_user_data: "denied";
  ad_personalization: "denied";
  analytics_storage: "granted";
}

/** Denied analytics for the EEA, the UK, and Switzerland. Ads stay denied. */
export function regionalConsentDefault(): RegionalConsentDefault {
  return {
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied",
    analytics_storage: "denied",
    region: CONSENT_REGIONS,
    wait_for_update: CONSENT_WAIT_MS,
  };
}

/** Granted analytics everywhere the regional default did not match. Ads stay denied. */
export function baselineConsentDefault(): BaselineConsentDefault {
  return {
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied",
    analytics_storage: "granted",
  };
}

export function consentStripVisible(choice: AnalyticsChoice | null, timeZone: string): boolean {
  return choice === null && timeZone.startsWith("Europe/");
}

/** Unset follows the Europe prompt. A stored choice wins in every region. */
export function analyticsToggleChecked(choice: AnalyticsChoice | null, timeZone: string): boolean {
  if (choice === "granted") return true;
  if (choice === "denied") return false;
  return !timeZone.startsWith("Europe/");
}

export function browserTimeZone(): string {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof zone === "string" ? zone : "";
  } catch {
    return "";
  }
}

function storageOf(store: ConsentHost): ConsentStorage | null {
  try {
    return store.localStorage;
  } catch {
    return null;
  }
}

function parseChoice(raw: string): AnalyticsChoice | null {
  try {
    const value = JSON.parse(raw) as { analytics?: unknown } | null;
    if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
    if (value.analytics === "granted" || value.analytics === "denied") return value.analytics;
    return null;
  } catch {
    return null;
  }
}

export function readAnalyticsChoice(store: ConsentHost = window): AnalyticsChoice | null {
  const storage = storageOf(store);
  if (!storage) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(CONSENT_KEY);
  } catch {
    return null;
  }
  if (raw == null || raw === "") return null;
  const choice = parseChoice(raw);
  if (choice) return choice;
  try {
    storage.removeItem(CONSENT_KEY);
  } catch {
    // The caller treats the record as missing. The next read tries again.
  }
  return null;
}

export function writeAnalyticsChoice(choice: AnalyticsChoice, store: ConsentHost = window): void {
  const storage = storageOf(store);
  if (!storage) return;
  try {
    storage.setItem(CONSENT_KEY, JSON.stringify({ analytics: choice }));
  } catch {
    // The page keeps the choice in the controls. Storage is optional.
  }
}
