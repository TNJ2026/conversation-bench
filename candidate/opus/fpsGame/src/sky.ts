// Overcast winter sky, layered distant terrain (mountain ridges, tree line, factory halls),
// and an HDR environment cube generated in code (prefiltered for PBR IBL).
import {
  Scene,
  MeshBuilder,
  StandardMaterial,
  Color3,
  Mesh,
  RawCubeTexture,
  Constants,
  HDRFiltering,
  Vector3,
  CubeMapToSphericalPolynomialTools,
  PBRMaterial,
  AbstractMesh,
  Texture,
} from "@babylonjs/core";
import { canvasTexture } from "./textures";
import { ValueNoise, RNG, smooth, clamp } from "./noise";
import { Mats, MAX_LIGHTS } from "./materials";
import { snowCap } from "./geo";

export const FOG_COLOR = new Color3(0.64, 0.69, 0.74);
export const SUN_DIR = new Vector3(0.52, -0.5, -0.69).normalize(); // light travels toward +x,-z (sun in the north-west)

const N = new ValueNoise(777);

/** Radiance of the sky in a direction (linear HDR). Used both for the env cube and for painting. */
function skyRadiance(d: Vector3): [number, number, number] {
  const y = d.y;
  const sunAlign = Math.max(0, Vector3.Dot(d, SUN_DIR.scale(-1)));
  if (y >= 0) {
    const h = Math.pow(1 - y, 3);
    let r = 0.62 + 0.34 * h;
    let g = 0.68 + 0.32 * h;
    let b = 0.78 + 0.26 * h;
    // diffuse glow of the sun behind the cloud deck
    const glow = Math.pow(sunAlign, 8) * 0.55 + Math.pow(sunAlign, 90) * 1.6;
    r += glow * 1.0;
    g += glow * 0.95;
    b += glow * 0.86;
    return [r, g, b];
  }
  // snowy ground under overcast light, darker toward nadir
  const k = 0.55 + 0.25 * Math.pow(1 + y, 4);
  return [0.62 * k, 0.66 * k, 0.72 * k];
}

function buildEnvironment(scene: Scene) {
  const size = 64;
  const faces: Float32Array[] = [];
  // GL cube face order: +X, -X, +Y, -Y, +Z, -Z
  const dirFor = (f: number, u: number, v: number): Vector3 => {
    switch (f) {
      case 0:
        return new Vector3(1, -v, -u);
      case 1:
        return new Vector3(-1, -v, u);
      case 2:
        return new Vector3(u, 1, v);
      case 3:
        return new Vector3(u, -1, -v);
      case 4:
        return new Vector3(u, -v, 1);
      default:
        return new Vector3(-u, -v, -1);
    }
  };
  for (let f = 0; f < 6; f++) {
    const data = new Float32Array(size * size * 4);
    for (let j = 0; j < size; j++)
      for (let i = 0; i < size; i++) {
        const u = ((i + 0.5) / size) * 2 - 1;
        const v = ((j + 0.5) / size) * 2 - 1;
        const d = dirFor(f, u, v).normalize();
        const [r, g, b] = skyRadiance(d);
        const k = (j * size + i) * 4;
        data[k] = r;
        data[k + 1] = g;
        data[k + 2] = b;
        data[k + 3] = 1;
      }
    faces.push(data);
  }
  const cube = new RawCubeTexture(scene, faces, size, Constants.TEXTUREFORMAT_RGBA, Constants.TEXTURETYPE_FLOAT, true, false, Constants.TEXTURE_TRILINEAR_SAMPLINGMODE);
  cube.gammaSpace = false;
  cube.sphericalPolynomial = CubeMapToSphericalPolynomialTools.ConvertCubeMapToSphericalPolynomial({
    size,
    right: faces[0],
    left: faces[1],
    up: faces[2],
    down: faces[3],
    front: faces[4],
    back: faces[5],
    format: Constants.TEXTUREFORMAT_RGBA,
    type: Constants.TEXTURETYPE_FLOAT,
    gammaSpace: false,
  });
  scene.environmentTexture = cube;
  scene.environmentIntensity = 1.45;
  const filtering = new HDRFiltering(scene.getEngine(), { hdrScale: 1, quality: Constants.TEXTURE_FILTERING_QUALITY_HIGH });
  return filtering.prefilter(cube).catch((e) => console.warn("env prefilter failed", e));
}

