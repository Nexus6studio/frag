// Tileable yard panel. Written for the Coolant Yard. The bytes stay in the
// same dark range as the atrium shell. The rib is teal, not amber: amber is
// reserved for gameplay signals. Nothing here is loaded from a file.

import {
  CanvasTexture,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RepeatWrapping,
  SRGBColorSpace,
  type Texture,
} from "three";

export const YARD_PANEL_SIZE = 128;

function wrap(v: number): number {
  return ((v % YARD_PANEL_SIZE) + YARD_PANEL_SIZE) % YARD_PANEL_SIZE;
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

/** sRGB byte. Coordinates wrap, so the tile edges meet. */
export function yardPanelPixel(x: number, y: number): readonly [number, number, number] {
  const px = wrap(x);
  const py = wrap(y);
  let r = 21;
  let g = 25;
  let b = 29;
  const grain = Math.sin(px * 0.41 + py * 0.17) * Math.cos(py * 0.23);
  r += grain * 2.1;
  g += grain * 2.2;
  b += grain * 2.4;
  const rib = py % 32;
  if (rib < 2) {
    r = 16;
    g = 58;
    b = 54;
  } else if (rib < 4) {
    r = 18;
    g = 34;
    b = 33;
  }
  const rivetX = (px % 64) - 10;
  const rivetY = (py % 64) - 48;
  const rivet = Math.hypot(rivetX, rivetY);
  if (rivet < 2.4) {
    r += 18;
    g += 20;
    b += 20;
  } else if (rivet < 3.6) {
    r -= 4;
    g -= 4;
    b -= 4;
  }
  return [clampByte(r), clampByte(g), clampByte(b)];
}

export function paintYardPanel(): Uint8Array {
  const size = YARD_PANEL_SIZE;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const [r, g, b] = yardPanelPixel(x, y);
      const i = (y * size + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  return data;
}

function finish(texture: Texture): Texture {
  texture.name = "yard-panel";
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.flipY = false;
  texture.needsUpdate = true;
  return texture;
}

/** One tileable panel. The browser paints a canvas. Tests without `document` upload the same bytes. */
export function createYardPanelTexture(): Texture {
  const data = paintYardPanel();
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = YARD_PANEL_SIZE;
    canvas.height = YARD_PANEL_SIZE;
    const context = canvas.getContext("2d");
    if (context) {
      const image = context.createImageData(YARD_PANEL_SIZE, YARD_PANEL_SIZE);
      image.data.set(data);
      context.putImageData(image, 0, 0);
      return finish(new CanvasTexture(canvas));
    }
  }
  return finish(new DataTexture(data, YARD_PANEL_SIZE, YARD_PANEL_SIZE));
}
