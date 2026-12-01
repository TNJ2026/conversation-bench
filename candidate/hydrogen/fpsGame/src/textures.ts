import {
  DynamicTexture,
  EquiRectangularCubeTexture,
  PBRMaterial,
  Scene,
  Texture,
  Color3
} from '@babylonjs/core';

// Deterministic PRNG for repeatable procedural textures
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

// Convert grayscale heightmap array [0..255] into a tangent-space normal map
function heightToNormalData(
  heights: Float32Array,
  size: number,
  strength: number
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(size * size * 4);
  const at = (x: number, y: number) => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return heights[wy * size + wx];
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      let nx = -dx;
      let ny = -dy;
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      nz /= len;
      const idx = (y * size + x) * 4;
      out[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      out[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      out[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      out[idx + 3] = 255;
    }
  }
  return out;
}

function makeNormalTexture(
  name: string,
  heights: Float32Array,
  size: number,
  strength: number,
  scene: Scene,
  uScale = 1,
  vScale = 1
): DynamicTexture {
  const tex = new DynamicTexture(name, { width: size, height: size }, scene, true);
  const ctx = tex.getContext();
  const img = ctx.getImageData(0, 0, size, size);
  img.data.set(heightToNormalData(heights, size, strength));
  ctx.putImageData(img, 0, 0);
  tex.update(true);
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.uScale = uScale;
  tex.vScale = vScale;
  return tex;
}

export function createWinterSkyEnvTexture(scene: Scene): EquiRectangularCubeTexture {
  const w = 512;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, '#4f6478'); // Overcast cold blue-grey zenith
  grad.addColorStop(0.45, '#8fa3b5'); // Overcast clouds
  grad.addColorStop(0.52, '#b9c7d4'); // Pale horizon mist
  grad.addColorStop(0.55, '#687785'); // Distant dark ground bounce
  grad.addColorStop(1.0, '#2a3440'); // Wet dark concrete bounce
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Soft winter sun glow on upper-left
  const sunGrad = ctx.createRadialGradient(w * 0.28, h * 0.25, 4, w * 0.28, h * 0.25, 90);
  sunGrad.addColorStop(0, 'rgba(245, 248, 255, 0.75)');
  sunGrad.addColorStop(0.4, 'rgba(205, 222, 240, 0.3)');
  sunGrad.addColorStop(1, 'rgba(143, 163, 181, 0)');
  ctx.fillStyle = sunGrad;
  ctx.fillRect(0, 0, w, h);

  const dataUrl = c.toDataURL('image/png');
  return new EquiRectangularCubeTexture(dataUrl, scene, 128);
}

export interface YardMaterials {
  ground: PBRMaterial;
  concrete: PBRMaterial;
  containerTeal: PBRMaterial;
  containerOrange: PBRMaterial;
  steel: PBRMaterial;
  hazard: PBRMaterial;
  snow: PBRMaterial;
  gunMetal: PBRMaterial;
  gunPolymer: PBRMaterial;
  gloveFabric: PBRMaterial;
}

