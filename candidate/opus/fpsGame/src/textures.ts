// Procedural PBR texture generators (albedo / normal / ORM) – everything ships with the project,
// nothing is downloaded at runtime.
import { DynamicTexture, Scene, Texture, Constants } from "@babylonjs/core";
import { ValueNoise, RNG, clamp, lerp, smooth } from "./noise";

export interface PBRSet {
  albedo: Texture;
  normal: Texture;
  orm: Texture; // R = AO, G = roughness, B = metallic
}

export interface PixelOut {
  r: number;
  g: number;
  b: number;
  h: number; // height (arbitrary units, used for normal)
  rough: number;
  metal: number;
  ao: number;
}

type PixelFn = (x: number, y: number, u: number, v: number, o: PixelOut, ov: Float32Array | null, oi: number) => void;

interface BuildOpts {
  normalStrength?: number;
  wrap?: boolean;
  overlay?: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  aniso?: number;
}

function makeCanvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  return { c, ctx };
}

function toTexture(scene: Scene, name: string, canvas: HTMLCanvasElement, srgb: boolean, wrap: boolean, aniso = 8): Texture {
  const t = new DynamicTexture(name, canvas, scene, true, Texture.TRILINEAR_SAMPLINGMODE);
  t.update(true);
  t.gammaSpace = srgb;
  t.wrapU = wrap ? Texture.WRAP_ADDRESSMODE : Texture.CLAMP_ADDRESSMODE;
  t.wrapV = wrap ? Texture.WRAP_ADDRESSMODE : Texture.CLAMP_ADDRESSMODE;
  t.anisotropicFilteringLevel = aniso;
  return t;
}

