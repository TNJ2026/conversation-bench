// Mesh helpers: boxes with controllable UV layout, snow caps, static batching.
import { Mesh, VertexData, Scene, Material, Vector3, TransformNode, AbstractMesh } from "@babylonjs/core";
import { ValueNoise, smooth } from "./noise";

export type UVMode =
  | { kind: "fit" } // every face 0..1 (texture borders = edges)
  | { kind: "world"; tile: number } // world-scale tiling
  | { kind: "wall"; tile: number }; // u world-scale, v 0..1 over height (sides); top world

/** Axis-aligned box centred at origin with custom UVs. */
export function uvBox(name: string, w: number, h: number, d: number, scene: Scene, uv: UVMode = { kind: "fit" }): Mesh {
  const hx = w / 2,
    hy = h / 2,
    hz = d / 2;
  const pos: number[] = [];
  const nrm: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  // face: normal, u-axis, v-axis
  const faces: [Vector3, Vector3, Vector3][] = [
    [new Vector3(0, 0, 1), new Vector3(-1, 0, 0), new Vector3(0, 1, 0)],
    [new Vector3(0, 0, -1), new Vector3(1, 0, 0), new Vector3(0, 1, 0)],
    [new Vector3(1, 0, 0), new Vector3(0, 0, 1), new Vector3(0, 1, 0)],
    [new Vector3(-1, 0, 0), new Vector3(0, 0, -1), new Vector3(0, 1, 0)],
    [new Vector3(0, 1, 0), new Vector3(1, 0, 0), new Vector3(0, 0, 1)],
    [new Vector3(0, -1, 0), new Vector3(1, 0, 0), new Vector3(0, 0, -1)],
  ];
  const ext = new Vector3(hx, hy, hz);
  for (const [n, ua, va] of faces) {
    const base = pos.length / 3;
    const su = Math.abs(ua.x) * ext.x + Math.abs(ua.y) * ext.y + Math.abs(ua.z) * ext.z;
    const sv = Math.abs(va.x) * ext.x + Math.abs(va.y) * ext.y + Math.abs(va.z) * ext.z;
    const c = new Vector3(n.x * hx, n.y * hy, n.z * hz);
    const corners = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
    for (const [a, b] of corners) {
      const p = c.add(ua.scale(a * su)).add(va.scale(b * sv));
      pos.push(p.x, p.y, p.z);
      nrm.push(n.x, n.y, n.z);
      let u = (a + 1) / 2;
      let v = (b + 1) / 2;
      if (uv.kind === "world") {
        u = (a * su + su) / uv.tile;
        v = (b * sv + sv) / uv.tile;
      } else if (uv.kind === "wall") {
        u = (a * su + su) / uv.tile;
        if (n.y !== 0) v = (b * sv + sv) / uv.tile;
      }
      uvs.push(u, v);
    }
    // babylon is left-handed: clockwise winding when viewed from the front
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const m = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = pos;
  vd.normals = nrm;
  vd.uvs = uvs;
  vd.indices = idx;
  vd.applyToMesh(m);
  return m;
}

/** Lumpy snow cap that tapers to zero at the borders. Local origin = centre of the base. */
export function snowCap(name: string, w: number, d: number, thick: number, scene: Scene, seed = 1, overhang = 0.03): Mesh {
  const N = new ValueNoise(seed);
  const nx = Math.max(4, Math.round(w / 0.18));
  const nz = Math.max(4, Math.round(d / 0.18));
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  const W = w + overhang * 2;
  const D = d + overhang * 2;
  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++) {
      const u = i / nx;
      const v = j / nz;
      const x = -W / 2 + u * W;
      const z = -D / 2 + v * D;
      const e = Math.min(u * W, (1 - u) * W, v * D, (1 - v) * D);
      const n = N.fbm(u, v, 3, 4);
      const wind = 0.75 + 0.5 * N.fbm(u + 0.3, v, 2, 2);
      const edgeFall = smooth(0.0, 0.22 + n * 0.15, e);
      let y = thick * edgeFall * (0.55 + 0.7 * n) * wind;
      if (e < 0.001) y = -0.015; // tuck the rim below the support edge
      pos.push(x, y, z);
      uvs.push(x / 1.5, z / 1.5);
    }
  }
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i;
      const b = a + 1;
      const c = a + nx + 1;
      const e = c + 1;
      idx.push(a, b, c, b, e, c);
    }
  const m = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = pos;
  vd.indices = idx;
  vd.uvs = uvs;
  const normals: number[] = [];
  VertexData.ComputeNormals(pos, idx, normals);
  vd.normals = normals;
  vd.applyToMesh(m);
  return m;
}

