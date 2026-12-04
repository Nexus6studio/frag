// Google Analytics 4. The tag is installed only on the production host, so
// staging, pull-request previews, localhost, and CI send no hits and make
// no third-party requests.

import { PROD_ORIGIN } from "./challenge.ts";

/** GA4 measurement ID. This is the only copy of the ID. */
export const GA_MEASUREMENT_ID = "G-CQ2QTB54NZ";

const PROD_HOST = new URL(PROD_ORIGIN).hostname;

type GtagCommand = "js" | "config";

interface AnalyticsWindow {
  dataLayer: unknown[];
  gtag: (command: GtagCommand, payload: Date | string) => void;
}

export function installAnalytics(): void {
  if (location.hostname !== PROD_HOST) return;

  const host = window as Window & Partial<AnalyticsWindow>;
  const dataLayer: unknown[] = host.dataLayer ?? [];
  host.dataLayer = dataLayer;

  function gtag(command: GtagCommand, payload: Date | string): void {
    dataLayer.push([command, payload]);
  }
  host.gtag = gtag;

  const script = document.createElement("script");
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}`;
  document.head.appendChild(script);

  gtag("js", new Date());
  gtag("config", GA_MEASUREMENT_ID);
}
