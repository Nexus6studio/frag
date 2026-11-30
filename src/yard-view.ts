// Coolant Yard meshes. Collision stays in the hull. These shapes are only drawn.
//
// One dark panel covers the roof, the parapet, the booth, and the cargo.
// Coolant tanks share that panel, as cylinders, so they do not add a draw.
// Teal is dim on the trench coolant and dimmer on the skyline. A single
// gradient band sits on the sky behind that skyline. Amber is the jump pad
// only. Pickup pads keep health green; armor is teal and ammo is amber, so
// the yard does not use the atrium's magenta and cyan.
// Nothing here is loaded from a file.

import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Mesh,
  MeshBasicMaterial,
  MeshPhongMaterial,
  type Scene,
  type Texture,
} from "three";
import { ATRIUM_CLEAR, type PadView } from "./floor.ts";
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
/** Displayed sRGB. Vertex colors scale the shared teal material down to these. */
const TRENCH_SHOWN = 0x146e64;
const TANK_BAND_SHOWN = 0x115e56;
const LIP_SHOWN = 0x123e3a;
const SKYLINE_SHOWN = 0x102e2c;
/** Low city glow. The top of the band is the clear color, so it meets the sky. */
const HORIZON_GLOW = 0x1a524c;
const HORIZON_MID = 0x102826;
const TANK_SIDES = 10;

type Triple = readonly [number, number, number];

function shownTint(displayed: number): Triple {
  const want = new Color(displayed);
  const base = new Color(TEAL);
  const channel = (part: number, scale: number) => (scale > 1e-5 ? part / scale : 0);
  return [channel(want.r, base.r), channel(want.g, base.g), channel(want.b, base.b)];
}

const TRENCH_TINT = shownTint(TRENCH_SHOWN);
const TANK_BAND_TINT = shownTint(TANK_BAND_SHOWN);
const LIP_TINT = shownTint(LIP_SHOWN);
const SKYLINE_TINT = shownTint(SKYLINE_SHOWN);

function linearOf(hex: number): Triple {
  const color = new Color(hex);
  return [color.r, color.g, color.b];
}

class Soup {
  readonly position: number[] = [];
  readonly normal: number[] = [];
  readonly uv: number[] = [];
  readonly color: number[] = [];
  private tint: Triple = [1, 1, 1];
  private track = false;

  get triangles(): number {
    return this.position.length / 9;
  }

  setTint(tint: Triple): void {
    this.track = true;
    this.tint = tint;
  }

