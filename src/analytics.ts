// Google Analytics 4. The tag is installed only on the production host, so
// staging, pull-request previews, localhost, and CI send no hits and make
// no third-party requests. Consent Mode defaults are queued before config.
// A stored choice, and a later Settings change, update analytics_storage.
// Ad storage stays denied, and Google signals stay off.
// Events go through track(). It never loads the tag and never queues a hit
// before consent is granted where a choice is required.

import { PROD_ORIGIN, parseChallenge } from "./challenge.ts";
import {
  baselineConsentDefault,
  browserTimeZone,
  readAnalyticsChoice,
  regionalConsentDefault,
  writeAnalyticsChoice,
  type AnalyticsChoice,
  type ConsentHost,
} from "./consent.ts";
import type { LevelId } from "./level.ts";

/** GA4 measurement ID. This is the only copy of the ID. */
export const GA_MEASUREMENT_ID = "G-CQ2QTB54NZ";

export const GA_CONFIG = {
  allow_google_signals: false,
  allow_ad_personalization_signals: false,
} as const;

const PROD_HOST = new URL(PROD_ORIGIN).hostname;

interface AnalyticsWindow {
  dataLayer: unknown[];
  gtag: (...args: unknown[]) => void;
}

let emit: ((...args: unknown[]) => void) | null = null;
let listening = false;
const sent = new Set<string>();

const EVENT_NAMES = new Set([
  "play_start",
  "run_end",
  "challenge_open",
  "share_copy",
  "app_installed",
  "launch_standalone",
]);

const LEVELS = new Set(["atrium", "yard"]);
const MODES = new Set(["free", "daily", "challenge", "weekly"]);
const INT_KEYS = ["wave", "frags", "streak"] as const;
const MAX_TEXT = 16;

export function installAnalytics(store: ConsentHost = window): void {
  emit = null;
  listening = false;
  sent.clear();
  if (location.hostname !== PROD_HOST) return;

  const host = window as Window & Partial<AnalyticsWindow>;
  const dataLayer: unknown[] = host.dataLayer ?? [];
  host.dataLayer = dataLayer;

  // gtag.js only executes [object Arguments] entries. A rest array is ignored.
  function gtag(...args: unknown[]): void;
  function gtag() {
    dataLayer.push(arguments);
  }
  host.gtag = gtag;
  emit = gtag;

  gtag("consent", "default", regionalConsentDefault());
  gtag("consent", "default", baselineConsentDefault());
  const choice = readAnalyticsChoice(store);
  if (choice) gtag("consent", "update", { analytics_storage: choice });
  gtag("js", new Date());
  gtag("config", GA_MEASUREMENT_ID, GA_CONFIG);

  const script = document.createElement("script");
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}`;
  document.head.appendChild(script);
}

/** Settings and the title strip. Storage always updates. gtag runs only on the prod host. */
export function publishAnalyticsChoice(choice: AnalyticsChoice, store: ConsentHost = window): void {
  writeAnalyticsChoice(choice, store);
  if (!emit || location.hostname !== PROD_HOST) return;
  emit("consent", "update", { analytics_storage: choice });
}

/**
 * Unset consent in a Europe time zone is the client signal for a consent
 * region. Those events are dropped, not queued. Elsewhere the baseline
 * default is already granted.
 */
function consentGranted(choice: AnalyticsChoice | null, timeZone: string): boolean {
  if (choice === "granted") return true;
  if (choice === "denied") return false;
  return !timeZone.startsWith("Europe/");
}

function enumParam(value: unknown, allowed: ReadonlySet<string>): string | null {
  if (typeof value !== "string" || value.length > MAX_TEXT || !allowed.has(value)) return null;
  if (/seed|https?:|\/\/|www\./i.test(value)) return null;
  return value;
}

function intParam(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return null;
  return value;
}

function cleanParams(params: Record<string, unknown> | undefined): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  if (params == null || typeof params !== "object") return out;
  const level = enumParam(params.level, LEVELS);
  const mode = enumParam(params.mode, MODES);
  if (level) out.level = level;
  if (mode) out.mode = mode;
  for (const key of INT_KEYS) {
    const value = intParam(params[key]);
    if (value !== null) out[key] = value;
  }
  return out;
}

function once(name: string): boolean {
  return name === "challenge_open" || name === "launch_standalone";
}

/** Send one event. No-op unless the prod tag is already installed and consent allows it. */
export function track(name: string, params?: Record<string, unknown>): void {
  if (!EVENT_NAMES.has(name)) return;
  if (once(name) && sent.has(name)) return;
  if (!emit || location.hostname !== PROD_HOST) return;
  if (!consentGranted(readAnalyticsChoice(), browserTimeZone())) return;
  if (once(name)) sent.add(name);
  emit("event", name, cleanParams(params));
}

function inStandalone(): boolean {
  try {
    return window.matchMedia("(display-mode: standalone)").matches === true;
  } catch {
    return false;
  }
}

function listenForInstall(): void {
  if (listening) return;
  listening = true;
  try {
    window.addEventListener("appinstalled", () => {
      track("app_installed");
    });
  } catch {
    listening = false;
  }
}

/** Page-load events. Does not load the tag. challenge_open and launch_standalone each fire at most once. */
export function mountProductAnalytics(search: string, level: LevelId): void {
  if (parseChallenge(search).seed !== null) track("challenge_open", { level });
  if (inStandalone()) track("launch_standalone");
  listenForInstall();
}
