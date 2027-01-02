import {
  Color,
  DirectionalLight,
  FogExp2,
  HemisphereLight,
  NoToneMapping,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  Vector2,
  WebGLRenderer,
  type Object3D,
} from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { ATRIUM_JUMP_PADS, ATRIUM_PADS, ATRIUM_RAMPS, ATRIUM_SPAWN, createAtriumHull, createAtriumMover, needsRespawn } from "./atrium.ts";
import { installAnalytics, mountProductAnalytics, track } from "./analytics.ts";
import { mountConsent } from "./consent-ui.ts";
import { mountPortal, portalBuild } from "./portal.ts";
import { bootPwa } from "./pwa.ts";
import { activeChallenge, applyShareMeta, harnessSeed, playMode, randomSeed } from "./challenge.ts";
import { dailySession, startDailyClock, utcDateKey } from "./daily.ts";
import { applyContractRun, rememberContractResult } from "./contracts.ts";
import { resetRunTally, snapshotRunTally, noteKnockback } from "./run-tally.ts";
import { activeMutator, lightScale, runMutatorLine, setActiveMutator } from "./mutator.ts";
import { rollWavePlan } from "./seed.ts";
import { waveSpawnCounts } from "./waves.ts";
import { createYardNav } from "./yard-nav.ts";
import { addYard } from "./yard-view.ts";
import { YARD_OPENING_GRACE, yardWavePlan } from "./yard-waves.ts";
import {
  YARD_BOUNDS,
  YARD_PADS,
  YARD_PARAPET_TOP,
  YARD_PROPS,
  YARD_SPAWN,
  YARD_SPAWNS,
  YARD_WISP_SEEDS,
  createYardHull,
  createYardMover,
  yardNeedsRespawn,
} from "./yard.ts";
import { CANISTER_HP, canisterViewStand } from "./canister.ts";
import { mountCanisterView } from "./canister-view.ts";
import { createAudio } from "./audio.ts";
import { cueFor, hurtFromVitals, type SimEvent } from "./cues.ts";
import { createCombatFeedback, strafeOf, stepWalkPhase, viewmodelOffset } from "./feel.ts";
import { restartCombat } from "./combat.ts";
import { ATRIUM_CLEAR, ATRIUM_FOG, ATRIUM_FOG_DENSITY, addAtrium, syncPadViews } from "./floor.ts";
import { createFight } from "./fight.ts";
import { playerHitboxes } from "./hitbox.ts";
import { createCallouts } from "./hud/callouts";
import { mountHud } from "./hud/hud";
import { createInput } from "./input";
import { moveFromStick } from "./gamepad.ts";
import { mountGamepadUi } from "./gamepad-ui.ts";
import { createLook } from "./look";
import { mountSettingsControls, type SettingsForm } from "./pause-settings.ts";
import { loadSettings, saveSettings } from "./settings.ts";
import {
  CAMERA_NEAR,
  CAPSULE_HEIGHT,
  CAPSULE_RADIUS,
  EYE_HEIGHT,
  GROUND_WISH_SPEED,
  MAX_FRAME_SECONDS,
  clampedFrameSeconds,
  createMoveState,
  exposeMoveDebug,
  intentFromInput,
  planarSpeedOf,
  type Hull,
  type Vec3,
} from "./move";
import { aimDirection, createQuill, muzzleOrigin } from "./quill.ts";
import { mountQuillView } from "./quill-view.ts";
import { createLoadout } from "./loadout.ts";
import { arc4KnockbackMeters } from "./scattergun.ts";
import { applyDamage, createPickupSim, exposeDamageDebug } from "./pickups.ts";
import { subscribePlayerHurt } from "./player/hurt.ts";
import { createPlayerState, exposePlayerDebug } from "./player/state";
import { mountShell } from "./shell";
import { driftPose } from "./title-drift.ts";
import { mountControlCards } from "./controls.ts";
import { mountTitleMenu } from "./title-menu.ts";
import { mountTouchWarning } from "./touch-warning.ts";
import { exposeRunDebug } from "./wisp.ts";
import { mountWispView } from "./wisp-view.ts";
import { mountEnforcerView } from "./enforcer-view.ts";
import { mountRusherView } from "./rusher-view.ts";
import {
  ROUND_SECONDS,
  createWeeklyBook,
  createWeeklyRun,
  recordIfWeekly,
  roundBannerText,
  tickWeeklyRun,
  weeklySession,
  weeklyMedalFor,
  weeklyTotal,
  type WeeklyRunState,
} from "./weekly.ts";
import type { LevelId } from "./level.ts";
import type { Fight } from "./fight.ts";
import type { PickupSim } from "./pickups.ts";
import type { MutatorId } from "./mutator.ts";

/** One-shot smoke placement. The next grounded step on the east pad launches. */
function consumePadProbe(): Vec3 | null {
  const host = window as Window & { __fragPadProbe?: unknown };
  if (host.__fragPadProbe !== true) return null;
  host.__fragPadProbe = false;
  const east = ATRIUM_JUMP_PADS.find((pad) => pad.dirX === 1);
  return east ? { x: east.x, y: 0, z: east.z } : null;
}

function harnessFrozen(): boolean {
  return (window as Window & { __fragFreeze?: unknown }).__fragFreeze === true;
}

function bootSeed(): number {
  const forced = harnessSeed((window as Window & { __fragSeed?: unknown }).__fragSeed);
  return forced ?? randomSeed();
}

function harnessFlag(name: "__fragKeepDrawingBuffer"): boolean {
  const host = globalThis as unknown as Record<string, unknown>;
  return host[name] === true;
}

// The portal zip aliases the analytics module out and does not call it.
if (!portalBuild()) installAnalytics();
bootPwa();

