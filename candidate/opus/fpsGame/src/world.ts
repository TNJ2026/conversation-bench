// Gameplay-side world: solid AABBs shared by player movement, robot movement, player bullets
// and robot bullets. Visual meshes are separate; this is the single source of truth for cover.
import { Vector3 } from "@babylonjs/core";

export type Surface = "metal" | "concrete" | "snow" | "robot" | "glass";

export interface AABB {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  surface: Surface;
  tag?: string;
}

export interface RayHit {
  t: number;
  point: Vector3;
  normal: Vector3;
  surface: Surface;
  box?: AABB;
  robotIndex?: number;
  weak?: boolean;
}

export interface Rect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface Ceiling extends Rect {
  y: number; // underside height
}

export const MAP = { minX: -12.5, maxX: 12.5, minZ: -17.5, maxZ: 17.5 };

export class World {
  boxes: AABB[] = [];
  ceilings: Ceiling[] = [];

  add(b: AABB): AABB {
    this.boxes.push(b);
    return b;
  }

  addBox(cx: number, cz: number, w: number, d: number, y0: number, y1: number, surface: Surface, tag?: string): AABB {
    return this.add({ minX: cx - w / 2, maxX: cx + w / 2, minZ: cz - d / 2, maxZ: cz + d / 2, minY: y0, maxY: y1, surface, tag });
  }

  /** Ray vs every AABB + ground plane. dir must be normalised. */
  raycast(origin: Vector3, dir: Vector3, maxDist: number, ignoreGround = false): RayHit | null {
    let best: RayHit | null = null;
    let bestT = maxDist;
    for (const b of this.boxes) {
      const r = rayBox(origin, dir, b, bestT);
      if (r && r.t < bestT) {
        bestT = r.t;
        best = { t: r.t, point: origin.add(dir.scale(r.t)), normal: r.n, surface: b.surface, box: b };
      }
    }
    if (!ignoreGround && dir.y < -1e-5) {
      const t = -origin.y / dir.y;
      if (t >= 0 && t < bestT) {
        bestT = t;
        const p = origin.add(dir.scale(t));
        best = { t, point: p, normal: new Vector3(0, 1, 0), surface: groundSurfaceAt(p.x, p.z) };
      }
    }
    return best;
  }

  /** Is the straight segment a->b free of solid geometry? */
  segmentClear(a: Vector3, b: Vector3): boolean {
    const d = b.subtract(a);
    const len = d.length();
    if (len < 1e-4) return true;
    d.scaleInPlace(1 / len);
    const h = this.raycast(a, d, len - 0.02);
    return h === null;
  }

  /** Lowest ceiling over a circle (or Infinity). */
  ceilingAt(x: number, z: number, r: number): number {
    let c = Infinity;
    for (const k of this.ceilings) {
      if (x + r > k.minX && x - r < k.maxX && z + r > k.minZ && z - r < k.maxZ) c = Math.min(c, k.y);
    }
    return c;
  }

  /** Is (x,z) under any roof (used by snowfall & ground)? */
  underRoof(x: number, z: number): boolean {
    for (const k of this.ceilings) if (x > k.minX && x < k.maxX && z > k.minZ && z < k.maxZ) return true;
    return false;
  }

