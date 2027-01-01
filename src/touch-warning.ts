// Touch-only load warning. A phone with no fine pointer and no hover gets
// one note that Frag needs a keyboard and mouse, or a controller. Esc or the button dismisses
// it. The dismissal is not stored, and this module does not read or write
// localStorage or sessionStorage. Play stays available after it closes.

export interface MediaQueryListLike {
  readonly matches: boolean;
}

export type MatchMediaLike = (query: string) => MediaQueryListLike;

/** Coarse primary pointer, and no fine pointer or hover anywhere. Missing matchMedia fails open. */
export function coarsePointerOnly(matchMedia: MatchMediaLike | null | undefined): boolean {
  if (typeof matchMedia !== "function") return false;
  const coarse = matchMedia("(pointer: coarse)").matches === true;
  const fine = matchMedia("(any-pointer: fine)").matches === true;
  const hover = matchMedia("(any-hover: hover)").matches === true;
  return coarse && !fine && !hover;
}

function browserMatchMedia(): MatchMediaLike | undefined {
  const view = globalThis.window;
  if (!view || typeof view.matchMedia !== "function") return undefined;
  return view.matchMedia.bind(view);
}

function required<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`missing ${selector}`);
  return element;
}

function titleControl(node: Element | null, dialog: HTMLElement): HTMLElement | null {
  if (!(node instanceof HTMLElement)) return null;
  if (!node.closest("#title")) return null;
  if (node === dialog || dialog.contains(node)) return null;
  return node;
}

/**
 * Registers the key listener before the shell so Esc and Enter dismiss the
 * note instead of starting play. Call present() after the shell focuses Play.
 */
export function mountTouchWarning(matchMedia: MatchMediaLike | null | undefined = browserMatchMedia()): {
  present(): void;
} {
  const dialog = required<HTMLElement>("#touch-warning");
  const button = required<HTMLButtonElement>("#touch-warning-dismiss");
  const play = required<HTMLElement>("#title-play");
  let restore: HTMLElement | null = null;

  function open(): void {
    if (!dialog.hidden) return;
    restore = titleControl(document.activeElement, dialog) ?? play;
    dialog.hidden = false;
    button.focus();
  }

  function close(): void {
    if (dialog.hidden) return;
    dialog.hidden = true;
    const previous = restore;
    restore = null;
    const target = previous && previous.isConnected && !previous.closest("[hidden]") ? previous : play;
    target.focus();
  }

  // Capture runs before the shell's capture listener. Stopping the event
  // here keeps Enter on this button from starting the round.
  window.addEventListener(
    "keydown",
    (event) => {
      if (dialog.hidden || event.repeat) return;
      if (event.code === "Escape" || event.code === "Enter") {
        event.preventDefault();
        event.stopImmediatePropagation();
        close();
        return;
      }
      if (
        event.code === "Tab" ||
        event.code === "ArrowUp" ||
        event.code === "ArrowDown" ||
        event.code === "ArrowLeft" ||
        event.code === "ArrowRight"
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        button.focus();
      }
    },
    true,
  );

  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    close();
  });

  return {
    present() {
      if (coarsePointerOnly(matchMedia)) open();
    },
  };
}