const renderer = new WebGLRenderer({
  antialias: true,
  // Keeping the drawing buffer makes Chrome read every frame back to composite
  // it ("GPU stall due to ReadPixels"). The smoke probe opts in before boot.
  preserveDrawingBuffer: harnessFlag("__fragKeepDrawingBuffer"),
});
renderer.outputColorSpace = SRGBColorSpace;
renderer.toneMapping = NoToneMapping;
renderer.shadowMap.enabled = false;
// Count every pass in the frame, including the half-resolution bloom.
renderer.info.autoReset = false;
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.appendChild(renderer.domElement);
const settings = loadSettings();
const audio = createAudio();
if (settings.muted) audio.setMuted(true);
const feedback = createCombatFeedback();
let showMute = (muted: boolean): void => {
  muteShown = muted;
};
let muteShown = false;
if (settings.muted) showMute(true);
const settingsForms: SettingsForm[] = [];
let pauseSettings: { setMuted(muted: boolean): void } = {
  setMuted(muted: boolean): void {
    settings.muted = muted;
    for (const form of settingsForms) form.setMuted(muted);
  },
};
const hear = (event: SimEvent): void => {
  audio.play(cueFor(event));
  if (event.type === "enemy-hit") feedback.noteHit(false);
  else if (event.type === "enemy-kill") feedback.noteHit(true);
};
let playerDead = (): boolean => false;
const weekly = weeklySession(window.location.search, new Date());
const session = dailySession(window.location.search, new Date(), bootSeed(), {
  dev: import.meta.env.DEV,
  hostname: location.hostname,
});
const weeklyBook = weekly.active ? createWeeklyBook() : null;
let weeklyRun: WeeklyRunState | null = weekly.active && weekly.plan ? createWeeklyRun(weekly.plan.week) : null;
let weeklyEnded = false;
const bootRound = weekly.plan?.rounds[0];
setActiveMutator(bootRound ? bootRound.mutator : session.mutator);
let run = bootRound
  ? { level: bootRound.level, seed: bootRound.seed, beat: weekly.beat, wave: null }
  : session.run;
applyShareMeta(run.level);
const mode = weekly.active ? "weekly" : playMode(window.location.search, session.record);
mountProductAnalytics(window.location.search, run.level);
const notePlay = (): void => {
  track("play_start", { level: run.level, mode });
};
const titleMenu = mountTitleMenu();
mountControlCards();
if (portalBuild()) mountPortal();
else mountConsent();
// Listener first, so it runs before the shell. Shown after Play takes focus.
const touchWarning = mountTouchWarning();
let padWasLast = (): boolean => false;
const shell = mountShell(renderer.domElement, {
  onStart() {
    notePlay();
  },
  onGesture() {
    audio.prime();
  },
  dead() {
    return playerDead();
  },
  padPlay() {
    return padWasLast();
  },
  onMute() {
    audio.prime();
    const muted = audio.toggleMute();
    settings.muted = muted;
    pauseSettings.setMuted(muted);
    showMute(muted);
    saveSettings(settings);
  },
});
touchWarning.present();
let onPointerDown = (): void => {};
let onPointerUp = (): void => {};
const input = createInput(renderer.domElement, {
  onPointerDown: () => onPointerDown(),
  onPointerUp: () => onPointerUp(),
});
// The stationary smoke probe raises this so drone bolts can be counted for a
// full 10 s while the enforcer is also shooting. A normal load leaves it unset.
const benchHp = (window as Window & { __fragBenchHp?: unknown }).__fragBenchHp;
const player = createPlayerState(
  typeof benchHp === "number" && Number.isFinite(benchHp) && benchHp > 0 ? { hp: benchHp } : undefined,
);
playerDead = () => player.get().hp <= 0;
let heardHp = player.get().hp;
player.subscribe((state) => {
  if (hurtFromVitals(heardHp, state.hp)) hear({ type: "player-hurt" });
  heardHp = state.hp;
  audio.setHp(state.hp);
});
audio.setHp(heardHp);

let currentLevel: LevelId = run.level;
let yardMode = currentLevel === "yard";
let spawn = yardMode ? YARD_SPAWN : ATRIUM_SPAWN;
let hull: Hull = yardMode ? createYardHull() : createAtriumHull();
const hearLaunch = (): void => {
  hear({ type: "jump-pad" });
};
const makeMover = (state: ReturnType<typeof createMoveState>) =>
  yardMode ? createYardMover(state, hearLaunch) : createAtriumMover(state, hearLaunch);
let mover = makeMover(createMoveState(spawn));

const scene = new Scene();
scene.background = new Color(ATRIUM_CLEAR);
scene.fog = new FogExp2(ATRIUM_FOG, ATRIUM_FOG_DENSITY);
let atrium = yardMode ? addYard(scene) : addAtrium(scene);
let levelObjects: Object3D[] = scene.children.slice();
const hemi = new HemisphereLight(0x8ea4bc, 0x1a120c, 0.55 * lightScale());
scene.add(hemi);
const sheen = new DirectionalLight(0xd5e4f2, 0.85 * lightScale());
sheen.position.set(-6, 14, 8);
sheen.castShadow = false;
scene.add(sheen);

const camera = new PerspectiveCamera(50, 1, CAMERA_NEAR, 80);
camera.position.set(spawn.x, spawn.y + EYE_HEIGHT, spawn.z);
camera.rotation.order = "YXZ";
camera.lookAt(spawn.x, spawn.y + EYE_HEIGHT, spawn.z - 1);
const look = createLook(camera, {
  sensitivity: settings.sensitivity,
  horizontalFov: settings.fov,
  invertY: settings.invertY,
});
subscribePlayerHurt((source) => {
  feedback.noteDamage(look.yaw, camera.position, source);
});
const quill = createQuill({ hull, player, onEvent: hear, bounds: yardMode ? YARD_BOUNDS : undefined });
let fightShove: ((hit: { point: { x: number; y: number; z: number }; direction: { x: number; y: number; z: number }; distance: number }) => void) | null =
  null;
const loadout = createLoadout({
  quill,
  hull,
  hitboxes: playerHitboxes,
  bounds: yardMode ? YARD_BOUNDS : undefined,
  onEvent: hear,
  onScatterHit(hit) {
    fightShove?.(hit);
  },
});
let pickups: PickupSim = createPickupSim(quill, yardMode ? YARD_PADS : ATRIUM_PADS, hear);
const debugTarget = import.meta.env.DEV
  ? {
      center: {
        x: spawn.x,
        y: spawn.y + EYE_HEIGHT,
        z: spawn.z - 10,
      },
      radius: 0.35,
    }
  : null;