export function buildSet(scene: Scene, name: string, w: number, h: number, fn: PixelFn, opts: BuildOpts = {}): PBRSet {
  const wrap = opts.wrap ?? true;
  const ns = opts.normalStrength ?? 2.0;
  let ov: Float32Array | null = null;
  if (opts.overlay) {
    const { ctx } = makeCanvas(w, h);
    ctx.clearRect(0, 0, w, h);
    opts.overlay(ctx, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    ov = new Float32Array(d.length);
    for (let i = 0; i < d.length; i++) ov[i] = d[i] / 255;
  }
  const n = w * h;
  const alb = new Uint8ClampedArray(n * 4);
  const orm = new Uint8ClampedArray(n * 4);
  const hgt = new Float32Array(n);
  const o: PixelOut = { r: 0, g: 0, b: 0, h: 0, rough: 0.5, metal: 0, ao: 1 };
  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const i = y * w + x;
      o.r = o.g = o.b = 0.5;
      o.h = 0;
      o.rough = 0.6;
      o.metal = 0;
      o.ao = 1;
      fn(x, y, u, v, o, ov, i * 4);
      const j = i * 4;
      // linear-ish -> sRGB-ish storage: values authored in perceptual space already
      alb[j] = o.r * 255;
      alb[j + 1] = o.g * 255;
      alb[j + 2] = o.b * 255;
      alb[j + 3] = 255;
      orm[j] = o.ao * 255;
      orm[j + 1] = o.rough * 255;
      orm[j + 2] = o.metal * 255;
      orm[j + 3] = 255;
      hgt[i] = o.h;
    }
  }
  const nrm = new Uint8ClampedArray(n * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const xl = wrap ? (x - 1 + w) % w : Math.max(0, x - 1);
      const xr = wrap ? (x + 1) % w : Math.min(w - 1, x + 1);
      const yu = wrap ? (y - 1 + h) % h : Math.max(0, y - 1);
      const yd = wrap ? (y + 1) % h : Math.min(h - 1, y + 1);
      const dx = (hgt[y * w + xr] - hgt[y * w + xl]) * ns;
      const dy = (hgt[yd * w + x] - hgt[yu * w + x]) * ns;
      // canvas y grows downward while texture v grows upward -> flip dy
      let nx = -dx;
      let ny = dy;
      let nz = 1;
      const l = Math.hypot(nx, ny, nz);
      nx /= l;
      ny /= l;
      nz /= l;
      const j = (y * w + x) * 4;
      nrm[j] = (nx * 0.5 + 0.5) * 255;
      nrm[j + 1] = (ny * 0.5 + 0.5) * 255;
      nrm[j + 2] = (nz * 0.5 + 0.5) * 255;
      nrm[j + 3] = 255;
    }
  }
  const put = (data: Uint8ClampedArray) => {
    const { c, ctx } = makeCanvas(w, h);
    ctx.putImageData(new ImageData(data as unknown as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
    return c;
  };
  return {
    albedo: toTexture(scene, name + "_alb", put(alb), true, wrap, opts.aniso),
    normal: toTexture(scene, name + "_nrm", put(nrm), false, wrap, opts.aniso),
    orm: toTexture(scene, name + "_orm", put(orm), false, wrap, opts.aniso),
  };
}

const N1 = new ValueNoise(11);
const N2 = new ValueNoise(23);
const N3 = new ValueNoise(37);
const N4 = new ValueNoise(51);

// ---------------------------------------------------------------- helpers
function edgeDist(u: number, v: number) {
  return Math.min(u, 1 - u, v, 1 - v);
}
function mix3(o: PixelOut, r: number, g: number, b: number, t: number) {
  o.r = lerp(o.r, r, t);
  o.g = lerp(o.g, g, t);
  o.b = lerp(o.b, b, t);
}

// ---------------------------------------------------------------- concrete
/** Rough cast concrete. vfit: texture v spans a full wall height (top of canvas = top of wall). */
export function concreteSet(scene: Scene, name: string, seed: number, vfit: boolean, tint = [0.53, 0.53, 0.52]): PBRSet {
  const N = new ValueNoise(seed);
  return buildSet(
    scene,
    name,
    512,
    512,
    (x, y, u, v, o) => {
      const m = N.fbm(u, v, 4, 5);
      const g = N2.fbm(u, v, 48, 2);
      const pits = N3.fbm(u, v, 64, 2);
      const sp = N4.sample(u * 220, v * 220, 220, 220);
      let k = 0.78 + 0.38 * (m - 0.5) * 2 * 0.5 + (g - 0.5) * 0.12;
      o.r = tint[0] * k;
      o.g = tint[1] * k;
      o.b = tint[2] * k * 1.01;
      if (sp > 0.965) {
        o.r *= 0.88;
        o.g *= 0.88;
        o.b *= 0.9;
      } else if (sp < 0.05) {
        o.r *= 1.12;
        o.g *= 1.12;
        o.b *= 1.1;
      }
      o.h = m * 0.6 + g * 0.5 + sp * 0.25;
      o.rough = 0.86 + (g - 0.5) * 0.1;
      if (pits > 0.8) {
        const p = smooth(0.8, 0.88, pits) * 0.7;
        o.h -= p * 1.2;
        o.r *= 1 - p * 0.35;
        o.g *= 1 - p * 0.35;
        o.b *= 1 - p * 0.33;
        o.ao = 1 - p * 0.4;
      }
      // form-work seams
      const fu = (u * 2) % 1;
      const seam = smooth(0.012, 0.0, Math.min(fu, 1 - fu));
      o.h -= seam * 1.5;
      o.r *= 1 - seam * 0.25;
      o.g *= 1 - seam * 0.25;
      o.b *= 1 - seam * 0.25;
      if (vfit) {
        const top = 1 - v; // 1 at top of canvas
        // vertical drip stains from the top edge
        const streak = N.fbm(u, v, 40, 3, 0.55, 2);
        const drip = smooth(0.55, 0.75, streak) * smooth(0.0, 0.7, top) * 0.55;
        mix3(o, 0.22, 0.22, 0.21, drip);
        // wet / grimy foot from slush splash
        const foot = smooth(0.22, 0.0, v > 0.98 ? 0 : 1 - v) * (0.7 + 0.3 * N.fbm(u, v, 16, 3));
        const wet = smooth(0.84, 1.0, v + (N.fbm(u, v, 12, 3) - 0.5) * 0.08);
        mix3(o, 0.2, 0.2, 0.2, wet * 0.75);
        o.rough = lerp(o.rough, 0.38, wet);
        void foot;
        // rime frost on the very top lip
        const frost = smooth(0.06, 0.0, v + (N.fbm(u, v, 30, 2) - 0.5) * 0.04);
        mix3(o, 0.86, 0.89, 0.93, frost * 0.8);
        o.rough = lerp(o.rough, 0.7, frost);
      } else {
        // horizontal pieces: frost collects in pits / low spots
        const fr = smooth(0.62, 0.8, N.fbm(u, v, 10, 3)) * 0.25;
        mix3(o, 0.84, 0.87, 0.9, fr);
      }
    },
    { normalStrength: 1.6 },
  );
}

// ---------------------------------------------------------------- container side panel
export interface ContainerStyle {
  paint: [number, number, number];
  id: string;
  logo: string;
  seed: number;
}

function stencil(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, color = "#e9e6dc", align: CanvasTextAlign = "left") {
  ctx.font = `700 ${size}px "Arial Narrow", "Helvetica Neue", Arial, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = "top";
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

export function containerSideSet(scene: Scene, s: ContainerStyle): PBRSet {
  const N = new ValueNoise(s.seed);
  const R = new RNG(s.seed);
  const ribs = 22;
  return buildSet(
    scene,
    "ctr_side_" + s.seed,
    1024,
    512,
    (x, y, u, v, o, ov, oi) => {
      // corrugation profile (trapezoid) along u
      const p = (u * ribs) % 1;
      let prof = 0;
      if (p < 0.12) prof = p / 0.12;
      else if (p < 0.45) prof = 1;
      else if (p < 0.57) prof = 1 - (p - 0.45) / 0.12;
      else prof = 0;
      const rail = smooth(0.035, 0.06, Math.min(v, 1 - v));
      prof *= rail;
      const dent = (N3.fbm(u, v, 6, 3) - 0.5) * 0.6;
      o.h = prof * 0.8 + dent + N2.fbm(u, v, 64, 2) * 0.08; // ribs are real geometry now
      const pr = s.paint;
      const tone = 0.9 + (N.fbm(u, v, 8, 4) - 0.5) * 0.25;
      o.r = pr[0] * tone;
      o.g = pr[1] * tone;
      o.b = pr[2] * tone;
      o.rough = 0.55 + (N2.fbm(u, v, 24, 3) - 0.5) * 0.2;
      o.metal = 0.15;
      // ambient occlusion in the corrugation valleys
      o.ao = 0.82 + 0.18 * prof;
      // labels (stenciled paint) – sit under the wear pass
      if (ov && ov[oi + 3] > 0.01) {
        const a = ov[oi + 3];
        o.r = lerp(o.r, ov[oi], a);
        o.g = lerp(o.g, ov[oi + 1], a);
        o.b = lerp(o.b, ov[oi + 2], a);
      }
      // grime: darker at the bottom splash zone and in the valleys
      const grime = smooth(0.55, 1.0, v) * 0.5 + (1 - prof) * 0.08;
      mix3(o, 0.16, 0.15, 0.13, grime * (0.6 + 0.4 * N.fbm(u, v, 20, 3)));
      // rust streaks running down from the top rail and rivet lines
      const streak = N.fbm(u, v, 60, 3, 0.5, 3);
      const rs = smooth(0.62, 0.8, streak) * (1 - smooth(0.0, 0.9, v)) * 0.65;
      mix3(o, 0.36, 0.17, 0.07, rs);
      // paint chips – concentrated at panel borders and on rib edges (impacts)
      const e = edgeDist(u, v);
      const edgeW = smooth(0.09, 0.0, e);
      const ribEdge = (p > 0.43 && p < 0.47) || (p < 0.02 || p > 0.98) ? 0.25 : 0;
      const cn = N4.fbm(u, v, 28, 4);
      const chip = cn - 0.06 + edgeW * 0.5 + ribEdge * prof - 0.02 * R.next();
      if (chip > 0.74) {
        const core = smooth(0.74, 0.8, chip);
        // exposed primer/rust
        mix3(o, 0.32, 0.16, 0.08, core);
        o.rough = lerp(o.rough, 0.92, core);
        o.metal = lerp(o.metal, 0.0, core);
        o.h -= core * 0.6;
        // thin bright ring of bare steel at chip borders
        const ring = 1 - Math.abs(chip - 0.755) / 0.02;
        if (ring > 0) {
          mix3(o, 0.55, 0.55, 0.54, ring * 0.7);
          o.metal = lerp(o.metal, 1, ring * 0.7);
          o.rough = lerp(o.rough, 0.35, ring * 0.7);
        }
      }
      // frost: settles in the valleys near the top and along the upper rail lip
      const fN = N2.fbm(u, v, 30, 3);
      const frostTop = smooth(0.25, 0.0, v) * (1 - prof * 0.7) * smooth(0.35, 0.7, fN);
      const frostLip = smooth(0.06, 0.035, v) * 0.9;
      const fr = clamp(frostTop * 0.9 + frostLip);
      mix3(o, 0.85, 0.88, 0.92, fr);
      o.rough = lerp(o.rough, 0.75, fr);
      o.metal *= 1 - fr;
    },
    {
      normalStrength: 1.4,
      wrap: false,
      overlay: (ctx, w, h) => {
        // ID block (top right)
        stencil(ctx, s.id.slice(0, 4), w * 0.79, h * 0.11, 30);
        stencil(ctx, s.id.slice(4), w * 0.79, h * 0.18, 30);
        stencil(ctx, "45G1", w * 0.79, h * 0.25, 22);
        // operator logo, large & faded
        ctx.globalAlpha = 0.85;
        stencil(ctx, s.logo, w * 0.08, h * 0.38, 96, "#ece8df");
        ctx.globalAlpha = 0.7;
        stencil(ctx, "INTERMODAL · YARD 09", w * 0.08, h * 0.58, 22, "#ece8df");
        ctx.globalAlpha = 1;
        // CSC safety approval plate
        ctx.fillStyle = "#9b9c98";
        ctx.fillRect(w * 0.035, h * 0.7, 70, 44);
        ctx.fillStyle = "#56585a";
        for (let i = 0; i < 5; i++) ctx.fillRect(w * 0.035 + 6, h * 0.7 + 7 + i * 7, 58, 2);
        // yellow hazard placard
        ctx.save();
        ctx.translate(w * 0.62, h * 0.72);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = "#d7a61c";
        ctx.fillRect(-22, -22, 44, 44);
        ctx.strokeStyle = "#1c1b18";
        ctx.lineWidth = 3;
        ctx.strokeRect(-17, -17, 34, 34);
        ctx.restore();
      },
    },
  );
}

/** Container door end: two leaves, horizontal stiffeners, data plate text. */
export function containerDoorSet(scene: Scene, s: ContainerStyle): PBRSet {
  const N = new ValueNoise(s.seed + 7);
  return buildSet(
    scene,
    "ctr_door_" + s.seed,
    512,
    512,
    (x, y, u, v, o, ov, oi) => {
      const pr = s.paint;
      const tone = 0.9 + (N.fbm(u, v, 6, 4) - 0.5) * 0.25;
      o.r = pr[0] * tone;
      o.g = pr[1] * tone;
      o.b = pr[2] * tone;
      o.rough = 0.55;
      o.metal = 0.15;
      // door leaves with pressed horizontal panels
      const leafU = u < 0.5 ? u / 0.5 : (u - 0.5) / 0.5;
      const pv = (v * 5) % 1;
      const panel = smooth(0.0, 0.08, pv) * smooth(1.0, 0.92, pv) * smooth(0.0, 0.06, leafU) * smooth(1.0, 0.94, leafU);
      o.h = panel * 1.5 + N2.fbm(u, v, 48, 2) * 0.1;
      const seam = smooth(0.006, 0.0, Math.abs(u - 0.5));
      o.h -= seam * 3;
      o.ao = 0.85 + 0.15 * panel - seam * 0.5;
      if (ov && ov[oi + 3] > 0.01) {
        const a = ov[oi + 3];
        o.r = lerp(o.r, ov[oi], a);
        o.g = lerp(o.g, ov[oi + 1], a);
        o.b = lerp(o.b, ov[oi + 2], a);
      }
      const grime = smooth(0.6, 1.0, v) * 0.5;
      mix3(o, 0.15, 0.14, 0.12, grime);
      const e = Math.min(edgeDist(u, v), Math.abs(u - 0.5) * 0.7);
      const chip = N4.fbm(u, v, 24, 4) + smooth(0.08, 0.0, e) * 0.45;
      if (chip > 0.74) {
        const core = smooth(0.74, 0.8, chip);
        mix3(o, 0.33, 0.16, 0.08, core);
        o.rough = lerp(o.rough, 0.92, core);
        o.metal *= 1 - core;
      }
      const fr = smooth(0.05, 0.0, v) + smooth(0.2, 0.0, v) * (1 - panel) * 0.5;
      mix3(o, 0.85, 0.88, 0.92, clamp(fr) * 0.85);
    },
    {
      normalStrength: 1.4,
      wrap: false,
      overlay: (ctx, w) => {
        stencil(ctx, s.id.slice(0, 4) + " " + s.id.slice(4), w * 0.53, 36, 26);
        stencil(ctx, "45G1", w * 0.53, 68, 20);
        stencil(ctx, "MAX.GROSS 32.500 KG", w * 0.53, 96, 15);
        stencil(ctx, "TARE      3.900 KG", w * 0.53, 114, 15);
        stencil(ctx, "CU.CAP    76.4 M³", w * 0.53, 132, 15);
        stencil(ctx, s.logo, w * 0.06, 40, 34);
      },
    },
  );
}

// ---------------------------------------------------------------- worn painted metal (default box UVs: edges = borders)
export function paintedMetalSet(scene: Scene, name: string, paint: [number, number, number], seed: number, wear = 1, gloss = 0.5): PBRSet {
  const N = new ValueNoise(seed);
  return buildSet(
    scene,
    name,
    512,
    512,
    (x, y, u, v, o) => {
      const tone = 0.92 + (N.fbm(u, v, 5, 4) - 0.5) * 0.22;
      o.r = paint[0] * tone;
      o.g = paint[1] * tone;
      o.b = paint[2] * tone;
      o.rough = gloss + (N2.fbm(u, v, 32, 3) - 0.5) * 0.15;
      o.metal = 0.2;
      o.h = N2.fbm(u, v, 40, 3) * 0.2;
      const e = edgeDist(u, v);
      // scratches – thin random lines
      const sc = N3.sample(u * 3 + v * 90, v * 4, 1000, 1000);
      if (sc > 0.86 && wear > 0.3) {
        const t = smooth(0.86, 0.9, sc) * 0.6;
        mix3(o, 0.6, 0.6, 0.6, t);
        o.metal = lerp(o.metal, 1, t);
        o.rough = lerp(o.rough, 0.35, t);
      }
      const chip = N4.fbm(u, v, 20, 4) + smooth(0.1, 0.0, e) * 0.5 * wear - (1 - wear) * 0.2;
      if (chip > 0.73) {
        const core = smooth(0.73, 0.79, chip);
        mix3(o, 0.42, 0.42, 0.41, core * 0.6);
        mix3(o, 0.3, 0.17, 0.09, core * 0.5 * smooth(0.6, 0.9, N.fbm(u, v, 12, 3)));
        o.metal = lerp(o.metal, 0.9, core * 0.7);
        o.rough = lerp(o.rough, 0.42, core);
        o.h -= core * 0.5;
      }
      // grime toward the bottom of each face & frost at the top
      mix3(o, 0.17, 0.16, 0.15, smooth(0.6, 1.0, v) * 0.35);
      const fr = smooth(0.08, 0.0, v) * smooth(0.4, 0.7, N2.fbm(u, v, 20, 3));
      mix3(o, 0.85, 0.88, 0.92, fr * 0.8);
      o.rough = lerp(o.rough, 0.75, fr);
      o.ao = 1 - smooth(0.03, 0.0, e) * 0.35;
    },
    { normalStrength: 1.2, wrap: false },
  );
}

/** Dark parkerised / cerakoted gun steel with polished wear on the edges. */
export function gunMetalSet(scene: Scene, name: string, base: [number, number, number], seed: number, metalBase = 0.55, edgeWear = 1): PBRSet {
  const N = new ValueNoise(seed);
  return buildSet(
    scene,
    name,
    512,
    512,
    (x, y, u, v, o) => {
      const g = N2.fbm(u, v, 96, 2);
      const m = N.fbm(u, v, 6, 3);
      o.r = base[0] * (0.92 + (m - 0.5) * 0.2 + (g - 0.5) * 0.08);
      o.g = base[1] * (0.92 + (m - 0.5) * 0.2 + (g - 0.5) * 0.08);
      o.b = base[2] * (0.92 + (m - 0.5) * 0.2 + (g - 0.5) * 0.08);
      o.rough = 0.56 + (g - 0.5) * 0.12;
      o.metal = metalBase;
      o.h = g * 0.25;
      const e = edgeDist(u, v);
      const w = smooth(0.05, 0.0, e) * (0.5 + 0.6 * N4.fbm(u, v, 18, 3)) * edgeWear;
      mix3(o, 0.46, 0.46, 0.45, clamp(w));
      o.metal = lerp(o.metal, 1.0, clamp(w));
      o.rough = lerp(o.rough, 0.3, clamp(w));
      // handling smudges
      const sm = smooth(0.6, 0.8, N3.fbm(u, v, 5, 3));
      o.rough = lerp(o.rough, 0.42, sm * 0.5);
    },
    { normalStrength: 0.8, wrap: false },
  );
}

/** Knit / ripstop glove fabric with a synthetic-leather palm patch tone. */
export function fabricSet(scene: Scene, name: string, base: [number, number, number], seed: number): PBRSet {
  const N = new ValueNoise(seed);
  return buildSet(
    scene,
    name,
    512,
    512,
    (x, y, u, v, o) => {
      const wx = Math.sin(u * Math.PI * 2 * 96);
      const wy = Math.sin(v * Math.PI * 2 * 96);
      const weave = (x + y) % 2 === 0 ? wx * 0.5 + 0.5 : wy * 0.5 + 0.5;
      const rip = smooth(0.94, 0.98, Math.max(Math.abs(Math.sin(u * Math.PI * 12)), Math.abs(Math.sin(v * Math.PI * 12))));
      const m = N.fbm(u, v, 6, 4);
      const k = 0.85 + (m - 0.5) * 0.35 + weave * 0.08;
      o.r = base[0] * k;
      o.g = base[1] * k;
      o.b = base[2] * k;
      o.h = weave * 0.45 + rip * 0.4 + m * 0.2;
      o.rough = 0.93;
      o.ao = 0.9 + weave * 0.1;
      // snow dusting & wear-lightened fibres
      const lint = smooth(0.7, 0.85, N2.fbm(u, v, 30, 3));
      mix3(o, 0.6, 0.6, 0.58, lint * 0.35);
    },
    { normalStrength: 1.4 },
  );
}

/** Snow with soft lumps and fine sparkle. */
export function snowSet(scene: Scene, name: string, seed: number): PBRSet {
  const N = new ValueNoise(seed);
  return buildSet(
    scene,
    name,
    512,
    512,
    (x, y, u, v, o) => {
      const m = N.fbm(u, v, 4, 5);
      const g = N2.fbm(u, v, 64, 2);
      const sp = N4.sample(u * 256, v * 256, 256, 256);
      const k = 0.9 + (m - 0.5) * 0.1;
      o.r = 0.82 * k;
      o.g = 0.855 * k;
      o.b = 0.9 * k;
      o.h = m * 1.4 + g * 0.3 + (sp > 0.97 ? 0.4 : 0);
      o.rough = 0.72 - (sp > 0.985 ? 0.4 : 0);
      o.ao = 0.94 + m * 0.06;
    },
    { normalStrength: 1.6 },
  );
}

/** Rubber track pads. u wraps around the belt, v across the belt width. */
export function treadSet(scene: Scene, name: string): PBRSet {
  return buildSet(
    scene,
    name,
    512,
    128,
    (x, y, u, v, o) => {
      const p = (u * 32) % 1;
      const pad = smooth(0.08, 0.14, p) * smooth(0.92, 0.86, p);
      const grouser = smooth(0.4, 0.45, p) * smooth(0.6, 0.55, p);
      const mid = smooth(0.46, 0.5, Math.abs(v - 0.5) * 2) ? 1 : 1;
      o.h = pad * 1.2 + grouser * 1.0 * mid;
      const n = N1.fbm(u, v, 32, 3, 0.5, 8);
      o.r = 0.08 + n * 0.04;
      o.g = 0.08 + n * 0.04;
      o.b = 0.085 + n * 0.04;
      o.rough = 0.82;
      o.ao = 0.55 + 0.45 * pad;
      // packed snow in the gaps between pads
      const sn = (1 - pad) * smooth(0.45, 0.65, N2.fbm(u, v, 16, 3, 0.5, 4));
      mix3(o, 0.78, 0.8, 0.84, sn * 0.85);
      o.rough = lerp(o.rough, 0.7, sn);
    },
    { normalStrength: 1.8 },
  );
}

/** Diagonal yellow/black safety striping with worn paint. */
export function hazardSet(scene: Scene, name: string): PBRSet {
  return buildSet(
    scene,
    name,
    512,
    512,
    (x, y, u, v, o) => {
      const s = ((u + v) * 4) % 1;
      const yellow = s < 0.5;
      if (yellow) {
        o.r = 0.78;
        o.g = 0.58;
        o.b = 0.08;
      } else {
        o.r = o.g = o.b = 0.06;
      }
      o.rough = 0.6;
      o.metal = 0.1;
      const chip = N4.fbm(u, v, 18, 4) + smooth(0.08, 0, edgeDist(u, v)) * 0.4;
      if (chip > 0.72) {
        const c = smooth(0.72, 0.78, chip);
        mix3(o, 0.4, 0.38, 0.35, c * 0.7);
        mix3(o, 0.3, 0.16, 0.08, c * 0.3);
        o.metal = lerp(o.metal, 0.6, c);
        o.rough = lerp(o.rough, 0.5, c);
        o.h = -c * 0.5;
      }
      const fr = smooth(0.08, 0.0, v);
      mix3(o, 0.85, 0.88, 0.92, fr * 0.6);
      mix3(o, 0.15, 0.14, 0.12, smooth(0.6, 1, v) * 0.35);
    },
    { normalStrength: 1, wrap: false },
  );
}

/** Steel drain grate (tileable bars + slots). */
export function grateSet(scene: Scene, name: string): PBRSet {
  return buildSet(
    scene,
    name,
    256,
    256,
    (x, y, u, v, o) => {
      const p = (u * 8) % 1;
      const bar = smooth(0.0, 0.1, p) * smooth(0.45, 0.35, p);
      const frame = smooth(0.06, 0.03, edgeDist(u, v));
      const solid = Math.max(bar, frame);
      o.h = solid * 2;
      const rust = N1.fbm(u, v, 8, 3);
      o.r = lerp(0.03, 0.22 + rust * 0.12, solid);
      o.g = lerp(0.03, 0.16 + rust * 0.06, solid);
      o.b = lerp(0.03, 0.12, solid);
      o.metal = solid * 0.8;
      o.rough = lerp(0.3, 0.6, solid);
      o.ao = lerp(0.2, 1, solid);
      // slush trapped in the slots
      const sl = (1 - solid) * smooth(0.55, 0.7, N2.fbm(u, v, 6, 3));
      mix3(o, 0.45, 0.47, 0.5, sl);
    },
    { normalStrength: 2.0, wrap: false },
  );
}

// ---------------------------------------------------------------- yard ground (layout aware)
export interface GroundLayout {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** footprints of objects that cause snow drifts at their base */
  blockers: { minX: number; maxX: number; minZ: number; maxZ: number }[];
  /** roofed areas: no snow, dry concrete */
  roofs: { minX: number; maxX: number; minZ: number; maxZ: number }[];
  puddles: { x: number; z: number; rx: number; rz: number }[];
  grates: { x: number; z: number; w: number; d: number }[];
  /** tyre track polylines (vehicle centreline) */
  tracks: { x: number; z: number }[][];
}

function distRect(x: number, z: number, r: { minX: number; maxX: number; minZ: number; maxZ: number }) {
  const dx = Math.max(r.minX - x, 0, x - r.maxX);
  const dz = Math.max(r.minZ - z, 0, z - r.maxZ);
  return Math.hypot(dx, dz);
}

function distSeg(px: number, pz: number, ax: number, az: number, bx: number, bz: number) {
  const vx = bx - ax;
  const vz = bz - az;
  const t = clamp(((px - ax) * vx + (pz - az) * vz) / (vx * vx + vz * vz));
  return { d: Math.hypot(px - (ax + vx * t), pz - (az + vz * t)), along: Math.hypot(vx * t, vz * t), nx: -vz, nz: vx };
}

export function groundSet(scene: Scene, L: GroundLayout): PBRSet {
  const W = 1280;
  const H = 1792;
  const sx = L.maxX - L.minX;
  const sz = L.maxZ - L.minZ;
  const N = new ValueNoise(99);
  return buildSet(
    scene,
    "ground",
    W,
    H,
    (px, py, u, v, o) => {
      const x = L.minX + u * sx;
      const z = L.maxZ - v * sz;
      // -------- base noise fields
      const big = N.fbm(u, v * 1.4, 4, 5);
      const mid = N2.sample(x * 1.3, z * 1.3, 256, 256) * 0.6 + N2.sample(x * 3.1, z * 3.1, 256, 256) * 0.4;
      const fine = N3.sample(x * 14, z * 14, 256, 256) * 0.6 + N3.sample(x * 31, z * 31, 256, 256) * 0.4;
      // -------- traffic intensity: centre is cleared / driven over, edges hold snow
      const edgeD = Math.min(x - L.minX, L.maxX - x, z - L.minZ, L.maxZ - z);
      let traffic = 0;
      let rutMask = 0;
      let tread = 0;
      for (const poly of L.tracks) {
        for (let k = 0; k < poly.length - 1; k++) {
          const s = distSeg(x, z, poly[k].x, poly[k].z, poly[k + 1].x, poly[k + 1].z);
          traffic = Math.max(traffic, smooth(3.2, 0.6, s.d));
          // two wheel ruts ±0.95 m from the centreline
          const rd = Math.abs(Math.abs(s.d) - 0.95);
          const w = 0.22 + (mid - 0.5) * 0.08;
          const r = smooth(w, w * 0.35, rd);
          if (r > rutMask) {
            rutMask = r;
            tread = smooth(0.3, 0.7, Math.sin(s.along * 26 + (s.d > 0 ? 0.0 : 1.3)) * 0.5 + 0.5);
          }
        }
      }
      // concrete exposure: high traffic + noise
      let expose = smooth(0.42, 0.62, traffic * 0.55 + big * 0.55 + (mid - 0.5) * 0.25);
      // drifts near walls and at the base of containers
      let drift = smooth(1.4, 0.1, edgeD + (mid - 0.5) * 0.6);
      for (const b of L.blockers) {
        const d = distRect(x, z, b);
        if (d < 1.2) drift = Math.max(drift, smooth(0.9, 0.05, d + (mid - 0.5) * 0.35) * 0.85);
      }
      let roofed = 0;
      for (const r of L.roofs) {
        const d = distRect(x, z, r);
        roofed = Math.max(roofed, smooth(0.45, 0.0, d + (fine - 0.5) * 0.1));
      }
      expose = clamp(expose + roofed * 0.9 - drift * 0.9);
      // -------- concrete slab with seams
      const gx = ((x + 50) % 4 + 4) % 4;
      const gz = ((z + 50) % 4.5 + 4.5) % 4.5;
      const seamD = Math.min(gx, 4 - gx, gz, 4.5 - gz);
      const seam = smooth(0.035, 0.008, seamD);
      const conc = 0.36 + (mid - 0.5) * 0.08 + (fine - 0.5) * 0.06;
      // wet concrete (dark, glossy) and dry under roofs
      const wetC = 1 - roofed;
      let cr = lerp(conc * 1.25, conc * 0.6, wetC);
      let cg = cr * 1.01;
      let cb = cr * 1.05;
      let cRough = lerp(0.82, 0.26 + (fine - 0.5) * 0.12, wetC);
      cr *= 1 - seam * 0.6;
      cg *= 1 - seam * 0.6;
      cb *= 1 - seam * 0.6;
      // -------- compacted snow
      const sk = 0.86 + (mid - 0.5) * 0.08 + (fine - 0.5) * 0.05;
      const snR = 0.78 * sk;
      const snG = 0.81 * sk;
      const snB = 0.86 * sk;
      // fresh, brighter in drifts
      const fresh = drift;
      // -------- slush band (transition)
      const slushBand = smooth(0.0, 0.5, expose) * smooth(1.0, 0.5, expose);
      const slush = clamp(slushBand * 1.6 * (0.6 + 0.6 * fine));
      // compose
      o.r = lerp(snR, cr, expose);
      o.g = lerp(snG, cg, expose);
      o.b = lerp(snB, cb, expose);
      o.rough = lerp(0.74, cRough, expose);
      // slush: grey-brown, wet
      o.r = lerp(o.r, 0.42, slush * 0.75);
      o.g = lerp(o.g, 0.43, slush * 0.75);
      o.b = lerp(o.b, 0.44, slush * 0.75);
      o.rough = lerp(o.rough, 0.38, slush);
      // drifts
      o.r = lerp(o.r, 0.86, fresh * 0.7);
      o.g = lerp(o.g, 0.89, fresh * 0.7);
      o.b = lerp(o.b, 0.93, fresh * 0.7);
      o.rough = lerp(o.rough, 0.8, fresh * 0.7);
      // ruts: dark grey slush in compacted snow with tread prints
      const rut = rutMask * (1 - roofed) * (1 - fresh * 0.6);
      o.r = lerp(o.r, 0.27 + tread * 0.05, rut * 0.8);
      o.g = lerp(o.g, 0.28 + tread * 0.05, rut * 0.8);
      o.b = lerp(o.b, 0.3 + tread * 0.05, rut * 0.8);
      o.rough = lerp(o.rough, 0.3, rut * 0.8);
      // height
      o.h =
        (1 - expose) * (mid * 1.6 + fine * 0.5) +
        expose * (fine * 0.35) -
        seam * expose * 1.8 -
        rut * (1.2 + tread * 0.5) +
        fresh * 1.2 +
        slush * fine * 0.6;
      // puddle beds: very dark & smooth (mirror mesh sits on top)
      for (const p of L.puddles) {
        const d = Math.hypot((x - p.x) / p.rx, (z - p.z) / p.rz) + (mid - 0.5) * 0.5;
        if (d < 1.25) {
          const t = smooth(1.25, 0.85, d);
          o.r = lerp(o.r, 0.16, t);
          o.g = lerp(o.g, 0.17, t);
          o.b = lerp(o.b, 0.18, t);
          o.rough = lerp(o.rough, 0.12, t);
          o.h = lerp(o.h, -0.3, t);
        }
      }
      // grates
      for (const g of L.grates) {
        const dx = Math.abs(x - g.x);
        const dz = Math.abs(z - g.z);
        if (dx < g.w / 2 + 0.3 && dz < g.d / 2 + 0.3) {
          const ring = smooth(0.3, 0.0, Math.max(dx - g.w / 2, dz - g.d / 2));
          o.r = lerp(o.r, 0.2, ring * 0.6);
          o.g = lerp(o.g, 0.21, ring * 0.6);
          o.b = lerp(o.b, 0.22, ring * 0.6);
          o.rough = lerp(o.rough, 0.25, ring * 0.6);
        }
      }
      // fine grit / sand spread on the snow (de-icing)
      if (fine > 0.8 && expose < 0.6) {
        o.r *= 0.75;
        o.g *= 0.72;
        o.b *= 0.7;
      }
      o.ao = 1 - seam * expose * 0.5 - rut * 0.15;
    },
    { normalStrength: 1.3, wrap: false, aniso: 16 },
  );
}

/** Babylon detail map: R = albedo detail, G = normal G, B = roughness, A = normal R */
export function detailTexture(scene: Scene, name: string, seed: number): Texture {
  const N = new ValueNoise(seed);
  const S = 512;
  const h = new Float32Array(S * S);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) h[y * S + x] = N.fbm(x / S, y / S, 32, 4) + N2.sample((x / S) * 128, (y / S) * 128, 128, 128) * 0.35;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(S, S);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const dx = (h[y * S + ((x + 1) % S)] - h[y * S + ((x - 1 + S) % S)]) * 3;
      const dy = (h[((y + 1) % S) * S + x] - h[((y - 1 + S) % S) * S + x]) * 3;
      const l = Math.hypot(dx, dy, 1);
      const j = i * 4;
      img.data[j] = 128 + (h[i] - 0.65) * 120;
      img.data[j + 1] = (dy / l) * 127 + 128;
      img.data[j + 2] = 128 + (h[i] - 0.65) * 90;
      img.data[j + 3] = (-dx / l) * 127 + 128;
    }
  ctx.putImageData(img, 0, 0);
  const t = new DynamicTexture(name, c, scene, true, Constants.TEXTURE_TRILINEAR_SAMPLINGMODE);
  t.update(true, true);
  t.gammaSpace = false;
  t.anisotropicFilteringLevel = 8;
  return t;
}

// ---------------------------------------------------------------- misc small canvases
export function canvasTexture(scene: Scene, name: string, w: number, h: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, srgb = true, alpha = true): Texture {
  const { c, ctx } = makeCanvas(w, h);
  draw(ctx, w, h);
  const t = new DynamicTexture(name, c, scene, true, Texture.TRILINEAR_SAMPLINGMODE);
  t.update(true, true);
  t.hasAlpha = alpha;
  t.gammaSpace = srgb;
  return t;
}

export function radialTexture(scene: Scene, name: string, stops: [number, string][], size = 128): Texture {
  return canvasTexture(scene, name, size, size, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    for (const [o, c] of stops) g.addColorStop(o, c);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
}

export { makeCanvas };
