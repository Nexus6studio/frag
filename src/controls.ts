// One player-facing list for the title card and the pause reminder.
// It is built from the live key map, the mouse buttons, and the mute key.
// Debug, sensitivity brackets, arrow-key title focus, and Invert Y stay off it.

import { KEY_ACTIONS, MOUSE_BUTTONS, type Action } from "./input.ts";

/** Shell mute. It is not a KEY_ACTIONS entry. */
export const MUTE_CODE = "KeyM";

export const CONTROL_HEADING = "Controls";

const CONTROL_LINES = [
  "WASD move",
  "Mouse look",
  "Space jump",
  "Left mouse fire",
  "Right mouse charged burst",
  "1 / 2 / Q / Scroll swap",
  "R reload",
  "Esc pause",
  "M mute",
] as const;

export type KeyMap = Readonly<Record<string, Action | undefined>>;
export type MouseButtons = { readonly fire: number; readonly alt: number };

/**
 * The card lines, or a throw when the map no longer says what the card says.
 * Mouse look is the pointer lock. It is not a key.
 */
export function playerControlLines(
  keys: KeyMap = KEY_ACTIONS,
  mouse: MouseButtons = MOUSE_BUTTONS,
  mute: string = MUTE_CODE,
): readonly string[] {
  const moves =
    keys.KeyW === "forward" && keys.KeyA === "left" && keys.KeyS === "back" && keys.KeyD === "right";
  if (!moves) throw new Error("WASD no longer moves");
  if (keys.Space !== "jump") throw new Error("Space is not jump");
  if (keys.KeyR !== "reload") throw new Error("R is not reload");
  if (keys.Escape !== "pause") throw new Error("Esc is not pause");
  if (mouse.fire !== 0 || mouse.alt !== 2) throw new Error("mouse buttons changed");
  if (mute !== "KeyM") throw new Error("mute is not M");
  if (keys[mute] != null) throw new Error("mute is in the key map");
  return CONTROL_LINES;
}

function fill(list: HTMLElement, lines: readonly string[]): void {
  list.replaceChildren();
  for (const line of lines) {
    const item = document.createElement("li");
    item.textContent = line;
    list.append(item);
  }
}

export function mountControlCards(): void {
  const lines = playerControlLines();
  const titleList = document.querySelector<HTMLElement>("#title-controls-list");
  const pauseList = document.querySelector<HTMLElement>("#pause-controls-list");
  const titleHeading = document.querySelector<HTMLElement>("#title-controls-heading");
  const pauseHeading = document.querySelector<HTMLElement>("#pause-controls-heading");
  if (!titleList || !pauseList || !titleHeading || !pauseHeading) {
    throw new Error("missing controls card");
  }
  titleHeading.textContent = CONTROL_HEADING;
  pauseHeading.textContent = CONTROL_HEADING;
  fill(titleList, lines);
  fill(pauseList, lines);
}