const quillView = mountQuillView(
  scene,
  camera,
  {
    get poolCap() {
      return quill.poolCap;
    },
    get slots() {
      return quill.slots;
    },
    get mag() {
      return quill.mag;
    },
    get charge() {
      return loadout.charge;
    },
    get chargeAbort() {
      return loadout.chargeAbort;
    },
    get flash() {
      return loadout.flash;
    },
  },
  debugTarget,
);
function makeFight(level: LevelId, seed: number, nextHull: Hull): Fight {
  const yard = level === "yard";
  return createFight({
    hull: nextHull,
    player,
    hitboxes: playerHitboxes,
    origin: yard ? YARD_SPAWN : ATRIUM_SPAWN,
    onEvent: hear,
    seed,
    compose: (wave) => rollWavePlan(yard ? yardWavePlan(wave) : waveSpawnCounts(wave), seed, wave),
    ...(yard
      ? {
          bounds: YARD_BOUNDS,
          nav: createYardNav(nextHull),
          spawns: YARD_SPAWNS,
          blocked: () => false,
          forbidCenter: false,
          canisterPlacements: [],
          parapetY: YARD_PARAPET_TOP,
          openingGrace: YARD_OPENING_GRACE,
          wispSeeds: YARD_WISP_SEEDS,
          wispCovers: YARD_PROPS.map((prop) => ({ x: prop.x, z: prop.z })),
        }
      : {}),
  });
}
let fight = createFight({
  hull,
  player,
  hitboxes: playerHitboxes,
  origin: spawn,
  onEvent: hear,
  seed: run.seed,
  compose: (wave) => rollWavePlan(yardMode ? yardWavePlan(wave) : waveSpawnCounts(wave), run.seed, wave),
  ...(yardMode
    ? {
        bounds: YARD_BOUNDS,
        nav: createYardNav(hull),
        spawns: YARD_SPAWNS,
        blocked: () => false,
        forbidCenter: false,
        canisterPlacements: [],
        parapetY: YARD_PARAPET_TOP,
        openingGrace: YARD_OPENING_GRACE,
        wispSeeds: YARD_WISP_SEEDS,
        wispCovers: YARD_PROPS.map((prop) => ({ x: prop.x, z: prop.z })),
      }
    : {}),
});
// A headless probe can seed frags before the first frame. A normal load leaves it unset.
const benchFrags = (window as Window & { __fragBenchFrags?: unknown }).__fragBenchFrags;
if (typeof benchFrags === "number" && Number.isInteger(benchFrags) && benchFrags > 0) {
  const seeded = Math.min(benchFrags, 10_000);
  for (let i = 0; i < seeded; i += 1) fight.director.noteFrag();
}
fightShove = (hit) => {
  const meters = arc4KnockbackMeters(hit.distance);
  if (meters > 0 && fight.shoveNear(hit.point, hit.direction, meters)) noteKnockback();
};
let wisps = fight.wisps;
let enforcers = fight.enforcers;
let rushers = fight.rushers;
const keptSceneCount = scene.children.length;
let wispView = mountWispView(scene, wisps, camera);
let enforcerView = mountEnforcerView(scene, enforcers);
let rusherView = mountRusherView(scene, rushers);
let canisterView = mountCanisterView(scene, fight.canisters);
let combatViews: Object3D[] = scene.children.slice(keptSceneCount);

let walkPhase = 0;

const callouts = createCallouts(weekly.active ? null : runMutatorLine(session.mutator, session.day !== null));
let announcedWave = -1;
let announcedFrags = 0;
let announcedClears = 0;

function detachObjects(objects: Object3D[]): void {
  for (const object of objects) scene.remove(object);
}

function attachObjects(objects: Object3D[]): void {
  for (const object of objects) scene.add(object);
}

interface CachedLevel {
  level: LevelId;
  seed: number;
  mutator: MutatorId | null;
  yardMode: boolean;
  spawn: typeof spawn;
  hull: Hull;
  atrium: typeof atrium;
  levelObjects: Object3D[];
  pickups: PickupSim;
  fight: Fight;
  wisps: typeof wisps;
  enforcers: typeof enforcers;
  rushers: typeof rushers;
  wispView: typeof wispView;
  enforcerView: typeof enforcerView;
  rusherView: typeof rusherView;
  canisterView: typeof canisterView;
  combatViews: Object3D[];
}

const levelCache = new Map<string, CachedLevel>();

function levelKey(level: LevelId, seed: number, mutator: MutatorId | null): string {
  return `${level}:${seed}:${mutator ?? ""}`;
}

let activeLevelKey = levelKey(currentLevel, run.seed, bootRound ? bootRound.mutator : session.mutator);

function stashActiveLevel(): void {
  detachObjects(combatViews);
  detachObjects(levelObjects);
  levelCache.set(activeLevelKey, {
    level: currentLevel,
    seed: run.seed,
    mutator: activeMutator(),
    yardMode,
    spawn,
    hull,
    atrium,
    levelObjects,
    pickups,
    fight,
    wisps,
    enforcers,
    rushers,
    wispView,
    enforcerView,
    rusherView,
    canisterView,
    combatViews,
  });
}

function restoreLevel(cached: CachedLevel): void {
  currentLevel = cached.level;
  yardMode = cached.yardMode;
  spawn = cached.spawn;
  hull = cached.hull;
  atrium = cached.atrium;
  levelObjects = cached.levelObjects;
  pickups = cached.pickups;
  fight = cached.fight;
  wisps = cached.wisps;
  enforcers = cached.enforcers;
  rushers = cached.rushers;
  wispView = cached.wispView;
  enforcerView = cached.enforcerView;
  rusherView = cached.rusherView;
  canisterView = cached.canisterView;
  combatViews = cached.combatViews;
  attachObjects(levelObjects);
  attachObjects(combatViews);
  fight.bindHitboxes();
}

function applyMutatorLights(): void {
  hemi.intensity = 0.55 * lightScale();
  sheen.intensity = 0.85 * lightScale();
}

function mountCombat(): void {
  const before = scene.children.length;
  wispView = mountWispView(scene, wisps, camera);
  enforcerView = mountEnforcerView(scene, enforcers);
  rusherView = mountRusherView(scene, rushers);
  canisterView = mountCanisterView(scene, fight.canisters);
  combatViews = scene.children.slice(before);
}

function loadLevel(level: LevelId, seed: number, mutator: MutatorId | null): void {
  // Keep the previous round's meshes and sims. Recreating them every round
  // left V8 allocation sites behind, and the heap climbed across Gauntlets.
  stashActiveLevel();
  playerHitboxes.clear();
  const key = levelKey(level, seed, mutator);
  const cached = levelCache.get(key);
  run = { ...run, level, seed };
  setActiveMutator(mutator);
  applyMutatorLights();
  if (cached) {
    restoreLevel(cached);
  } else {
    currentLevel = level;
    yardMode = level === "yard";
    spawn = yardMode ? YARD_SPAWN : ATRIUM_SPAWN;
    hull = yardMode ? createYardHull() : createAtriumHull();
    const before = scene.children.length;
    atrium = yardMode ? addYard(scene) : addAtrium(scene);
    levelObjects = scene.children.slice(before);
    pickups = createPickupSim(quill, yardMode ? YARD_PADS : ATRIUM_PADS, hear);
    fight = makeFight(level, seed, hull);
    wisps = fight.wisps;
    enforcers = fight.enforcers;
    rushers = fight.rushers;
    mountCombat();
  }
  activeLevelKey = key;
  loadout.setArena(hull, yardMode ? YARD_BOUNDS : undefined);
  mover = makeMover(createMoveState(spawn));
  camera.position.set(spawn.x, spawn.y + EYE_HEIGHT, spawn.z);
  look.reset();
}