  /**
   * Resolve a vertical cylinder (circle in XZ, spanning y0..y1) against the boxes.
   * Moves pos in place; returns accumulated push normal (for velocity sliding).
   */
  collideCircle(pos: Vector3, r: number, y0: number, y1: number): { nx: number; nz: number; hit: boolean } {
    let nxs = 0,
      nzs = 0,
      hit = false;
    for (let iter = 0; iter < 4; iter++) {
      let moved = false;
      for (const b of this.boxes) {
        if (b.maxY <= y0 + 0.35 || b.minY >= y1) continue; // steps / overhead
        const cx = Math.max(b.minX, Math.min(pos.x, b.maxX));
        const cz = Math.max(b.minZ, Math.min(pos.z, b.maxZ));
        let dx = pos.x - cx;
        let dz = pos.z - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 >= r * r) continue;
        let d = Math.sqrt(d2);
        if (d < 1e-6) {
          // centre inside box: push out along the shallowest axis
          const px = [pos.x - b.minX, b.maxX - pos.x, pos.z - b.minZ, b.maxZ - pos.z];
          const m = Math.min(...px);
          if (m === px[0]) (dx = -1), (dz = 0);
          else if (m === px[1]) (dx = 1), (dz = 0);
          else if (m === px[2]) (dx = 0), (dz = -1);
          else (dx = 0), (dz = 1);
          pos.x += dx * (m + r);
          pos.z += dz * (m + r);
        } else {
          dx /= d;
          dz /= d;
          pos.x += dx * (r - d);
          pos.z += dz * (r - d);
        }
        nxs += dx;
        nzs += dz;
        hit = moved = true;
      }
      // outer map limits
      if (pos.x < MAP.minX + r) (pos.x = MAP.minX + r), (nxs += 1), (hit = moved = true);
      if (pos.x > MAP.maxX - r) (pos.x = MAP.maxX - r), (nxs -= 1), (hit = moved = true);
      if (pos.z < MAP.minZ + r) (pos.z = MAP.minZ + r), (nzs += 1), (hit = moved = true);
      if (pos.z > MAP.maxZ - r) (pos.z = MAP.maxZ - r), (nzs -= 1), (hit = moved = true);
      if (!moved) break;
    }
    const l = Math.hypot(nxs, nzs);
    return { nx: l > 0 ? nxs / l : 0, nz: l > 0 ? nzs / l : 0, hit };
  }

  /** Does a circle at (x,z) overlap any solid that spans y0..y1? */
  circleBlocked(x: number, z: number, r: number, y0: number, y1: number): boolean {
    if (x < MAP.minX + r || x > MAP.maxX - r || z < MAP.minZ + r || z > MAP.maxZ - r) return true;
    for (const b of this.boxes) {
      if (b.maxY <= y0 + 0.35 || b.minY >= y1) continue;
      const cx = Math.max(b.minX, Math.min(x, b.maxX));
      const cz = Math.max(b.minZ, Math.min(z, b.maxZ));
      if ((x - cx) ** 2 + (z - cz) ** 2 < r * r) return true;
    }
    return false;
  }
}

/** Slab test; returns entry distance & face normal. Origin inside -> t=0 with normal opposite dir. */
export function rayBox(o: Vector3, d: Vector3, b: { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number }, maxT: number): { t: number; n: Vector3 } | null {
  let tmin = -Infinity,
    tmax = Infinity;
  let axis = -1,
    sign = 0;
  const os = [o.x, o.y, o.z];
  const ds = [d.x, d.y, d.z];
  const mins = [b.minX, b.minY, b.minZ];
  const maxs = [b.maxX, b.maxY, b.maxZ];
  for (let i = 0; i < 3; i++) {
    if (Math.abs(ds[i]) < 1e-9) {
      if (os[i] < mins[i] || os[i] > maxs[i]) return null;
      continue;
    }
    let t1 = (mins[i] - os[i]) / ds[i];
    let t2 = (maxs[i] - os[i]) / ds[i];
    let s = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      s = 1;
    }
    if (t1 > tmin) {
      tmin = t1;
      axis = i;
      sign = s;
    }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax || tmax < 0) return null;
  }
  if (tmin > maxT) return null;
  if (tmin < 0) {
    // origin inside the box: report an immediate hit
    const n = d.scale(-1);
    return { t: 0, n };
  }
  const n = new Vector3(0, 0, 0);
  if (axis === 0) n.x = sign;
  else if (axis === 1) n.y = sign;
  else n.z = sign;
  return { t: tmin, n };
}

// ground surface classification (matches the painted ground texture roughly)
let groundFn: (x: number, z: number) => Surface = () => "snow";
export function setGroundSurfaceFn(fn: (x: number, z: number) => Surface) {
  groundFn = fn;
}
export function groundSurfaceAt(x: number, z: number): Surface {
  return groundFn(x, z);
}

