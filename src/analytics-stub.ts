// Stand-in for the analytics module in the portal build. No measurement id
// and no tag loader, so the zip never asks the network for one.

import { writeAnalyticsChoice, type AnalyticsChoice, type ConsentHost } from "./consent.ts";

export function installAnalytics(): void {}

export function publishAnalyticsChoice(choice: AnalyticsChoice, store: ConsentHost = window): void {
  writeAnalyticsChoice(choice, store);
}

/** The portal zip has no tag, so events stop here. */
export function track(): void {}

export function mountProductAnalytics(): void {}
