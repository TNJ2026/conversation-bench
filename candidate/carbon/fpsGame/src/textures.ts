import {
  Color3,
  Constants,
  PBRMaterial,
  RawCubeTexture,
  RawTexture,
  Scene,
  Texture
} from '@babylonjs/core';

// Deterministic fast 2D hash & FBM value noise for procedural PBR materials
function hash2(ix: number, iy: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothNoise(x: number, y: number, periodX: number, periodY: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);

  const x0 = ((xi % periodX) + periodX) % periodX;
  const x1 = (x0 + 1) % periodX;
  const y0 = ((yi % periodY) + periodY) % periodY;
  const y1 = (y0 + 1) % periodY;

  const a = hash2(x0, y0, seed);
  const b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed);
  const d = hash2(x1, y1, seed);

  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbmTileable(u: number, v: number, baseFreq: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = baseFreq;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * smoothNoise(u * freq, v * freq, freq, freq, seed + o * 31);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function createNormalFromHeight(height: Float32Array, size: number, strength: number, scene: Scene, name: string): RawTexture {
  const data = new Uint8Array(size * size * 4);
  const mask = size - 1;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const hL = height[y * size + ((x - 1) & mask)];
      const hR = height[y * size + ((x + 1) & mask)];
      const hU = height[((y - 1) & mask) * size + x];
      const hD = height[((y + 1) & mask) * size + x];

      const dx = (hL - hR) * strength;
      const dy = (hU - hD) * strength;
      const dz = 1.0;
      const invLen = 1.0 / Math.hypot(dx, dy, dz);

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
    Texture.TRILINEAR_SAMPLINGMODE
  );
  tex.name = name;
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  return tex;
}

export interface MaterialLibrary {
  hdrEnv: RawCubeTexture;
  groundMat: PBRMaterial;
  puddleMaskTex: RawTexture;
  containerTeal: PBRMaterial;
  containerOrange: PBRMaterial;
  concreteWall: PBRMaterial;
  concretePillar: PBRMaterial;
  hazardSteel: PBRMaterial;
  rustedSteel: PBRMaterial;
  galvanizedPipe: PBRMaterial;
  snowCapMat: PBRMaterial;
  gunMetal: PBRMaterial;
  gunPolymer: PBRMaterial;
  gloveFabric: PBRMaterial;
  botArmor: PBRMaterial;
  botTrack: PBRMaterial;
  botBearing: PBRMaterial;
  iceSlushMat: PBRMaterial;
}

/**
 * Generates floating-point HDR winter overcast + diffused cold sun cubemap for realistic PBR IBL
 */
export function createWinterHDREnvironment(scene: Scene): RawCubeTexture {
  const size = 64;
  // Babylon RawCubeTexture expects an array of 6 Float32Arrays: +X, -X, +Y, -Y, +Z, -Z
  const faceBuffers: Float32Array[] = [];

  const sunDir = [-0.42, 0.58, -0.69];
  const sunLen = Math.hypot(sunDir[0], sunDir[1], sunDir[2]);
  sunDir[0] /= sunLen; sunDir[1] /= sunLen; sunDir[2] /= sunLen;

  function faceRay(face: number, u: number, v: number): [number, number, number] {
    switch (face) {
      case 0: return [1, -v, -u];   // +X
      case 1: return [-1, -v, u];   // -X
      case 2: return [u, 1, v];     // +Y
      case 3: return [u, -1, -v];   // -Y
      case 4: return [u, -v, 1];    // +Z
      default: return [-u, -v, -1]; // -Z
    }
  }

  for (let f = 0; f < 6; f++) {
    const faceBuf = new Float32Array(size * size * 3);
    let offset = 0;
    for (let y = 0; y < size; y++) {
      const v = ((y + 0.5) / size) * 2 - 1;
      for (let x = 0; x < size; x++) {
        const u = ((x + 0.5) / size) * 2 - 1;
        const [rx, ry, rz] = faceRay(f, u, v);
        const inv = 1 / Math.hypot(rx, ry, rz);
        const dx = rx * inv;
        const dy = ry * inv;
        const dz = rz * inv;

        let r: number, g: number, b: number;
        if (dy >= 0) {
          const zenithMix = Math.pow(dy, 0.55);
          r = 0.72 * (1 - zenithMix) + 0.44 * zenithMix;
          g = 0.78 * (1 - zenithMix) + 0.54 * zenithMix;
          b = 0.86 * (1 - zenithMix) + 0.68 * zenithMix;

          const sunDot = Math.max(0, dx * sunDir[0] + dy * sunDir[1] + dz * sunDir[2]);
          const cloudGlow = Math.pow(sunDot, 5.0) * 1.35 + Math.pow(sunDot, 22.0) * 1.8;
          r += cloudGlow * 1.04;
          g += cloudGlow * 1.01;
          b += cloudGlow * 0.96;
        } else {
          const downMix = clamp01(-dy * 2.2);
          r = 0.62 * (1 - downMix) + 0.30 * downMix;
          g = 0.68 * (1 - downMix) + 0.34 * downMix;
          b = 0.75 * (1 - downMix) + 0.40 * downMix;
        }

        faceBuf[offset++] = r;
        faceBuf[offset++] = g;
        faceBuf[offset++] = b;
      }
    }
    faceBuffers.push(faceBuf);
  }

  const hdr = new RawCubeTexture(
    scene,
    faceBuffers,
    size,
    Constants.TEXTUREFORMAT_RGB,
    Constants.TEXTURETYPE_FLOAT,
    true
  );
  scene.environmentTexture = hdr;
  scene.environmentIntensity = 0.95;
  return hdr;
}