function resetRoundStats(): void {
  restartCombat({
    player,
    quill: loadout,
    pickups,
    wisps,
    origin: spawn,
  });
  mover = makeMover(createMoveState(spawn));
  camera.position.set(spawn.x, spawn.y + EYE_HEIGHT, spawn.z);
  look.reset();
  input.clearLook();
  announcedWave = -1;
  announcedFrags = 0;
  announcedClears = 0;
  walkPhase = 0;
  callouts.restart();
}

let weeklyMaxWave = 1;

function finishWeeklyRun(): void {
  if (!weeklyRun || weeklyEnded) return;
  weeklyEnded = true;
  const total = weeklyTotal(weeklyRun.rounds);
  if (weeklyBook) {
    recordIfWeekly(weeklyBook, weekly, { total, rounds: weeklyRun.rounds });
  }
  const plan = weekly.plan;
  if (weekly.record) {
    const applied = applyContractRun(globalThis as unknown as { localStorage: Storage }, {
      day: utcDateKey(new Date()),
      level: currentLevel,
      run: { wave: weeklyMaxWave, frags: total, time: 0 },
      mutator: null,
      standardFreePlay: false,
      daily: false,
      streak: 0,
      weeklyFinished: true,
      weeklyRecord: true,
      weeklyTotal: total,
      weeklyRounds: plan
        ? plan.rounds.map((round, index) => ({
            level: round.level,
            frags: weeklyRun!.rounds[index] ?? 0,
            mutator: round.mutator,
          }))
        : [],
      wave: weeklyMaxWave,
      tally: snapshotRunTally(),
    });
    rememberContractResult(applied.newly);
  }
}

function advanceWeeklyRound(): void {
  if (!weekly.plan || !weeklyRun) return;
  const next = weekly.plan.rounds[weeklyRun.round - 1];
  if (!next) return;
  loadLevel(next.level, next.seed, next.mutator);
  resetRoundStats();
  callouts.showRound(roundBannerText(next.index, next.level));
}

function consumeWeeklyHarness(): { skip: boolean; kill: boolean; frag: boolean; dt: number | null } {
  const host = window as Window & {
    __fragWeeklySkip?: unknown;
    __fragWeeklyKill?: unknown;
    __fragWeeklyFrag?: unknown;
    __fragWeeklyDt?: unknown;
  };
  const skip = host.__fragWeeklySkip === true;
  const kill = host.__fragWeeklyKill === true;
  const frag = host.__fragWeeklyFrag === true;
  const dt = typeof host.__fragWeeklyDt === "number" && Number.isFinite(host.__fragWeeklyDt) ? host.__fragWeeklyDt : null;
  if (skip) host.__fragWeeklySkip = false;
  if (kill) host.__fragWeeklyKill = false;
  if (frag) host.__fragWeeklyFrag = false;
  if (dt != null) host.__fragWeeklyDt = undefined;
  return { skip, kill, frag, dt };
}

function stepWeekly(simDt: number, playing: boolean): void {
  if (!weekly.active || !weeklyRun || weeklyEnded || !playing) return;
  const harness = consumeWeeklyHarness();
  if (harness.frag) fight.director.noteFrag();
  if (harness.kill && player.get().hp > 0) player.set({ hp: 0 });
  if (player.get().hp <= 0) return;
  const dt = harness.dt ?? simDt;
  if (harness.skip) {
    weeklyRun = { ...weeklyRun, elapsed: ROUND_SECONDS, bannerLeft: 0 };
  }
  const stepped = tickWeeklyRun(weeklyRun, harness.skip ? 0 : dt, false, wisps.frags);
  weeklyRun = stepped.state;
  if (stepped.event === "advance") {
    advanceWeeklyRound();
    return;
  }
  if (stepped.event === "end") {
    finishWeeklyRun();
    if (player.get().hp > 0) player.set({ hp: 0 });
  }
}

function onWeeklyDeath(): void {
  if (!weekly.active || !weeklyRun || weeklyEnded) return;
  if (player.get().hp > 0) return;
  if (weeklyRun.bannerLeft > 0) {
    player.restart();
    return;
  }
  const stepped = tickWeeklyRun(weeklyRun, 0, true, wisps.frags);
  weeklyRun = stepped.state;
  if (stepped.event === "advance") {
    advanceWeeklyRound();
    return;
  }
  if (stepped.event === "end") finishWeeklyRun();
}

/** Play again, Enter, and pad A all land here. Round index and total start over. */
function resetWeeklyGauntlet(): void {
  if (!weekly.active || !weekly.plan) return;
  // Revive first. quill.reset() publishes mag while hp is still 0, and that
  // death notice would otherwise skip a fresh Gauntlet from round 1 to 2.
  if (player.get().hp <= 0) player.restart();
  const harness = window as Window & { __fragWeeklyDt?: unknown; __fragWeeklySkip?: unknown; __fragWeeklyKill?: unknown };
  harness.__fragWeeklyDt = undefined;
  harness.__fragWeeklySkip = false;
  harness.__fragWeeklyKill = false;
  weeklyEnded = false;
  weeklyRun = createWeeklyRun(weekly.plan.week);
  const first = weekly.plan.rounds[0];
  loadLevel(first.level, first.seed, first.mutator);
}

function restartRun(): void {
  notePlay();
  resetRunTally();
  weeklyMaxWave = 1;
  // The click that leaves the recap is not a shot on the next frame.
  audio.prime();
  audio.cut();
  feedback.reset();
  callouts.restart();
  announcedWave = -1;
  announcedFrags = 0;
  announcedClears = 0;
  walkPhase = 0;
  input.discard();
  resetWeeklyGauntlet();
  restartCombat({
    player,
    quill: loadout,
    pickups,
    wisps,
    origin: spawn,
  });
  mover = makeMover(createMoveState(spawn));
  camera.position.set(spawn.x, spawn.y + EYE_HEIGHT, spawn.z);
  look.reset();
  input.clearLook();
  shell.holdLock();
  hud.paintAnnouncements(callouts.sample());
}