/** Collects static meshes per material and merges them into a handful of draw calls. */
export class StaticBatcher {
  private groups = new Map<Material, Mesh[]>();
  add(mesh: Mesh, mat: Material) {
    mesh.material = mat;
    let g = this.groups.get(mat);
    if (!g) this.groups.set(mat, (g = []));
    g.push(mesh);
  }
  flush(scene: Scene, tag: string): Mesh[] {
    const out: Mesh[] = [];
    for (const [mat, list] of this.groups) {
      // merge in chunks to keep index buffers modest
      for (let i = 0; i < list.length; i += 400) {
        const chunk = list.slice(i, i + 400);
        chunk.forEach((m) => m.computeWorldMatrix(true));
        const merged = Mesh.MergeMeshes(chunk, true, true, undefined, false, false);
        if (merged) {
          merged.name = `${tag}_${mat.name}_${i}`;
          merged.material = mat;
          merged.isPickable = false;
          merged.freezeWorldMatrix();
          out.push(merged);
        }
      }
    }
    this.groups.clear();
    void scene;
    return out;
  }
}

/** Parent-less placement helper: bake a node hierarchy transform into child meshes before batching. */
export function place(m: Mesh, x: number, y: number, z: number, parent?: TransformNode | null, ry = 0, rx = 0, rz = 0): Mesh {
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  if (parent) m.parent = parent;
  return m;
}

export function setShadow(meshes: AbstractMesh[], receive = true) {
  for (const m of meshes) m.receiveShadows = receive;
}

/**
 * Merge the direct child meshes of a node, grouped by material, keeping them parented to the node
 * (vertices stay in node-local space). Used to collapse the robot / weapon part lists into a few draws.
 */
export function mergeChildren(node: TransformNode, exclude: Set<AbstractMesh> = new Set()): Mesh[] {
  const groups = new Map<Material, Mesh[]>();
  for (const c of node.getChildMeshes(true)) {
    if (!(c instanceof Mesh) || exclude.has(c) || !c.material) continue;
    if (c.getChildren().length) continue;
    let g = groups.get(c.material);
    if (!g) groups.set(c.material, (g = []));
    g.push(c);
  }
  const out: Mesh[] = [];
  for (const [mat, list] of groups) {
    if (list.length < 2) {
      out.push(list[0]);
      continue;
    }
    const rg = list[0].renderingGroupId;
    const rs = list[0].receiveShadows;
    for (const m of list) m.parent = null; // local transform now acts as world transform
    const merged = Mesh.MergeMeshes(list, true, true, undefined, false, false);
    if (!merged) continue;
    merged.material = mat;
    merged.parent = node;
    merged.renderingGroupId = rg;
    merged.receiveShadows = rs;
    merged.isPickable = false;
    out.push(merged);
  }
  return out;
}

/**
 * Real corrugated steel panel (trapezoid ribs) facing +Z, centred on the origin.
 * u runs right-to-left along X (matches uvBox's +Z face) and v bottom-to-top, so the painted
 * side texture (ribs = same count) lines up with the geometry.
 */
export function corrugatedPanel(name: string, len: number, h: number, ribs: number, depth: number, scene: Scene): Mesh {
  const prof = [
    [0, 0],
    [0.12, 1],
    [0.45, 1],
    [0.57, 0],
  ];
  const us: number[] = [];
  const zs: number[] = [];
  for (let r = 0; r < ribs; r++) for (const [f, d] of prof) (us.push((r + f) / ribs), zs.push(d * depth));
  us.push(1);
  zs.push(0);
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  const rows = 6;
  for (let j = 0; j <= rows; j++) {
    const v = j / rows;
    for (let i = 0; i < us.length; i++) {
      pos.push(len / 2 - us[i] * len, -h / 2 + v * h, zs[i]);
      uvs.push(us[i], v);
    }
  }
  const n = us.length;
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < n - 1; i++) {
      const A = j * n + i,
        B = A + 1,
        D = A + n,
        C = D + 1;
      idx.push(A, B, C, A, C, D);
    }
  const m = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = pos;
  vd.uvs = uvs;
  vd.indices = idx;
  const normals: number[] = [];
  VertexData.ComputeNormals(pos, idx, normals);
  vd.normals = normals;
  vd.applyToMesh(m);
  return m;
}
