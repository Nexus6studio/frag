// One wave clock for drones, enforcers, and rushers. The gap starts only when
// every pool is empty, and the next spawn refills all of them from one plan.

import type { ArenaBounds } from "./bounds.ts";
import { createCanisterSim, type BlastTarget, type CanisterPlacement, type CanisterSim } from "./canister.ts";
import type { CueListener } from "./cues.ts";
import { CAPSULE_HEIGHT, type Hull, type Vec3 } from "./move.ts";
import type { HitboxWorld } from "./hitbox.ts";
import type { PlayerStore } from "./player/state.ts";
import { createEnforcerSim, type EnforcerSim } from "./enforcer.ts";
import type { AtriumNav } from "./atrium-nav.ts";
import { createRusherSim, type RusherSim } from "./rusher.ts";
import { createWispSim, type WispSim, type WispSnapshot } from "./wisp.ts";
import { RUSHER_CAP, createWaveDirector, type WaveDirector, type WavePlan } from "./waves.ts";

export interface Fight {
  readonly wisps: WispSim;
  readonly enforcers: EnforcerSim;
  readonly rushers: RusherSim;
  readonly canisters: CanisterSim;
  readonly director: WaveDirector;
  update(dt: number, feet: Vec3): void;
  /** Age enemy hit flashes without stepping the fight. */
  tickFlash(dt: number): void;
  /** Shove the living enemy nearest `point` along `dir`. True when a living enemy was shoved. */
  shoveNear(point: Vec3, dir: Vec3, meters: number): boolean;
  killAll(): void;
  /** Re-register every enemy hitbox after the shared world was cleared. */
  bindHitboxes(): void;
  /** Drop blood on one living rusher, or an enforcer if no rusher is up. The roster stays. */
  spillGore(): boolean;
  /**
   * Dev draw sample. The yard's wave 4 fields one rusher; the pool holds two.
   * Wakes the empty slot. Drones, enforcers, and gore stay.
   */
  fillCap(feet: Vec3): number;
  snapshot(): WispSnapshot & {
    enforcerAlive: number;
    enforcerShots: number;
    enforcerHits: number;
    enforcerFirstShot: number | null;
    enforcerUnits: { x: number; y: number; z: number; alive: boolean; hp: number }[];
    rusherAlive: number;
    rusherLunges: number;
    /** Live blood spray, gibs, and decals from enforcers and rushers. */
    gore: number;
    goreSpray: number;
    goreGibs: number;
    goreDecals: number;
    /** Armed canisters. The yard's empty placement list stays at zero. */
    canisters: number;
  };
}

function liveParts(parts: readonly { alive: boolean }[]): number {
  let count = 0;
  for (let i = 0; i < parts.length; i += 1) if (parts[i]!.alive) count += 1;
  return count;
}

function blastList(wisps: WispSim, enforcers: EnforcerSim, rushers: RusherSim): BlastTarget[] {
  const found: BlastTarget[] = [];
  const drones = wisps.drones;
  for (let i = 0; i < drones.length; i += 1) {
    const drone = drones[i]!;
    if (!drone.alive) continue;
    const index = i;
    found.push({
      x: drone.position.x,
      y: drone.position.y,
      z: drone.position.z,
      hurt(amount: number) {
        wisps.hurt(index, amount);
      },
    });
  }
  const hounds = enforcers.units;
  for (let i = 0; i < hounds.length; i += 1) {
    const unit = hounds[i]!;
    if (!unit.alive) continue;
    const index = i;
    found.push({
      x: unit.position.x,
      y: unit.position.y,
      z: unit.position.z,
      hurt(amount: number) {
        enforcers.hurt(index, amount);
      },
    });
  }
  const flankers = rushers.units;
  for (let i = 0; i < flankers.length; i += 1) {
    const unit = flankers[i]!;
    if (!unit.alive) continue;
    const index = i;
    found.push({
      x: unit.position.x,
      y: unit.position.y,
      z: unit.position.z,
      hurt(amount: number) {
        rushers.hurt(index, amount);
      },
    });
  }
  return found;
}

