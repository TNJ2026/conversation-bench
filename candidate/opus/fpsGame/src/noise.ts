// Tileable value noise + helpers used by the procedural texture generators.

export class RNG {
  private s: number;
  constructor(seed = 1) {
    this.s = seed >>> 0 || 1;
  }
  next(): number {
    // mulberry32
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
  int(a: number, b: number): number {
    return Math.floor(this.range(a, b + 1));
  }
}

/** Periodic 2D value noise. Period is in lattice cells. */
export class ValueNoise {
  private table: Float32Array;
  private size = 256;
  constructor(seed = 1) {
    const r = new RNG(seed);
    this.table = new Float32Array(this.size * this.size);
    for (let i = 0; i < this.table.length; i++) this.table[i] = r.next();
  }
  /** x,y in lattice units; px,py periods (integers) */
  sample(x: number, y: number, px: number, py: number): number {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    const x0 = ((xi % px) + px) % px;
    const y0 = ((yi % py) + py) % py;
    const x1 = (x0 + 1) % px;
    const y1 = (y0 + 1) % py;
    const t = this.table;
    const s = this.size;
    const a = t[(y0 & 255) * s + (x0 & 255)];
    const b = t[(y0 & 255) * s + (x1 & 255)];
    const c = t[(y1 & 255) * s + (x0 & 255)];
    const d = t[(y1 & 255) * s + (x1 & 255)];
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  }
  /** fbm on normalized coords u,v in [0,1); base frequency f (integer for tiling) */
  fbm(u: number, v: number, f: number, oct = 4, gain = 0.5, fy?: number): number {
    let amp = 1;
    let sum = 0;
    let norm = 0;
    let fx = f;
    let fyy = fy ?? f;
    for (let i = 0; i < oct; i++) {
      sum += amp * this.sample(u * fx + i * 17.3, v * fyy + i * 9.1, fx, fyy);
      norm += amp;
      amp *= gain;
      fx *= 2;
      fyy *= 2;
    }
    return sum / norm;
  }
}

export const clamp = (v: number, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
