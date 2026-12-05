// Portal (itch.io and other iframe hosts). The flag is set only by
// `npm run build:portal`. Staging and production leave it unset, so they
// keep the pointer-lock flow and the analytics tag.

export const PORTAL_HOME_HREF = "https://frag.n6s.ai/";
export const PORTAL_HOME_TEXT = "Play full at frag.n6s.ai";
export const PORTAL_RETRY_TEXT = "Click to play";

export function portalBuild(): boolean {
  const env = import.meta.env;
  if (!env) return false;
  return env.VITE_FRAG_PORTAL === "1";
}

/** The retry is the portal response to a refused lock. Other builds never show it. */
export function lockRetryVisible(input: {
  portal: boolean;
  phase: string;
  locked: boolean;
  refused: boolean;
  dead: boolean;
}): boolean {
  return input.portal && input.refused && !input.locked && !input.dead && input.phase === "playing";
}

/** Fullscreen has to start in the same click as the pointer lock. A refusal is quiet. */
export function requestPlayFullscreen(doc: Document = document): void {
  if (!portalBuild()) return;
  const root = doc.documentElement;
  if (!root || typeof root.requestFullscreen !== "function") return;
  // Calling fullscreen when the iframe forbids it is a console error. The
  // click still asks when the host allows it, which itch does.
  if (doc.fullscreenElement || doc.fullscreenEnabled === false) return;
  try {
    const pending = root.requestFullscreen();
    if (pending && typeof pending.then === "function") {
      void pending.then(
        () => undefined,
        () => undefined,
      );
    }
  } catch {
    // A cross-origin iframe can refuse fullscreen. The pointer lock has the retry.
  }
}

export function mountPortal(doc: Document = document): void {
  if (!portalBuild()) return;
  const credits = doc.querySelector(".title-credits");
  if (credits instanceof HTMLElement && !credits.querySelector("#portal-home")) {
    const link = doc.createElement("a");
    link.id = "portal-home";
    link.href = PORTAL_HOME_HREF;
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = PORTAL_HOME_TEXT;
    link.setAttribute("data-title-focus", "");
    credits.append(link);
  }
  // The analytics checkbox would store a choice that this build cannot send.
  for (const box of doc.querySelectorAll("[data-setting='analytics']")) {
    const label = box.closest("label");
    if (label instanceof HTMLElement) label.hidden = true;
  }
  const shell = doc.querySelector("#app-shell");
  if (!(shell instanceof HTMLElement) || shell.querySelector("#portal-lock")) return;
  const retry = doc.createElement("button");
  retry.id = "portal-lock";
  retry.type = "button";
  retry.hidden = true;
  retry.textContent = PORTAL_RETRY_TEXT;
  shell.append(retry);
}
