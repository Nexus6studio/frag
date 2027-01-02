// Browser Gamepad API, standard mapping only. Polled once per frame.
// Radial deadzone 0.15 on both sticks. Look uses a squared response curve
// so small deflections aim finely. No aim assist.

export const PAD_DEADZONE = 0.15;
export const PAD_LOOK_CURVE = 2;
export const PAD_BUTTON_THRESHOLD = 0.5;

/** Standard Gamepad mapping indices. */
export const PAD = {
  a: 0,
  b: 1,
  x: 2,
  y: 3,
  lb: 4,
  rb: 5,
  lt: 6,
  rt: 7,
  back: 8,
  start: 9,
  ls: 10,
  rs: 11,
  up: 12,
  down: 13,
  left: 14,
  right: 15,
} as const;

export const AXIS = {
  leftX: 0,
  leftY: 1,
  rightX: 2,
  rightY: 3,
} as const;

export interface PadLike {
  readonly connected?: boolean;
  readonly mapping?: string;
  readonly axes: ArrayLike<number>;
  readonly buttons: ArrayLike<{ pressed?: boolean; value?: number } | number>;
}

export interface Stick {
  x: number;
  y: number;
  mag: number;
}

export interface PadButtons {
  a: boolean;
  b: boolean;
  lb: boolean;
  rb: boolean;
  lt: boolean;
  rt: boolean;
  start: boolean;
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
}

export interface PadSample {
  connected: boolean;
  move: Stick;
  look: Stick;
  buttons: PadButtons;
}

export interface PadEdges {
  a: boolean;
  b: boolean;
  lb: boolean;
  rb: boolean;
  lt: boolean;
  rt: boolean;
  start: boolean;
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
}

const ZERO_STICK: Stick = { x: 0, y: 0, mag: 0 };

export function emptyButtons(): PadButtons {
  return {
    a: false,
    b: false,
    lb: false,
    rb: false,
    lt: false,
    rt: false,
    start: false,
    up: false,
    down: false,
    left: false,
    right: false,
  };
}

export function emptyPadSample(): PadSample {
  return { connected: false, move: { ...ZERO_STICK }, look: { ...ZERO_STICK }, buttons: emptyButtons() };
}

