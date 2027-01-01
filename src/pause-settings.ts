// DOM controls shared by the pause card and the title. Reads and paints one
// settings record. Does not resume play, and does not touch localStorage.

import { sanitizeSettings, type PlayerSettings } from "./settings.ts";

export interface SettingsForm {
  setMuted(muted: boolean): void;
  paint(settings: PlayerSettings): void;
}

export function mountSettingsControls(
  root: HTMLElement,
  initial: PlayerSettings,
  onChange: (next: PlayerSettings) => void,
): SettingsForm {
  const sensitivity = control<HTMLInputElement>(root, "sensitivity");
  const sensitivityValue = valueOf(root, "sensitivity");
  const fov = control<HTMLInputElement>(root, "fov");
  const fovValue = valueOf(root, "fov");
  const mute = control<HTMLInputElement>(root, "mute");
  const invert = control<HTMLInputElement>(root, "invert-y");
  const speedometer = control<HTMLInputElement>(root, "speedometer");
  const padSensitivity = root.querySelector<HTMLInputElement>('[data-setting="pad-sensitivity"]');
  const padSensitivityValue = root.querySelector<HTMLElement>('[data-for="pad-sensitivity"]');
  const padInvert = root.querySelector<HTMLInputElement>('[data-setting="pad-invert-y"]');

  function paint(settings: PlayerSettings): void {
    sensitivity.value = settings.sensitivity.toFixed(2);
    sensitivityValue.textContent = settings.sensitivity.toFixed(2);
    fov.value = String(Math.round(settings.fov));
    fovValue.textContent = String(Math.round(settings.fov));
    mute.checked = settings.muted;
    invert.checked = settings.invertY;
    speedometer.checked = settings.speedometer;
    if (padSensitivity && padSensitivityValue) {
      padSensitivity.value = String(Math.round(settings.padSensitivity));
      padSensitivityValue.textContent = String(Math.round(settings.padSensitivity));
    }
    if (padInvert) padInvert.checked = settings.padInvertY;
  }

  function commit(): void {
    const next = sanitizeSettings({
      sensitivity: Number(sensitivity.value),
      fov: Number(fov.value),
      muted: mute.checked,
      invertY: invert.checked,
      speedometer: speedometer.checked,
      padSensitivity: padSensitivity ? Number(padSensitivity.value) : undefined,
      padInvertY: padInvert ? padInvert.checked : undefined,
    });
    sensitivityValue.textContent = next.sensitivity.toFixed(2);
    fovValue.textContent = String(Math.round(next.fov));
    if (padSensitivityValue) padSensitivityValue.textContent = String(Math.round(next.padSensitivity));
    onChange(next);
  }

  function hold(event: Event): void {
    event.stopPropagation();
  }

  paint(initial);
  root.addEventListener("pointerdown", hold);
  root.addEventListener("mousedown", hold);
  root.addEventListener("click", hold);
  sensitivity.addEventListener("input", commit);
  fov.addEventListener("input", commit);
  mute.addEventListener("change", commit);
  invert.addEventListener("change", commit);
  speedometer.addEventListener("change", commit);
  padSensitivity?.addEventListener("input", commit);
  padInvert?.addEventListener("change", commit);

  return {
    setMuted(muted: boolean): void {
      mute.checked = muted;
    },
    paint,
  };
}

function control<T extends Element>(root: HTMLElement, name: string): T {
  const element = root.querySelector<T>(`[data-setting="${name}"]`);
  if (!element) throw new Error(`missing setting ${name}`);
  return element;
}

function valueOf(root: HTMLElement, name: string): HTMLElement {
  const element = root.querySelector<HTMLElement>(`[data-for="${name}"]`);
  if (!element) throw new Error(`missing setting value ${name}`);
  return element;
}