  geometry(): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(this.position, 3));
    geometry.setAttribute("normal", new Float32BufferAttribute(this.normal, 3));
    geometry.setAttribute("uv", new Float32BufferAttribute(this.uv, 2));
    if (this.color.length > 0) geometry.setAttribute("color", new Float32BufferAttribute(this.color, 3));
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
    if (!this.track) return;
    const tint = this.tint;
    this.color.push(tint[0], tint[1], tint[2], tint[0], tint[1], tint[2], tint[0], tint[1], tint[2]);
  }

  /** Per-vertex color. The horizon band fades; one tint cannot. */
  triColored(a: Triple, b: Triple, c: Triple, n: Triple, ca: Triple, cb: Triple, cc: Triple): void {
    this.track = true;
    this.position.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    this.normal.push(n[0], n[1], n[2], n[0], n[1], n[2], n[0], n[1], n[2]);
    this.uv.push(0, 0, 0, 0, 0, 0);
    this.color.push(ca[0], ca[1], ca[2], cb[0], cb[1], cb[2], cc[0], cc[1], cc[2]);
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

function tealMaterial(): MeshBasicMaterial {
  const material = new MeshBasicMaterial({ color: TEAL, vertexColors: true, toneMapped: false });
  material.name = "yard-teal";
  return material;
}

function horizonMaterial(): MeshBasicMaterial {
  const material = new MeshBasicMaterial({
    color: 0xffffff,
    vertexColors: true,
    toneMapped: false,
    fog: false,
  });
  material.name = "yard-horizon";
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
  if (prop.kind === "tank") {
    addTank(soup, prop);
    return;
  }
  addContainer(soup, prop);
}

function ringPoint(x: number, z: number, y: number, rx: number, rz: number, angle: number): Triple {
  return [x + Math.cos(angle) * rx, y, z + Math.sin(angle) * rz];
}

function sub3(a: Triple, b: Triple): Triple {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross3(a: Triple, b: Triple): Triple {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function scale3(a: Triple, scale: number): Triple {
  return [a[0] * scale, a[1] * scale, a[2] * scale];
}

/** Front face and normal both point along `prefer`, so the outside is the lit side. */
function addFacingTri(soup: Soup, a: Triple, b: Triple, c: Triple, prefer: Triple): void {
  const n = cross3(sub3(b, a), sub3(c, a));
  const len = Math.hypot(n[0], n[1], n[2]);
  if (len < 1e-8) return;
  const unit = scale3(n, 1 / len);
  if (unit[0] * prefer[0] + unit[1] * prefer[1] + unit[2] * prefer[2] < 0) {
    soup.tri(a, c, b, scale3(unit, -1));
    return;
  }
  soup.tri(a, b, c, unit);
}

function addBand(
  soup: Soup,
  x: number,
  z: number,
  y0: number,
  rx0: number,
  rz0: number,
  y1: number,
  rx1: number,
  rz1: number,
  segments: number,
): void {
  for (let i = 0; i < segments; i += 1) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    const mid = (a0 + a1) * 0.5;
    const b0 = ringPoint(x, z, y0, rx0, rz0, a0);
    const b1 = ringPoint(x, z, y0, rx0, rz0, a1);
    const t0 = ringPoint(x, z, y1, rx1, rz1, a0);
    const t1 = ringPoint(x, z, y1, rx1, rz1, a1);
    const prefer: Triple = [Math.cos(mid), (rx0 - rx1) * 0.8, Math.sin(mid)];
    addFacingTri(soup, b0, b1, t1, prefer);
    addFacingTri(soup, b0, t1, t0, prefer);
  }
}

function addTank(soup: Soup, prop: YardProp): void {
  const y0 = prop.y;
  const yBody = prop.y + prop.hy * 2;
  const rx = prop.hx;
  const rz = prop.hz;
  const center: Triple = [prop.x, y0, prop.z];
  for (let i = 0; i < TANK_SIDES; i += 1) {
    const a0 = (i / TANK_SIDES) * Math.PI * 2;
    const a1 = ((i + 1) / TANK_SIDES) * Math.PI * 2;
    const p0 = ringPoint(prop.x, prop.z, y0, rx, rz, a0);
    const p1 = ringPoint(prop.x, prop.z, y0, rx, rz, a1);
    addFacingTri(soup, center, p0, p1, [0, -1, 0]);
  }
  addBand(soup, prop.x, prop.z, y0, rx, rz, yBody, rx, rz, TANK_SIDES);
  const dome = 0.28;
  const rings = 2;
  let prevY = yBody;
  let prevRx = rx;
  let prevRz = rz;
  for (let ring = 1; ring <= rings; ring += 1) {
    const t = ring / rings;
    const y = yBody + Math.sin(t * Math.PI * 0.5) * dome;
    const scale = Math.cos(t * Math.PI * 0.5);
    addBand(soup, prop.x, prop.z, prevY, prevRx, prevRz, y, rx * scale, rz * scale, TANK_SIDES);
    prevY = y;
    prevRx = rx * scale;
    prevRz = rz * scale;
  }
}

function addContainer(soup: Soup, prop: YardProp): void {
  const y0 = prop.y;
  const y1 = prop.y + prop.hy * 2;
  const mid = y0 + (y1 - y0) * 0.52;
  soup.box(prop.x - prop.hx, prop.x + prop.hx, y0, mid, prop.z - prop.hz, prop.z + prop.hz);
  const lip = Math.min(prop.hx, prop.hz) * 0.08;
  soup.box(
    prop.x - prop.hx + lip,
    prop.x + prop.hx - lip,
    mid + 0.012,
    y1,
    prop.z - prop.hz + lip,
    prop.z + prop.hz - lip,
  );
}

function addTeal(soup: Soup): void {
  // Inset from the pit walls so the dark lip of each trench stays visible.
  const y = 0.035;
  const rise = 0.025;
  soup.setTint(TRENCH_TINT);
  soup.box(-18.68, -3.42, y, y + rise, 9.05, 10.8);
  soup.box(3.42, 18.68, y, y + rise, 9.05, 10.8);
  soup.box(-18.68, -3.42, y, y + rise, -7.95, -6.4);
  soup.box(3.42, 18.68, y, y + rise, -7.95, -6.4);
  soup.setTint(TANK_BAND_TINT);
  for (const prop of YARD_PROPS) {
    if (prop.kind !== "tank") continue;
    const bandY = prop.y + prop.hy * 0.92;
    addBand(
      soup,
      prop.x,
      prop.z,
      bandY,
      prop.hx * 1.025,
      prop.hz * 1.025,
      bandY + 0.16,
      prop.hx * 1.025,
      prop.hz * 1.025,
      TANK_SIDES,
    );
  }
  soup.setTint(LIP_TINT);
  soup.box(-7.4, 7.4, YARD_BOOTH_Y, YARD_BOOTH_Y + 0.08, -12.08, -11.92);
  const heights = [4.2, 6.4, 3.6, 7.2, 5.1, 3.8, 6.8, 4.6];
  const span = (YARD_HALF_X * 2) / heights.length;
  for (let i = 0; i < heights.length; i += 1) {
    const x0 = -YARD_HALF_X + i * span + 0.4;
    const x1 = x0 + span * 0.55;
    const vary = 0.86 + (i % 4) * 0.07;
    soup.setTint([SKYLINE_TINT[0] * vary, SKYLINE_TINT[1] * vary, SKYLINE_TINT[2] * vary]);
    soup.box(x0, x1, YARD_PARAPET_TOP - 0.05, heights[i]!, 14.62, 14.78);
    const north = 0.9 + ((i + 1) % 3) * 0.05;
    soup.setTint([SKYLINE_TINT[0] * north, SKYLINE_TINT[1] * north, SKYLINE_TINT[2] * north]);
    soup.box(x0, x1, YARD_PARAPET_TOP - 0.05, heights[(i + 3) % heights.length]!, -14.78, -14.62);
  }
  soup.setTint(SKYLINE_TINT);
  soup.box(18.95, 19.15, YARD_PARAPET_TOP - 0.05, 6.2, -10, -4);
  soup.box(18.95, 19.15, YARD_PARAPET_TOP - 0.05, 4.4, 2, 8);
  soup.box(-19.15, -18.95, YARD_PARAPET_TOP - 0.05, 5.6, -8, -1);
  soup.box(-19.15, -18.95, YARD_PARAPET_TOP - 0.05, 3.9, 4, 11);
}

function addHorizon(soup: Soup): void {
  const glow = linearOf(HORIZON_GLOW);
  const mid = linearOf(HORIZON_MID);
  const clear = linearOf(ATRIUM_CLEAR);
  const y0 = 2.5;
  const y1 = 4.05;
  const y2 = 6.55;
  // Just outside the parapet, so the slabs occlude the glow and read as a skyline.
  gradientWall(soup, -20.35, 15.42, 20.35, 15.42, y0, y1, glow, mid, [0, 0, -1]);
  gradientWall(soup, -20.35, 15.42, 20.35, 15.42, y1, y2, mid, clear, [0, 0, -1]);
  gradientWall(soup, 20.35, -15.42, -20.35, -15.42, y0, y1, glow, mid, [0, 0, 1]);
  gradientWall(soup, 20.35, -15.42, -20.35, -15.42, y1, y2, mid, clear, [0, 0, 1]);
  gradientWall(soup, 19.98, 15.42, 19.98, -15.42, y0, y1, glow, mid, [-1, 0, 0]);
  gradientWall(soup, 19.98, 15.42, 19.98, -15.42, y1, y2, mid, clear, [-1, 0, 0]);
  gradientWall(soup, -19.98, -15.42, -19.98, 15.42, y0, y1, glow, mid, [1, 0, 0]);
  gradientWall(soup, -19.98, -15.42, -19.98, 15.42, y1, y2, mid, clear, [1, 0, 0]);
}

function gradientWall(
  soup: Soup,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  y0: number,
  y1: number,
  c0: Triple,
  c1: Triple,
  inward: Triple,
): void {
  const a: Triple = [x0, y0, z0];
  const b: Triple = [x1, y0, z1];
  const c: Triple = [x1, y1, z1];
  const d: Triple = [x0, y1, z0];
  const n = cross3(sub3(b, a), sub3(d, a));
  const flip = n[0] * inward[0] + n[1] * inward[1] + n[2] * inward[2] < 0;
  if (flip) {
    soup.triColored(a, d, c, inward, c0, c1, c1);
    soup.triColored(a, c, b, inward, c0, c1, c0);
    return;
  }
  soup.triColored(a, b, c, inward, c0, c0, c1);
  soup.triColored(a, c, d, inward, c0, c1, c1);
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
  const horizon = new Soup();
  addHorizon(horizon);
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
    meshOf(teal, tealMaterial(), "yard-teal"),
    meshOf(amber, new MeshBasicMaterial({ color: AMBER, toneMapped: false }), "yard-amber"),
    meshOf(horizon, horizonMaterial(), "yard-horizon"),
  ];
  let triangles = floor.triangles + shell.triangles + teal.triangles + amber.triangles + horizon.triangles;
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
