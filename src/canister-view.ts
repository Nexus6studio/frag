// One instanced canister mesh, plus pooled shockwave and spark meshes.
//
// The body is unlit amber and red vertex color on a shared material, so the
// glow is not a second draw. Effects stay hidden until a blast claims them.
// The canisters are not frustum culled: a quiet frame that looks away would
// otherwise drop the static draw the budget is supposed to count.
//
// A shockwave is one shared ring: additive, clear through the middle, bright
// on the outer edge, and fully gone by 0.35 s. The spark material is separate
// and is not faded on that clock. Geometry and materials are created once.

import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  InstancedMesh,
  MeshBasicMaterial,
  Object3D,
  type Scene,
} from "three";
import {
  CANISTER_SPLASH_RADIUS,
  type CanisterSim,
} from "./canister.ts";

const AMBER: readonly [number, number, number] = [1, 0.48, 0.1];
const RED: readonly [number, number, number] = [1, 0.14, 0.07];
const CAP: readonly [number, number, number] = [1, 0.62, 0.18];

/** A shockwave is not drawn once it reaches this age. The pool may live longer. */
export const CANISTER_SHOCK_FADE = 0.35;
/** Inner radius of the shared ring. The shader clears this edge and lights the rim. */
const RING_INNER = 0.78;
const RING_OUTER = 1;