export function createYardMaterials(scene: Scene): YardMaterials {
  const rand = mulberry32(9001);

  // 1. Yard Ground: compacted snow, tire ruts, slush, wet dark asphalt/concrete, joints, drainage grates
  const gSize = 512;
  const gAlb = new DynamicTexture('groundAlbedo', { width: gSize, height: gSize }, scene, true);
  const gMetRough = new DynamicTexture('groundRough', { width: gSize, height: gSize }, scene, true);
  const gHeights = new Float32Array(gSize * gSize);

  const gCtx = gAlb.getContext();
  const rCtx = gMetRough.getContext();
  const gImg = gCtx.getImageData(0, 0, gSize, gSize);
  const rImg = rCtx.getImageData(0, 0, gSize, gSize);

  for (let y = 0; y < gSize; y++) {
    for (let x = 0; x < gSize; x++) {
      const nx = x / gSize;
      const ny = y / gSize;
      const n1 = Math.sin(nx * Math.PI * 4) * Math.cos(ny * Math.PI * 4) * 0.5 + 0.5;
      const n2 = Math.sin((nx + ny) * Math.PI * 10) * 0.25 + 0.5;
      const grain = rand() * 0.14;

      // Tire ruts along vertical/horizontal lanes
      const rut = Math.exp(-Math.pow((nx - 0.34) * 18, 2)) + Math.exp(-Math.pow((nx - 0.66) * 18, 2));
      const snowMask = Math.max(0, Math.min(1, n1 * 0.65 + n2 * 0.25 + grain - rut * 0.58));

      // Expansion joint lines
      const isJoint = x % 128 < 2 || y % 128 < 2;
      // Drainage grate patch near center
      const isGrate = nx > 0.44 && nx < 0.56 && ny > 0.44 && ny < 0.56 && (x % 8 < 3);

      let R: number, G: number, B: number, rough: number, h: number;
      if (isGrate) {
        R = 48; G = 54; B = 62;
        rough = 110;
        h = 0.2;
      } else if (isJoint) {
        R = 32; G = 36; B = 42;
        rough = 210;
        h = 0.15;
      } else {
        // Blend wet dark concrete (46,52,60) -> slush (108,118,128) -> compacted snow (212,220,228)
        R = 48 + snowMask * 165;
        G = 54 + snowMask * 166;
        B = 62 + snowMask * 168;
        rough = snowMask > 0.55 ? 215 : snowMask > 0.28 ? 140 : 52; // wet concrete is glossy!
        h = 0.35 + snowMask * 0.55 + grain * 0.15;
      }

      const idx = (y * gSize + x) * 4;
      gImg.data[idx] = Math.min(255, R);
      gImg.data[idx + 1] = Math.min(255, G);
      gImg.data[idx + 2] = Math.min(255, B);
      gImg.data[idx + 3] = 255;

      // Babylon PBR metallicRoughness: G = roughness, B = metallic
      rImg.data[idx] = 0;
      rImg.data[idx + 1] = rough;
      rImg.data[idx + 2] = isGrate ? 210 : 12;
      rImg.data[idx + 3] = 255;

      gHeights[y * gSize + x] = h;
    }
  }
  gCtx.putImageData(gImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  gAlb.update(true);
  gMetRough.update(true);
  gAlb.wrapU = gAlb.wrapV = Texture.WRAP_ADDRESSMODE;
  gMetRough.wrapU = gMetRough.wrapV = Texture.WRAP_ADDRESSMODE;
  gAlb.uScale = gAlb.vScale = 6;
  gMetRough.uScale = gMetRough.vScale = 6;

  const ground = new PBRMaterial('groundMat', scene);
  ground.albedoTexture = gAlb;
  ground.metallicTexture = gMetRough;
  ground.useRoughnessFromMetallicTextureGreen = true;
  ground.useMetallnessFromMetallicTextureBlue = true;
  ground.bumpTexture = makeNormalTexture('groundNorm', gHeights, gSize, 2.5, scene, 6, 6);
  ground.bumpTexture.level = 0.9;

  // 2. Rough Concrete
  const cSize = 256;
  const cAlb = new DynamicTexture('concAlb', { width: cSize, height: cSize }, scene, true);
  const cCtx = cAlb.getContext();
  const cImg = cCtx.getImageData(0, 0, cSize, cSize);
  const cHeights = new Float32Array(cSize * cSize);
  for (let y = 0; y < cSize; y++) {
    for (let x = 0; x < cSize; x++) {
      const v = 104 + (rand() - 0.5) * 32 + Math.sin(y * 0.08) * 6;
      const frost = y < 22 ? (22 - y) * 3.5 : 0;
      const idx = (y * cSize + x) * 4;
      cImg.data[idx] = Math.min(255, v + frost);
      cImg.data[idx + 1] = Math.min(255, v + 4 + frost);
      cImg.data[idx + 2] = Math.min(255, v + 10 + frost);
      cImg.data[idx + 3] = 255;
      cHeights[y * cSize + x] = v / 255;
    }
  }
  cCtx.putImageData(cImg, 0, 0);
  cAlb.update(true);
  cAlb.wrapU = cAlb.wrapV = Texture.WRAP_ADDRESSMODE;
  cAlb.uScale = cAlb.vScale = 2;

  const concrete = new PBRMaterial('concreteMat', scene);
  concrete.albedoTexture = cAlb;
  concrete.metallic = 0.05;
  concrete.roughness = 0.88;
  concrete.bumpTexture = makeNormalTexture('concNorm', cHeights, cSize, 3.0, scene, 2, 2);

  // 3. Corrugated Shipping Container helper (with ribs, chipped paint edges, frost)
  function makeContainerMat(name: string, baseRGB: [number, number, number]): PBRMaterial {
    const s = 256;
    const alb = new DynamicTexture(name + 'Alb', { width: s, height: s }, scene, true);
    const mr = new DynamicTexture(name + 'MR', { width: s, height: s }, scene, true);
    const ctx = alb.getContext();
    const mCtx = mr.getContext();
    const img = ctx.getImageData(0, 0, s, s);
    const mImg = mCtx.getImageData(0, 0, s, s);
    const heights = new Float32Array(s * s);

    for (let y = 0; y < s; y++) {
      for (let x = 0; x < s; x++) {
        // Vertical corrugation ribs every 16px
        const rib = Math.sin((x / 16) * Math.PI * 2) * 0.5 + 0.5;
        const seam = x < 4 || x > s - 5 || y < 5 || y > s - 6;
        const edgeWear = (seam || rib > 0.86) && rand() > 0.72;
        const frost = y < 14 && rand() > 0.45;

        let r = baseRGB[0] * (0.78 + rib * 0.25);
        let g = baseRGB[1] * (0.78 + rib * 0.25);
        let b = baseRGB[2] * (0.78 + rib * 0.25);
        let rough = 155;
        let metal = 45;

        if (edgeWear) {
          // Chipped bare steel / primer
          r = 120; g = 124; b = 128;
          rough = 85;
          metal = 210;
        }
        if (frost) {
          r = 215; g = 224; b = 234;
          rough = 220;
          metal = 0;
        }

        const idx = (y * s + x) * 4;
        img.data[idx] = Math.min(255, r);
        img.data[idx + 1] = Math.min(255, g);
        img.data[idx + 2] = Math.min(255, b);
        img.data[idx + 3] = 255;

        mImg.data[idx] = 0;
        mImg.data[idx + 1] = rough;
        mImg.data[idx + 2] = metal;
        mImg.data[idx + 3] = 255;

        heights[y * s + x] = seam ? 0.1 : 0.3 + rib * 0.65;
      }
    }
    ctx.putImageData(img, 0, 0);
    mCtx.putImageData(mImg, 0, 0);
    // Stencil mark
    ctx.fillStyle = 'rgba(241, 245, 249, 0.72)';
    ctx.font = 'bold 20px monospace';
    ctx.fillText('RLY-09', 26, 48);
    alb.update(true);
    mr.update(true);

    const mat = new PBRMaterial(name, scene);
    mat.albedoTexture = alb;
    mat.metallicTexture = mr;
    mat.useRoughnessFromMetallicTextureGreen = true;
    mat.useMetallnessFromMetallicTextureBlue = true;
    mat.bumpTexture = makeNormalTexture(name + 'Norm', heights, s, 4.0, scene);
    return mat;
  }

  const containerTeal = makeContainerMat('containerTeal', [42, 108, 114]);
  const containerOrange = makeContainerMat('containerOrange', [168, 76, 44]);

  // 4. Worn Steel
  const steel = new PBRMaterial('steelMat', scene);
  steel.albedoColor = Color3.FromHexString('#4b5563');
  steel.metallic = 0.82;
  steel.roughness = 0.42;

  // 5. Yellow Safety Hazard Stripe
  const hazTex = new DynamicTexture('hazardTex', { width: 128, height: 128 }, scene, true);
  const hCtx = hazTex.getContext();
  hCtx.fillStyle = '#eab308';
  hCtx.fillRect(0, 0, 128, 128);
  hCtx.fillStyle = '#18181b';
  for (let i = -128; i < 256; i += 32) {
    hCtx.beginPath();
    hCtx.moveTo(i, 0);
    hCtx.lineTo(i + 16, 0);
    hCtx.lineTo(i - 48, 128);
    hCtx.lineTo(i - 64, 128);
    hCtx.closePath();
    hCtx.fill();
  }
  hazTex.update(true);
  const hazard = new PBRMaterial('hazardMat', scene);
  hazard.albedoTexture = hazTex;
  hazard.metallic = 0.25;
  hazard.roughness = 0.55;

  // 6. Snow Cap Material
  const snow = new PBRMaterial('snowMat', scene);
  snow.albedoColor = Color3.FromHexString('#dce5ef');
  snow.metallic = 0.0;
  snow.roughness = 0.86;

  // 7. Gunmetal, Polymer & Winter Glove
  const gunMetal = new PBRMaterial('gunMetalMat', scene);
  gunMetal.albedoColor = Color3.FromHexString('#2b323b');
  gunMetal.metallic = 0.88;
  gunMetal.roughness = 0.34;

  const gunPolymer = new PBRMaterial('gunPolymerMat', scene);
  gunPolymer.albedoColor = Color3.FromHexString('#181d24');
  gunPolymer.metallic = 0.12;
  gunPolymer.roughness = 0.68;

  const gloveFabric = new PBRMaterial('gloveFabricMat', scene);
  gloveFabric.albedoColor = Color3.FromHexString('#36414f');
  gloveFabric.metallic = 0.04;
  gloveFabric.roughness = 0.84;

  return {
    ground,
    concrete,
    containerTeal,
    containerOrange,
    steel,
    hazard,
    snow,
    gunMetal,
    gunPolymer,
    gloveFabric
  };
}