player.subscribe(() => {
  onWeeklyDeath();
});
const hud = mountHud(player, {
  onRestart: restartRun,
  getRecap: () => {
    const recap = wisps.recap();
    if (!weekly.active || !weeklyRun || !(weeklyRun.ended || weeklyEnded)) return recap;
    return { ...recap, frags: weeklyTotal(weeklyRun.rounds) };
  },
  share: () => ({
    level: run.level,
    seed: run.seed,
    daily: weekly.active ? null : session.record ? session.day : null,
    mutator: weekly.active ? weekly.plan?.rounds[(weeklyRun?.round ?? 1) - 1]?.mutator ?? null : session.mutator,
  }),
  challenge: weekly.active ? null : activeChallenge(run),
  daily: weekly.active ? { ...session, persist: false, record: false, day: null } : session,
  weekly: () => {
    if (!weekly.active || !weekly.plan || !weeklyRun) return null;
    const rounds = weeklyRun.rounds;
    const total = weeklyTotal(rounds);
    const view = weeklyBook?.view() ?? null;
    return {
      week: weekly.plan.week,
      rounds,
      total,
      best: view?.best?.total ?? null,
      medal: weeklyMedalFor(total),
    };
  },
  standardFreePlay: mode === "free" && session.mutator === null && !weekly.active,
  onRunEnd(stats) {
    track("run_end", {
      level: run.level,
      mode,
      wave: stats.wave,
      frags: weekly.active && weeklyRun ? weeklyTotal(weeklyRun.rounds) : stats.frags,
      streak: stats.streak,
    });
  },
  onShare() {
    track("share_copy", { level: run.level, mode });
  },
  trackPointer(down, up) {
    onPointerDown = down;
    onPointerUp = up;
  },
});
showMute = (muted) => hud.setMuted(muted);
let dailyPaints = 0;
startDailyClock((now) => {
  dailyPaints += 1;
  titleMenu.refreshDaily(now);
  hud.refreshDaily(now);
});
if (import.meta.env.DEV) {
  Object.defineProperty(window, "__fragDailyPaints", {
    configurable: true,
    get() {
      return dailyPaints;
    },
  });
}
if (muteShown) hud.setMuted(true);
const publishSettings = (next: {
  sensitivity: number;
  fov: number;
  muted: boolean;
  invertY: boolean;
  speedometer: boolean;
  padSensitivity: number;
  padInvertY: boolean;
}): void => {
  settings.sensitivity = next.sensitivity;
  settings.fov = next.fov;
  settings.muted = next.muted;
  settings.invertY = next.invertY;
  settings.speedometer = next.speedometer;
  settings.padSensitivity = next.padSensitivity;
  settings.padInvertY = next.padInvertY;
  look.setSensitivity(next.sensitivity);
  look.setHorizontalFov(next.fov);
  look.setInvertY(next.invertY);
  hud.setSpeedometer(next.speedometer);
  showMute(audio.setMuted(next.muted));
  saveSettings(settings);
  for (const form of settingsForms) form.paint(settings);
};
const pauseForm = document.querySelector<HTMLElement>("#pause-settings");
const titleForm = document.querySelector<HTMLElement>("#title-settings-form");
if (!pauseForm || !titleForm) throw new Error("missing settings form");
settingsForms.push(mountSettingsControls(pauseForm, settings, publishSettings));
settingsForms.push(mountSettingsControls(titleForm, settings, publishSettings));
pauseSettings = {
  setMuted(muted: boolean): void {
    for (const form of settingsForms) form.setMuted(muted);
  },
};
hud.setSpeedometer(settings.speedometer);
const gamepad = mountGamepadUi({
  onPadPause() {
    shell.pausePlay();
  },
  onPadResume() {
    shell.playFromPad();
  },
});
padWasLast = () => gamepad.lastWasPad();
gamepad.syncChrome();
window.addEventListener(
  "keydown",
  () => {
    gamepad.noteMouse();
  },
  true,
);
window.addEventListener(
  "pointerdown",
  (event) => {
    if (event.pointerType === "mouse") gamepad.noteMouse();
  },
  true,
);
window.addEventListener(
  "mousemove",
  () => {
    if (document.pointerLockElement === renderer.domElement) gamepad.noteMouse();
  },
  true,
);
let padWasConnected = false;
let suppressPadJump = false;
function pausePadPlay(): void {
  if (shell.phase !== "playing") return;
  if (player.get().hp <= 0) return;
  if (!gamepad.lastWasPad()) return;
  shell.pausePlay();
}
window.addEventListener("blur", pausePadPlay);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") pausePadPlay();
});
const aim = { x: 0, y: 0, z: -1 };
const muzzle = { x: 0, y: 0, z: 0 };
const quillCommand = {
  fire: false,
  presses: 0,
  reload: false,
  alt: false,
  altEdge: false,
  weapon1: false,
  weapon2: false,
  weaponToggle: false,
  wheel: 0,
  origin: muzzle,
  direction: aim,
};

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new Vector2(window.innerWidth, window.innerHeight), 0.28, 0.32, 0.88);
composer.addPass(bloom);
composer.addPass(new OutputPass());

// The smoke test reads the live camera fov and the frame's draw counters.
Object.defineProperty(renderer.domElement, "fragView", {
  configurable: true,
  enumerable: false,
  value: look.view,
});
Object.defineProperty(renderer.domElement, "fragStats", {
  configurable: true,
  enumerable: false,
  get() {
    const render = renderer.info.render;
    const memory = renderer.info.memory;
    return {
      calls: render.calls,
      triangles: render.triangles,
      lines: render.lines,
      points: render.points,
      geometries: memory.geometries,
      textures: memory.textures,
    };
  },
});
Object.defineProperty(renderer.domElement, "fragFeedback", {
  configurable: true,
  enumerable: false,
  get() {
    return feedback.sample();
  },
});
Object.defineProperty(renderer.domElement, "fragDrones", {
  configurable: true,
  enumerable: false,
  get() {
    return fight.snapshot();
  },
});