// ---------------------------------------------------------------- navigation grid for robots
export class NavGrid {
  cell = 0.5;
  nx: number;
  nz: number;
  walk: Uint8Array;
  constructor(public world: World, public radius: number, public height: number) {
    this.nx = Math.round((MAP.maxX - MAP.minX) / this.cell);
    this.nz = Math.round((MAP.maxZ - MAP.minZ) / this.cell);
    this.walk = new Uint8Array(this.nx * this.nz);
    for (let j = 0; j < this.nz; j++)
      for (let i = 0; i < this.nx; i++) {
        const { x, z } = this.center(i, j);
        const blocked = world.circleBlocked(x, z, radius, 0, height) || world.ceilingAt(x, z, radius) < height;
        this.walk[j * this.nx + i] = blocked ? 0 : 1;
      }
  }
  center(i: number, j: number) {
    return { x: MAP.minX + (i + 0.5) * this.cell, z: MAP.minZ + (j + 0.5) * this.cell };
  }
  cellOf(x: number, z: number) {
    return {
      i: Math.max(0, Math.min(this.nx - 1, Math.floor((x - MAP.minX) / this.cell))),
      j: Math.max(0, Math.min(this.nz - 1, Math.floor((z - MAP.minZ) / this.cell))),
    };
  }
  walkable(i: number, j: number) {
    return i >= 0 && j >= 0 && i < this.nx && j < this.nz && this.walk[j * this.nx + i] === 1;
  }
  nearestWalkable(x: number, z: number): { i: number; j: number } | null {
    const c = this.cellOf(x, z);
    if (this.walkable(c.i, c.j)) return c;
    for (let r = 1; r < 12; r++) {
      let best: { i: number; j: number } | null = null;
      let bd = Infinity;
      for (let dj = -r; dj <= r; dj++)
        for (let di = -r; di <= r; di++) {
          if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
          if (!this.walkable(c.i + di, c.j + dj)) continue;
          const d = di * di + dj * dj;
          if (d < bd) (bd = d), (best = { i: c.i + di, j: c.j + dj });
        }
      if (best) return best;
    }
    return null;
  }
  /** Straight-line walkability (sampled) between two world points. */
  lineWalkable(ax: number, az: number, bx: number, bz: number): boolean {
    const d = Math.hypot(bx - ax, bz - az);
    const n = Math.ceil(d / (this.cell * 0.5));
    for (let k = 0; k <= n; k++) {
      const t = k / Math.max(1, n);
      const c = this.cellOf(ax + (bx - ax) * t, az + (bz - az) * t);
      if (!this.walkable(c.i, c.j)) return false;
    }
    return true;
  }
  /** A* path (world points, smoothed). Returns null if unreachable. */
  findPath(ax: number, az: number, bx: number, bz: number): { x: number; z: number }[] | null {
    const s = this.nearestWalkable(ax, az);
    const g = this.nearestWalkable(bx, bz);
    if (!s || !g) return null;
    const N = this.nx * this.nz;
    const gScore = new Float32Array(N).fill(Infinity);
    const came = new Int32Array(N).fill(-1);
    const closed = new Uint8Array(N);
    const open: number[] = [];
    const f = new Float32Array(N).fill(Infinity);
    const si = s.j * this.nx + s.i;
    const gi = g.j * this.nx + g.i;
    gScore[si] = 0;
    f[si] = Math.hypot(g.i - s.i, g.j - s.j);
    open.push(si);
    let found = false;
    let guard = 0;
    while (open.length && guard++ < 20000) {
      // tiny grid: linear min search is fine
      let bi = 0;
      for (let k = 1; k < open.length; k++) if (f[open[k]] < f[open[bi]]) bi = k;
      const cur = open[bi];
      open.splice(bi, 1);
      if (cur === gi) {
        found = true;
        break;
      }
      closed[cur] = 1;
      const ci = cur % this.nx;
      const cj = (cur / this.nx) | 0;
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          if (!di && !dj) continue;
          const ni = ci + di,
            nj = cj + dj;
          if (!this.walkable(ni, nj)) continue;
          if (di && dj && (!this.walkable(ci + di, cj) || !this.walkable(ci, cj + dj))) continue;
          const nIdx = nj * this.nx + ni;
          if (closed[nIdx]) continue;
          const ng = gScore[cur] + (di && dj ? 1.4142 : 1);
          if (ng < gScore[nIdx]) {
            gScore[nIdx] = ng;
            came[nIdx] = cur;
            f[nIdx] = ng + Math.hypot(g.i - ni, g.j - nj);
            if (!open.includes(nIdx)) open.push(nIdx);
          }
        }
    }
    if (!found) return null;
    const cells: { x: number; z: number }[] = [];
    for (let c = gi; c !== -1; c = came[c]) cells.push(this.center(c % this.nx, (c / this.nx) | 0));
    cells.reverse();
    // string-pulling smoothing
    const out: { x: number; z: number }[] = [];
    let anchor = { x: ax, z: az };
    let k = 0;
    while (k < cells.length) {
      let far = k;
      for (let m = cells.length - 1; m > k; m--) {
        if (this.lineWalkable(anchor.x, anchor.z, cells[m].x, cells[m].z)) {
          far = m;
          break;
        }
      }
      out.push(cells[far]);
      anchor = cells[far];
      k = far + 1;
    }
    if (out.length && this.lineWalkable(out[out.length - 1].x, out[out.length - 1].z, bx, bz)) out.push({ x: bx, z: bz });
    return out;
  }
}