export function buildMaterialLibrary(scene: Scene): MaterialLibrary {
  const hdrEnv = createWinterHDREnvironment(scene);

  // ==================== 1. WORLD-MAPPED SNOWY INDUSTRIAL YARD GROUND (512x512) ====================
  // Includes compacted snow, vehicle tire ruts, slush, exposed wet dark concrete, slab joints & drain grates
  const gSize = 512;
  const gAlbedo = new Uint8Array(gSize * gSize * 4);
  const gOrm = new Uint8Array(gSize * gSize * 4); // R=AO, G=Roughness, B=Metallic
  const gHeight = new Float32Array(gSize * gSize);
  const puddleMask = new Uint8Array(gSize * gSize * 4);

  for (let y = 0; y < gSize; y++) {
    const v = y / gSize; // maps Z from -17.5..+17.5
    const wz = (v - 0.5) * 35.0;
    for (let x = 0; x < gSize; x++) {
      const u = x / gSize; // maps X from -12.5..+12.5
      const wx = (u - 0.5) * 25.0;

      const idx4 = (y * gSize + x) * 4;
      const nMacro = fbmTileable(u, v, 6, 4, 101);
      const nMicro = fbmTileable(u, v, 32, 3, 211);

      // Concrete slab expansion joints every 5m
      const jx = Math.abs(((wx + 25) % 5.0) - 2.5);
      const jz = Math.abs(((wz + 35) % 5.0) - 2.5);
      const isJoint = jx > 2.455 || jz > 2.455;

      // Recessed steel drainage grates along X = -4.2 and X = +4.2 near central yard
      const onGrateStrip =
        (Math.abs(wx - 4.2) < 0.28 || Math.abs(wx + 4.2) < 0.28) &&
        Math.abs(wz) < 11.5;
      const grateSlot = onGrateStrip && (Math.floor((wz + 20) * 14) % 2 === 0) && Math.abs(Math.abs(wx) - 4.2) < 0.20;

      // Twin heavy vehicle tire ruts curving gently through central yard (wx ~ +-1.45 and +-2.65)
      const curveShift = Math.sin(wz * 0.14) * 0.75;
      const rutDist1 = Math.min(Math.abs(wx - (-1.6 + curveShift)), Math.abs(wx - (0.6 + curveShift)));
      const rutDist2 = Math.min(Math.abs(wx - (1.9 + curveShift * 0.5)), Math.abs(wx - (3.7 + curveShift * 0.5)));
      const rutFactor = clamp01(1.0 - Math.min(rutDist1, rutDist2) / 0.58);
      const rutGroove = rutFactor * (0.65 + 0.35 * Math.sin((wx + curveShift) * 28.0));

      // Puddle basins in central yard: Puddle A at (1.1, -1.6), Puddle B at (-1.7, 4.3)
      const dPuddleA = Math.hypot((wx - 1.1) / 3.1, (wz - (-1.6)) / 4.2);
      const dPuddleB = Math.hypot((wx - (-1.7)) / 2.7, (wz - 4.3) / 3.6);
      const puddleField = Math.min(dPuddleA, dPuddleB) + (nMacro - 0.5) * 0.38 + (nMicro - 0.5) * 0.16;
      const inPuddle = puddleField < 0.82;
      const slushFringe = puddleField >= 0.72 && puddleField < 1.06;

      // Snow coverage: thick near perimeter & shelter, worn down in central lanes & ruts, dry under roofs!
      const underWestShed = wx > -11.9 && wx < -7.1 && wz > -4.1 && wz < 4.6;
      const underEastGantry = wx > 6.7 && wx < 11.5 && wz > -3.3 && wz < 4.9;
      const edgeSnowBoost = clamp01((Math.abs(wx) - 4.5) / 6.5) * 0.52 + clamp01((Math.abs(wz) - 8.5) / 7.5) * 0.42;

      let snowWeight = clamp01(nMacro * 1.18 + edgeSnowBoost - rutFactor * 0.82 - (inPuddle ? 1.2 : 0) - 0.36);
      if (underWestShed || underEastGantry) {
        snowWeight *= 0.12; // Dry concrete under roofs with slight tracked-in frost at edges
      }

      let r = 46 + nMicro * 18;
      let g = 50 + nMicro * 19;
      let b = 56 + nMicro * 21;
      let rough = 0.52 + nMicro * 0.18;
      let metal = 0.04;
      let ao = 0.92;
      let h = 0.35 + nMicro * 0.14;

      // Slushy wet dark concrete transition
      if (rutFactor > 0.15 || slushFringe) {
        const sl = Math.max(rutFactor * 0.75, slushFringe ? 0.8 : 0);
        r = r * (1 - sl) + (68 + nMicro * 25) * sl;
        g = g * (1 - sl) + (75 + nMicro * 26) * sl;
        b = b * (1 - sl) + (84 + nMicro * 28) * sl;
        rough = 0.26 + nMicro * 0.14;
        h -= rutGroove * 0.18;
      }

      if (inPuddle) {
        r = 26 + nMicro * 8;
        g = 31 + nMicro * 9;
        b = 37 + nMicro * 11;
        rough = 0.08 + nMicro * 0.05;
        h = 0.14;
      }

      if (isJoint && snowWeight < 0.55) {
        r *= 0.55; g *= 0.55; b *= 0.58;
        ao = 0.48;
        rough = 0.78;
        h -= 0.16;
      }

      if (onGrateStrip && snowWeight < 0.65) {
        if (grateSlot) {
          r = 12; g = 14; b = 18;
          ao = 0.22;
          rough = 0.85;
          h = 0.02;
        } else {
          r = 88; g = 95; b = 104;
          metal = 0.82;
          rough = 0.38;
          h = 0.38;
        }
      }

      // Blend compacted snow layer cleanly over concrete/ruts
      if (snowWeight > 0.02) {
        const sr = 208 + nMicro * 24;
        const sg = 216 + nMicro * 23;
        const sb = 228 + nMicro * 20;
        r = r * (1 - snowWeight) + sr * snowWeight;
        g = g * (1 - snowWeight) + sg * snowWeight;
        b = b * (1 - snowWeight) + sb * snowWeight;
        rough = rough * (1 - snowWeight) + (0.84 + nMicro * 0.10) * snowWeight;
        metal *= 1 - snowWeight;
        h += snowWeight * (0.28 + nMacro * 0.14);
      }

      gAlbedo[idx4] = Math.round(r);
      gAlbedo[idx4 + 1] = Math.round(g);
      gAlbedo[idx4 + 2] = Math.round(b);
      gAlbedo[idx4 + 3] = 255;

      gOrm[idx4] = Math.round(ao * 255);
      gOrm[idx4 + 1] = Math.round(clamp01(rough) * 255);
      gOrm[idx4 + 2] = Math.round(clamp01(metal) * 255);
      gOrm[idx4 + 3] = 255;

      gHeight[y * gSize + x] = h;

      // Puddle reflection alpha mask with broken ice & slush breakup around edge!
      const iceShard = fbmTileable(u, v, 48, 2, 777) > 0.58;
      let pAlpha = clamp01((0.84 - puddleField) * 3.8);
      if (puddleField > 0.58 && iceShard) {
        pAlpha *= 0.15; // Crushed ice breakup along reflection perimeter
      }
      puddleMask[idx4] = 195;
      puddleMask[idx4 + 1] = 212;
      puddleMask[idx4 + 2] = 228;
      puddleMask[idx4 + 3] = Math.round(pAlpha * 215);
    }
  }

  const groundAlbedoTex = RawTexture.CreateRGBATexture(gAlbedo, gSize, gSize, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
  const groundOrmTex = RawTexture.CreateRGBATexture(gOrm, gSize, gSize, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
  const groundNormalTex = createNormalFromHeight(gHeight, gSize, 3.2, scene, 'groundNormal');
  const puddleMaskTex = RawTexture.CreateRGBATexture(puddleMask, gSize, gSize, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);

  const groundMat = new PBRMaterial('groundMat', scene);
  groundMat.albedoTexture = groundAlbedoTex;
  groundMat.bumpTexture = groundNormalTex;
  groundMat.metallicTexture = groundOrmTex;
  groundMat.useAmbientOcclusionFromMetallicTextureRed = true;
  groundMat.useRoughnessFromMetallicTextureGreen = true;
  groundMat.useMetallnessFromMetallicTextureBlue = true;
  groundMat.metallic = 1.0;
  groundMat.roughness = 1.0;

  // ==================== 2. CORRUGATED WEATHERED SHIPPING CONTAINER PBR ====================
  function makeContainerMaterial(name: string, baseRGB: [number, number, number], seed: number): PBRMaterial {
    const sz = 256;
    const alb = new Uint8Array(sz * sz * 4);
    const orm = new Uint8Array(sz * sz * 4);
    const hgt = new Float32Array(sz * sz);

    for (let y = 0; y < sz; y++) {
      const v = y / sz;
      for (let x = 0; x < sz; x++) {
        const u = x / sz;
        const idx = (y * sz + x) * 4;

        // Trapezoidal ISO corrugation ribs (18 ribs across width)
        const wave = Math.sin(u * Math.PI * 36);
        const rib = Math.max(-1, Math.min(1, wave * 2.2)); // crisp trapezoidal profile
        const nWear = fbmTileable(u, v, 8, 4, seed);
        const nScratch = fbmTileable(u, v, 32, 3, seed + 55);

        // Chipped paint concentrated at top/bottom frame edges, panel seams, and raised rib crests!
        const borderDist = Math.min(u, 1 - u, v, 1 - v);
        const isSeam = Math.abs(u - 0.5) < 0.008;
        const ribCrest = Math.abs(rib) > 0.82 ? 0.25 : 0;
        const edgeWear = clamp01((0.065 - borderDist) * 14.0 + ribCrest + (nWear - 0.52) * 1.15 + (nScratch > 0.68 ? 0.35 : 0));

        // Frost settling in upper crevices & top lip
        const frost = clamp01((v > 0.84 ? (v - 0.84) * 5.2 : 0) + (rib < -0.7 && nWear > 0.56 ? 0.35 : 0));

        let r = baseRGB[0] * (0.86 + 0.24 * nWear);
        let g = baseRGB[1] * (0.86 + 0.24 * nWear);
        let b = baseRGB[2] * (0.86 + 0.24 * nWear);
        let rough = 0.56 + nScratch * 0.18;
        let metal = 0.18;
        let ao = rib < -0.5 ? 0.68 : 0.96;

        // Exposed bare worn steel & rust under chipped paint
        if (edgeWear > 0.42) {
          const w = clamp01((edgeWear - 0.42) * 2.2);
          r = r * (1 - w) + 126 * w;
          g = g * (1 - w) + 132 * w;
          b = b * (1 - w) + 138 * w;
          metal = metal * (1 - w) + 0.86 * w;
          rough = rough * (1 - w) + 0.31 * w;
        }

        if (isSeam) {
          r *= 0.48; g *= 0.48; b *= 0.50;
          ao = 0.38;
        }

        // Frost overlay
        if (frost > 0.05) {
          const fw = clamp01(frost * 0.78);
          r = r * (1 - fw) + 216 * fw;
          g = g * (1 - fw) + 225 * fw;
          b = b * (1 - fw) + 236 * fw;
          rough = rough * (1 - fw) + 0.88 * fw;
          metal *= 1 - fw;
        }

        alb[idx] = Math.round(r);
        alb[idx + 1] = Math.round(g);
        alb[idx + 2] = Math.round(b);
        alb[idx + 3] = 255;

        orm[idx] = Math.round(ao * 255);
        orm[idx + 1] = Math.round(clamp01(rough) * 255);
        orm[idx + 2] = Math.round(clamp01(metal) * 255);
        orm[idx + 3] = 255;

        hgt[y * sz + x] = 0.5 + rib * 0.34 + nScratch * 0.05 - (isSeam ? 0.22 : 0);
      }
    }

    const mat = new PBRMaterial(name, scene);
    mat.albedoTexture = RawTexture.CreateRGBATexture(alb, sz, sz, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
    (mat.albedoTexture as Texture).wrapU = Texture.WRAP_ADDRESSMODE;
    (mat.albedoTexture as Texture).wrapV = Texture.WRAP_ADDRESSMODE;
    mat.bumpTexture = createNormalFromHeight(hgt, sz, 3.8, scene, name + '_nrm');
    const ormTex = RawTexture.CreateRGBATexture(orm, sz, sz, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
    ormTex.wrapU = Texture.WRAP_ADDRESSMODE;
    ormTex.wrapV = Texture.WRAP_ADDRESSMODE;
    mat.metallicTexture = ormTex;
    mat.useAmbientOcclusionFromMetallicTextureRed = true;
    mat.useRoughnessFromMetallicTextureGreen = true;
    mat.useMetallnessFromMetallicTextureBlue = true;
    mat.metallic = 1.0;
    mat.roughness = 1.0;
    return mat;
  }

  const containerTeal = makeContainerMaterial('containerTeal', [36, 98, 108], 303);
  const containerOrange = makeContainerMaterial('containerOrange', [168, 76, 44], 509);

  // ==================== 3. ROUGH PRECAST CONCRETE PBR ====================
  function makeConcreteMaterial(name: string, tint: number, seed: number): PBRMaterial {
    const sz = 256;
    const alb = new Uint8Array(sz * sz * 4);
    const orm = new Uint8Array(sz * sz * 4);
    const hgt = new Float32Array(sz * sz);

    for (let y = 0; y < sz; y++) {
      const v = y / sz;
      for (let x = 0; x < sz; x++) {
        const u = x / sz;
        const idx = (y * sz + x) * 4;
        const n1 = fbmTileable(u, v, 8, 4, seed);
        const n2 = fbmTileable(u, v, 32, 3, seed + 19);

        // Formwork seam & tie holes
        const seam = Math.abs(v - 0.5) < 0.01 || Math.abs(u - 0.5) < 0.01;
        const dampBase = clamp01((0.22 - v) * 3.5);
        const baseVal = (118 + n1 * 34 + n2 * 18) * tint * (1 - dampBase * 0.34);

        alb[idx] = Math.round(baseVal * 0.96);
        alb[idx + 1] = Math.round(baseVal * 0.99);
        alb[idx + 2] = Math.round(baseVal * 1.04);
        alb[idx + 3] = 255;

        const rough = clamp01(0.86 - dampBase * 0.32 + (n2 - 0.5) * 0.12);
        orm[idx] = seam ? 135 : 238;
        orm[idx + 1] = Math.round(rough * 255);
        orm[idx + 2] = 10;
        orm[idx + 3] = 255;

        hgt[y * sz + x] = 0.5 + n1 * 0.22 + n2 * 0.18 - (seam ? 0.24 : 0);
      }
    }

    const mat = new PBRMaterial(name, scene);
    const aTex = RawTexture.CreateRGBATexture(alb, sz, sz, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
    aTex.wrapU = Texture.WRAP_ADDRESSMODE;
    aTex.wrapV = Texture.WRAP_ADDRESSMODE;
    const oTex = RawTexture.CreateRGBATexture(orm, sz, sz, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
    oTex.wrapU = Texture.WRAP_ADDRESSMODE;
    oTex.wrapV = Texture.WRAP_ADDRESSMODE;
    mat.albedoTexture = aTex;
    mat.bumpTexture = createNormalFromHeight(hgt, sz, 2.8, scene, name + '_nrm');
    mat.metallicTexture = oTex;
    mat.useAmbientOcclusionFromMetallicTextureRed = true;
    mat.useRoughnessFromMetallicTextureGreen = true;
    mat.useMetallnessFromMetallicTextureBlue = true;
    mat.metallic = 1.0;
    mat.roughness = 1.0;
    return mat;
  }

  const concreteWall = makeConcreteMaterial('concreteWall', 0.94, 601);
  const concretePillar = makeConcreteMaterial('concretePillar', 1.02, 709);

  // ==================== 4. YELLOW/BLACK HAZARD CHEVRON STEEL ====================
  const hzSize = 128;
  const hzAlb = new Uint8Array(hzSize * hzSize * 4);
  const hzHgt = new Float32Array(hzSize * hzSize);
  for (let y = 0; y < hzSize; y++) {
    for (let x = 0; x < hzSize; x++) {
      const u = x / hzSize;
      const v = y / hzSize;
      const idx = (y * hzSize + x) * 4;
      const stripe = ((Math.floor((u + v) * 8) % 2) + 2) % 2 === 0;
      const grit = fbmTileable(u, v, 16, 3, 881);
      const wear = grit > 0.68 ? 0.35 : 0;
      let r = stripe ? 228 : 28;
      let g = stripe ? 174 : 31;
      let b = stripe ? 28 : 36;
      r = r * (1 - wear) + 120 * wear;
      g = g * (1 - wear) + 124 * wear;
      b = b * (1 - wear) + 130 * wear;
      hzAlb[idx] = Math.round(r);
      hzAlb[idx + 1] = Math.round(g);
      hzAlb[idx + 2] = Math.round(b);
      hzAlb[idx + 3] = 255;
      hzHgt[y * hzSize + x] = 0.5 + grit * 0.14;
    }
  }
  const hazardSteel = new PBRMaterial('hazardSteel', scene);
  const hzTex = RawTexture.CreateRGBATexture(hzAlb, hzSize, hzSize, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
  hzTex.wrapU = Texture.WRAP_ADDRESSMODE;
  hzTex.wrapV = Texture.WRAP_ADDRESSMODE;
  hazardSteel.albedoTexture = hzTex;
  hazardSteel.bumpTexture = createNormalFromHeight(hzHgt, hzSize, 1.8, scene, 'hazardNrm');
  hazardSteel.metallic = 0.45;
  hazardSteel.roughness = 0.48;

  // ==================== 5. METALS, SNOWDRIFTS, GLOVE FABRIC & ROBOT MATERIALS ====================
  function makeBrushedMetal(name: string, rgb: [number, number, number], metalness: number, baseRough: number, seed: number): PBRMaterial {
    const sz = 128;
    const alb = new Uint8Array(sz * sz * 4);
    const orm = new Uint8Array(sz * sz * 4);
    const hgt = new Float32Array(sz * sz);
    for (let y = 0; y < sz; y++) {
      for (let x = 0; x < sz; x++) {
        const u = x / sz, v = y / sz;
        const idx = (y * sz + x) * 4;
        const brush = smoothNoise(u * 64, v * 8, 64, 8, seed);
        const edge = Math.min(u, 1 - u, v, 1 - v) < 0.05 ? 0.28 : 0;
        const shade = 0.88 + brush * 0.22 + edge;
        alb[idx] = Math.min(255, Math.round(rgb[0] * shade));
        alb[idx + 1] = Math.min(255, Math.round(rgb[1] * shade));
        alb[idx + 2] = Math.min(255, Math.round(rgb[2] * shade));
        alb[idx + 3] = 255;
        orm[idx] = 240;
        orm[idx + 1] = Math.round(clamp01(baseRough - edge * 0.3 + (brush - 0.5) * 0.14) * 255);
        orm[idx + 2] = Math.round(clamp01(metalness + edge * 0.2) * 255);
        orm[idx + 3] = 255;
        hgt[y * sz + x] = 0.5 + brush * 0.15;
      }
    }
    const mat = new PBRMaterial(name, scene);
    const aT = RawTexture.CreateRGBATexture(alb, sz, sz, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
    aT.wrapU = aT.wrapV = Texture.WRAP_ADDRESSMODE;
    const oT = RawTexture.CreateRGBATexture(orm, sz, sz, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
    oT.wrapU = oT.wrapV = Texture.WRAP_ADDRESSMODE;
    mat.albedoTexture = aT;
    mat.bumpTexture = createNormalFromHeight(hgt, sz, 1.8, scene, name + '_nrm');
    mat.metallicTexture = oT;
    mat.useAmbientOcclusionFromMetallicTextureRed = true;
    mat.useRoughnessFromMetallicTextureGreen = true;
    mat.useMetallnessFromMetallicTextureBlue = true;
    mat.metallic = 1.0;
    mat.roughness = 1.0;
    return mat;
  }

  const rustedSteel = makeBrushedMetal('rustedSteel', [72, 78, 86], 0.78, 0.46, 911);
  const galvanizedPipe = makeBrushedMetal('galvanizedPipe', [138, 148, 158], 0.85, 0.34, 922);
  const gunMetal = makeBrushedMetal('gunMetal', [56, 63, 72], 0.88, 0.32, 933);
  const gunPolymer = makeBrushedMetal('gunPolymer', [34, 39, 46], 0.14, 0.68, 944);
  const botArmor = makeBrushedMetal('botArmor', [86, 96, 108], 0.74, 0.38, 955);
  const botTrack = makeBrushedMetal('botTrack', [36, 40, 45], 0.55, 0.72, 966);
  const botBearing = makeBrushedMetal('botBearing', [152, 146, 134], 0.90, 0.28, 977);

  // Ripstop quilted winter glove fabric
  const fabSz = 128;
  const fabAlb = new Uint8Array(fabSz * fabSz * 4);
  const fabHgt = new Float32Array(fabSz * fabSz);
  for (let y = 0; y < fabSz; y++) {
    for (let x = 0; x < fabSz; x++) {
      const idx = (y * fabSz + x) * 4;
      const weave = ((x % 4 === 0) || (y % 4 === 0)) ? -0.08 : 0.04;
      const frost = smoothNoise((x / fabSz) * 8, (y / fabSz) * 8, 8, 8, 412) * 0.12;
      fabAlb[idx] = Math.round(58 + frost * 90);
      fabAlb[idx + 1] = Math.round(66 + frost * 95);
      fabAlb[idx + 2] = Math.round(74 + frost * 100);
      fabAlb[idx + 3] = 255;
      fabHgt[y * fabSz + x] = 0.5 + weave + frost;
    }
  }
  const gloveFabric = new PBRMaterial('gloveFabric', scene);
  const fabTex = RawTexture.CreateRGBATexture(fabAlb, fabSz, fabSz, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
  fabTex.wrapU = fabTex.wrapV = Texture.WRAP_ADDRESSMODE;
  gloveFabric.albedoTexture = fabTex;
  gloveFabric.bumpTexture = createNormalFromHeight(fabHgt, fabSz, 2.2, scene, 'gloveNrm');
  gloveFabric.metallic = 0.04;
  gloveFabric.roughness = 0.88;

  // Snowdrift cap material
  const snSz = 128;
  const snHgt = new Float32Array(snSz * snSz);
  for (let y = 0; y < snSz; y++) {
    for (let x = 0; x < snSz; x++) {
      snHgt[y * snSz + x] = fbmTileable(x / snSz, y / snSz, 12, 3, 555);
    }
  }
  const snowCapMat = new PBRMaterial('snowCapMat', scene);
  snowCapMat.albedoColor = new Color3(0.86, 0.90, 0.95);
  snowCapMat.bumpTexture = createNormalFromHeight(snHgt, snSz, 1.6, scene, 'snowCapNrm');
  snowCapMat.metallic = 0.02;
  snowCapMat.roughness = 0.85;
  snowCapMat.subSurface.isTranslucencyEnabled = true;
  snowCapMat.subSurface.translucencyIntensity = 0.25;

  const iceSlushMat = new PBRMaterial('iceSlushMat', scene);
  iceSlushMat.albedoColor = new Color3(0.70, 0.78, 0.86);
  iceSlushMat.bumpTexture = snowCapMat.bumpTexture;
  iceSlushMat.metallic = 0.08;
  iceSlushMat.roughness = 0.24;
  iceSlushMat.alpha = 0.76;

  return {
    hdrEnv,
    groundMat,
    puddleMaskTex,
    containerTeal,
    containerOrange,
    concreteWall,
    concretePillar,
    hazardSteel,
    rustedSteel,
    galvanizedPipe,
    snowCapMat,
    gunMetal,
    gunPolymer,
    gloveFabric,
    botArmor,
    botTrack,
    botBearing,
    iceSlushMat
  };
}