if (import.meta.env.DEV) {
  exposePlayerDebug(window, player);
  exposeMoveDebug(window, () => mover.state);
  exposeDamageDebug(window, (damage) => {
    const current = player.get();
    const next = applyDamage(damage, current.hp, current.armor);
    player.set({ hp: next.hp, armor: next.armor });
  });
  const runDebug = {
    killAlive(): void {
      fight.killAll();
    },
    spillGore(): boolean {
      return fight.spillGore();
    },
    fillCap(): number {
      return fight.fillCap(mover.state.position);
    },
    snapshot() {
      return fight.snapshot();
    },
    grantFrags(count: number): number {
      const times = Math.floor(count);
      const n = Number.isFinite(times) && times > 0 ? times : 0;
      for (let i = 0; i < n; i += 1) fight.director.noteFrag();
      return fight.director.frags;
    },
    faceSpawn(): void {
      look.setSensitivity(0);
      look.reset();
      // The capture runs on the live dev page, which may be mid-arena after
      // wave 4. Park on the south concourse so the lunge is in the open view.
      mover = makeMover(createMoveState(spawn));
    },
    poseLunge(): void {
      const yawRad = (look.yaw * Math.PI) / 180;
      const ahead = 1.45;
      const feet = mover.state.position;
      rushers.poseLunge(
        {
          x: feet.x + -Math.sin(yawRad) * ahead,
          y: feet.y,
          z: feet.z + -Math.cos(yawRad) * ahead,
        },
        yawRad + Math.PI,
      );
    },
    parkWindup(ahead?: number): void {
      parkWindupView(ahead);
    },
    poseWindup(ahead?: number): void {
      const distance = parkWindupView(ahead);
      const yawRad = (look.yaw * Math.PI) / 180;
      const feet = mover.state.position;
      const fx = -Math.sin(yawRad);
      const fz = -Math.cos(yawRad);
      const rx = Math.cos(yawRad);
      const rz = -Math.sin(yawRad);
      rushers.poseWindup(
        {
          x: feet.x + fx * distance,
          y: feet.y,
          z: feet.z + fz * distance,
        },
        yawRad + Math.PI,
      );
      // A companion stands off to the right so the flash can be judged next to
      // another body. Close uses the south concourse; mid range steps west and
      // looks along it, because straight ahead is the well.
      const side = distance >= 6 ? 1.8 : 1.35;
      const depth = distance >= 6 ? distance - 0.8 : 2.05;
      enforcers.place(0, {
        x: feet.x + fx * depth + rx * side,
        y: feet.y,
        z: feet.z + fz * depth + rz * side,
      });
    },
    clearShowcase(): void {
      rushers.clearShowcase();
    },
    poseCanister(): void {
      if (yardMode) return;
      if (player.get().hp <= 0) player.set({ hp: 100 });
      look.reset();
      fight.killAll();
      fight.canisters.reset();
      const stand = canisterViewStand();
      mover = createAtriumMover(createMoveState(stand), hearLaunch);
      const ramp = ATRIUM_RAMPS.find((item) => item.id === "ne");
      if (ramp) {
        const span = ramp.maxZ - ramp.minZ;
        const z = ramp.maxZ - span * 0.28;
        enforcers.place(0, { x: ramp.lineX, y: rampFeetY(ramp, z), z });
      }
      const west = fight.canisters.placements.find((item) => item.id === "ne-west");
      if (west) {
        const eyeY = stand.y + EYE_HEIGHT;
        const along = Math.hypot(west.x - stand.x, west.z - stand.z);
        const pitch = (Math.atan2(west.y - eyeY, along) * 180) / Math.PI;
        look.setSensitivity(1);
        look.apply(0, -pitch);
      }
      look.setSensitivity(0);
    },
    shockAge(): number {
      let age = -1;
      const rings = fight.canisters.shockwaves;
      for (let i = 0; i < rings.length; i += 1) {
        const ring = rings[i]!;
        if (!ring.alive || ring.age <= age) continue;
        age = ring.age;
      }
      return age;
    },
    blastCanister(): void {
      const places = fight.canisters.placements;
      const stand = canisterViewStand();
      fight.canisters.setFocus({
        x: stand.x,
        y: stand.y + CAPSULE_HEIGHT * 0.5,
        z: stand.z,
      });
      for (let i = 0; i < places.length; i += 1) {
        if (places[i]?.id === "ne-west") {
          fight.canisters.strike(i, CANISTER_HP);
          return;
        }
      }
    },
  };
  exposeRunDebug(window, runDebug);

  function rampFeetY(
    ramp: { yLow: number; rise: number; minZ: number; maxZ: number },
    z: number,
  ): number {
    const span = ramp.maxZ - ramp.minZ;
    const slope = span === 0 ? 0 : ramp.rise / span;
    const len = Math.hypot(1, slope) || 1;
    const ny = 1 / len;
    const nz = slope / len;
    const d = ny * ramp.yLow + nz * ramp.maxZ;
    return (CAPSULE_RADIUS * (1 - ny) + d - nz * z) / ny;
  }

  function parkWindupView(ahead?: number): number {
    const distance = typeof ahead === "number" && Number.isFinite(ahead) && ahead > 0 ? ahead : 1.45;
    if (distance < 6) return distance;
    mover.state.position.x = -8;
    mover.state.position.y = spawn.y;
    mover.state.position.z = spawn.z;
    mover.state.velocity.x = 0;
    mover.state.velocity.y = 0;
    mover.state.velocity.z = 0;
    look.setYaw(-90);
    return distance;
  }
}

function resize(): void {
  // Horizontal fov comes from the pause card. PerspectiveCamera.fov is vertical.
  look.resize(window.innerWidth, window.innerHeight);
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
}

window.addEventListener("resize", resize);
resize();

const contextLostPanel = document.querySelector<HTMLElement>("#context-lost");
let contextLost = false;

function showContextLost(): void {
  contextLost = true;
  if (contextLostPanel) contextLostPanel.hidden = false;
}

function hideContextLost(): void {
  contextLost = false;
  if (contextLostPanel) contextLostPanel.hidden = true;
}

renderer.domElement.addEventListener("webglcontextlost", (event) => {
  event.preventDefault();
  // The panel is queried again so a loss still has a message if the first lookup missed.
  const panel = contextLostPanel ?? document.querySelector<HTMLElement>("#context-lost");
  contextLost = true;
  if (panel) panel.hidden = false;
});

renderer.domElement.addEventListener("webglcontextrestored", () => {
  try {
    resize();
    hideContextLost();
  } catch {
    showContextLost();
  }
});

document.querySelector("#context-lost-reload")?.addEventListener("click", () => {
  window.location.reload();
});