function ridgeProfile(W: number, seed: number, base: number, amp: number, freq: number, trees: boolean) {
  const n = new ValueNoise(seed);
  const h = new Float32Array(W);
  for (let x = 0; x < W; x++) {
    const u = x / W;
    let v = base + amp * (n.fbm(u, 0.37, freq, 6, 0.55) - 0.5) * 2;
    if (trees) {
      // conifer crowns: sharp triangular tips of varying height
      const k = u * 1500;
      const tip = 1 - Math.abs((k % 1) - 0.5) * 2;
      v += tip * tip * (0.7 + 0.9 * n.sample(Math.floor(k) * 0.37, 3.3, 997, 997));
      if (n.sample(u * 40, 9, 40, 40) > 0.78) v -= 1.2; // clearings
    }
    h[x] = v;
  }
  return h;
}

function skyDomeTexture(scene: Scene) {
  const W = 4096,
    H = 2048;
  // horizon layers in degrees above the horizon (far ridge, near ridge, tree line)
  const farR = ridgeProfile(W, 5, 12.5, 7.5, 4, false);
  const nearR = ridgeProfile(W, 9, 8.8, 4.2, 7, false);
  const treeR = ridgeProfile(W, 13, 6.3, 1.0, 10, true);
  const RN = new ValueNoise(31);
  return canvasTexture(
    scene,
    "skyTex",
    W,
    H,
    (ctx) => {
      const img = ctx.createImageData(W, H);
      for (let y = 0; y < H; y++) {
        // sphere v: 0 = top (zenith) .. 1 = bottom
        const lat = -Math.PI / 2 + (y / H) * Math.PI; // canvas top = nadir with this sphere UV layout
        const sy = Math.sin(lat);
        for (let x = 0; x < W; x++) {
          const lon = (x / W) * Math.PI * 2;
          const d = new Vector3(Math.cos(lat) * Math.cos(lon), sy, Math.cos(lat) * Math.sin(lon));
          let [r, g, b] = skyRadiance(d);
          // cloud deck: stretched stratocumulus, perspective-compressed toward horizon
          const up = Math.max(0.04, sy);
          const px = (d.x / (up + 0.12)) * 0.08;
          const pz = (d.z / (up + 0.12)) * 0.08;
          const c1 = N.sample(px * 3 + 40, pz * 5 + 40, 256, 256) * 0.55 + N.sample(px * 7 + 3, pz * 11, 256, 256) * 0.3 + N.sample(px * 19, pz * 23, 256, 256) * 0.15;
          const dense = smooth(0.36, 0.74, c1);
          const fade = smooth(-0.02, 0.25, sy);
          const shade = 1 - dense * 0.42 * fade;
          const rim = smooth(0.62, 0.5, c1) * smooth(0.4, 0.55, c1) * 0.08 * fade;
          r = r * shade + rim;
          g = g * shade + rim;
          b = b * shade * 1.01 + rim;
          // haze band at the horizon blends into fog colour
          const hz = smooth(0.18, 0.0, Math.abs(sy));
          r = r * (1 - hz) + FOG_COLOR.r * 1.08 * hz;
          g = g * (1 - hz) + FOG_COLOR.g * 1.08 * hz;
          b = b * (1 - hz) + FOG_COLOR.b * 1.08 * hz;
          // distant terrain, painted back to front with aerial perspective
          const el = (lat * 180) / Math.PI;
          if (el < 26) {
            const u = x / W;
            const layer = (top: number, col: [number, number, number], snowCol: [number, number, number], snowLine: number, tex: number) => {
              if (el > top) return;
              const edge = smooth(top, top - 0.08, el);
              const sn = smooth(snowLine, snowLine + 1.4, el + (RN.fbm(u, el / 30, 64, 4, 0.5, 8) - 0.5) * tex);
              const streak = RN.sample(u * 700, el * 3, 700, 700);
              let cr = col[0] + (snowCol[0] - col[0]) * sn;
              let cg = col[1] + (snowCol[1] - col[1]) * sn;
              let cb = col[2] + (snowCol[2] - col[2]) * sn;
              const k2 = 0.9 + streak * 0.2;
              cr *= k2;
              cg *= k2;
              cb *= k2;
              // denser haze toward the base of each layer
              const haze = smooth(top, Math.min(top - 6, -1), el) * 0.3;
              cr += (FOG_COLOR.r * 1.25 - cr) * haze;
              cg += (FOG_COLOR.g * 1.25 - cg) * haze;
              cb += (FOG_COLOR.b * 1.25 - cb) * haze;
              r += (cr - r) * edge;
              g += (cg - g) * edge;
              b += (cb - b) * edge;
            };
            layer(farR[x], [0.56, 0.63, 0.73], [0.95, 0.99, 1.06], farR[x] - 3.5, 4);
            layer(nearR[x], [0.36, 0.42, 0.49], [0.86, 0.9, 0.97], nearR[x] - 1.6, 3);
            layer(treeR[x], [0.17, 0.21, 0.23], [0.5, 0.55, 0.6], treeR[x] - 0.25, 0.8);
          }
          const k = (y * W + x) * 4;
          // store in sRGB-ish space for an emissive LDR dome
          img.data[k] = Math.pow(clamp(r * 0.86), 1 / 2.2) * 255;
          img.data[k + 1] = Math.pow(clamp(g * 0.86), 1 / 2.2) * 255;
          img.data[k + 2] = Math.pow(clamp(b * 0.86), 1 / 2.2) * 255;
          img.data[k + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
    },
    true,
    false,
  );
}

/** Silhouette band texture (u wraps 360°). */
function ridgeTexture(scene: Scene, name: string, seed: number, opts: { base: number; amp: number; freq: number; col: [number, number, number]; snowCol: [number, number, number]; trees?: boolean; snowLine?: number }) {
  const W = 4096,
    H = 256;
  const R = new RNG(seed);
  const n = new ValueNoise(seed);
  return canvasTexture(scene, name, W, H, (ctx) => {
    const img = ctx.createImageData(W, H);
    const heights = new Float32Array(W);
    for (let x = 0; x < W; x++) {
      const u = x / W;
      let h = opts.base + opts.amp * (n.fbm(u, 0.3, opts.freq, 5, 0.55) - 0.5) * 2;
      if (opts.trees) {
        // jagged conifer tips
        const tip = Math.abs(((u * 900 + n.sample(u * 64, 2, 64, 64) * 3) % 1) - 0.5) * 2;
        h += (1 - tip) * 0.12 * (0.6 + 0.4 * n.sample(u * 200, 5, 200, 200));
      }
      heights[x] = clamp(h, 0.02, 0.98);
    }
    void R;
    for (let y = 0; y < H; y++) {
      const v = 1 - y / H; // 0 bottom .. 1 top
      for (let x = 0; x < W; x++) {
        const k = (y * W + x) * 4;
        const top = heights[x];
        if (v > top) {
          img.data[k + 3] = 0;
          continue;
        }
        const u = x / W;
        let [r, g, b] = opts.col;
        // snow fields on upper slopes & gullies
        const sl = opts.snowLine ?? 2;
        const sn = smooth(sl, sl + 0.12, v + (n.fbm(u, v, 48, 4, 0.5, 4) - 0.5) * 0.25);
        r = r + (opts.snowCol[0] - r) * sn;
        g = g + (opts.snowCol[1] - g) * sn;
        b = b + (opts.snowCol[2] - b) * sn;
        // lower part hazier
        const haze = smooth(top, 0, v) * 0.25;
        r = r + (FOG_COLOR.r - r) * haze;
        g = g + (FOG_COLOR.g - g) * haze;
        b = b + (FOG_COLOR.b - b) * haze;
        if (opts.trees) {
          const vtex = n.sample(u * 1400, v * 40, 1400, 40);
          r *= 0.85 + vtex * 0.3;
          g *= 0.85 + vtex * 0.3;
          b *= 0.85 + vtex * 0.3;
        }
        img.data[k] = Math.pow(clamp(r), 1 / 2.2) * 255;
        img.data[k + 1] = Math.pow(clamp(g), 1 / 2.2) * 255;
        img.data[k + 2] = Math.pow(clamp(b), 1 / 2.2) * 255;
        img.data[k + 3] = 255 * smooth(top, top - 0.004, v);
      }
    }
    ctx.putImageData(img, 0, 0);
  });
}

function band(scene: Scene, name: string, radius: number, height: number, y0: number, tex: Texture, uRepeat = 1): Mesh {
  const m = MeshBuilder.CreateCylinder(name, { diameter: radius * 2, height, tessellation: 96, cap: Mesh.NO_CAP, sideOrientation: Mesh.BACKSIDE }, scene);
  m.position.y = y0 + height / 2;
  const mat = new StandardMaterial(name + "Mat", scene);
  mat.disableLighting = true;
  mat.emissiveTexture = tex;
  mat.opacityTexture = tex;
  tex.uScale = uRepeat;
  mat.useAlphaFromDiffuseTexture = false;
  mat.fogEnabled = false;
  mat.backFaceCulling = false;
  m.material = mat;
  m.isPickable = false;
  m.infiniteDistance = false;
  return m;
}

export interface SkyResult {
  envReady: Promise<void>;
  reflectables: AbstractMesh[];
  dome: Mesh;
}

export function buildSky(scene: Scene, M: Mats): SkyResult {
  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogDensity = 0.0095;
  scene.fogColor = FOG_COLOR;
  scene.clearColor.set(FOG_COLOR.r, FOG_COLOR.g, FOG_COLOR.b, 1);
  const envReady = buildEnvironment(scene);

  const dome = MeshBuilder.CreateSphere("skyDome", { diameter: 1800, segments: 32, sideOrientation: Mesh.BACKSIDE }, scene);
  const dm = new StandardMaterial("skyMat", scene);
  dm.disableLighting = true;
  dm.emissiveTexture = skyDomeTexture(scene);
  dm.fogEnabled = false;
  dm.backFaceCulling = false;
  dome.material = dm;
  dome.isPickable = false;
  dome.infiniteDistance = true;
  dome.applyFog = false;

  // outer snow field
  const outer = MeshBuilder.CreateGround("outerGround", { width: 700, height: 700, subdivisions: 1 }, scene);
  outer.position.y = -0.04;
  const om = new PBRMaterial("outerMat", scene);
  om.albedoColor = new Color3(0.8, 0.83, 0.88);
  om.roughness = 0.8;
  om.metallic = 0;
  om.bumpTexture = M.snow.bumpTexture;
  om.maxSimultaneousLights = MAX_LIGHTS;
  outer.material = om;
  outer.isPickable = false;
  outer.receiveShadows = false;

  // distant factory halls & silos to give the fog depth layers
  const fac = new PBRMaterial("factory", scene);
  fac.albedoTexture = canvasTexture(
    scene,
    "facadeTex",
    512,
    512,
    (ctx, w, h) => {
      ctx.fillStyle = "#6d7378";
      ctx.fillRect(0, 0, w, h);
      for (let x = 0; x < w; x += 8) {
        ctx.fillStyle = x % 16 ? "#666c72" : "#747a80";
        ctx.fillRect(x, 0, 4, h);
      }
      ctx.fillStyle = "#3a4046";
      for (let y = 90; y < h; y += 170) ctx.fillRect(0, y, w, 26);
      ctx.fillStyle = "rgba(30,25,20,0.25)";
      ctx.fillRect(0, h - 60, w, 60);
    },
    true,
    false,
  );
  fac.roughness = 0.8;
  fac.metallic = 0.2;
  fac.maxSimultaneousLights = MAX_LIGHTS;
  const roofMat = M.snow;
  const r = new RNG(42);
  const halls: [number, number, number, number, number, number][] = [
    // x, z, w, d, h, ry  – pushed out to 70-170 m so the fog stacks them in layers
    [-62, 92, 40, 18, 14, 0.1],
    [44, 118, 50, 22, 18, -0.15],
    [104, 40, 22, 40, 12, 0.4],
    [-110, 26, 26, 36, 10, -0.3],
    [-40, -96, 30, 16, 10, 0.2],
    [78, -74, 26, 20, 11, -0.4],
    [6, 165, 64, 26, 22, 0.05],
    [-130, 110, 40, 20, 15, 0.6],
  ];
  const far3d: AbstractMesh[] = [];
  for (const [x, z, w, d, h, ry] of halls) {
    const b = MeshBuilder.CreateBox("hall", { width: w, depth: d, height: h }, scene);
    b.position.set(x, h / 2, z);
    b.rotation.y = ry;
    b.material = fac;
    const roof = snowCap("hallRoof", w + 1, d + 1, 0.6, scene, r.int(1, 99));
    roof.position.set(x, h, z);
    roof.rotation.y = ry;
    roof.material = roofMat;
    far3d.push(b, roof);
  }
  // chimneys, silos, cooling tower
  for (const [x, z, dia, h] of [
    [52, 128, 3.4, 48],
    [62, 131, 2.6, 40],
    [-74, 98, 2.8, 34],
  ] as const) {
    const c = MeshBuilder.CreateCylinder("chimney", { diameterTop: dia * 0.8, diameterBottom: dia, height: h, tessellation: 20 }, scene);
    c.position.set(x, h / 2, z);
    c.material = fac;
    far3d.push(c);
    const band1 = MeshBuilder.CreateCylinder("chimneyBand", { diameter: dia * 0.86, height: 2.2, tessellation: 20 }, scene);
    band1.position.set(x, h - 4, z);
    const bm = new PBRMaterial("chimBand", scene);
    bm.albedoColor = new Color3(0.55, 0.16, 0.1);
    bm.roughness = 0.7;
    band1.material = bm;
    far3d.push(band1);
  }
  for (let k = 0; k < 4; k++) {
    const s = MeshBuilder.CreateCylinder("silo", { diameter: 7, height: 20, tessellation: 24 }, scene);
    s.position.set(96 + k * 8.5, 10, -20 + k * 2);
    s.material = fac;
    const cap = MeshBuilder.CreateSphere("siloCap", { diameter: 7, slice: 0.5, segments: 12 }, scene);
    cap.position.set(96 + k * 8.5, 20, -20 + k * 2);
    cap.material = roofMat;
    far3d.push(s, cap);
  }
  // utility poles and a fence line beyond the wall add mid-ground depth
  const pole = new PBRMaterial("pole", scene);
  pole.albedoColor = new Color3(0.22, 0.2, 0.18);
  pole.roughness = 0.9;
  for (let k = 0; k < 14; k++) {
    const a = (k / 14) * Math.PI * 2;
    const p = MeshBuilder.CreateCylinder("pole", { diameter: 0.35, height: 11, tessellation: 8 }, scene);
    p.position.set(Math.cos(a) * 38, 5.5, Math.sin(a) * 42);
    p.material = pole;
    const arm = MeshBuilder.CreateBox("arm", { width: 2.6, height: 0.15, depth: 0.15 }, scene);
    arm.position.set(p.position.x, 10.3, p.position.z);
    arm.rotation.y = a;
    arm.material = pole;
    far3d.push(p, arm);
  }
  for (const m of far3d) {
    m.isPickable = false;
    m.freezeWorldMatrix();
  }
  return { envReady, reflectables: [dome, ...far3d.slice(0, 16)], dome };
}
