// Coolant Yard meshes. Collision stays in the hull. These shapes are only drawn.
//
// One dark panel covers the roof, the parapet, the booth, and the props.
// Teal is the environmental accent: trench coolant and the city horizon.
// Amber is the jump pad only. Pickup pads keep health green; armor is teal
// and ammo is amber, so the yard does not use the atrium's magenta and cyan.
// Nothing here is loaded from a file.

import {
  BufferGeometry,
  Float32BufferAttribute,
  Mesh,
  MeshBasicMaterial,
  MeshPhongMaterial,
  type Scene,
  type Texture,
} from "three";
import type { PadView } from "./floor.ts";
import { HEALTH_COLOR, HEALTH_DORMANT } from "./pickups.ts";
import { PANEL_METERS } from "./panel.ts";
import { createYardPanelTexture } from "./yard-panel.ts";
import {
  YARD_BOOTH_Y,
  YARD_DECK_Y,
  YARD_HALF_X,
  YARD_JUMP_PADS,
  YARD_PADS,
  YARD_PARAPET_TOP,
  YARD_PROPS,
  YARD_TRENCH_Y,
  type YardProp,
} from "./yard.ts";

const TEAL = 0x1ec8b4;
const TEAL_DIM = 0x0c3e3a;
const AMBER = 0xf5a623;
const AMBER_DIM = 0x4a320c;
const FLOOR = 0x151820;

type Triple = readonly [number, number, number];

class Soup {
  readonly position: number[] = [];
  readonly normal: number[] = [];
  readonly uv: number[] = [];

  get triangles(): number {
    return this.position.length / 9;
  }

  geometry(): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(this.position, 3));
    geometry.setAttribute("normal", new Float32BufferAttribute(this.normal, 3));
    geometry.setAttribute("uv", new Float32BufferAttribute(this.uv, 2));
    return geometry;
  }

  face(a: Triple, b: Triple, c: Triple, d: Triple, n: Triple): void {
    this.tri(a, b, c, n);
    this.tri(a, c, d, n);
  }

  tri(a: Triple, b: Triple, c: Triple, n: Triple): void {
    this.position.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    this.normal.push(n[0], n[1], n[2], n[0], n[1], n[2], n[0], n[1], n[2]);
    const ua = planar(a, n);
    const ub = planar(b, n);
    const uc = planar(c, n);
    this.uv.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]);
  }

  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): void {
    const xa = Math.min(x0, x1);
    const xb = Math.max(x0, x1);
    const ya = Math.min(y0, y1);
    const yb = Math.max(y0, y1);
    const za = Math.min(z0, z1);
    const zb = Math.max(z0, z1);
    this.face([xa, yb, zb], [xb, yb, zb], [xb, yb, za], [xa, yb, za], [0, 1, 0]);
    this.face([xa, ya, za], [xb, ya, za], [xb, ya, zb], [xa, ya, zb], [0, -1, 0]);
    this.face([xb, ya, za], [xb, yb, za], [xb, yb, zb], [xb, ya, zb], [1, 0, 0]);
    this.face([xa, ya, zb], [xa, yb, zb], [xa, yb, za], [xa, ya, za], [-1, 0, 0]);
    this.face([xa, ya, zb], [xb, ya, zb], [xb, yb, zb], [xa, yb, zb], [0, 0, 1]);
    this.face([xb, ya, za], [xa, ya, za], [xa, yb, za], [xb, yb, za], [0, 0, -1]);
  }
}

function planar(p: Triple, n: Triple): [number, number] {
  const ax = Math.abs(n[0]);
  const ay = Math.abs(n[1]);
  const az = Math.abs(n[2]);
  if (ay >= ax && ay >= az) return [p[0] / PANEL_METERS, p[2] / PANEL_METERS];
  if (ax >= az) return [p[2] / PANEL_METERS, p[1] / PANEL_METERS];
  return [p[0] / PANEL_METERS, p[1] / PANEL_METERS];
}

function meshOf(soup: Soup, material: MeshPhongMaterial | MeshBasicMaterial, name: string): Mesh {
  const mesh = new Mesh(soup.geometry(), material);
  mesh.name = name;
  mesh.frustumCulled = false;
  return mesh;
}

function panelMaterial(texture: Texture): MeshPhongMaterial {
  const material = new MeshPhongMaterial({
    color: 0x000000,
    emissive: 0xffffff,
    emissiveMap: texture,
    specular: 0x1c242c,
    shininess: 12,
  });
  material.name = "yard-panel";
  return material;
}

function floorMaterial(): MeshPhongMaterial {
  const material = new MeshPhongMaterial({
    color: 0x000000,
    emissive: FLOOR,
    specular: 0x9aa8b8,
    shininess: 28,
  });
  material.name = "yard-floor";
  return material;
}