function applyViewProbe(): void {
  const host = window as Window & { __fragViewProbe?: unknown };
  const probe = host.__fragViewProbe;
  if (!probe || typeof probe !== "object") return;
  host.__fragViewProbe = undefined;
  const rec = probe as { x?: unknown; y?: unknown; z?: unknown; yaw?: unknown };
  if (typeof rec.x !== "number" || typeof rec.y !== "number" || typeof rec.z !== "number" || typeof rec.yaw !== "number") {
    return;
  }
  if (!Number.isFinite(rec.x) || !Number.isFinite(rec.y) || !Number.isFinite(rec.z) || !Number.isFinite(rec.yaw)) return;
  mover = makeMover(createMoveState({ x: rec.x, y: rec.y, z: rec.z }));
  look.setYaw(rec.yaw);
}

let lastTime = 0;
let lastSimDt = 0;
let wallMs = 0;
let simCpuMs = 0;
let simSeconds = 0;
let simFrames = 0;
let dropClock = false;
/** A clamped gap, kept until cleared. The next short frame must not erase it. */
let latchedStall = 0;

document.addEventListener("visibilitychange", () => {
  // The resume frame would otherwise clamp a multi-second gap to 250 ms.
  dropClock = true;
});

Object.defineProperty(renderer.domElement, "fragSim", {
  configurable: true,
  enumerable: false,
  get() {
    return {
      sim: simSeconds,
      frames: simFrames,
      frameDt: lastSimDt,
      wallMs,
      simCpuMs,
      shots: quill.shotsFired,
      firstShot: quill.shotsFired > 0 ? quill.shotTime(0) : null,
      lastShot: quill.shotsFired > 0 ? quill.shotTime(quill.shotsFired - 1) : null,
      mag: quill.mag,
      reserve: quill.reserve,
      reloading: quill.reloading,
      charge: quill.charge,
      charging: quill.charging,
      chargeAbort: quill.chargeAbort,
      stall: latchedStall,
    };
  },
});
Object.defineProperty(renderer.domElement, "fragStall", {
  configurable: true,
  enumerable: false,
  get() {
    return latchedStall;
  },
  set(value: number) {
    if (value === 0) latchedStall = 0;
  },
});
Object.defineProperty(renderer.domElement, "fragWeekly", {
  configurable: true,
  enumerable: false,
  get() {
    if (!weekly.active || !weeklyRun || !weekly.plan) return null;
    const round = weekly.plan.rounds[weeklyRun.round - 1];
    const vitals = player.get();
    return {
      week: weeklyRun.week,
      round: weeklyRun.round,
      elapsed: weeklyRun.elapsed,
      remaining: Math.max(0, ROUND_SECONDS - weeklyRun.elapsed),
      bannerLeft: weeklyRun.bannerLeft,
      ended: weeklyRun.ended || weeklyEnded,
      rounds: weeklyRun.rounds.slice(),
      total: weeklyTotal(weeklyRun.rounds),
      level: currentLevel,
      mutator: round?.mutator ?? null,
      hp: vitals.hp,
      armor: vitals.armor,
      mag: vitals.mag,
      reserve: vitals.reserve,
      frags: wisps.frags,
      record: weekly.record,
    };
  },
});
Object.defineProperty(renderer.domElement, "fragPose", {
  configurable: true,
  enumerable: false,
  get() {
    const body = mover.state;
    return {
      x: body.position.x,
      y: body.position.y,
      z: body.position.z,
      vx: body.velocity.x,
      vy: body.velocity.y,
      vz: body.velocity.z,
      simDt: lastSimDt,
    };
  },
});

