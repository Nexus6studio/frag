// Two weapons from the first frame. Both spend the Quill Driver magazine.
// 1 is the flechette carbine, 2 is the ARC-4 Scattergun. Q and the wheel toggle.
// A swap takes ARC4.swap seconds and cancels an in-progress carbine charge.

import type { CueListener } from "./cues.ts";
import type { HitboxWorld } from "./hitbox.ts";
import type { ArenaBounds } from "./bounds.ts";
import type { Hull } from "./move.ts";
import type { QuillCommand, QuillDriver } from "./quill.ts";
import {
  ARC4,
  fireArc4Blast,
  type ScatterHit,
  type ScatterTraceOptions,
} from "./scattergun.ts";

export type WeaponId = "carbine" | "scatter";

export interface LoadoutCommand extends QuillCommand {
  weapon1?: boolean;
  weapon2?: boolean;
  weaponToggle?: boolean;
  wheel?: number;
}

export interface Loadout {
  update(dt: number, command: LoadoutCommand): void;
  readonly weapon: WeaponId;
  readonly swapping: boolean;
  readonly mag: number;
  readonly reserve: number;
  readonly reloading: boolean;
  readonly punchDeg: number;
  readonly kick: number;
  readonly flash: number;
  readonly charge: number;
  readonly charging: boolean;
  readonly chargeAbort: number;
  readonly shotsFired: number;
  grantReserve(amount: number): number;
  reset(): void;
  setArena(hull: Hull | null, bounds?: ArenaBounds): void;
}

export interface LoadoutOptions {
  quill: QuillDriver;
  hull?: Hull | null;
  hitboxes?: HitboxWorld;
  bounds?: ScatterTraceOptions["bounds"];
  onEvent?: CueListener;
  onScatterHit?: (hit: ScatterHit) => void;
}

export function createLoadout(options: LoadoutOptions): Loadout {
  const quill = options.quill;
  let hull = options.hull ?? null;
  let bounds = options.bounds;
  let weapon: WeaponId = "carbine";
  let swapLeft = 0;
  let scatterWait = 0;
  let scatterFlash = 0;
  let scatterKick = 0;
  let scatterShots = 0;
  let triggerHeld = false;

  function equip(next: WeaponId): void {
    if (next === weapon && swapLeft <= 0) return;
    if (quill.charging) quill.cancelCharge();
    weapon = next;
    swapLeft = ARC4.swap;
    triggerHeld = false;
  }

  function readSwap(command: LoadoutCommand): void {
    if (command.weapon1) equip("carbine");
    else if (command.weapon2) equip("scatter");
    else if (command.weaponToggle || (command.wheel ?? 0) !== 0) {
      equip(weapon === "carbine" ? "scatter" : "carbine");
    }
  }

  function fireScatter(command: LoadoutCommand): void {
    if (swapLeft > 0 || scatterWait > 0 || quill.reloading) return;
    if (!quill.spendMag(ARC4.cost)) {
      if (quill.mag + quill.reserve <= 0) options.onEvent?.({ type: "quill-dry" });
      return;
    }
    scatterWait = ARC4.cooldown;
    scatterFlash = 1;
    scatterKick = 1;
    scatterShots += 1;
    fireArc4Blast(
      command.origin,
      command.direction,
      { hull, hitboxes: options.hitboxes, bounds },
      options.onScatterHit,
    );
    options.onEvent?.({ type: "scatter-shot" });
  }

  return {
    update(dt: number, command: LoadoutCommand): void {
      if (!Number.isFinite(dt) || dt < 0) dt = 0;
      readSwap(command);
      if (swapLeft > 0) {
        swapLeft -= dt;
        if (swapLeft < 0) swapLeft = 0;
      }
      if (scatterWait > 0) {
        scatterWait -= dt;
        if (scatterWait < 0) scatterWait = 0;
      }
      if (scatterFlash > 0) {
        scatterFlash -= dt / 0.06;
        if (scatterFlash < 0) scatterFlash = 0;
      }
      if (scatterKick > 0) {
        scatterKick -= dt / 0.12;
        if (scatterKick < 0) scatterKick = 0;
      }

      const pressed =
        (typeof command.presses === "number" && command.presses > 0) ||
        (command.fire && !triggerHeld);
      triggerHeld = command.fire;

      if (weapon === "scatter") {
        quill.update(dt, {
          fire: false,
          presses: 0,
          reload: command.reload,
          alt: false,
          altEdge: false,
          origin: command.origin,
          direction: command.direction,
        });
        if (swapLeft <= 0 && (pressed || command.fire) && scatterWait <= 0) fireScatter(command);
        return;
      }

      quill.update(dt, {
        fire: swapLeft > 0 ? false : command.fire,
        presses: swapLeft > 0 ? 0 : command.presses,
        reload: command.reload,
        alt: swapLeft > 0 ? false : command.alt,
        altEdge: swapLeft > 0 ? false : command.altEdge,
        origin: command.origin,
        direction: command.direction,
      });
    },
    get weapon() {
      return weapon;
    },
    get swapping() {
      return swapLeft > 0;
    },
    get mag() {
      return quill.mag;
    },
    get reserve() {
      return quill.reserve;
    },
    get reloading() {
      return quill.reloading;
    },
    get punchDeg() {
      return weapon === "scatter" ? scatterKick * 0.28 : quill.punchDeg;
    },
    get kick() {
      return weapon === "scatter" ? scatterKick : quill.kick;
    },
    get flash() {
      return weapon === "scatter" ? scatterFlash : quill.flash;
    },
    get charge() {
      return weapon === "scatter" ? 0 : quill.charge;
    },
    get charging() {
      return weapon === "scatter" ? false : quill.charging;
    },
    get chargeAbort() {
      return weapon === "scatter" ? 0 : quill.chargeAbort;
    },
    get shotsFired() {
      return quill.shotsFired + scatterShots;
    },
    grantReserve(amount: number): number {
      return quill.grantReserve(amount);
    },
    reset(): void {
      quill.reset();
      weapon = "carbine";
      swapLeft = 0;
      scatterWait = 0;
      scatterFlash = 0;
      scatterKick = 0;
      scatterShots = 0;
      triggerHeld = false;
    },
    setArena(nextHull: Hull | null, nextBounds?: ArenaBounds): void {
      hull = nextHull;
      bounds = nextBounds;
      quill.setArena(nextHull, nextBounds);
    },
  };
}