function finite(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function clampUnit(value: number): number {
  if (value < -1) return -1;
  if (value > 1) return 1;
  return value;
}

/** Drop a radial deadzone and rescale the rest of the stick to 0..1. */
export function radialDeadzone(x: number, y: number, deadzone = PAD_DEADZONE): Stick {
  const sx = clampUnit(finite(x));
  const sy = clampUnit(finite(y));
  const mag = Math.hypot(sx, sy);
  if (!(mag > deadzone) || mag === 0) return { x: 0, y: 0, mag: 0 };
  const scaled = Math.min(1, (mag - deadzone) / (1 - deadzone));
  return { x: (sx / mag) * scaled, y: (sy / mag) * scaled, mag: scaled };
}

/** Square the stick magnitude and keep the direction. */
export function lookCurve(stick: Stick, power = PAD_LOOK_CURVE): Stick {
  if (!(stick.mag > 0)) return { x: 0, y: 0, mag: 0 };
  const curved = stick.mag ** power;
  const scale = curved / stick.mag;
  return { x: stick.x * scale, y: stick.y * scale, mag: curved };
}

export function buttonDown(button: { pressed?: boolean; value?: number } | number | undefined): boolean {
  if (typeof button === "number") return button >= PAD_BUTTON_THRESHOLD;
  if (!button) return false;
  if (button.pressed === true) return true;
  return finite(button.value) >= PAD_BUTTON_THRESHOLD;
}

export function firstStandardPad(pads: ArrayLike<PadLike | null | undefined> | null | undefined): PadLike | null {
  if (!pads) return null;
  for (let i = 0; i < pads.length; i += 1) {
    const pad = pads[i];
    if (!pad || pad.connected === false) continue;
    if (pad.mapping !== "standard") continue;
    return pad;
  }
  return null;
}

export function readPad(pad: PadLike | null): PadSample {
  if (!pad || pad.mapping !== "standard") return emptyPadSample();
  const buttons = emptyButtons();
  buttons.a = buttonDown(pad.buttons[PAD.a]);
  buttons.b = buttonDown(pad.buttons[PAD.b]);
  buttons.lb = buttonDown(pad.buttons[PAD.lb]);
  buttons.rb = buttonDown(pad.buttons[PAD.rb]);
  buttons.lt = buttonDown(pad.buttons[PAD.lt]);
  buttons.rt = buttonDown(pad.buttons[PAD.rt]);
  buttons.start = buttonDown(pad.buttons[PAD.start]);
  buttons.up = buttonDown(pad.buttons[PAD.up]);
  buttons.down = buttonDown(pad.buttons[PAD.down]);
  buttons.left = buttonDown(pad.buttons[PAD.left]);
  buttons.right = buttonDown(pad.buttons[PAD.right]);
  return {
    connected: true,
    move: radialDeadzone(finite(pad.axes[AXIS.leftX]), finite(pad.axes[AXIS.leftY])),
    look: lookCurve(radialDeadzone(finite(pad.axes[AXIS.rightX]), finite(pad.axes[AXIS.rightY]))),
    buttons,
  };
}

export function sampleGamepads(
  getGamepads: (() => ArrayLike<PadLike | null | undefined>) | null | undefined,
): PadSample {
  if (typeof getGamepads !== "function") return emptyPadSample();
  try {
    return readPad(firstStandardPad(getGamepads()));
  } catch {
    return emptyPadSample();
  }
}

/** Sample faster than a slow frame so a short press still latches once. */
export const PAD_SAMPLE_MS = 8;

export function emptyEdges(): PadEdges {
  return {
    a: false,
    b: false,
    lb: false,
    rb: false,
    lt: false,
    rt: false,
    start: false,
    up: false,
    down: false,
    left: false,
    right: false,
  };
}

/** Keep a down-edge until the game reads it, even if the button is already up. */
export function latchPadEdges(latched: PadEdges, edges: PadEdges): PadEdges {
  return {
    a: latched.a || edges.a,
    b: latched.b || edges.b,
    lb: latched.lb || edges.lb,
    rb: latched.rb || edges.rb,
    lt: latched.lt || edges.lt,
    rt: latched.rt || edges.rt,
    start: latched.start || edges.start,
    up: latched.up || edges.up,
    down: latched.down || edges.down,
    left: latched.left || edges.left,
    right: latched.right || edges.right,
  };
}

export function padEdges(previous: PadButtons, next: PadButtons): PadEdges {
  return {
    a: next.a && !previous.a,
    b: next.b && !previous.b,
    lb: next.lb && !previous.lb,
    rb: next.rb && !previous.rb,
    lt: next.lt && !previous.lt,
    rt: next.rt && !previous.rt,
    start: next.start && !previous.start,
    up: next.up && !previous.up,
    down: next.down && !previous.down,
    left: next.left && !previous.left,
    right: next.right && !previous.right,
  };
}

export function padActive(sample: PadSample): boolean {
  if (!sample.connected) return false;
  if (sample.move.mag > 0 || sample.look.mag > 0) return true;
  const buttons = sample.buttons;
  return (
    buttons.a ||
    buttons.b ||
    buttons.lb ||
    buttons.rb ||
    buttons.lt ||
    buttons.rt ||
    buttons.start ||
    buttons.up ||
    buttons.down ||
    buttons.left ||
    buttons.right
  );
}

/** Left stick Y is negative when pushed forward on a standard pad. */
export function moveFromStick(stick: Stick): { forward: number; strafe: number } {
  return { forward: -stick.y, strafe: stick.x };
}

export function menuDirection(sample: PadSample): { x: number; y: number } {
  let x = 0;
  let y = 0;
  if (sample.buttons.left) x -= 1;
  if (sample.buttons.right) x += 1;
  if (sample.buttons.up) y -= 1;
  if (sample.buttons.down) y += 1;
  if (x === 0 && y === 0) {
    if (sample.move.x <= -0.55) x = -1;
    else if (sample.move.x >= 0.55) x = 1;
    if (sample.move.y <= -0.55) y = -1;
    else if (sample.move.y >= 0.55) y = 1;
  }
  return { x, y };
}
