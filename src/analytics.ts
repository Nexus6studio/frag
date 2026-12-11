// Google Analytics 4. The tag is installed only on the production host, so
// staging, pull-request previews, localhost, and CI send no hits and make
// no third-party requests. Consent Mode defaults are queued before config.
// A stored choice, and a later Settings change, update analytics_storage.
// Ad storage stays denied, and Google signals stay off.

import { PROD_ORIGIN } from "./challenge.ts";
import {
  baselineConsentDefault,
  readAnalyticsChoice,
  regionalConsentDefault,
  writeAnalyticsChoice,
  type AnalyticsChoice,
  type ConsentHost,
} from "./consent.ts";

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

export function installAnalytics(store: ConsentHost = window): void {
  emit = null;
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
