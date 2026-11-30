// Walk the Coolant Yard nav the way an enforcer does: navWaypoint, then the
// shared capsule step at 4.2 m/s. The route visits the deck, both trenches,
// the booth ramp, and the booth. A body that stops short of the goal is stuck.
// CI runs a short pass. `scripts/yard-soak.mjs` repeats it for 1200 s.

import { clearNavMemory, navWaypoint, type NavMemory } from "./atrium-nav.ts";
import { createMoveState, stepMovement, SIM_DT, type MoveState } from "./move.ts";
import { createYardNav } from "./yard-nav.ts";
import { createYardHull } from "./yard.ts";

const STOPS: readonly { name: string; x: number; y: number; z: number }[] = [
  { name: "deck", x: 0, y: 1.5, z: 2 },
  { name: "south trench", x: -12, y: 0, z: 10.1 },
  { name: "deck", x: 0, y: 1.5, z: 1 },
  { name: "north trench", x: 12, y: 0, z: -7.4 },
  { name: "north lip", x: 8, y: 1.5, z: -3.5 },
  { name: "spine", x: 0, y: 1.5, z: -6 },
  { name: "booth", x: 0, y: 4.5, z: -13.1 },
];

const SPEED = 4.2;
const TRIP_SECONDS = 18;

export interface PatrolResult {
  seconds: number;
  loops: number;
  stuck: string | null;
}

export function patrolYard(seconds: number): PatrolResult {
  const hull = createYardHull();
  const nav = createYardNav(hull);
  const steps = Math.max(1, Math.round(seconds / SIM_DT));
  const tripSteps = Math.round(TRIP_SECONDS / SIM_DT);
  let state = createMoveState(STOPS[0]!);
  const memory: NavMemory = { path: [], pathCursor: 0, pathEnd: -1, anchorX: state.position.x, anchorZ: state.position.z, stuck: 0 };
  let stop = 1;
  let trip = 0;
  let loops = 0;
  clearNavMemory(memory, state.position.x, state.position.z);

  for (let step = 0; step < steps; step += 1) {
    const goal = STOPS[stop]!;
    const aim = navWaypoint(state.position, goal, memory, hull, nav, () => false);
    const dx = aim.x - state.position.x;
    const dz = aim.z - state.position.z;
    const yawDeg = (Math.atan2(-dx, -dz) * 180) / Math.PI;
    const next = stepMovement(
      state,
      { forward: 1, strafe: 0, jump: false, yawDeg, wishSpeed: SPEED },
      SIM_DT,
      hull,
    );
    state = next;
    trip += 1;
    if (arrived(state, goal)) {
      stop = (stop + 1) % STOPS.length;
      if (stop === 0) loops += 1;
      trip = 0;
      clearNavMemory(memory, state.position.x, state.position.z);
      continue;
    }
    if (trip >= tripSteps) {
      return {
        seconds,
        loops,
        stuck: `nav walker did not reach ${goal.name} at ${state.position.x.toFixed(1)},${state.position.y.toFixed(2)},${state.position.z.toFixed(1)}`,
      };
    }
  }
  return { seconds, loops, stuck: null };
}

function arrived(state: MoveState, goal: { x: number; y: number; z: number }): boolean {
  const dist = Math.hypot(state.position.x - goal.x, state.position.z - goal.z);
  if (dist > 2.2) return false;
  if (goal.y < 0.5) return state.position.y < 0.6;
  if (goal.y > 4) return state.position.y > 4;
  if (goal.y > 2.5) return state.position.y > 2.4;
  return state.position.y > 1.1;
}