function addStructure(floor: Soup, shell: Soup): void {
  const deck = YARD_DECK_Y;
  floor.box(-18.9, 18.9, 0, deck, 11.05, 14.5);
  floor.box(-2.4, 2.4, 0, deck, 6.6, 11.25);
  floor.box(-18.9, 18.9, 0, deck, -4.05, 6.9);
  floor.box(-2.4, 2.4, 0, deck, -8.2, -3.7);
  floor.box(-18.9, -2.35, 0, deck, -14.5, -8.15);
  floor.box(2.35, 18.9, 0, deck, -14.5, -8.15);
  floor.box(-7.6, 7.6, 0, YARD_BOOTH_Y, -14.5, -12);
  floor.box(-18.9, -3.15, YARD_TRENCH_Y - 0.2, YARD_TRENCH_Y, 8.8, 11.05);
  floor.box(3.15, 18.9, YARD_TRENCH_Y - 0.2, YARD_TRENCH_Y, 8.8, 11.05);
  floor.box(-18.9, -3.15, YARD_TRENCH_Y - 0.2, YARD_TRENCH_Y, -8.2, -6.15);
  floor.box(3.15, 18.9, YARD_TRENCH_Y - 0.2, YARD_TRENCH_Y, -8.2, -6.15);

  shell.box(-YARD_HALF_X, YARD_HALF_X, 0, YARD_PARAPET_TOP, 14.5, 15.05);
  shell.box(-YARD_HALF_X, YARD_HALF_X, 0, YARD_PARAPET_TOP, -15.05, -14.5);
  shell.box(18.9, 19.45, 0, YARD_PARAPET_TOP, -14.5, 14.5);
  shell.box(-19.45, -18.9, 0, YARD_PARAPET_TOP, -14.5, 14.5);
  shell.box(-7.6, 7.6, deck, YARD_BOOTH_Y, -14.5, -14.2);
  shell.box(-7.6, 7.6, YARD_BOOTH_Y, YARD_BOOTH_Y + 1.15, -14.5, -14.22);
  shell.box(-7.6, -7.3, deck, YARD_BOOTH_Y, -14.5, -12);
  shell.box(7.3, 7.6, deck, YARD_BOOTH_Y, -14.5, -12);
  const rise = YARD_BOOTH_Y - deck;
  const steps = 6;
  for (let i = 0; i < steps; i += 1) {
    const t0 = i / steps;
    const t1 = (i + 1) / steps;
    const z0 = -8.05 + (-12.15 - -8.05) * t0;
    const z1 = -8.05 + (-12.15 - -8.05) * t1;
    const y = deck + rise * t1;
    shell.box(-2.15, 2.15, y - 0.18, y, z1, z0);
  }
  for (const prop of YARD_PROPS) addProp(shell, prop);
}

function addProp(soup: Soup, prop: YardProp): void {
  const y0 = prop.y;
  const y1 = prop.y + prop.hy * 2;
  soup.box(prop.x - prop.hx, prop.x + prop.hx, y0, y1, prop.z - prop.hz, prop.z + prop.hz);
  if (prop.kind === "tank") {
    const cap = prop.hx * 0.72;
    soup.box(prop.x - cap, prop.x + cap, y1, y1 + 0.28, prop.z - cap, prop.z + cap);
  }
}

function addTeal(soup: Soup): void {
  const y = 0.04;
  soup.box(-18.6, -3.3, y, y + 0.02, 8.95, 10.9);
  soup.box(3.3, 18.6, y, y + 0.02, 8.95, 10.9);
  soup.box(-18.6, -3.3, y, y + 0.02, -8.05, -6.3);
  soup.box(3.3, 18.6, y, y + 0.02, -8.05, -6.3);
  const heights = [4.2, 6.4, 3.6, 7.2, 5.1, 3.8, 6.8, 4.6];
  const span = (YARD_HALF_X * 2) / heights.length;
  for (let i = 0; i < heights.length; i += 1) {
    const x0 = -YARD_HALF_X + i * span + 0.4;
    const x1 = x0 + span * 0.55;
    const h = heights[i]!;
    soup.box(x0, x1, YARD_PARAPET_TOP - 0.05, h, 14.62, 14.78);
    soup.box(x0, x1, YARD_PARAPET_TOP - 0.05, heights[(i + 3) % heights.length]!, -14.78, -14.62);
  }
  soup.box(18.95, 19.15, YARD_PARAPET_TOP - 0.05, 6.2, -10, -4);
  soup.box(18.95, 19.15, YARD_PARAPET_TOP - 0.05, 4.4, 2, 8);
  soup.box(-19.15, -18.95, YARD_PARAPET_TOP - 0.05, 5.6, -8, -1);
  soup.box(-19.15, -18.95, YARD_PARAPET_TOP - 0.05, 3.9, 4, 11);
  soup.box(-7.4, 7.4, YARD_BOOTH_Y, YARD_BOOTH_Y + 0.08, -12.08, -11.92);
}

