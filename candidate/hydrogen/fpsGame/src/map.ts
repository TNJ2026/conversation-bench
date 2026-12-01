import {
  AbstractMesh,
  Color3,
  Color4,
  DirectionalLight,
  HemisphericLight,
  Mesh,
  MeshBuilder,
  MirrorTexture,
  PBRMaterial,
  Plane,
  PointLight,
  RenderTargetTexture,
  Scene,
  ShadowGenerator,
  StandardMaterial,
  Vector3
} from '@babylonjs/core';
import { createWinterSkyEnvTexture, createYardMaterials, YardMaterials } from './textures';

export interface AABB {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  isMetal?: boolean;
}

export interface YardMapData {
  materials: YardMaterials;
  colliders: AABB[];
  ceilingBoxes: AABB[];
  shootableMeshes: AbstractMesh[];
  reflectionMeshes: AbstractMesh[];
  shadowGenerator: ShadowGenerator;
  updateSnow: (dt: number) => void;
  updateReflectionTargets: (extraMeshes: AbstractMesh[]) => void;
  spawnPosition: Vector3;
  spawnYaw: number;
}

export function buildWinterYardMap(scene: Scene): YardMapData {
  // Cold winter atmosphere & fog
  scene.clearColor = new Color4(0.54, 0.62, 0.70, 1.0);
  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogColor = new Color3(0.58, 0.65, 0.73);
  scene.fogDensity = 0.015;

  scene.environmentTexture = createWinterSkyEnvTexture(scene);
  scene.environmentIntensity = 0.95;

  const materials = createYardMaterials(scene);

  // Lighting: 1 Hemisphere + 1 Shadow-casting Winter Sun + 2 warm non-shadow local lights
  const hemi = new HemisphericLight('hemiLight', new Vector3(0.1, 1, 0.15), scene);
  hemi.intensity = 0.65;
  hemi.diffuse = new Color3(0.76, 0.85, 0.94);
  hemi.groundColor = new Color3(0.20, 0.24, 0.30);

  const sun = new DirectionalLight('sunLight', new Vector3(0.45, -0.82, 0.35), scene);
  sun.position = new Vector3(-16, 28, -14);
  sun.intensity = 1.65;
  sun.diffuse = new Color3(0.95, 0.96, 1.0);

  const shadowGen = new ShadowGenerator(1024, sun);
  shadowGen.usePercentageCloserFiltering = true;
  shadowGen.filteringQuality = ShadowGenerator.QUALITY_LOW;
  shadowGen.bias = 0.0008;

  // Warm accent lights at north gate & equipment room
  const gateLight = new PointLight('gateLight', new Vector3(0, 4.4, -15.5), scene);
  gateLight.diffuse = new Color3(1.0, 0.72, 0.36);
  gateLight.intensity = 14;
  gateLight.range = 12;

  const equipLight = new PointLight('equipLight', new Vector3(9.6, 2.3, 1.5), scene);
  equipLight.diffuse = new Color3(1.0, 0.76, 0.42);
  equipLight.intensity = 10;
  equipLight.range = 9;

  const colliders: AABB[] = [];
  const ceilingBoxes: AABB[] = [];
  const shootableMeshes: AbstractMesh[] = [];
  const reflectionMeshes: AbstractMesh[] = [];

  function registerBox(
    mesh: Mesh,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    opts: { collide?: boolean; shootable?: boolean; shadow?: boolean; reflect?: boolean; isMetal?: boolean } = {}
  ): void {
    mesh.position.set(x, y, z);
    if (opts.shadow !== false) {
      shadowGen.addShadowCaster(mesh);
      mesh.receiveShadows = true;
    }
    if (opts.shootable !== false) {
      mesh.metadata = { isMetal: Boolean(opts.isMetal), isCover: true };
      shootableMeshes.push(mesh);
    }
    if (opts.reflect !== false) {
      reflectionMeshes.push(mesh);
    }
    if (opts.collide !== false) {
      colliders.push({
        minX: x - w * 0.5,
        maxX: x + w * 0.5,
        minY: y - h * 0.5,
        maxY: y + h * 0.5,
        minZ: z - d * 0.5,
        maxZ: z + d * 0.5,
        isMetal: opts.isMetal
      });
    }
  }

  // ==================== GROUND & WET PUDDLES ====================
  const ground = MeshBuilder.CreateGround('yardGround', { width: 26, height: 36, subdivisions: 24 }, scene);
  ground.material = materials.ground;
  ground.receiveShadows = true;
  ground.metadata = { isMetal: false, isCover: true };
  shootableMeshes.push(ground);

  // Planar real-time reflection puddles in central combat zone (256x256, throttled)
  const puddleMat = new PBRMaterial('puddleMat', scene);
  puddleMat.albedoColor = new Color3(0.08, 0.11, 0.15);
  puddleMat.metallic = 0.2;
  puddleMat.roughness = 0.08;

  const mirrorTex = new MirrorTexture('puddleMirror', 256, scene, true);
  mirrorTex.mirrorPlane = new Plane(0, -1, 0, 0.018);
  mirrorTex.renderList = reflectionMeshes;
  mirrorTex.level = 0.68;
  mirrorTex.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONEVERYTWOFRAMES;
  puddleMat.reflectionTexture = mirrorTex;

  const puddle1 = MeshBuilder.CreateDisc('puddle1', { radius: 3.1, tessellation: 18 }, scene);
  puddle1.rotation.x = Math.PI / 2;
  puddle1.scaling.set(1.25, 0.85, 1);
  puddle1.position.set(-0.6, 0.018, 0.5);
  puddle1.material = puddleMat;
  puddle1.receiveShadows = true;

  const puddle2 = MeshBuilder.CreateDisc('puddle2', { radius: 2.2, tessellation: 16 }, scene);
  puddle2.rotation.x = Math.PI / 2;
  puddle2.scaling.set(0.9, 1.35, 1);
  puddle2.position.set(2.8, 0.018, -4.5);
  puddle2.material = puddleMat;
  puddle2.receiveShadows = true;

  // Crushed ice & slush chunks breaking up puddle edges
  const iceMat = new PBRMaterial('iceMat', scene);
  iceMat.albedoColor = new Color3(0.75, 0.83, 0.90);
  iceMat.metallic = 0.05;
  iceMat.roughness = 0.25;
  const iceOffsets = [
    [-3.1, 0.2], [-2.5, 2.3], [1.9, 2.1], [2.4, -1.3],
    [1.4, -5.8], [4.1, -3.2], [3.8, -6.2]
  ];
  iceOffsets.forEach(([ix, iz], idx) => {
    const chunk = MeshBuilder.CreateBox('ice_' + idx, { width: 0.7, height: 0.045, depth: 0.5 }, scene);
    chunk.position.set(ix, 0.02, iz);
    chunk.rotation.y = idx * 0.9;
    chunk.material = iceMat;
    chunk.receiveShadows = true;
  });

  // ==================== SHIPPING CONTAINERS (with lock bars, snow caps) ====================
  function createContainer(
    name: string,
    x: number,
    z: number,
    rotY: number,
    mat: PBRMaterial,
    w = 2.45,
    h = 2.6,
    d = 5.8
  ): void {
    const body = MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, scene);
    body.material = mat;
    const effW = Math.abs(Math.cos(rotY)) > 0.5 ? w : d;
    const effD = Math.abs(Math.cos(rotY)) > 0.5 ? d : w;
    body.rotation.y = rotY;
    registerBox(body, effW, h, effD, x, h * 0.5, z, { isMetal: true });

    // Lock bars on front/back doors
    for (const side of [-1, 1]) {
      for (const barX of [-0.45, 0.45]) {
        const bar = MeshBuilder.CreateBox(name + '_bar_' + side + '_' + barX, { width: 0.07, height: h - 0.25, depth: 0.07 }, scene);
        bar.material = materials.steel;
        bar.parent = body;
        bar.position.set(barX, 0, side * (d * 0.5 + 0.03));
      }
    }

    // Uneven snow cap on top of container
    const snowCap = MeshBuilder.CreateBox(name + '_snow', { width: w * 0.94, height: 0.14, depth: d * 0.94 }, scene);
    snowCap.material = materials.snow;
    snowCap.parent = body;
    snowCap.position.set(0, h * 0.5 + 0.06, 0);
    snowCap.receiveShadows = true;
  }

  // Spawn cover container (blocks direct spawn sightline to center)
  createContainer('cont_spawn', 0.4, 11.2, Math.PI / 2, materials.containerTeal, 2.45, 2.6, 5.4);
  // Central & flanking containers
  createContainer('cont_west_mid', -5.6, 1.5, 0, materials.containerOrange, 2.45, 2.6, 5.8);
  createContainer('cont_east_mid', 5.8, -2.5, 0, materials.containerTeal, 2.45, 2.6, 5.8);
  createContainer('cont_north_west', -5.2, -9.8, Math.PI / 2, materials.containerTeal, 2.45, 2.6, 5.2);
  createContainer('cont_north_east', 5.2, -10.5, 0, materials.containerOrange, 2.45, 2.6, 5.2);

  // ==================== CONCRETE PILLARS & HAZARD BASES ====================
  const pillarCoords: [number, number][] = [
    [-2.8, 5.2], [3.2, 5.6], [-2.5, -5.2], [2.4, -7.8]
  ];
  pillarCoords.forEach(([px, pz], idx) => {
    const p = MeshBuilder.CreateBox('pillar_' + idx, { width: 1.0, height: 3.4, depth: 1.0 }, scene);
    p.material = materials.concrete;
    registerBox(p, 1.0, 3.4, 1.0, px, 1.7, pz, { isMetal: false });

    const base = MeshBuilder.CreateBox('pillar_haz_' + idx, { width: 1.06, height: 0.35, depth: 1.06 }, scene);
    base.material = materials.hazard;
    base.parent = p;
    base.position.set(0, -1.52, 0);

    const snowTop = MeshBuilder.CreateBox('pillar_snow_' + idx, { width: 0.96, height: 0.1, depth: 0.96 }, scene);
    snowTop.material = materials.snow;
    snowTop.parent = p;
    snowTop.position.set(0, 1.75, 0);
  });

  // ==================== LOW-CEILING INSPECTION RACK (West Flank, crouch required) ====================
  // X: [-11.5, -8.5], Z: [-4.5, 3.5], ceiling bottom at Y = 1.48m
  const rackRoof = MeshBuilder.CreateBox('rack_roof', { width: 3.2, height: 0.22, depth: 8.0 }, scene);
  rackRoof.material = materials.steel;
  registerBox(rackRoof, 3.2, 0.22, 8.0, -10.0, 1.59, -0.5, { isMetal: true });
  ceilingBoxes.push({ minX: -11.6, maxX: -8.4, minY: 1.48, maxY: 1.70, minZ: -4.5, maxZ: 3.5 });

  const rackSnow = MeshBuilder.CreateBox('rack_snow', { width: 3.0, height: 0.12, depth: 7.8 }, scene);
  rackSnow.material = materials.snow;
  rackSnow.position.set(-10.0, 1.76, -0.5);
  rackSnow.receiveShadows = true;

  for (const rz of [-4.2, -0.5, 3.2]) {
    for (const rx of [-11.4, -8.6]) {
      const leg = MeshBuilder.CreateBox(`rack_leg_${rx}_${rz}`, { width: 0.18, height: 1.5, depth: 0.18 }, scene);
      leg.material = materials.hazard;
      registerBox(leg, 0.18, 1.5, 0.18, rx, 0.75, rz, { isMetal: true });
    }
  }

  // ==================== EQUIPMENT ROOM (East Flank, partial roof + warm light) ====================
  // X: [8.4, 12.0], Z: [-1.5, 4.5], roof at Y = 2.65m
  const eqRoof = MeshBuilder.CreateBox('equip_roof', { width: 3.8, height: 0.2, depth: 6.2 }, scene);
  eqRoof.material = materials.steel;
  registerBox(eqRoof, 3.8, 0.2, 6.2, 10.2, 2.7, 1.5, { isMetal: true });
  ceilingBoxes.push({ minX: 8.3, maxX: 12.1, minY: 2.6, maxY: 2.8, minZ: -1.6, maxZ: 4.6 });

  const eqSnow = MeshBuilder.CreateBox('equip_snow', { width: 3.6, height: 0.14, depth: 6.0 }, scene);
  eqSnow.material = materials.snow;
  eqSnow.position.set(10.2, 2.86, 1.5);
  eqSnow.receiveShadows = true;

  // Back wall & equipment cabinet inside room
  const eqBack = MeshBuilder.CreateBox('equip_back', { width: 0.3, height: 2.6, depth: 6.0 }, scene);
  eqBack.material = materials.concrete;
  registerBox(eqBack, 0.3, 2.6, 6.0, 11.95, 1.3, 1.5, { isMetal: false });

  const eqCabinet = MeshBuilder.CreateBox('equip_cab', { width: 1.1, height: 1.9, depth: 2.2 }, scene);
  eqCabinet.material = materials.steel;
  registerBox(eqCabinet, 1.1, 1.9, 2.2, 10.9, 0.95, 1.5, { isMetal: true });

  // Warm indicator lamp on equipment cabinet
  const eqLampMat = new PBRMaterial('eqLampMat', scene);
  eqLampMat.emissiveColor = new Color3(1.0, 0.65, 0.2);
  eqLampMat.albedoColor = new Color3(1.0, 0.7, 0.3);
  const eqLamp = MeshBuilder.CreateBox('equip_lamp', { width: 0.2, height: 0.12, depth: 0.4 }, scene);
  eqLamp.material = eqLampMat;
  eqLamp.position.set(10.2, 2.55, 1.5);

  // ==================== OVERHEAD PIPELINES & LIGHT TOWERS ====================
  const pipe = MeshBuilder.CreateCylinder('pipe_east', { diameter: 0.36, height: 18 }, scene);
  pipe.rotation.x = Math.PI / 2;
  pipe.position.set(11.4, 3.2, -3.5);
  pipe.material = materials.steel;
  shadowGen.addShadowCaster(pipe);

  const towerPositions: [number, number][] = [[-11.5, -16.0], [11.5, -16.0], [-11.5, 16.0], [11.5, 16.0]];
  towerPositions.forEach(([tx, tz], idx) => {
    const mast = MeshBuilder.CreateBox('tower_' + idx, { width: 0.45, height: 8.5, depth: 0.45 }, scene);
    mast.material = materials.steel;
    registerBox(mast, 0.45, 8.5, 0.45, tx, 4.25, tz, { isMetal: true, reflect: false });
    const head = MeshBuilder.CreateBox('tower_head_' + idx, { width: 1.1, height: 0.35, depth: 0.7 }, scene);
    head.material = materials.steel;
    head.position.set(tx, 8.6, tz);
  });

  // ==================== PERIMETER WALLS & NORTH GATE ====================
  // West & East perimeter walls (3.2m high)
  const wallW = MeshBuilder.CreateBox('wall_west', { width: 0.5, height: 3.2, depth: 36 }, scene);
  wallW.material = materials.concrete;
  registerBox(wallW, 0.5, 3.2, 36, -12.75, 1.6, 0, { isMetal: false });

  const wallE = MeshBuilder.CreateBox('wall_east', { width: 0.5, height: 3.2, depth: 36 }, scene);
  wallE.material = materials.concrete;
  registerBox(wallE, 0.5, 3.2, 36, 12.75, 1.6, 0, { isMetal: false });

  // South wall
  const wallS = MeshBuilder.CreateBox('wall_south', { width: 25.5, height: 3.2, depth: 0.5 }, scene);
  wallS.material = materials.concrete;
  registerBox(wallS, 25.5, 3.2, 0.5, 0, 1.6, 17.75, { isMetal: false });

  // North wall with central closed steel Gate
  const wallNL = MeshBuilder.CreateBox('wall_nl', { width: 9.0, height: 3.2, depth: 0.5 }, scene);
  wallNL.material = materials.concrete;
  registerBox(wallNL, 9.0, 3.2, 0.5, -8.25, 1.6, -17.75, { isMetal: false });

  const wallNR = MeshBuilder.CreateBox('wall_nr', { width: 9.0, height: 3.2, depth: 0.5 }, scene);
  wallNR.material = materials.concrete;
  registerBox(wallNR, 9.0, 3.2, 0.5, 8.25, 1.6, -17.75, { isMetal: false });

  const gate = MeshBuilder.CreateBox('north_gate', { width: 7.5, height: 3.6, depth: 0.4 }, scene);
  gate.material = materials.steel;
  registerBox(gate, 7.5, 3.6, 0.4, 0, 1.8, -17.6, { isMetal: true });

  const gateHazard = MeshBuilder.CreateBox('gate_hazard', { width: 7.5, height: 0.38, depth: 0.44 }, scene);
  gateHazard.material = materials.hazard;
  gateHazard.position.set(0, 0.2, -17.6);

  const gateLamp = MeshBuilder.CreateBox('gate_lamp', { width: 0.8, height: 0.2, depth: 0.3 }, scene);
  gateLamp.material = eqLampMat;
  gateLamp.position.set(0, 3.85, -17.3);

  // ==================== DISTANT MOUNTAINS, TREELINE & FACTORY IN FOG ====================
  const mountainMat = new StandardMaterial('mountainMat', scene);
  mountainMat.diffuseColor = new Color3(0.32, 0.39, 0.47);
  mountainMat.specularColor = Color3.Black();

  const ridgeData: [number, number, number, number, number][] = [
    [-42, -62, 48, 22, 26],
    [10, -70, 56, 28, 30],
    [52, -58, 44, 19, 24],
    [-58, 12, 32, 16, 46],
    [58, -8, 32, 18, 50],
    [0, 68, 65, 18, 26]
  ];
  ridgeData.forEach(([mx, mz, mw, mh, md], idx) => {
    const m = MeshBuilder.CreateCylinder('ridge_' + idx, {
      diameterTop: mw * 0.22,
      diameterBottom: mw,
      height: mh,
      tessellation: 5
    }, scene);
    m.position.set(mx, mh * 0.45 - 1, mz);
    m.scaling.z = md / mw;
    m.material = mountainMat;
  });

  // Distant winter treeline silhouettes
  const treeMat = new StandardMaterial('treeMat', scene);
  treeMat.diffuseColor = new Color3(0.16, 0.23, 0.24);
  treeMat.specularColor = Color3.Black();
  for (let i = 0; i < 24; i++) {
    const angle = (i / 24) * Math.PI * 2;
    const dist = 32 + (i % 3) * 5;
    const tx = Math.cos(angle) * dist;
    const tz = Math.sin(angle) * dist;
    const h = 6.5 + (i % 4) * 1.8;
    const tree = MeshBuilder.CreateCylinder('tree_' + i, {
      diameterTop: 0.1,
      diameterBottom: 2.6,
      height: h,
      tessellation: 6
    }, scene);
    tree.position.set(tx, h * 0.5, tz);
    tree.material = treeMat;
  }

  // Distant factory complex in the winter fog beyond north gate
  const factoryMat = new StandardMaterial('factoryMat', scene);
  factoryMat.diffuseColor = new Color3(0.24, 0.28, 0.34);
  factoryMat.specularColor = Color3.Black();

  const facMain = MeshBuilder.CreateBox('factory_main', { width: 22, height: 9, depth: 12 }, scene);
  facMain.position.set(-6, 4.5, -36);
  facMain.material = factoryMat;

  for (const sx of [-11, -5]) {
    const stack = MeshBuilder.CreateCylinder('stack_' + sx, { diameter: 1.5, height: 17, tessellation: 10 }, scene);
    stack.position.set(sx, 8.5, -39);
    stack.material = factoryMat;
  }

  // ==================== SLANTED SNOWFALL (disappears on roofs) ====================
  const SNOW_COUNT = 260;
  const snowMatPart = new StandardMaterial('snowFlakeMat', scene);
  snowMatPart.diffuseColor = new Color3(0.92, 0.96, 1.0);
  snowMatPart.emissiveColor = new Color3(0.55, 0.62, 0.72);
  snowMatPart.specularColor = Color3.Black();
  snowMatPart.disableLighting = true;

  const baseFlake = MeshBuilder.CreatePlane('snowFlakeBase', { size: 0.055 }, scene);
  baseFlake.material = snowMatPart;
  baseFlake.billboardMode = Mesh.BILLBOARDMODE_ALL;
  baseFlake.isVisible = false;

  interface Flake {
    mesh: AbstractMesh;
    vx: number;
    vy: number;
    vz: number;
  }
  const flakes: Flake[] = [];

  function resetFlake(f: Flake, randomY = false): void {
    f.mesh.position.set(
      (Math.random() - 0.5) * 28,
      randomY ? Math.random() * 14 : 12 + Math.random() * 4,
      (Math.random() - 0.5) * 38
    );
  }

  for (let i = 0; i < SNOW_COUNT; i++) {
    const inst = baseFlake.createInstance('flake_' + i);
    const scale = 0.7 + Math.random() * 0.9;
    inst.scaling.setAll(scale);
    const f: Flake = {
      mesh: inst,
      vx: 1.3 + Math.random() * 0.7,
      vy: -(3.6 + Math.random() * 1.4),
      vz: 0.7 + Math.random() * 0.5
    };
    resetFlake(f, true);
    flakes.push(f);
  }

  function hitsRoof(p: Vector3): boolean {
    for (const box of ceilingBoxes) {
      if (p.x >= box.minX && p.x <= box.maxX && p.z >= box.minZ && p.z <= box.maxZ && p.y <= box.maxY && p.y >= box.minY - 0.2) {
        return true;
      }
    }
    return false;
  }

  function updateSnow(dt: number): void {
    for (const f of flakes) {
      f.mesh.position.x += f.vx * dt;
      f.mesh.position.y += f.vy * dt;
      f.mesh.position.z += f.vz * dt;
      if (f.mesh.position.y < 0.05 || hitsRoof(f.mesh.position)) {
        resetFlake(f, false);
      }
    }
  }

  function updateReflectionTargets(extraMeshes: AbstractMesh[]): void {
    mirrorTex.renderList = [...reflectionMeshes, ...extraMeshes];
  }

  return {
    materials,
    colliders,
    ceilingBoxes,
    shootableMeshes,
    reflectionMeshes,
    shadowGenerator: shadowGen,
    updateSnow,
    updateReflectionTargets,
    spawnPosition: new Vector3(-1.1, 0, 14.8),
    spawnYaw: Math.PI - 0.16 // Shielded by cont_spawn with peek lane into yard
  };
}