function frame(time: number): void {
  // A hidden tab drops the gap. Any other stall is clamped at 250 ms.
  // The mover, the Quill Driver, and the drones share that slice.
  const drop = dropClock || document.visibilityState === "hidden";
  dropClock = false;
  const gapMs = lastTime > 0 ? time - lastTime : 0;
  wallMs = gapMs;
  lastSimDt = clampedFrameSeconds(lastTime, time, drop);
  if (!drop && gapMs > MAX_FRAME_SECONDS * 1000) latchedStall = lastSimDt;
  lastTime = time;
  const simDt = lastSimDt;
  const simStart = performance.now();
  const playing = shell.phase === "playing";
  const pointerLocked = document.pointerLockElement === renderer.domElement;
  // The sim clock follows play, not the pointer. Pause and the title must
  // not advance it. A rejected lock still plays.
  if (playing) {
    simSeconds += simDt;
    simFrames += 1;
  }
  stepWeekly(simDt, playing);
  // Headless recap checks set this so the death card does not wait on a bolt.
  // A normal load leaves it unset. Same window-hook gating as __fragBenchHp.
  const benchKill = window as Window & { __fragBenchKill?: unknown };
  if (playing && benchKill.__fragBenchKill === true && player.get().hp > 0) {
    benchKill.__fragBenchKill = false;
    player.set({ hp: 0 });
  }
  const bannerHold = weekly.active && (weeklyRun?.bannerLeft ?? 0) > 0;
  const living = player.get().hp > 0;
  const pad = gamepad.poll();
  if (padWasConnected && !pad.sample.connected) pausePadPlay();
  padWasConnected = pad.sample.connected;
  const dead = !living;
  const phaseBeforePad = shell.phase;
  gamepad.handleMenus(pad.sample, pad.edges, shell.phase, dead);
  if (phaseBeforePad !== "playing" && shell.phase === "playing") suppressPadJump = true;
  if (!pad.sample.buttons.a) suppressPadJump = false;
  // Age the previous flash before this frame's hits, so a long frame cannot
  // eat a marker before it is drawn.
  if (playing) {
    fight.tickFlash(simDt);
    feedback.step(simDt);
  }
  // Dead, including the recap's first second, drops a click so it cannot fire
  // after the restart. Pause takes the same path through sample(false).
  if (!living) input.discard();
  const controls = input.sample(playing && living);
  let padForward = 0;
  let padStrafe = 0;
  if (playing && living && pad.sample.connected && gamepad.lastWasPad()) {
    const move = moveFromStick(pad.sample.move);
    if (!controls.down.forward && !controls.down.back && !controls.down.left && !controls.down.right) {
      padForward = move.forward;
      padStrafe = move.strafe;
    }
    if (!suppressPadJump && pad.sample.buttons.a) controls.down.jump = true;
    if (!suppressPadJump && pad.edges.a) controls.pressed.jump = true;
    if (pad.sample.buttons.rt) {
      if (!controls.down.fire) controls.pressed.fire = true;
      controls.down.fire = true;
    }
    if (pad.edges.rt) controls.firePresses += 1;
    if (pad.sample.buttons.lt) controls.down.alt = true;
    if (pad.edges.lt) controls.pressed.alt = true;
    if (pad.edges.rb || pad.edges.down) {
      if (loadout.weapon === "carbine") controls.weapon2 = true;
      else controls.weapon1 = true;
    }
    if (pad.edges.lb || pad.edges.up) {
      if (loadout.weapon === "scatter") controls.weapon1 = true;
      else controls.weapon2 = true;
    }
  }
  const frozen = harnessFrozen();
  if (playing && living) {
    if (pointerLocked && !frozen && !bannerHold) look.apply(controls.lookX, controls.lookY);
    if (!frozen && !bannerHold && pad.sample.connected && gamepad.lastWasPad()) {
      look.applyPad(pad.sample.look.x, pad.sample.look.y, simDt, settings.padSensitivity, settings.padInvertY);
    }
    // Bracket steps stay on the live aim. They are not the saved sensitivity.
    if (controls.pressed.sensUp) look.nudgeSensitivity(1);
    if (controls.pressed.sensDown) look.nudgeSensitivity(-1);
    const intent = intentFromInput(controls, look.yaw);
    if (padForward !== 0 || padStrafe !== 0) {
      intent.forward = padForward;
      intent.strafe = padStrafe;
      const mag = Math.min(1, Math.hypot(padForward, padStrafe));
      if (mag > 0 && mag < 1) intent.wishSpeed = GROUND_WISH_SPEED * mag;
    }
    if (!frozen && !bannerHold) {
      const probe = yardMode ? null : consumePadProbe();
      if (probe) mover = makeMover(createMoveState(probe));
      mover.advance(simDt, intent);
      if (yardMode ? yardNeedsRespawn(mover.state.position) : needsRespawn(mover.state.position)) {
        mover = makeMover(createMoveState(spawn));
      }
      pickups.step(simDt, mover.state.position, player);
    }
  }
  const body = mover.state;
  const bodyCenter = {
    x: body.position.x,
    y: body.position.y + CAPSULE_HEIGHT * 0.5,
    z: body.position.z,
  };
  syncPadViews(atrium.pads, pickups.pads);
  camera.position.set(body.position.x, body.position.y + EYE_HEIGHT, body.position.z);
  if (playing && living) {
    applyViewProbe();
    if (!frozen && !bannerHold) {
      aimDirection(look.yaw, look.pitch, aim);
      muzzleOrigin(camera.position, aim, muzzle);
      // `firePresses` is the clicks that already went up. Held fire stays on `down`.
      quillCommand.fire = controls.down.fire;
      quillCommand.presses = controls.firePresses;
      quillCommand.reload = controls.pressed.reload;
      quillCommand.alt = controls.down.alt;
      quillCommand.altEdge = controls.pressed.alt;
      quillCommand.weapon1 = controls.weapon1;
      quillCommand.weapon2 = controls.weapon2;
      quillCommand.weaponToggle = controls.weaponToggle;
      quillCommand.wheel = controls.wheel;
      fight.canisters.setFocus(bodyCenter);
      loadout.update(simDt, quillCommand);
      // Grace, bursts, and bolts run whenever play is running, even if the
      // pointer lock was rejected. The title and pause must not burn the
      // spawn grace or leave a burst to land on resume.
      wisps.update(simDt, body.position);
      enforcers.update(simDt, body.position);
      rushers.update(simDt, body.position);
      fight.canisters.update(simDt);
    }
  }
  hud.setWave(wisps.wave);
  if (weekly.active && wisps.wave > weeklyMaxWave) weeklyMaxWave = wisps.wave;
  hud.setMedalPace(wisps.frags);
  if (playing && living && !bannerHold) {
    const wave = wisps.wave;
    const frags = wisps.frags;
    const cleared = wisps.wavesCleared;
    // A restart can land between frames. A dropped counter is a new run.
    if (announcedWave >= 0 && (wave < announcedWave || frags < announcedFrags || cleared < announcedClears)) {
      callouts.restart();
      announcedWave = -1;
    }
    if (wave !== announcedWave) {
      callouts.startWave(wave);
      announcedWave = wave;
    }
    const gained = frags - announcedFrags;
    if (gained > 0) {
      for (let i = 0; i < gained; i += 1) callouts.noteFrag();
    }
    announcedFrags = frags;
    if (cleared > announcedClears) callouts.noteWaveClear();
    announcedClears = cleared;
    callouts.step(simDt);
  } else if (playing && bannerHold) {
    callouts.step(simDt);
  }
  hud.paintAnnouncements(callouts.sample());
  hud.setCombat(feedback.sample());
  hud.setSpeed(body.velocity);
  const speed = planarSpeedOf(body.velocity);
  if (playing && living) walkPhase = stepWalkPhase(walkPhase, simDt, speed);
  look.setViewPunch(loadout.punchDeg);
  hud.setWeapon(loadout.weapon);
  quillView.setWeapon(loadout.weapon);
  // The title camera is a wall-clock sway. It does not write the aim the
  // player spawns with, and the next playing frame puts the eye back.
  if (shell.phase === "title") {
    const pose = driftPose(yardMode ? "yard" : "atrium", time / 1000);
    const deg = Math.PI / 180;
    camera.position.set(pose.x, pose.y, pose.z);
    camera.rotation.order = "YXZ";
    camera.rotation.y = pose.yaw * deg;
    camera.rotation.x = pose.pitch * deg;
    camera.rotation.z = 0;
  }
  quillView.setPose(
    viewmodelOffset({
      kick: loadout.kick,
      strafe: strafeOf(look.yaw, body.velocity),
      planarSpeed: speed,
      walkPhase,
    }),
  );
  quillView.setDebugVisible(shell.debug);
  quillView.sync();
  wispView.sync();
  enforcerView.sync();
  rusherView.sync();
  canisterView.sync();
  shell.onFrame(time, {
    x: camera.position.x,
    y: camera.position.y,
    z: camera.position.z,
    yaw: look.yaw,
    pitch: look.pitch,
    sensitivity: look.sensitivity,
    planarSpeed: planarSpeedOf(body.velocity),
    grounded: body.grounded,
  });
  // Sim, combat, and view sync. The bloom render below is not included.
  simCpuMs = performance.now() - simStart;
  if (!contextLost) {
    renderer.info.reset();
    composer.render(simDt);
  }
  audio.tick();
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
