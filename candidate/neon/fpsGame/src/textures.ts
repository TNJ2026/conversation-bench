import { Scene } from '@babylonjs/core/scene';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture';
import { EquiRectangularCubeTexture } from '@babylonjs/core/Materials/Textures/equiRectangularCubeTexture';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Engine } from '@babylonjs/core/Engines/engine';

// Deterministic PRNG for reproducible procedural textures
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(x: number, y: number, seed = 1337): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function valueNoise(x: number, y: number, seed = 1337): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi, seed);
  const b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed);
  const d = hash2(xi + 1, yi + 1, seed);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

function fbm(x: number, y: number, octaves = 4, seed = 1337): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise(x * freq, y * freq, seed + i * 71) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.02;
  }
  return sum / norm;
}

// Convert a scalar heightfield [0..1] into a tangent-space RGB normal map RawTexture
function heightToNormalTexture(
  height: Float32Array,
  size: number,
  strength: number,
  scene: Scene,
  name: string
): RawTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const hL = height[y * size + xm];
      const hR = height[y * size + xp];
      const hU = height[ym * size + x];
      const hD = height[yp * size + x];
      const dx = (hL - hR) * strength;
      const dy = (hU - hD) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.hypot(dx, dy, dz);
      const idx = (y * size + x) * 4;
      data[idx] = Math.round((dx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  const tex = RawTexture.CreateRGBATexture(
    data,
    size,
    size,
    scene,
    true,
    false,
    Engine.TEXTURE_TRILINEAR_SAMPLINGMODE
  );
  tex.name = name;
  return tex;
}

// Build a Babylon Metallic-Roughness texture (G = roughness, B = metallic)
function createMRTexture(
  roughness: Float32Array,
  metallic: Float32Array,
  size: number,
  scene: Scene,
  name: string
): RawTexture {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const idx = i * 4;
    data[idx] = 255; // AO = 1
    data[idx + 1] = Math.max(8, Math.min(255, Math.round(roughness[i] * 255)));
    data[idx + 2] = Math.max(0, Math.min(255, Math.round(metallic[i] * 255)));
    data[idx + 3] = 255;
  }
  const tex = RawTexture.CreateRGBATexture(
    data,
    size,
    size,
    scene,
    true,
    false,
    Engine.TEXTURE_TRILINEAR_SAMPLINGMODE
  );
  tex.name = name;
  return tex;
}

export interface MaterialLibrary {
  ground: PBRMaterial;
  snow: PBRMaterial;
  containerTeal: PBRMaterial;
  containerRust: PBRMaterial;
  concrete: PBRMaterial;
  darkSteel: PBRMaterial;
  hazardYellow: PBRMaterial;
  gunMetal: PBRMaterial;
  gunPolymer: PBRMaterial;
  gloveFabric: PBRMaterial;
  robotArmor: PBRMaterial;
  robotDarkMetal: PBRMaterial;
  robotTread: PBRMaterial;
  iceSlush: PBRMaterial;
  envTexture: EquiRectangularCubeTexture;
}

// Procedural Winter Overcast Environment (Equirectangular -> CubeTexture for PBR IBL)
function createWinterEnvironment(scene: Scene): EquiRectangularCubeTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Overcast cool blue-grey sky to snow-bounce ground gradient
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, '#445970');
  grad.addColorStop(0.28, '#6e849a');
  grad.addColorStop(0.47, '#a7b8c9');
  grad.addColorStop(0.51, '#cfd9e3');
  grad.addColorStop(0.56, '#6e7c8a');
  grad.addColorStop(0.75, '#4c5763');
  grad.addColorStop(1.0, '#323a44');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Soft cloud bands in upper hemisphere
  const rand = mulberry32(909);
  for (let i = 0; i < 42; i++) {
    const cx = rand() * w;
    const cy = rand() * h * 0.45;
    const rx = 28 + rand() * 75;
    const ry = 8 + rand() * 20;
    const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, rx);
    const bright = rand() > 0.45 ? 'rgba(220,232,244,0.22)' : 'rgba(65,82,102,0.2)';
    g.addColorStop(0, bright);
    g.addColorStop(1, 'rgba(140,160,180,0)');
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Diffused low winter sun highlight (for subtle specular glints on wet ground & metal)
  const sunX = w * 0.28;
  const sunY = h * 0.34;
  const sunG = ctx.createRadialGradient(sunX, sunY, 3, sunX, sunY, 72);
  sunG.addColorStop(0, 'rgba(255,248,235,0.95)');
  sunG.addColorStop(0.28, 'rgba(226,236,248,0.45)');
  sunG.addColorStop(1, 'rgba(180,200,220,0)');
  ctx.fillStyle = sunG;
  ctx.fillRect(sunX - 75, sunY - 75, 150, 150);

  const dataUrl = canvas.toDataURL('image/png');
  return new EquiRectangularCubeTexture(dataUrl, scene, 256, false, true);
}