export function createFight(options: {
  hull: Hull;
  player: PlayerStore;
  hitboxes: HitboxWorld;
  origin?: Vec3;
  enforcersEnabled?: boolean;
  onEvent?: CueListener;
  /** Omitted keeps the atrium volume, nav, spawns, and wave table. */
  bounds?: ArenaBounds;
  nav?: AtriumNav;
  spawns?: readonly Vec3[];
  blocked?: (x: number, z: number) => boolean;
  forbidCenter?: boolean;
  compose?: (wave: number) => WavePlan;
  canisterPlacements?: readonly CanisterPlacement[];
  parapetY?: number;
  openingGrace?: number;
  wispSeeds?: readonly { x: number; z: number }[];
  wispCovers?: readonly { x: number; z: number }[];
  /** Run seed. 0 keeps the original spawn order. */
  seed?: number;
}): Fight {
  const director = createWaveDirector({
    enforcersEnabled: options.enforcersEnabled,
    compose: options.compose,
  });
  const runSeed = options.seed ?? 0;
  let blastTargets: () => readonly BlastTarget[] = () => [];
  const canisters = createCanisterSim({
    hitboxes: options.hitboxes,
    player: options.player,
    placements: options.canisterPlacements,
    onEvent: options.onEvent,
    targets: () => blastTargets(),
  });
  let poke = (): void => {};
  const enforcers = createEnforcerSim({
    hull: options.hull,
    player: options.player,
    hitboxes: options.hitboxes,
    director,
    onCleared: () => poke(),
    onEvent: options.onEvent,
    bounds: options.bounds,
    nav: options.nav,
    spawns: options.spawns,
    blocked: options.blocked,
    forbidCenter: options.forbidCenter,
    seed: runSeed,
  });
  const rushers = createRusherSim({
    hull: options.hull,
    player: options.player,
    hitboxes: options.hitboxes,
    director,
    onCleared: () => poke(),
    onEvent: options.onEvent,
    bounds: options.bounds,
    nav: options.nav,
    spawns: options.spawns,
    blocked: options.blocked,
    forbidCenter: options.forbidCenter,
    seed: runSeed,
  });
  const wisps = createWispSim({
    hull: options.hull,
    player: options.player,
    hitboxes: options.hitboxes,
    origin: options.origin,
    director,
    bounds: options.bounds,
    parapetY: options.parapetY,
    openingGrace: options.openingGrace,
    seeds: options.wispSeeds,
    covers: options.wispCovers,
    seed: runSeed,
    alliesAlive: () => enforcers.aliveCount() + rushers.aliveCount(),
    onWaveSpawn: (plan, feet) => {
      enforcers.spawnCount(plan.enforcers, feet);
      const occupied = [];
      const hounds = enforcers.units;
      for (let i = 0; i < hounds.length; i += 1) {
        const unit = hounds[i]!;
        if (!unit.alive) continue;
        occupied.push({ x: unit.position.x, y: unit.position.y, z: unit.position.z });
      }
      rushers.spawnCount(plan.rushers, feet, occupied);
      canisters.reset();
    },
    onEvent: options.onEvent,
  });
  poke = () => wisps.notifyAllies();
  blastTargets = () => blastList(wisps, enforcers, rushers);

  return {
    wisps,
    enforcers,
    rushers,
    canisters,
    director,
    update(dt: number, feet: Vec3): void {
      canisters.setFocus({
        x: feet.x,
        y: feet.y + CAPSULE_HEIGHT * 0.5,
        z: feet.z,
      });
      canisters.update(dt);
      wisps.update(dt, feet);
      enforcers.update(dt, feet);
      rushers.update(dt, feet);
    },
    tickFlash(dt: number): void {
      wisps.tickFlash(dt);
      enforcers.tickFlash(dt);
      rushers.tickFlash(dt);
    },
    shoveNear(point: Vec3, dir: Vec3, meters: number): boolean {
      if (!(meters > 0) || !Number.isFinite(meters)) return false;
      const len = Math.hypot(dir.x, dir.z);
      if (!(len > 1e-6)) return false;
      const dx = (dir.x / len) * meters;
      const dz = (dir.z / len) * meters;
      let best = 1.4;
      let kind: "wisp" | "enforcer" | "rusher" | null = null;
      let index = -1;
      const drones = wisps.drones;
      for (let i = 0; i < drones.length; i += 1) {
        const drone = drones[i]!;
        if (!drone.alive) continue;
        const gap = Math.hypot(drone.position.x - point.x, drone.position.y - point.y, drone.position.z - point.z);
        if (gap < best) {
          best = gap;
          kind = "wisp";
          index = i;
        }
      }
      const hounds = enforcers.units;
      for (let i = 0; i < hounds.length; i += 1) {
        const unit = hounds[i]!;
        if (!unit.alive) continue;
        const gap = Math.hypot(unit.position.x - point.x, unit.position.y + 0.9 - point.y, unit.position.z - point.z);
        if (gap < best) {
          best = gap;
          kind = "enforcer";
          index = i;
        }
      }
      const flankers = rushers.units;
      for (let i = 0; i < flankers.length; i += 1) {
        const unit = flankers[i]!;
        if (!unit.alive) continue;
        const gap = Math.hypot(unit.position.x - point.x, unit.position.y + 0.9 - point.y, unit.position.z - point.z);
        if (gap < best) {
          best = gap;
          kind = "rusher";
          index = i;
        }
      }
      if (kind === "wisp") wisps.shove(index, dx, dz);
      else if (kind === "enforcer") enforcers.shove(index, dx, dz);
      else if (kind === "rusher") rushers.shove(index, dx, dz);
      else return false;
      return true;
    },
    killAll(): void {
      enforcers.killAlive();
      rushers.killAlive();
      wisps.killAlive();
    },
    bindHitboxes(): void {
      wisps.bindHitboxes();
      enforcers.bindHitboxes();
      rushers.bindHitboxes();
      canisters.bindHitboxes();
    },
    spillGore(): boolean {
      return rushers.spillBlood() || enforcers.spillBlood();
    },
    fillCap(feet: Vec3): number {
      const occupied: Vec3[] = [];
      const hounds = enforcers.units;
      for (let i = 0; i < hounds.length; i += 1) {
        const unit = hounds[i]!;
        if (!unit.alive) continue;
        occupied.push({ x: unit.position.x, y: unit.position.y, z: unit.position.z });
      }
      const drones = wisps.drones;
      for (let i = 0; i < drones.length; i += 1) {
        const drone = drones[i]!;
        if (!drone.alive) continue;
        occupied.push({ x: drone.position.x, y: drone.position.y, z: drone.position.z });
      }
      return rushers.reinforce(RUSHER_CAP, feet, occupied);
    },
    snapshot() {
      const drones = wisps.snapshot();
      const hounds = enforcers.snapshot();
      const flankers = rushers.snapshot();
      const goreSpray = liveParts(enforcers.spray) + liveParts(rushers.spray);
      const goreGibs = liveParts(enforcers.gibs) + liveParts(rushers.gibs);
      const goreDecals = liveParts(enforcers.decals) + liveParts(rushers.decals);
      return {
        ...drones,
        enforcerAlive: hounds.alive,
        enforcerShots: hounds.shots,
        enforcerHits: hounds.hits,
        enforcerFirstShot: hounds.firstShot,
        enforcerUnits: hounds.units,
        rusherAlive: flankers.alive,
        rusherLunges: flankers.lunges,
        gore: goreSpray + goreGibs + goreDecals,
        goreSpray,
        goreGibs,
        goreDecals,
        canisters: canisters.armedCount(),
      };
    },
  };
}