function addPad(soup: Soup, kind: "health" | "armor" | "ammo", x: number, y: number, z: number): void {
  soup.box(x - 0.42, x + 0.42, y, y + 0.06, z - 0.42, z + 0.42);
  if (kind === "health") {
    soup.box(x - 0.08, x + 0.08, y + 0.06, y + 0.55, z - 0.22, z + 0.22);
    soup.box(x - 0.22, x + 0.22, y + 0.2, y + 0.38, z - 0.08, z + 0.08);
  } else if (kind === "armor") {
    soup.box(x - 0.28, x + 0.28, y + 0.06, y + 0.42, z - 0.08, z + 0.08);
    soup.box(x - 0.34, x - 0.2, y + 0.28, y + 0.5, z - 0.06, z + 0.06);
    soup.box(x + 0.2, x + 0.34, y + 0.28, y + 0.5, z - 0.06, z + 0.06);
  } else {
    soup.box(x - 0.26, x + 0.26, y + 0.06, y + 0.38, z - 0.2, z + 0.2);
  }
}

function addJumpPad(soup: Soup): void {
  const pad = YARD_JUMP_PADS[0]!;
  soup.box(pad.minX, pad.maxX, YARD_DECK_Y + 0.02, YARD_DECK_Y + 0.07, pad.minZ, pad.maxZ);
  const z0 = pad.z + 0.35;
  for (let i = 0; i < 3; i += 1) {
    const z = z0 - i * 0.28;
    soup.face(
      [pad.x - 0.42, YARD_DECK_Y + 0.08, z + 0.08],
      [pad.x, YARD_DECK_Y + 0.08, z - 0.12],
      [pad.x, YARD_DECK_Y + 0.08, z - 0.02],
      [pad.x - 0.42, YARD_DECK_Y + 0.08, z + 0.18],
      [0, 1, 0],
    );
    soup.face(
      [pad.x, YARD_DECK_Y + 0.08, z - 0.02],
      [pad.x, YARD_DECK_Y + 0.08, z - 0.12],
      [pad.x + 0.42, YARD_DECK_Y + 0.08, z + 0.08],
      [pad.x + 0.42, YARD_DECK_Y + 0.08, z + 0.18],
      [0, 1, 0],
    );
  }
}

function padView(
  kind: "health" | "armor" | "ammo",
  x: number,
  y: number,
  z: number,
  live: number,
  dim: number,
): PadView {
  const soup = new Soup();
  addPad(soup, kind, x, y, z);
  const liveMat = new MeshBasicMaterial({ color: live, toneMapped: false });
  const dimMat = new MeshBasicMaterial({ color: dim, toneMapped: false });
  liveMat.name = `yard-pad-${kind}-live`;
  dimMat.name = `yard-pad-${kind}-dormant`;
  const mesh = new Mesh(soup.geometry(), liveMat);
  mesh.name = `yard-pad-${kind}`;
  mesh.frustumCulled = false;
  return {
    kind,
    x,
    y,
    z,
    mesh,
    setAvailable(available: boolean): void {
      mesh.material = available ? liveMat : dimMat;
    },
  };
}

export interface YardView {
  meshes: Mesh[];
  triangles: number;
  pads: PadView[];
}

export function buildYardView(): YardView {
  const floor = new Soup();
  const shell = new Soup();
  addStructure(floor, shell);
  const teal = new Soup();
  addTeal(teal);
  const amber = new Soup();
  addJumpPad(amber);
  const pads = YARD_PADS.map((pad) => {
    if (pad.kind === "health") {
      return padView("health", pad.position.x, pad.position.y, pad.position.z, HEALTH_COLOR, HEALTH_DORMANT);
    }
    if (pad.kind === "armor") {
      return padView("armor", pad.position.x, pad.position.y, pad.position.z, TEAL, TEAL_DIM);
    }
    return padView("ammo", pad.position.x, pad.position.y, pad.position.z, AMBER, AMBER_DIM);
  });
  const meshes = [
    meshOf(floor, floorMaterial(), "yard-floor"),
    meshOf(shell, panelMaterial(createYardPanelTexture()), "yard-shell"),
    meshOf(teal, new MeshBasicMaterial({ color: TEAL, toneMapped: false }), "yard-teal"),
    meshOf(amber, new MeshBasicMaterial({ color: AMBER, toneMapped: false }), "yard-amber"),
  ];
  let triangles = floor.triangles + shell.triangles + teal.triangles + amber.triangles;
  for (const pad of pads) {
    meshes.push(pad.mesh);
    triangles += pad.mesh.geometry.getAttribute("position").count / 3;
  }
  return { meshes, triangles, pads };
}

export function addYard(scene: Scene): { triangles: number; meshes: number; pads: PadView[] } {
  const view = buildYardView();
  for (const mesh of view.meshes) scene.add(mesh);
  return { triangles: view.triangles, meshes: view.meshes.length, pads: view.pads };
}

export const YARD_TEAL = TEAL;
export const YARD_AMBER = AMBER;