// 1. Yard Ground PBR: snow, wheel ruts, slush, wet concrete, seams, drainage grates
function createYardGroundMaterial(scene: Scene): PBRMaterial {
  const size = 512;
  const albedo = new DynamicTexture('groundAlbedo', { width: size, height: size }, scene, true);
  const ctx = albedo.getContext();
  const img = ctx.getImageData(0, 0, size, size);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const metal = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size; // maps along Z (-17.5..+17.5)
    for (let x = 0; x < size; x++) {
      const u = x / size; // maps along X (-12.5..+12.5)
      const n1 = fbm(u * 10, v * 14, 4, 101);
      const n2 = fbm(u * 28, v * 36, 3, 303);
      const nFine = hash2(x, y, 505);

      // Central wet concrete lane & side access tracks
      const distCenter = Math.abs(u - 0.5);
      // Wheel ruts running along the yard
      const rut1 = Math.exp(-Math.pow((u - 0.43) * 32, 2));
      const rut2 = Math.exp(-Math.pow((u - 0.57) * 32, 2));
      const sideTrackL = Math.exp(-Math.pow((u - 0.2) * 16, 2));
      const sideTrackR = Math.exp(-Math.pow((u - 0.8) * 16, 2));
      const roadMask = Math.max(
        Math.max(0, 1 - distCenter * 3.8),
        (sideTrackL + sideTrackR) * 0.55
      );

      // Snow coverage mask: higher on edges and patches, lower on central lane & wheel ruts
      let snowAmt = (1 - roadMask * 0.92) + (n1 - 0.48) * 0.65 - (rut1 + rut2) * 0.45;
      snowAmt = Math.max(0, Math.min(1, snowAmt));

      // Concrete slab expansion joints every 64px
      const jointX = (x % 64) < 2 ? 1 : 0;
      const jointY = (y % 64) < 2 ? 1 : 0;
      const isJoint = (jointX || jointY) && snowAmt < 0.48;

      // Drainage grates along central lane edges
      const isGrateZone =
        (Math.abs(u - 0.36) < 0.018 || Math.abs(u - 0.64) < 0.018) &&
        ((y % 128) > 40 && (y % 128) < 62);
      const isGrateBar = isGrateZone && ((y % 4) < 2);

      // Base wet dark concrete color
      let r = 42 + n2 * 26 + nFine * 8;
      let g = 47 + n2 * 28 + nFine * 8;
      let b = 55 + n2 * 30 + nFine * 9;
      let hVal = 0.25 + n2 * 0.14 + nFine * 0.04;
      let rgh = 0.24 + n2 * 0.18; // wet sheen
      let met = 0.04;

      if (isJoint) {
        r *= 0.58; g *= 0.58; b *= 0.6;
        hVal -= 0.14;
        rgh = 0.16;
      }

      if (isGrateZone) {
        if (isGrateBar) {
          r = 68; g = 74; b = 82;
          hVal = 0.32;
          rgh = 0.42;
          met = 0.78;
        } else {
          r = 16; g = 19; b = 24;
          hVal = 0.05;
          rgh = 0.12;
          met = 0.2;
        }
      } else if (snowAmt > 0.28) {
        // Smooth slush -> compacted snow transition
        const t = Math.min(1, (snowAmt - 0.28) / 0.34);
        const slush = t < 0.45 ? t / 0.45 : 1;
        const snowR = 196 + n2 * 30 + nFine * 10;
        const snowG = 207 + n2 * 28 + nFine * 10;
        const snowB = 221 + n2 * 24 + nFine * 8;
        // Slush tint (grey-brown wet snow)
        const slR = 112 + n2 * 24;
        const slG = 120 + n2 * 24;
        const slB = 132 + n2 * 24;

        const targetR = slR * (1 - t) + snowR * t;
        const targetG = slG * (1 - t) + snowG * t;
        const targetB = slB * (1 - t) + snowB * t;

        r = r * (1 - slush) + targetR * slush;
        g = g * (1 - slush) + targetG * slush;
        b = b * (1 - slush) + targetB * slush;

        hVal = hVal * (1 - slush) + (0.48 + t * 0.38 + n2 * 0.12) * slush;
        rgh = rgh * (1 - slush) + (0.42 + t * 0.48) * slush;
        met = 0.0;
      }

      // Deepen wheel ruts slightly
      if (rut1 + rut2 > 0.25) {
        hVal -= (rut1 + rut2) * 0.12;
        rgh = Math.max(0.14, rgh - 0.12);
      }

      const idx = y * size + x;
      height[idx] = hVal;
      rough[idx] = rgh;
      metal[idx] = met;
      const p = idx * 4;
      img.data[p] = Math.min(255, Math.max(0, Math.round(r)));
      img.data[p + 1] = Math.min(255, Math.max(0, Math.round(g)));
      img.data[p + 2] = Math.min(255, Math.max(0, Math.round(b)));
      img.data[p + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  albedo.update();

  const mat = new PBRMaterial('groundMat', scene);
  mat.albedoTexture = albedo;
  mat.bumpTexture = heightToNormalTexture(height, size, 3.2, scene, 'groundNormal');
  mat.metallicTexture = createMRTexture(rough, metal, size, scene, 'groundMR');
  mat.useRoughnessFromMetallicTextureAlpha = false;
  mat.useRoughnessFromMetallicTextureGreen = true;
  mat.useMetallnessFromMetallicTextureBlue = true;
  mat.metallic = 1;
  mat.roughness = 1;
  mat.environmentIntensity = 0.9;
  return mat;
}

// 2. Corrugated Painted Steel Container PBR (with ribs, chipped edges, rust, frost, markings)
function createContainerMaterial(
  scene: Scene,
  name: string,
  baseRGB: [number, number, number],
  codeText: string,
  seed: number
): PBRMaterial {
  const size = 512;
  const albedo = new DynamicTexture(name + 'Albedo', { width: size, height: size }, scene, true);
  const ctx = albedo.getContext();
  const img = ctx.getImageData(0, 0, size, size);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const metal = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Vertical trapezoidal corrugation ribs (16 ribs across width)
      const phase = (u * 16) % 1;
      const rib = phase < 0.2 ? phase / 0.2 : phase < 0.55 ? 1 : phase < 0.75 ? 1 - (phase - 0.55) / 0.2 : 0;
      const isBorder = u < 0.045 || u > 0.955 || v < 0.06 || v > 0.94;
      const ribH = isBorder ? 0.92 : 0.25 + rib * 0.65;

      const wearN = fbm(u * 14, v * 14, 4, seed);
      const streakN = fbm(u * 26, v * 5, 3, seed + 19);
      const fine = hash2(x, y, seed + 77);

      // Edge chipping concentrated on rib peaks, top/bottom frame, and corners
      const edgeWear = (isBorder ? 0.34 : 0) + (rib > 0.85 ? 0.14 : 0) + (v > 0.8 ? (v - 0.8) * 1.4 : 0);
      const isChipped = wearN + edgeWear > 0.88;
      const isRust = !isChipped && streakN + (v > 0.72 ? 0.22 : 0) > 0.82;
      // Frost on upper face edge & grooves (note: DynamicTexture flips Y on upload, so top of box = v near 1!)
      const frostAmt = Math.max(0, Math.min(1, (v - 0.86) * 7.5 + (wearN - 0.52) * 0.9));

      let r = baseRGB[0] * (0.86 + rib * 0.18) + (fine - 0.5) * 10;
      let g = baseRGB[1] * (0.86 + rib * 0.18) + (fine - 0.5) * 10;
      let b = baseRGB[2] * (0.86 + rib * 0.18) + (fine - 0.5) * 10;
      let rgh = 0.52 + (wearN - 0.5) * 0.16;
      let met = 0.28;

      if (isRust) {
        r = 104 + fine * 18;
        g = 54 + fine * 12;
        b = 34 + fine * 10;
        rgh = 0.84;
        met = 0.18;
      } else if (isChipped) {
        // Exposed worn dark steel
        r = 74 + fine * 20;
        g = 80 + fine * 20;
        b = 88 + fine * 22;
        rgh = 0.32;
        met = 0.86;
      }

      if (frostAmt > 0.15) {
        const f = Math.min(0.85, frostAmt);
        r = r * (1 - f) + 218 * f;
        g = g * (1 - f) + 228 * f;
        b = b * (1 - f) + 238 * f;
        rgh = rgh * (1 - f) + 0.88 * f;
        met *= 1 - f;
      }

      const idx = y * size + x;
      height[idx] = ribH + (isChipped ? -0.05 : 0) + fine * 0.02;
      rough[idx] = rgh;
      metal[idx] = met;
      const p = idx * 4;
      img.data[p] = Math.min(255, Math.max(0, Math.round(r)));
      img.data[p + 1] = Math.min(255, Math.max(0, Math.round(g)));
      img.data[p + 2] = Math.min(255, Math.max(0, Math.round(b)));
      img.data[p + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);

  // Flip Y for canvas text & hazard strip so they read right-side-up on Babylon box UVs
  ctx.save();
  ctx.translate(0, size);
  ctx.scale(1, -1);

  // Add stenciled container ID & yellow safety placard
  ctx.fillStyle = 'rgba(235, 240, 244, 0.82)';
  ctx.font = 'bold 28px monospace';
  ctx.fillText(codeText, 44, 92);
  ctx.font = '14px monospace';
  ctx.fillText('MAX GROSS 30,480 KG · SECTOR-09', 44, 114);

  // Yellow-black hazard strip near bottom right
  ctx.fillStyle = '#eab308';
  ctx.fillRect(352, 396, 118, 34);
  ctx.fillStyle = '#18181b';
  for (let i = 0; i < 6; i++) {
    ctx.beginPath();
    ctx.moveTo(356 + i * 20, 430);
    ctx.lineTo(366 + i * 20, 430);
    ctx.lineTo(376 + i * 20, 396);
    ctx.lineTo(366 + i * 20, 396);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  albedo.update();

  const mat = new PBRMaterial(name, scene);
  mat.albedoTexture = albedo;
  mat.bumpTexture = heightToNormalTexture(height, size, 4.5, scene, name + 'Normal');
  mat.metallicTexture = createMRTexture(rough, metal, size, scene, name + 'MR');
  mat.useRoughnessFromMetallicTextureAlpha = false;
  mat.useRoughnessFromMetallicTextureGreen = true;
  mat.useMetallnessFromMetallicTextureBlue = true;
  mat.metallic = 1;
  mat.roughness = 1;
  mat.environmentIntensity = 0.85;
  return mat;
}

// 3. Weathered Industrial Concrete PBR
function createConcreteMaterial(scene: Scene): PBRMaterial {
  const size = 256;
  const albedo = new DynamicTexture('concreteAlbedo', { width: size, height: size }, scene, true);
  const ctx = albedo.getContext();
  const img = ctx.getImageData(0, 0, size, size);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const metal = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const n1 = fbm(u * 8, v * 8, 4, 211);
      const n2 = fbm(u * 24, v * 24, 3, 419);
      const grain = hash2(x, y, 709);

      const seam = (x % 128 < 2) || (y % 128 < 2);
      const dampBase = v > 0.78 ? (v - 0.78) * 2.2 : 0;
      const frostTop = v < 0.12 ? (0.12 - v) * 5.0 * n1 : 0;

      let base = 112 + (n1 - 0.5) * 34 + (n2 - 0.5) * 18 + (grain - 0.5) * 12;
      base *= 1 - dampBase * 0.35;
      if (seam) base *= 0.7;

      let r = base * 0.96;
      let g = base * 0.99;
      let b = base * 1.03;
      let rgh = 0.82 - dampBase * 0.36 + (n2 - 0.5) * 0.12;

      if (frostTop > 0.12) {
        const f = Math.min(0.75, frostTop);
        r = r * (1 - f) + 216 * f;
        g = g * (1 - f) + 226 * f;
        b = b * (1 - f) + 236 * f;
        rgh = 0.9;
      }

      const idx = y * size + x;
      height[idx] = 0.5 + (n2 - 0.5) * 0.35 + (grain - 0.5) * 0.15 - (seam ? 0.25 : 0);
      rough[idx] = Math.max(0.25, Math.min(0.96, rgh));
      metal[idx] = 0.02;
      const p = idx * 4;
      img.data[p] = Math.min(255, Math.max(0, Math.round(r)));
      img.data[p + 1] = Math.min(255, Math.max(0, Math.round(g)));
      img.data[p + 2] = Math.min(255, Math.max(0, Math.round(b)));
      img.data[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  albedo.update();

  const mat = new PBRMaterial('concreteMat', scene);
  mat.albedoTexture = albedo;
  mat.bumpTexture = heightToNormalTexture(height, size, 3.0, scene, 'concreteNormal');
  mat.metallicTexture = createMRTexture(rough, metal, size, scene, 'concreteMR');
  mat.useRoughnessFromMetallicTextureAlpha = false;
  mat.useRoughnessFromMetallicTextureGreen = true;
  mat.useMetallnessFromMetallicTextureBlue = true;
  mat.metallic = 1;
  mat.roughness = 1;
  mat.environmentIntensity = 0.7;
  return mat;
}

// 4. Worn Metal PBR (used for gunmetal, steel beams, robot joints)
function createWornMetalMaterial(
  scene: Scene,
  name: string,
  baseRGB: [number, number, number],
  baseRoughness: number,
  baseMetallic: number,
  seed: number
): PBRMaterial {
  const size = 256;
  const albedo = new DynamicTexture(name + 'Albedo', { width: size, height: size }, scene, true);
  const ctx = albedo.getContext();
  const img = ctx.getImageData(0, 0, size, size);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const metal = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const brush = fbm(u * 40, v * 5, 3, seed);
      const wear = fbm(u * 10, v * 10, 3, seed + 53);
      const fine = hash2(x, y, seed + 17);
      const scratch = brush > 0.72 ? 1 : 0;

      const bright = 0.88 + wear * 0.24 + scratch * 0.14;
      const idx = y * size + x;
      height[idx] = 0.5 + brush * 0.2 + fine * 0.08;
      rough[idx] = Math.max(0.16, Math.min(0.92, baseRoughness + (wear - 0.5) * 0.22 - scratch * 0.15));
      metal[idx] = Math.min(1, baseMetallic + scratch * 0.15);

      const p = idx * 4;
      img.data[p] = Math.min(255, Math.round(baseRGB[0] * bright));
      img.data[p + 1] = Math.min(255, Math.round(baseRGB[1] * bright));
      img.data[p + 2] = Math.min(255, Math.round(baseRGB[2] * bright));
      img.data[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  albedo.update();

  const mat = new PBRMaterial(name, scene);
  mat.albedoTexture = albedo;
  mat.bumpTexture = heightToNormalTexture(height, size, 2.2, scene, name + 'Normal');
  mat.metallicTexture = createMRTexture(rough, metal, size, scene, name + 'MR');
  mat.useRoughnessFromMetallicTextureAlpha = false;
  mat.useRoughnessFromMetallicTextureGreen = true;
  mat.useMetallnessFromMetallicTextureBlue = true;
  mat.metallic = 1;
  mat.roughness = 1;
  mat.environmentIntensity = 1.05;
  return mat;
}

// 5. Winter Glove Fabric PBR
function createFabricMaterial(scene: Scene): PBRMaterial {
  const size = 128;
  const albedo = new DynamicTexture('gloveAlbedo', { width: size, height: size }, scene, true);
  const ctx = albedo.getContext();
  const img = ctx.getImageData(0, 0, size, size);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const metal = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const weave = ((x % 4 < 2) !== (y % 4 < 2)) ? 1 : 0;
      const n = fbm((x / size) * 8, (y / size) * 8, 3, 881);
      const base = 44 + weave * 11 + n * 16;
      const idx = y * size + x;
      height[idx] = 0.4 + weave * 0.3 + n * 0.15;
      rough[idx] = 0.86 + (1 - weave) * 0.08;
      metal[idx] = 0.02;
      const p = idx * 4;
      img.data[p] = Math.round(base * 0.92);
      img.data[p + 1] = Math.round(base * 1.0);
      img.data[p + 2] = Math.round(base * 1.08);
      img.data[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  albedo.update();

  const mat = new PBRMaterial('gloveFabricMat', scene);
  mat.albedoTexture = albedo;
  mat.bumpTexture = heightToNormalTexture(height, size, 2.4, scene, 'gloveNormal');
  mat.metallicTexture = createMRTexture(rough, metal, size, scene, 'gloveMR');
  mat.useRoughnessFromMetallicTextureAlpha = false;
  mat.useRoughnessFromMetallicTextureGreen = true;
  mat.useMetallnessFromMetallicTextureBlue = true;
  mat.metallic = 1;
  mat.roughness = 1;
  mat.environmentIntensity = 0.65;
  return mat;
}

export function createMaterialLibrary(scene: Scene): MaterialLibrary {
  const envTexture = createWinterEnvironment(scene);
  scene.environmentTexture = envTexture;
  scene.environmentIntensity = 0.95;

  const ground = createYardGroundMaterial(scene);

  const snow = new PBRMaterial('snowMat', scene);
  snow.albedoColor = new Color3(0.84, 0.88, 0.93);
  snow.metallic = 0.0;
  snow.roughness = 0.86;
  snow.environmentIntensity = 0.8;

  const containerTeal = createContainerMaterial(scene, 'containerTeal', [42, 98, 108], 'RLY-094', 107);
  const containerRust = createContainerMaterial(scene, 'containerRust', [156, 74, 44], 'K09-218', 223);
  const concrete = createConcreteMaterial(scene);
  const darkSteel = createWornMetalMaterial(scene, 'darkSteel', [58, 66, 76], 0.44, 0.78, 311);

  const hazardYellow = new PBRMaterial('hazardYellowMat', scene);
  hazardYellow.albedoColor = new Color3(0.88, 0.68, 0.14);
  hazardYellow.metallic = 0.18;
  hazardYellow.roughness = 0.48;

  const gunMetal = createWornMetalMaterial(scene, 'gunMetal', [56, 62, 70], 0.34, 0.86, 401);
  const gunPolymer = createWornMetalMaterial(scene, 'gunPolymer', [34, 38, 44], 0.66, 0.14, 457);
  const gloveFabric = createFabricMaterial(scene);

  const robotArmor = createWornMetalMaterial(scene, 'robotArmor', [142, 152, 162], 0.42, 0.62, 521);
  const robotDarkMetal = createWornMetalMaterial(scene, 'robotDarkMetal', [44, 48, 56], 0.36, 0.84, 577);
  const robotTread = createWornMetalMaterial(scene, 'robotTread', [28, 30, 34], 0.82, 0.25, 613);

  // Feathered organic slush/broken-ice edge texture so puddle borders break up naturally
  const slushTex = new DynamicTexture('slushEdgeTex', { width: 128, height: 128 }, scene, true);
  const slCtx = slushTex.getContext();
  const slImg = slCtx.getImageData(0, 0, 128, 128);
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 128; x++) {
      const dx = (x / 128 - 0.5) * 2;
      const dy = (y / 128 - 0.5) * 2;
      const rDist = Math.hypot(dx, dy);
      const n = fbm((x / 128) * 6, (y / 128) * 6, 3, 991);
      const alpha = Math.max(0, Math.min(1, (1.0 - rDist + (n - 0.45) * 0.75) * 1.4));
      const p = (y * 128 + x) * 4;
      slImg.data[p] = Math.round(188 + n * 42);
      slImg.data[p + 1] = Math.round(198 + n * 40);
      slImg.data[p + 2] = Math.round(212 + n * 36);
      slImg.data[p + 3] = Math.round(alpha * 225);
    }
  }
  slCtx.putImageData(slImg, 0, 0);
  slushTex.hasAlpha = true;
  slushTex.update();

  const iceSlush = new PBRMaterial('iceSlushMat', scene);
  iceSlush.albedoTexture = slushTex;
  iceSlush.useAlphaFromAlbedoTexture = true;
  iceSlush.metallic = 0.04;
  iceSlush.roughness = 0.42;
  iceSlush.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;

  return {
    ground,
    snow,
    containerTeal,
    containerRust,
    concrete,
    darkSteel,
    hazardYellow,
    gunMetal,
    gunPolymer,
    gloveFabric,
    robotArmor,
    robotDarkMetal,
    robotTread,
    iceSlush,
    envTexture
  };
}
