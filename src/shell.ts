// Title shell for the prototype.
// A fresh load shows the title. Play, or Enter, acknowledges the one-line
// warning and asks for the pointer lock. That acknowledgement is not stored.
// Esc pauses. So does any later loss of the pointer lock. Enter or the Resume
// button continues. A click on the settings block stays in the card and does
// not ask for the pointer. A death recap does not open the pause card.
// Play does not wait on the lock: a rejected request leaves the sim running,
// and a later canvas click asks for the lock again. A portal build also asks
// for fullscreen on that click. If the lock is refused, Click to play asks
// again. Staging and production do not show that button.
// Resuming stays in the session and does not show the title again.
// M is mute. It does not start play. This module does not touch localStorage.

import { MUTE_CODE } from "./controls.ts";
import { lockRetryVisible, portalBuild, requestPlayFullscreen } from "./portal.ts";

export { MUTE_CODE };

type Phase = "title" | "playing" | "paused";

const FPS_SAMPLE_MS = 250;

/**
 * Losing the pointer pauses play. The one exception is the unlock that belongs
 * to a lock request still in flight: headless Chromium can grant the click's
 * lock and drop it before that request settles, and that drop is not Esc.
 * A release after the request has settled is a pause, including Esc in the
 * first second. The lock promise can stay pending for the whole hold, so a
 * lock that is actually observed ends that window on the next turn. An unlock
 * in the same turn as the grant is still the headless drop. A death-restart
 * click is `hold` and is not a pause either. Neither is a lock loss while the
 * player is already dead.
 */
const PAUSE_RESUME = "fragPauseResume";

/** The Enter that leaves pause. The recap listener must not treat it as a confirm. */
export function markPauseResume(event: object): void {
  (event as Record<string, boolean>)[PAUSE_RESUME] = true;
}

export function isPauseResume(event: object): boolean {
  return (event as Record<string, boolean | undefined>)[PAUSE_RESUME] === true;
}

export function unlockShouldPause(input: {
  phase: string;
  requestOpen: boolean;
  /** A death-restart click releases the lock. That release is not a pause. */
  hold?: boolean;
  /** The death recap is up. A lock loss must leave that card in place. */
  dead?: boolean;
}): boolean {
  if (input.hold) return false;
  if (input.dead) return false;
  if (input.phase !== "playing") return false;
  if (input.requestOpen) return false;
  return true;
}

export interface DebugPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  sensitivity: number;
  planarSpeed: number;
  grounded: boolean;
}

