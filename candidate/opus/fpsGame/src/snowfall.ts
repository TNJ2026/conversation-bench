// GPU snowfall: two camera-wrapped layers (large near flakes, fine far flakes), slanted by wind,
// culled under roofs so flakes "land" on the canopy instead of falling through.
import { Scene, Mesh, VertexData, ShaderMaterial, Effect, Vector3, Vector4, Camera, VertexBuffer } from "@babylonjs/core";
import { Ceiling } from "./world";
import { RNG } from "./noise";

Effect.ShadersStore["snowVertexShader"] = `
precision highp float;
attribute vec3 position;   // xyz = random seed in [0,1)
attribute vec2 uv;         // quad corner (-1..1)
attribute float size;
uniform mat4 viewProjection;
uniform vec3 camPos;
uniform vec3 camRight;
uniform vec3 camUp;
uniform float time;
uniform vec3 box;          // wrap extents (x, y, z)
uniform vec3 wind;         // horizontal drift (x,z) and fall speed (y)
uniform vec4 roofs[4];     // minX, minZ, maxX, maxZ
uniform vec4 roofY;        // roof heights
uniform float sizeScale;
varying vec2 vUV;
varying float vAlpha;
void main(void) {
  vec3 seed = position;
  float fall = wind.y * (0.75 + 0.5 * seed.x);
  vec3 p;
  p.y = box.y - mod(seed.y * box.y + time * fall, box.y);
  float sway = sin(time * (0.9 + seed.z) + seed.x * 40.0) * 0.35;
  vec2 drift = vec2(wind.x, wind.z) * time * (0.85 + 0.3 * seed.z) + vec2(sway, sway * 0.6);
  vec2 base = seed.xz * box.xz + drift;
  vec2 origin = camPos.xz - box.xz * 0.5;
  p.xz = origin + mod(base - origin, box.xz);
  float alive = step(0.0, p.y);
  for (int i = 0; i < 4; i++) {
    vec4 r = roofs[i];
    float inside = step(r.x, p.x) * step(p.x, r.z) * step(r.y, p.z) * step(p.z, r.w);
    float below = step(p.y, roofY[i] + 0.05);
    alive *= 1.0 - inside * below;
  }
  vec3 d = p - camPos;
  float dist = length(d);
  // fade at the wrap borders and right in front of the lens
  vec2 edge = abs(p.xz - camPos.xz) / (box.xz * 0.5);
  float fadeEdge = 1.0 - smoothstep(0.75, 1.0, max(edge.x, edge.y));
  float fadeNear = smoothstep(0.45, 1.4, dist);
  vAlpha = alive * fadeEdge * fadeNear * (0.55 + 0.45 * seed.z);
  float s = size * sizeScale * alive;
  // streak slightly along the fall direction
  vec3 fallDir = normalize(vec3(wind.x, -wind.y, wind.z));
  vec3 up = normalize(mix(camUp, fallDir * -1.0, 0.25));
  vec3 world = p + camRight * uv.x * s + up * uv.y * s * 1.25;
  vUV = uv;
  gl_Position = viewProjection * vec4(world, 1.0);
}
`;

Effect.ShadersStore["snowFragmentShader"] = `
precision highp float;
varying vec2 vUV;
varying float vAlpha;
uniform vec3 tint;
void main(void) {
  float r = length(vUV);
  float a = smoothstep(1.0, 0.25, r) * vAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(tint, a);
}
`;

export class Snowfall {
  layers: { mesh: Mesh; mat: ShaderMaterial; box: Vector3; wind: Vector3 }[] = [];
  private time = 0;
  constructor(private scene: Scene, roofs: Ceiling[], quality = 1) {
    const roofArr: number[] = [];
    const roofY = [0, 0, 0, 0];
    for (let i = 0; i < 4; i++) {
      const r = roofs[i];
      if (r) {
        roofArr.push(r.minX, r.minZ, r.maxX, r.maxZ);
        roofY[i] = r.y + 0.25;
      } else roofArr.push(1e5, 1e5, 1e5, 1e5);
    }
    const defs = [
      { count: Math.round(2200 * quality), box: new Vector3(16, 9, 16), size: [0.016, 0.03], wind: new Vector3(1.1, 1.35, 0.45), tint: [0.95, 0.97, 1.0] },
      { count: Math.round(7000 * quality), box: new Vector3(56, 16, 56), size: [0.022, 0.038], wind: new Vector3(1.3, 1.6, 0.55), tint: [0.88, 0.91, 0.95] },
    ];
    let seed = 3;
    for (const d of defs) {
      const rng = new RNG(seed++);
      const pos: number[] = [];
      const uv: number[] = [];
      const size: number[] = [];
      const idx: number[] = [];
      for (let i = 0; i < d.count; i++) {
        const sx = rng.next(),
          sy = rng.next(),
          sz = rng.next();
        const s = d.size[0] + (d.size[1] - d.size[0]) * Math.pow(rng.next(), 2);
        const b = i * 4;
        for (const [u, v] of [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ]) {
          pos.push(sx, sy, sz);
          uv.push(u, v);
          size.push(s);
        }
        idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
      }
      const mesh = new Mesh("snowLayer", scene);
      const vd = new VertexData();
      vd.positions = pos;
      vd.uvs = uv;
      vd.indices = idx;
      vd.applyToMesh(mesh);
      mesh.setVerticesData("size", size, false, 1);
      mesh.alwaysSelectAsActiveMesh = true;
      mesh.isPickable = false;
      const mat = new ShaderMaterial(
        "snowMat",
        scene,
        { vertex: "snow", fragment: "snow" },
        {
          attributes: [VertexBuffer.PositionKind, VertexBuffer.UVKind, "size"],
          uniforms: ["viewProjection", "camPos", "camRight", "camUp", "time", "box", "wind", "roofs", "roofY", "sizeScale", "tint"],
          needAlphaBlending: true,
        },
      );
      mat.backFaceCulling = false;
      mat.disableDepthWrite = true;
      mat.setVector3("box", d.box);
      mat.setVector3("wind", d.wind);
      mat.setArray4("roofs", roofArr);
      mat.setVector4("roofY", new Vector4(roofY[0], roofY[1], roofY[2], roofY[3]));
      mat.setFloat("sizeScale", 1);
      mat.setColor3("tint", { r: d.tint[0], g: d.tint[1], b: d.tint[2] } as never);
      mesh.material = mat;
      mesh.alphaIndex = 50;
      this.layers.push({ mesh, mat, box: d.box, wind: d.wind });
    }
  }
  update(dt: number, cam: Camera) {
    this.time += dt;
    const right = Vector3.TransformNormal(Vector3.Right(), cam.getWorldMatrix()).normalize();
    const up = Vector3.TransformNormal(Vector3.Up(), cam.getWorldMatrix()).normalize();
    const p = cam.globalPosition;
    for (const l of this.layers) {
      l.mat.setFloat("time", this.time);
      l.mat.setVector3("camPos", p);
      l.mat.setVector3("camRight", right);
      l.mat.setVector3("camUp", up);
    }
  }
  /** count of live flake quads (for perf HUD) */
  get count() {
    return this.layers.reduce((s, l) => s + l.mesh.getTotalVertices() / 4, 0);
  }
}