export function mountCanisterView(scene: Scene, sim: CanisterSim): { sync(): void } {
  const body = instanced(canisterGeometry(), bodyMaterial(), sim.placements.length);
  body.name = "plasma-canisters";
  body.frustumCulled = false;
  const waves = instanced(ringGeometry(), shockwaveMaterial(), sim.shockwaves.length);
  waves.name = "plasma-shockwaves";
  const sparks = instanced(sparkGeometry(), blastMaterial(0xffb15a), sim.sparks.length);
  sparks.name = "plasma-sparks";
  scene.add(body, waves, sparks);

  const dummy = new Object3D();
  const color = new Color();

  return {
    sync(): void {
      let shown = 0;
      const places = sim.placements;
      for (let i = 0; i < places.length; i += 1) {
        if (!sim.armed(i)) continue;
        const place = places[i]!;
        dummy.position.set(place.x, place.y, place.z);
        dummy.rotation.set(0, i * 0.55, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        body.setMatrixAt(shown, dummy.matrix);
        shown += 1;
      }
      show(body, shown);

      let waveCount = 0;
      const rings = sim.shockwaves;
      for (let i = 0; i < rings.length; i += 1) {
        const ring = rings[i]!;
        if (!ring.alive || ring.age >= CANISTER_SHOCK_FADE) continue;
        const growth = ring.life > 0 ? ring.age / ring.life : 1;
        const scale = 0.35 + growth * (CANISTER_SPLASH_RADIUS - 0.35);
        dummy.position.set(ring.x, ring.y, ring.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(scale, scale, scale);
        dummy.updateMatrix();
        waves.setMatrixAt(waveCount, dummy.matrix);
        const fade = 1 - ring.age / CANISTER_SHOCK_FADE;
        color.setRGB(fade, 0.78 * fade, 0.42 * fade);
        waves.setColorAt(waveCount, color);
        waveCount += 1;
      }
      show(waves, waveCount);
      if (waveCount > 0 && waves.instanceColor) waves.instanceColor.needsUpdate = true;

      let sparkCount = 0;
      const motes = sim.sparks;
      for (let i = 0; i < motes.length; i += 1) {
        const spark = motes[i]!;
        if (!spark.alive) continue;
        const t = spark.life > 0 ? spark.age / spark.life : 1;
        dummy.position.set(spark.x, spark.y, spark.z);
        dummy.rotation.set(0, t * 3, 0);
        const scale = 0.22 * (1 - t * 0.35);
        dummy.scale.set(scale, scale, scale);
        dummy.updateMatrix();
        sparks.setMatrixAt(sparkCount, dummy.matrix);
        const fade = 1 - t;
        color.setRGB(fade, 0.62 * fade, 0.22 * fade);
        sparks.setColorAt(sparkCount, color);
        sparkCount += 1;
      }
      show(sparks, sparkCount);
      if (sparkCount > 0 && sparks.instanceColor) sparks.instanceColor.needsUpdate = true;
    },
  };
}

function bodyMaterial(): MeshBasicMaterial {
  const material = new MeshBasicMaterial({
    vertexColors: true,
    toneMapped: false,
    side: DoubleSide,
  });
  material.name = "plasma-canister";
  return material;
}

function blastMaterial(color: number): MeshBasicMaterial {
  const material = new MeshBasicMaterial({
    color,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    fog: false,
    side: DoubleSide,
  });
  return material;
}

function shockwaveMaterial(): MeshBasicMaterial {
  const material = blastMaterial(0xfff2d4);
  material.name = "plasma-shockwave";
  const inner = RING_INNER.toFixed(2);
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vShockRadius;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvShockRadius = length(position);");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vShockRadius;")
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
         float shockRim = smoothstep(${inner}, 1.0, vShockRadius);
         shockRim *= shockRim;
         diffuseColor.rgb *= shockRim;
         diffuseColor.a *= shockRim;`,
      );
  };
  material.customProgramCacheKey = () => "plasma-shockwave-rim";
  return material;
}

function instanced(geometry: BufferGeometry, material: MeshBasicMaterial, cap: number): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, Math.max(1, cap));
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.count = 0;
  mesh.visible = false;
  mesh.frustumCulled = false;
  return mesh;
}

function show(mesh: InstancedMesh, count: number): void {
  mesh.count = count;
  mesh.visible = count > 0;
  if (count > 0) mesh.instanceMatrix.needsUpdate = true;
}

function canisterGeometry(): BufferGeometry {
  const radial = 8;
  const height = 0.92;
  const radius = 0.32;
  const y0 = -height / 2;
  const rings = [y0, y0 + height * 0.62, y0 + height * 0.78, y0 + height];
  const colors = [AMBER, AMBER, RED, CAP];
  const position: number[] = [];
  const color: number[] = [];
  for (let i = 0; i < radial; i += 1) {
    const a0 = (i / radial) * Math.PI * 2;
    const a1 = ((i + 1) / radial) * Math.PI * 2;
    const x0 = Math.cos(a0) * radius;
    const z0 = Math.sin(a0) * radius;
    const x1 = Math.cos(a1) * radius;
    const z1 = Math.sin(a1) * radius;
    for (let band = 0; band < rings.length - 1; band += 1) {
      const ya = rings[band]!;
      const yb = rings[band + 1]!;
      const ca = colors[band]!;
      const cb = colors[band + 1]!;
      pushTri(position, color, x0, ya, z0, x1, ya, z1, x1, yb, z1, ca, ca, cb);
      pushTri(position, color, x0, ya, z0, x1, yb, z1, x0, yb, z0, ca, cb, cb);
    }
    const top = colors[colors.length - 1]!;
    const bottom = colors[0]!;
    pushTri(position, color, 0, rings[rings.length - 1]!, 0, x0, y0 + height, z0, x1, y0 + height, z1, top, top, top);
    pushTri(position, color, 0, y0, 0, x1, y0, z1, x0, y0, z0, bottom, bottom, bottom);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(position, 3));
  geometry.setAttribute("color", new Float32BufferAttribute(color, 3));
  return geometry;
}

function ringPoint(axis: "x" | "y" | "z", u: number, v: number, radius: number): [number, number, number] {
  const x = u * radius;
  const y = v * radius;
  if (axis === "y") return [x, 0, y];
  if (axis === "x") return [0, x, y];
  return [x, y, 0];
}

function ringGeometry(): BufferGeometry {
  // Three crossed rings. A single flat ring disappears when the eye is level with it.
  const segments = 10;
  const inner = RING_INNER;
  const outer = RING_OUTER;
  const position: number[] = [];
  for (const axis of ["y", "x", "z"] as const) {
    for (let i = 0; i < segments; i += 1) {
      const a0 = (i / segments) * Math.PI * 2;
      const a1 = ((i + 1) / segments) * Math.PI * 2;
      const c0 = Math.cos(a0);
      const s0 = Math.sin(a0);
      const c1 = Math.cos(a1);
      const s1 = Math.sin(a1);
      const a = ringPoint(axis, c0, s0, inner);
      const b = ringPoint(axis, c0, s0, outer);
      const c = ringPoint(axis, c1, s1, outer);
      const d = ringPoint(axis, c1, s1, inner);
      position.push(...a, ...b, ...c, ...a, ...c, ...d);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(position, 3));
  return geometry;
}

function sparkGeometry(): BufferGeometry {
  const s = 1;
  const position = [
    0, s, 0, -s, -s, 0, s, -s, 0,
    0, s, 0, 0, -s, s, -s, -s, 0,
    0, s, 0, s, -s, 0, 0, -s, -s,
    0, s, 0, 0, -s, -s, 0, -s, s,
  ];
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(position, 3));
  return geometry;
}

function pushTri(
  position: number[],
  color: number[],
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
  ca: readonly [number, number, number],
  cb: readonly [number, number, number],
  cc: readonly [number, number, number],
): void {
  position.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  color.push(ca[0], ca[1], ca[2], cb[0], cb[1], cb[2], cc[0], cc[1], cc[2]);
}