export function mountShell(
  canvas: HTMLCanvasElement,
  hooks?: {
    onGesture?: () => void;
    onMute?: () => void;
    dead?: () => boolean;
    /** Title to play only. Pause resume does not start a run. */
    onStart?: () => void;
    /** Last input was a standard gamepad. Play then skips the pointer lock. */
    padPlay?: () => boolean;
  },
): {
  readonly phase: Phase;
  /** True while the FPS readout (and the dev target volume) is showing. */
  readonly debug: boolean;
  onFrame(time: number, pose?: DebugPose): void;
  /** Keep playing across the unlock a restart click causes. Does not show the title. */
  holdLock(): void;
  pausePlay(): void;
  playFromPad(): void;
} {
  const root = required<HTMLElement>("#app-shell");
  const title = required<HTMLElement>("#title");
  const playButton = required<HTMLButtonElement>("#title-play");
  const pauseOverlay = required<HTMLElement>("#pause");
  const resumeButton = required<HTMLButtonElement>("#pause-resume");
  const buildHash = required<HTMLElement>("#build-hash");
  const fps = required<HTMLElement>("#fps-readout");
  buildHash.textContent = `build ${__FRAG_BUILD__}`;

  let phase: Phase = "title";
  let showFps = false;
  let restartHold = false;
  let lockRequest = 0;
  let lockRefused = false;
  const portal = portalBuild();
  let lastTime = 0;
  let sampleMs = 0;
  let sampleFrames = 0;
  let fpsLabel = "— fps";

  function setPhase(next: Phase): void {
    phase = next;
    root.dataset.phase = next;
    title.hidden = next !== "title";
    pauseOverlay.hidden = next !== "paused";
    if (next === "title") {
      // A cross-origin iframe rejects autofocus and logs it. The click still plays.
      if (!portal) playButton.focus();
    } else if (next === "paused") pauseOverlay.focus();
    syncRetry();
  }

  function syncRetry(): void {
    if (!portal) return;
    const button = document.querySelector<HTMLButtonElement>("#portal-lock");
    if (!button) return;
    button.hidden = !lockRetryVisible({
      portal,
      phase,
      locked: document.pointerLockElement === canvas,
      refused: lockRefused,
      dead: playerIsDead(),
    });
  }

  function requestLock(): void {
    const request = ++lockRequest;
    // Clear the in-flight token on a later turn. A rejected or instantly
    // dropped lock fires pointerlockchange after the promise, and zeroing the
    // token in the promise itself made that event look like the player left.
    const settle = (): void => {
      setTimeout(() => {
        if (lockRequest === request) lockRequest = 0;
      }, 0);
    };
    if (portal) requestPlayFullscreen();
    try {
      const pending = canvas.requestPointerLock();
      if (pending && typeof pending.then === "function") {
        void pending.then(
          () => {
            lockRefused = false;
            syncRetry();
            settle();
          },
          () => {
            lockRefused = true;
            syncRetry();
            settle();
          },
        );
      } else settle();
    } catch {
      lockRefused = true;
      syncRetry();
      settle();
    }
  }

  function padPlay(): boolean {
    return hooks?.padPlay?.() === true;
  }

  function beginPlay(): void {
    if (phase !== "title" && phase !== "paused") return;
    const starting = phase === "title";
    hooks?.onGesture?.();
    setPhase("playing");
    if (starting) hooks?.onStart?.();
    if (!padPlay()) requestLock();
  }

  function playerIsDead(): boolean {
    return hooks?.dead?.() === true;
  }

  function releaseLock(): void {
    if (document.pointerLockElement !== null) document.exitPointerLock();
  }

  function pause(): void {
    if (phase !== "playing") return;
    // Esc while the recap is up must not cover it. Still drop the lock so
    // the click-to-restart target can take the pointer.
    if (playerIsDead()) {
      releaseLock();
      return;
    }
    setPhase("paused");
    releaseLock();
  }

  function toggleFps(): void {
    showFps = !showFps;
    fps.hidden = !showFps;
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.repeat) return;

    if (event.code === MUTE_CODE) {
      event.preventDefault();
      event.stopPropagation();
      hooks?.onMute?.();
      return;
    }

    if (event.code === "F1" || event.code === "Backquote") {
      event.preventDefault();
      event.stopPropagation();
      toggleFps();
      return;
    }

    if (event.code === "Escape") {
      event.preventDefault();
      pause();
      return;
    }

    if (phase === "title" && event.code === "Enter") {
      // A credits link keeps Enter, and so do Daily and the consent buttons.
      // Every other focus plays. The tag check avoids DOM globals so the
      // shell test can run without a document.
      const target = event.target;
      if (target !== null && typeof target === "object" && keepsTitleEnter(target)) return;
      event.preventDefault();
      event.stopPropagation();
      beginPlay();
      return;
    }

    if (phase === "paused" && event.code === "Enter") {
      event.preventDefault();
      // HP can hit 0 in this same turn as Esc. Mark the key and stop it here
      // so the recap's Enter listener cannot spend the 1 s lockout on a resume.
      markPauseResume(event);
      event.stopImmediatePropagation();
      beginPlay();
      return;
    }
  }

  playButton.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    beginPlay();
  });

  resumeButton.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    beginPlay();
  });

  // A rejected lock can be asked for again from the canvas. Pause does not
  // resume from that click: only Resume and Enter leave the card.
  canvas.addEventListener("mousedown", (event) => {
    if (event.button !== 0) return;
    if (phase === "playing" && document.pointerLockElement !== canvas && lockRequest === 0) {
      requestLock();
    }
  });

  window.addEventListener("keydown", onKeyDown, true);

  const retryButton = document.querySelector<HTMLButtonElement>("#portal-lock");
  retryButton?.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (phase !== "playing") return;
    hooks?.onGesture?.();
    requestLock();
  });

  document.addEventListener("pointerlockerror", () => {
    lockRefused = true;
    syncRetry();
  });

  document.addEventListener("pointerlockchange", () => {
    const locked = document.pointerLockElement === canvas;
    if (locked) {
      lockRefused = false;
      syncRetry();
      // Play is entered by the click or key that asked for the lock. A lock
      // that arrives after Esc, or during the title, must not undo that.
      if (phase !== "playing") {
        document.exitPointerLock();
        return;
      }
      // requestPointerLock()'s promise can stay pending until the browser
      // drops the lock. Clearing the token only from that promise made the
      // first Esc release the cursor and leave the sim running. A held lock
      // ends the in-flight window on the next turn. The unlock in this same
      // turn is the headless grant-and-drop, and that one is not a pause.
      const request = lockRequest;
      if (request !== 0) {
        setTimeout(() => {
          if (lockRequest === request && document.pointerLockElement === canvas) lockRequest = 0;
        }, 0);
      }
      return;
    }
    const requestOpen = lockRequest !== 0;
    const held = restartHold;
    restartHold = false;
    if (requestOpen) lockRequest = 0;
    if (unlockShouldPause({ phase, requestOpen, hold: held, dead: playerIsDead() })) {
      // Gamepad play never holds the lock. Pause then comes from Start, blur,
      // tab hide, or a disconnect, not from pointerlockchange.
      if (!padPlay()) pause();
    } else if (held && phase === "playing") {
      requestLock();
    }
    syncRetry();
  });

  setPhase("title");

  return {
    get phase() {
      return phase;
    },
    get debug() {
      return showFps;
    },
    holdLock(): void {
      if (phase === "title") return;
      // A death already released the lock so the recap can be clicked. Do not
      // grab it again from this click: the next canvas press asks, the same
      // way a rejected lock does. If the pointer is still held, this click
      // may drop it, and that drop is not a pause.
      restartHold = document.pointerLockElement === canvas;
      setPhase("playing");
      if (restartHold) requestLock();
    },
    pausePlay(): void {
      pause();
    },
    playFromPad(): void {
      beginPlay();
    },
    onFrame(time: number, pose?: DebugPose): void {
      if (lastTime !== 0) {
        const delta = time - lastTime;
        // A software-GL frame can run past a second. Still count it, so the
        // readout moves instead of sticking on the placeholder. A background
        // tab can sit for much longer than five seconds; that gap is not a frame.
        if (delta > 0 && delta < 5000) {
          sampleMs += delta;
          sampleFrames += 1;
          if (sampleMs >= FPS_SAMPLE_MS) {
            fpsLabel = `${Math.round((sampleFrames * 1000) / sampleMs)} fps`;
            sampleMs = 0;
            sampleFrames = 0;
          }
        }
      }
      lastTime = time;
      if (showFps) {
        if (!pose) {
          fps.textContent = fpsLabel;
        } else {
          const pos = `${pose.x.toFixed(2)} ${pose.y.toFixed(2)} ${pose.z.toFixed(2)}`;
          const angles = `yaw ${pose.yaw.toFixed(1)}  pitch ${pose.pitch.toFixed(1)}`;
          const stance = pose.grounded ? "ground" : "air";
          fps.textContent = `${fpsLabel}  pos ${pos}  ${angles}  sens ${pose.sensitivity.toFixed(2)}  ${pose.planarSpeed.toFixed(2)} m/s  ${stance}`;
        }
      }
      if (portal) syncRetry();
    },
  };
}

function keepsTitleEnter(target: object): boolean {
  if ("tagName" in target && target.tagName === "A") return true;
  if (!("id" in target) || typeof target.id !== "string") return false;
  return target.id === "title-daily" || target.id === "consent-allow" || target.id === "consent-deny";
}

function required<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`missing ${selector}`);
  return element;
}
