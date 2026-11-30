// Ground routes for the Coolant Yard. Enforcers and rushers share this graph.
//
// Nodes sit on the deck, in both trenches, on the trench ramps, and on the
// booth ramp. A link is a short walk whose floor follows the straight line.
// The atrium jump-slot test is not used: that slot is open deck here.

import { capsuleClear } from "./atrium.ts";
import { navFloorY, type AtriumNav, type NavNode } from "./atrium-nav.ts";
import type { Hull } from "./move.ts";
import {
  YARD_BOOTH_Y,
  YARD_DECK_Y,
  YARD_RAMPS,
  YARD_SPAWN,
  YARD_SPAWNS,
  YARD_TRENCH_Y,
  createYardHull,
} from "./yard.ts";

const LINK_REACH = 6.5;

export function createYardNav(hull: Hull = createYardHull()): AtriumNav {
  const nodes = buildNodes(hull);
  return {
    nodes,
    edges: linkNodes(nodes, hull),
    dist: new Float64Array(nodes.length),
    prev: new Int16Array(nodes.length),
    used: new Uint8Array(nodes.length),
  };
}

function buildNodes(hull: Hull): NavNode[] {
  const nodes: NavNode[] = [];
  const add = (x: number, y: number, z: number): void => {
    const floor = navFloorY(x, Math.max(y, YARD_DECK_Y) + 2.2, z, hull);
    if (Math.abs(floor - y) > 0.4) return;
    if (!capsuleClear({ x, y: floor, z }, hull)) return;
    for (let i = 0; i < nodes.length; i += 1) {
      const node = nodes[i]!;
      if (Math.hypot(node.x - x, node.z - z) < 0.75 && Math.abs(node.y - floor) < 0.4) return;
    }
    nodes.push({ x, y: floor, z });
  };

  add(YARD_SPAWN.x, YARD_SPAWN.y, YARD_SPAWN.z);
  for (const spawn of YARD_SPAWNS) add(spawn.x, spawn.y, spawn.z);
  for (const ramp of YARD_RAMPS) {
    for (const t of [0.12, 0.38, 0.62, 0.88]) {
      const z = ramp.maxZ + (ramp.minZ - ramp.maxZ) * t;
      const y = ramp.yAtMaxZ + ramp.rise * t;
      const x = (ramp.minX + ramp.maxX) * 0.5;
      add(x, y, z);
    }
  }
  for (let x = -16; x <= 16; x += 4) {
    for (let z = -13; z <= 13; z += 3) {
      add(x, YARD_DECK_Y, z);
      // Keep the trench floor. Skip only the strip pressed against the plaza wall.
      if (z > -7.2) add(x, YARD_TRENCH_Y, z);
      add(x, YARD_BOOTH_Y, z);
    }
  }
  return nodes;
}

function linkNodes(nodes: readonly NavNode[], hull: Hull): number[][] {
  const edges = nodes.map(() => [] as number[]);
  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      const a = nodes[i]!;
      const b = nodes[j]!;
      const dist = Math.hypot(a.x - b.x, a.z - b.z);
      if (dist < 0.05 || dist > LINK_REACH) continue;
      if (!segmentClear(a, b, hull)) continue;
      edges[i]!.push(j);
      edges[j]!.push(i);
    }
  }
  return edges;
}

function segmentClear(a: NavNode, b: NavNode, hull: Hull): boolean {
  const steps = 8;
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    const x = a.x + (b.x - a.x) * t;
    const z = a.z + (b.z - a.z) * t;
    const expect = a.y + (b.y - a.y) * t;
    const y = navFloorY(x, Math.max(a.y, b.y, expect) + 1.8, z, hull);
    if (Math.abs(y - expect) > 0.65) return false;
    if (!capsuleClear({ x, y, z }, hull)) return false;
  }
  return true;
}

/** True when `goal` is on the same connected component as `start`. */
export function yardNavReaches(nav: AtriumNav, start: number, goal: number): boolean {
  if (start === goal) return true;
  const seen = new Uint8Array(nav.nodes.length);
  const queue = [start];
  seen[start] = 1;
  for (let head = 0; head < queue.length; head += 1) {
    const node = queue[head]!;
    const list = nav.edges[node]!;
    for (let i = 0; i < list.length; i += 1) {
      const next = list[i]!;
      if (seen[next] === 1) continue;
      if (next === goal) return true;
      seen[next] = 1;
      queue.push(next);
    }
  }
  return false;
}

export function nearestYardNode(nav: AtriumNav, x: number, z: number, y: number): number {
  let best = 0;
  let score = Infinity;
  for (let i = 0; i < nav.nodes.length; i += 1) {
    const node = nav.nodes[i]!;
    const value = Math.hypot(node.x - x, node.z - z) + Math.abs(node.y - y) * 4;
    if (value < score) {
      score = value;
      best = i;
    }
  }
  return best;
}
