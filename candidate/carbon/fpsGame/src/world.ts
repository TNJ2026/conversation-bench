import {
  AbstractMesh,
  Color3,
  DirectionalLight,
  HemisphericLight,
  Mesh,
  MeshBuilder,
  MirrorTexture,
  Plane,
  PointLight,
  Scene,
  ShadowGenerator,
  StandardMaterial,
  Texture,
  TransformNode,
  Vector3
} from '@babylonjs/core';
import { createDetailedContainer, createPatrolBot } from './models';
import type { MaterialLibrary } from './textures';
import type { BotEntity, OrientedBox2D, RoofZone } from './types';

export interface WorldBuildResult {
  colliders: OrientedBox2D[];
  roofZones: RoofZone[];
  bots: BotEntity[];
  shadowGen: ShadowGenerator;
  mirrorTex: MirrorTexture;
  waypoints: Vector3[];
  playerSpawn: Vector3;
  playerSpawnYaw: number;
}

export function buildSnowYardWorld(scene: Scene, mats: MaterialLibrary): WorldBuildResult {
  const colliders: OrientedBox2D[] = [];
  const roofZones: RoofZone[] = [];
  const mirrorList: AbstractMesh[] = [];

  // ==================== 1. ATMOSPHERE, WINTER FOG & LIGHTING ====================
  scene.clearColor.set(0.60, 0.67, 0.75, 1.0);
  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogColor = new Color3(0.62, 0.69, 0.77);
  scene.fogDensity = 0.0112; // Separates distant mountains/treeline/factory in winter mist while keeping 35m yard crisp

  // Cold Blue-Grey Sky Fill Light
  const hemiLight = new HemisphericLight('winterSkyLight', new Vector3(0.1, 1, 0.15), scene);
  hemiLight.diffuse = new Color3(0.68, 0.76, 0.88);
  hemiLight.groundColor = new Color3(0.28, 0.32, 0.38);
  hemiLight.intensity = 0.62;

  // Soft Diffused Winter Directional Sunlight + Real-Time Shadow Generator (controlled single caster!)
  const sunLight = new DirectionalLight('winterSun', new Vector3(0.42, -0.68, 0.60), scene);
  sunLight.position = new Vector3(-16, 26, -20);
  sunLight.diffuse = new Color3(0.95, 0.94, 0.92);
  sunLight.specular = new Color3(0.88, 0.90, 0.94);
  sunLight.intensity = 1.65;
  sunLight.shadowMinZ = 4;
  sunLight.shadowMaxZ = 62;

  const shadowGen = new ShadowGenerator(2048, sunLight);
  shadowGen.useBlurExponentialShadowMap = true;
  shadowGen.blurKernel = 18;
  shadowGen.bias = 0.0008;
  shadowGen.darkness = 0.28;

  // Warm localized accent lights at North Gate & West Equipment Shed (少量暖色局部灯光)
  const gateWarmLight = new PointLight('northGateLamp', new Vector3(0, 3.6, 16.4), scene);
  gateWarmLight.diffuse = new Color3(1.0, 0.68, 0.32);
  gateWarmLight.intensity = 2.4;
  gateWarmLight.range = 11.5;

  const shedWarmLight = new PointLight('shedWorkLamp', new Vector3(-9.4, 2.55, 0.4), scene);
  shedWarmLight.diffuse = new Color3(1.0, 0.72, 0.38);
  shedWarmLight.intensity = 2.1;
  shedWarmLight.range = 9.5;

  // ==================== 2. OPEN SKY DOME, DISTANT MOUNTAINS, TREELINE & FACTORY ====================
  const skyMat = new StandardMaterial('skyDomeMat', scene);
  skyMat.backFaceCulling = false;
  skyMat.disableLighting = true;
  skyMat.fogEnabled = false;
  skyMat.emissiveColor = new Color3(0.58, 0.66, 0.76);
  const skyDome = MeshBuilder.CreateSphere('skyDome', { diameter: 520, segments: 20 }, scene);
  skyDome.material = skyMat;
  skyDome.isPickable = false;

  // Overcast winter storm cloud bands overhead
  const cloudMat = new StandardMaterial('cloudBandMat', scene);
  cloudMat.backFaceCulling = false;
  cloudMat.disableLighting = true;
  cloudMat.fogEnabled = false;
  cloudMat.emissiveColor = new Color3(0.46, 0.52, 0.60);
  cloudMat.alpha = 0.55;
  for (let i = 0; i < 6; i++) {
    const cloud = MeshBuilder.CreateDisc(`cloudLayer_${i}`, { radius: 65 + i * 14, tessellation: 16 }, scene);
    cloud.rotation.x = -Math.PI / 2;
    cloud.position.set(Math.cos(i * 1.1) * 45, 58 + (i % 3) * 7, Math.sin(i * 1.3) * 52);
    cloud.material = cloudMat;
    cloud.isPickable = false;
  }

  // Distant Snow-Clad Mountain Ridges (远山)
  const ridgeMat = new StandardMaterial('mountainRidgeMat', scene);
  ridgeMat.diffuseColor = new Color3(0.64, 0.70, 0.78);
  ridgeMat.emissiveColor = new Color3(0.24, 0.28, 0.34);
  ridgeMat.specularColor = Color3.Black();
  for (let i = 0; i < 18; i++) {
    const ang = (i / 18) * Math.PI * 2;
    const dist = 135 + (i % 3) * 28;
    const peakH = 26 + ((i * 17) % 24);
    const peak = MeshBuilder.CreateCylinder(
      `mountain_${i}`,
      { diameterTop: 2, diameterBottom: 68 + (i % 4) * 16, height: peakH, tessellation: 6 },
      scene
    );
    peak.position.set(Math.cos(ang) * dist, peakH * 0.42 - 2, Math.sin(ang) * dist);
    peak.rotation.y = ang * 0.7;
    peak.material = ridgeMat;
    peak.isPickable = false;
  }

  // Boreal Conifer Treeline Ring (林线 — multi-tiered snow-dusted spruces)
  const treeMat = new StandardMaterial('treelineMat', scene);
  treeMat.diffuseColor = new Color3(0.15, 0.21, 0.22);
  treeMat.specularColor = Color3.Black();
  for (let i = 0; i < 48; i++) {
    const ang = (i / 48) * Math.PI * 2;
    const dist = 48 + (i % 5) * 7.5;
    const tx = Math.cos(ang) * dist;
    const tz = Math.sin(ang) * dist;
    const baseH = 6.5 + (i % 4) * 2.0;
    for (let tier = 0; tier < 2; tier++) {
      const pine = MeshBuilder.CreateCylinder(
        `pine_${i}_${tier}`,
        { diameterTop: 0.15, diameterBottom: (3.6 - tier * 1.1), height: baseH * 0.68, tessellation: 7 },
        scene
      );
      pine.position.set(tx, baseH * (0.30 + tier * 0.34), tz);
      pine.material = treeMat;
      pine.isPickable = false;
    }
  }

  // Distant Fog-Shrouded Industrial Relay Plant, Sawtooth Roofs, Silos & Gantry Crane (冬雾中的厂房)
  const plantMat = new StandardMaterial('distantPlantMat', scene);
  plantMat.diffuseColor = new Color3(0.30, 0.35, 0.42);
  plantMat.specularColor = Color3.Black();

  const mainHall = MeshBuilder.CreateBox('distantFactoryHall', { width: 26, height: 10.5, depth: 15 }, scene);
  mainHall.position.set(-19, 5.2, 64);
  mainHall.material = plantMat;
  mainHall.isPickable = false;

  for (let r = 0; r < 4; r++) {
    const sawRoof = MeshBuilder.CreateCylinder(
      `sawtooth_${r}`,
      { diameter: 6.8, height: 15, tessellation: 3 },
      scene
    );
    sawRoof.rotation.x = Math.PI / 2;
    sawRoof.position.set(-28 + r * 6.2, 11.2, 64);
    sawRoof.material = plantMat;
    sawRoof.isPickable = false;
  }

  for (let s = 0; s < 3; s++) {
    const silo = MeshBuilder.CreateCylinder(`distantSilo_${s}`, { diameter: 5.8, height: 16.5, tessellation: 14 }, scene);
    silo.position.set(14 + s * 6.8, 8.2, 62 + (s % 2) * 4);
    silo.material = plantMat;
    silo.isPickable = false;
  }

  const craneBridge = MeshBuilder.CreateBox('distantCraneBridge', { width: 22, height: 1.4, depth: 1.6 }, scene);
  craneBridge.position.set(2, 16.5, 68);
  craneBridge.material = plantMat;
  craneBridge.isPickable = false;

  const stack = MeshBuilder.CreateCylinder('distantStack', { diameterTop: 1.6, diameterBottom: 3.1, height: 30, tessellation: 12 }, scene);
  stack.position.set(-28, 15, 68);
  stack.material = plantMat;
  stack.isPickable = false;

  // Outer snow apron outside yard walls
  const outerSnow = MeshBuilder.CreateGround('outerSnowApron', { width: 320, height: 320 }, scene);
  outerSnow.position.y = -0.06;
  outerSnow.material = mats.snowCapMat;
  outerSnow.isPickable = false;

  // ==================== 3. 25x35m YARD GROUND & REAL-TIME PLANAR PUDDLE REFLECTION ====================
  const yardGround = MeshBuilder.CreateGround('yardGround', { width: 25, height: 35, subdivisions: 2 }, scene);
  yardGround.material = mats.groundMat;
  yardGround.receiveShadows = true;
  yardGround.metadata = { cover: true, surface: 'concrete' };

  // Local Real-Time Planar Reflection Mesh (512px MirrorTexture, updated every 2nd frame!)
  const puddlePlane = MeshBuilder.CreateGround('puddleMirrorPlane', { width: 25, height: 35 }, scene);
  puddlePlane.position.y = 0.008;
  puddlePlane.isPickable = false;

  const mirrorTex = new MirrorTexture('yardPuddleMirror', 512, scene, true);
  mirrorTex.mirrorPlane = new Plane(0, -1, 0, 0.008);
  mirrorTex.adaptiveBlurKernel = 8;
  mirrorTex.refreshRate = 2; // Controlled update frequency for crisp 60fps performance
  mirrorList.push(skyDome);

  const puddleMat = new StandardMaterial('puddleReflMat', scene);
  puddleMat.diffuseColor = new Color3(0.06, 0.08, 0.11);
  puddleMat.specularColor = new Color3(0.25, 0.30, 0.35);
  puddleMat.reflectionTexture = mirrorTex;
  puddleMat.opacityTexture = mats.puddleMaskTex;
  mirrorTex.level = 0.62;
  puddlePlane.material = puddleMat;

  // Crushed ice & slush islands breaking up puddle borders (碎冰和雪泥打散反射边缘)
  const iceClusters: Array<[number, number, number, number]> = [
    [2.3, -2.8, 0.85, 0.55],
    [-0.2, -0.4, 0.72, 0.48],
    [1.6, 0.5, 0.92, 0.60],
    [-2.8, 3.4, 0.78, 0.52],
    [-0.6, 5.6, 0.95, 0.62]
  ];
  iceClusters.forEach(([ix, iz, sx, sz], idx) => {
    const ice = MeshBuilder.CreateCylinder(
      `crushedIce_${idx}`,
      { diameter: 1.0, height: 0.026, tessellation: 7 },
      scene
    );
    ice.scaling.set(sx, 1, sz);
    ice.position.set(ix, 0.014, iz);
    ice.rotation.y = idx * 1.1;
    ice.material = mats.iceSlushMat;
    ice.isPickable = false;
  });

  // Helper to add axis-aligned solid box structure + collider + optional snow cap
  const addSolidStructure = (
    id: string,
    cx: number,
    cy: number,
    cz: number,
    w: number,
    h: number,
    d: number,
    mat: AbstractMesh['material'],
    surface: 'concrete' | 'metal',
    snowCapH = 0,
    castShadow = true,
    blocksMove = true
  ): Mesh => {
    const mesh = MeshBuilder.CreateBox(id, { width: w, height: h, depth: d }, scene);
    mesh.position.set(cx, cy, cz);
    mesh.material = mat;
    mesh.receiveShadows = true;
    mesh.metadata = { cover: true, surface };
    if (castShadow) shadowGen.addShadowCaster(mesh);
    mirrorList.push(mesh);

    colliders.push({
      id,
      cx,
      cz,
      halfX: w / 2,
      halfZ: d / 2,
      yaw: 0,
      cosY: 1,
      sinY: 0,
      minY: cy - h / 2,
      maxY: cy + h / 2,
      blocksMovement: blocksMove
    });

    if (snowCapH > 0) {
      const cap = MeshBuilder.CreateBox(`${id}_snow`, { width: w + 0.06, height: snowCapH, depth: d + 0.06 }, scene);
      cap.position.set(cx, cy + h / 2 + snowCapH * 0.45, cz);
      cap.material = mats.snowCapMat;
      cap.receiveShadows = true;
      cap.isPickable = false;
    }
    return mesh;
  };

  // ==================== 4. PERIMETER WALLS (围墙) & BLAST GATES (闸门) ====================
  // East & West concrete walls (Z: -17.5..+17.5, X = +-12.5)
  addSolidStructure('wallWest', -12.5, 1.65, 0, 0.5, 3.3, 35.4, mats.concreteWall, 'concrete', 0.14);
  addSolidStructure('wallEast', 12.5, 1.65, 0, 0.5, 3.3, 35.4, mats.concreteWall, 'concrete', 0.14);

  // South Perimeter Wall + Dispatch Gate behind spawn (Z = -17.5)
  addSolidStructure('wallSouthL', -8.0, 1.65, -17.5, 9.2, 3.3, 0.5, mats.concreteWall, 'concrete', 0.15);
  addSolidStructure('wallSouthR', 8.0, 1.65, -17.5, 9.2, 3.3, 0.5, mats.concreteWall, 'concrete', 0.15);
  addSolidStructure('gateSouth', 0, 1.85, -17.55, 6.8, 3.7, 0.35, mats.rustedSteel, 'metal', 0.12);
  addSolidStructure('gateSouthHazard', 0, 0.35, -17.34, 6.6, 0.45, 0.08, mats.hazardSteel, 'metal', 0, false, false);

  // North Perimeter Wall + Heavy Relay Blast Gate (Z = +17.5) with warm amber beacon lamps
  addSolidStructure('wallNorthL', -8.2, 1.65, 17.5, 8.8, 3.3, 0.5, mats.concreteWall, 'concrete', 0.15);
  addSolidStructure('wallNorthR', 8.2, 1.65, 17.5, 8.8, 3.3, 0.5, mats.concreteWall, 'concrete', 0.15);
  addSolidStructure('gateNorth', 0, 2.0, 17.55, 7.6, 4.0, 0.4, mats.rustedSteel, 'metal', 0.16);
  addSolidStructure('gateNorthHazard', 0, 0.42, 17.30, 7.4, 0.52, 0.08, mats.hazardSteel, 'metal', 0, false, false);

  const warmLampMat = new StandardMaterial('warmLampEmissive', scene);
  warmLampMat.disableLighting = true;
  warmLampMat.emissiveColor = new Color3(1.0, 0.72, 0.32);

  for (const gx of [-3.4, 3.4]) {
    const lamp = MeshBuilder.CreateBox(`northGateBeacon_${gx}`, { width: 0.36, height: 0.22, depth: 0.24 }, scene);
    lamp.position.set(gx, 3.65, 17.25);
    lamp.material = warmLampMat;
    lamp.isPickable = false;
  }

  // ==================== 5. CENTRAL YARD CONTAINERS & CONCRETE COLUMNS ====================
  // Spawn Shelter Container (Teal): shields player spawn at (-2.0, -14.2) from direct sightlines!
  createDetailedContainer(
    'containerSpawnCover',
    new Vector3(-2.1, 0, -10.4),
    Math.PI / 2 + 0.08,
    false,
    0.15,
    scene,
    mats,
    shadowGen,
    colliders,
    roofZones,
    mirrorList
  );

  // South-East Angled Rust-Orange Container
  createDetailedContainer(
    'containerSE',
    new Vector3(4.8, 0, -8.8),
    0.22,
    true,
    0.13,
    scene,
    mats,
    shadowGen,
    colliders,
    roofZones,
    mirrorList
  );

  // Central-North Angled Rust-Orange Container (iconic mid-yard landmark reflected in puddles!)
  createDetailedContainer(
    'containerNorthMid',
    new Vector3(2.4, 0, 7.6),
    -0.32,
    true,
    0.16,
    scene,
    mats,
    shadowGen,
    colliders,
    roofZones,
    mirrorList
  );

  // North-West Teal Container framing northern flank
  createDetailedContainer(
    'containerNW',
    new Vector3(-5.8, 0, 11.2),
    0.14,
    false,
    0.17,
    scene,
    mats,
    shadowGen,
    colliders,
    roofZones,
    mirrorList
  );

  // 4 Reinforced Concrete Columns (混凝土柱) in Central Yard with yellow hazard bases
  const pillarCoords: Array<[number, number]> = [
    [-3.6, -3.2],
    [3.5, -1.2],
    [-3.4, 4.4],
    [4.4, 12.2]
  ];
  pillarCoords.forEach(([px, pz], idx) => {
    addSolidStructure(`pillar_${idx}`, px, 1.9, pz, 0.92, 3.8, 0.92, mats.concretePillar, 'concrete', 0.12);
    const baseCollar = MeshBuilder.CreateBox(`pillarCollar_${idx}`, { width: 0.98, height: 0.48, depth: 0.98 }, scene);
    baseCollar.position.set(px, 0.24, pz);
    baseCollar.material = mats.hazardSteel;
    baseCollar.isPickable = false;
    baseCollar.receiveShadows = true;
  });

  // Low Concrete Jersey Barriers providing chest-high tactical cover (great for ADS peeking!)
  addSolidStructure('barrierMidW', -0.4, 0.58, -5.6, 2.4, 1.16, 0.55, mats.concretePillar, 'concrete', 0.08);
  addSolidStructure('barrierMidE', 1.8, 0.58, 2.2, 0.55, 1.16, 2.5, mats.concretePillar, 'concrete', 0.08);

  // ==================== 6. WEST FLANK: ROOFED EQUIPMENT SHED (设备间) & PIPELINES (管线) ====================
  // Shed footprint: X in [-11.8, -7.2], Z in [-4.0, +4.4], local corrugated steel roof at Y = 2.85m
  addSolidStructure('shedBackWall', -11.7, 1.42, 0.2, 0.32, 2.84, 8.4, mats.concreteWall, 'concrete', 0);
  // Front wall split into two halves leaving a tactical doorway at Z = -0.8..+1.4, plus side doorways!
  addSolidStructure('shedFrontS', -7.3, 1.42, -2.5, 0.32, 2.84, 3.0, mats.concreteWall, 'concrete', 0);
  addSolidStructure('shedFrontN', -7.3, 1.42, 2.9, 0.32, 2.84, 3.0, mats.concreteWall, 'concrete', 0);
  addSolidStructure('shedEndS', -8.8, 1.42, -3.9, 2.6, 2.84, 0.32, mats.concreteWall, 'concrete', 0);
  addSolidStructure('shedEndN', -8.8, 1.42, 4.3, 2.6, 2.84, 0.32, mats.concreteWall, 'concrete', 0);

  // Shed Local Roof Canopy (设备间局部顶棚: blocks falling snow & casts shade)
  const shedRoof = MeshBuilder.CreateBox('shedRoofSlab', { width: 5.0, height: 0.22, depth: 8.8 }, scene);
  shedRoof.position.set(-9.5, 2.95, 0.2);
  shedRoof.material = mats.rustedSteel;
  shedRoof.receiveShadows = true;
  shedRoof.metadata = { cover: true, surface: 'metal' };
  shadowGen.addShadowCaster(shedRoof);
  mirrorList.push(shedRoof);

  const shedRoofSnow = MeshBuilder.CreateBox('shedRoofSnow', { width: 4.9, height: 0.18, depth: 8.7 }, scene);
  shedRoofSnow.position.set(-9.5, 3.14, 0.2);
  shedRoofSnow.material = mats.snowCapMat;
  shedRoofSnow.isPickable = false;

  roofZones.push({
    minX: -12.0,
    maxX: -7.0,
    minZ: -4.2,
    maxZ: 4.6,
    undersideY: 2.84,
    topY: 3.25
  });

  // Interior Relay Switchgear Cabinet & Warm Lamp inside Equipment Shed
  addSolidStructure('shedRelayCabinet', -10.8, 0.95, 0.3, 0.9, 1.9, 2.2, mats.rustedSteel, 'metal', 0);
  const shedBulb = MeshBuilder.CreateBox('shedWarmFixture', { width: 0.28, height: 0.12, depth: 0.65 }, scene);
  shedBulb.position.set(-9.4, 2.76, 0.4);
  shedBulb.material = warmLampMat;
  shedBulb.isPickable = false;

  // Overhead Insulated Industrial Pipelines (管线) running from Equipment Shed north & south
  for (const pipeY of [2.35, 2.68]) {
    const pipeRun = MeshBuilder.CreateCylinder(`westPipe_${pipeY}`, { diameter: 0.26, height: 22.0, tessellation: 12 }, scene);
    pipeRun.rotation.x = Math.PI / 2;
    pipeRun.position.set(-8.2, pipeY, 2.0);
    pipeRun.material = mats.galvanizedPipe;
    pipeRun.receiveShadows = true;
    pipeRun.metadata = { cover: true, surface: 'metal' };
    shadowGen.addShadowCaster(pipeRun);
  }
  for (const supportZ of [-8.0, 7.2, 12.2]) {
    addSolidStructure(`pipeStanchion_${supportZ}`, -8.2, 1.35, supportZ, 0.34, 2.7, 0.34, mats.rustedSteel, 'metal', 0.06);
  }

  // ==================== 7. EAST FLANK: LOW-CLEARANCE MAINTENANCE GANTRY (低顶检修架) ====================
  // Footprint: X in [6.8, 11.4], Z in [-3.2, +4.8]
  // CRITICAL: Ceiling underside at Y = 1.44m!
  // Standing player height = 1.72m (cannot enter standing; must crouch Ctrl -> 1.12m!).
  // Releasing Ctrl underneath keeps player crouched until exiting [6.8..11.4, -3.2..4.8]!
  const gantryPosts: Array<[number, number]> = [
    [7.0, -3.0], [11.2, -3.0],
    [7.0, 0.9], [11.2, 0.9],
    [7.0, 4.6], [11.2, 4.6]
  ];
  gantryPosts.forEach(([gx, gz], idx) => {
    addSolidStructure(`gantryPost_${idx}`, gx, 1.05, gz, 0.28, 2.10, 0.28, mats.hazardSteel, 'metal', 0.05);
  });

  // Low-Clearance Gantry Deck & Roof Canopy (underside Y = 1.44m, top Y = 2.05m)
  const gantryDeck = MeshBuilder.CreateBox('gantryLowDeck', { width: 4.6, height: 0.42, depth: 8.0 }, scene);
  gantryDeck.position.set(9.1, 1.65, 0.8);
  gantryDeck.material = mats.rustedSteel;
  gantryDeck.receiveShadows = true;
  gantryDeck.metadata = { cover: true, surface: 'metal' };
  shadowGen.addShadowCaster(gantryDeck);
  mirrorList.push(gantryDeck);

  // Hazard clearance warning bar along front & ends ("LOW CLEARANCE 1.4m")
  const clearanceBarS = MeshBuilder.CreateBox('gantryWarnS', { width: 4.6, height: 0.16, depth: 0.12 }, scene);
  clearanceBarS.position.set(9.1, 1.52, -3.18);
  clearanceBarS.material = mats.hazardSteel;
  clearanceBarS.isPickable = false;

  const clearanceBarN = MeshBuilder.CreateBox('gantryWarnN', { width: 4.6, height: 0.16, depth: 0.12 }, scene);
  clearanceBarN.position.set(9.1, 1.52, 4.78);
  clearanceBarN.material = mats.hazardSteel;
  clearanceBarN.isPickable = false;

  const gantrySnow = MeshBuilder.CreateBox('gantryRoofSnow', { width: 4.5, height: 0.16, depth: 7.9 }, scene);
  gantrySnow.position.set(9.1, 1.94, 0.8);
  gantrySnow.material = mats.snowCapMat;
  gantrySnow.isPickable = false;

  // Register height-aware collider (minY = 1.44, maxY = 2.02): blocks standing player (top=1.74 > 1.44), allows crouched (top=1.14 < 1.44)!
  colliders.push({
    id: 'eastLowGantryCeiling',
    cx: 9.1,
    cz: 0.8,
    halfX: 2.30,
    halfZ: 4.00,
    yaw: 0,
    cosY: 1,
    sinY: 0,
    minY: 1.44,
    maxY: 2.05,
    blocksMovement: true
  });

  roofZones.push({
    minX: 6.75,
    maxX: 11.45,
    minZ: -3.25,
    maxZ: 4.85,
    undersideY: 1.44,
    topY: 2.06
  });

  // ==================== 8. FLOODLIGHT TOWERS (照明塔) ====================
  const towerPositions: Array<[number, number, number]> = [
    [-11.0, 15.2, 0.6],
    [11.0, -14.8, -2.5]
  ];
  towerPositions.forEach(([tx, tz, rotY], idx) => {
    addSolidStructure(`lightTowerBase_${idx}`, tx, 0.6, tz, 0.9, 1.2, 0.9, mats.concretePillar, 'concrete', 0.08);
    const mast = MeshBuilder.CreateCylinder(`lightTowerMast_${idx}`, { diameterTop: 0.22, diameterBottom: 0.38, height: 9.2, tessellation: 10 }, scene);
    mast.position.set(tx, 5.2, tz);
    mast.material = mats.galvanizedPipe;
    mast.metadata = { cover: true, surface: 'metal' };
    shadowGen.addShadowCaster(mast);
    mirrorList.push(mast);

    const headBar = MeshBuilder.CreateBox(`lightTowerBar_${idx}`, { width: 1.8, height: 0.18, depth: 0.24 }, scene);
    headBar.position.set(tx, 9.7, tz);
    headBar.rotation.y = rotY;
    headBar.material = mats.rustedSteel;
    headBar.isPickable = false;

    const floodLamp = MeshBuilder.CreateBox(`lightTowerLamp_${idx}`, { width: 1.4, height: 0.32, depth: 0.14 }, scene);
    floodLamp.position.set(tx, 9.55, tz);
    floodLamp.rotation.y = rotY;
    floodLamp.rotation.x = 0.45;
    floodLamp.material = warmLampMat;
    floodLamp.isPickable = false;
  });

  // ==================== 9. NAVIGATION WAYPOINT GRAPH & 4 PATROL ROBOTS ====================
  const waypoints: Vector3[] = [
    new Vector3(-5.2, 0, -7.2),
    new Vector3(0.4, 0, -7.2),
    new Vector3(5.6, 0, -5.2),
    new Vector3(-5.2, 0, -0.8),
    new Vector3(0.2, 0, -1.2),
    new Vector3(5.2, 0, 0.8),
    new Vector3(-9.5, 0, 0.2),  // Inside West Equipment Shed
    new Vector3(-9.5, 0, 6.8),
    new Vector3(-5.2, 0, 6.2),
    new Vector3(-0.8, 0, 5.2),
    new Vector3(5.6, 0, 6.2),
    new Vector3(-1.8, 0, 12.2),
    new Vector3(2.2, 0, 13.4),
    new Vector3(8.6, 0, 9.8),
    new Vector3(8.8, 0, -8.2),
    new Vector3(-8.8, 0, -8.4)
  ];

  const botConfigs: Array<{ id: string; spawn: Vector3; yaw: number; route: Vector3[] }> = [
    {
      id: 'UNIT-01',
      spawn: new Vector3(-0.8, 0, 3.6),
      yaw: Math.PI,
      route: [
        new Vector3(-0.8, 0, 3.6),
        new Vector3(0.4, 0, -2.2),
        new Vector3(-5.0, 0, -1.0),
        new Vector3(-4.8, 0, 5.8)
      ]
    },
    {
      id: 'UNIT-02',
      spawn: new Vector3(5.6, 0, 5.8),
      yaw: -Math.PI * 0.75,
      route: [
        new Vector3(5.6, 0, 5.8),
        new Vector3(5.2, 0, -4.6),
        new Vector3(8.8, 0, -7.8),
        new Vector3(8.6, 0, 9.6)
      ]
    },
    {
      id: 'UNIT-03',
      spawn: new Vector3(-9.4, 0, 5.8),
      yaw: 0,
      route: [
        new Vector3(-9.4, 0, 5.8),
        new Vector3(-9.5, 0, 0.2),
        new Vector3(-8.8, 0, -7.8),
        new Vector3(-5.2, 0, -0.8)
      ]
    },
    {
      id: 'UNIT-04',
      spawn: new Vector3(1.8, 0, 13.2),
      yaw: Math.PI,
      route: [
        new Vector3(1.8, 0, 13.2),
        new Vector3(-2.2, 0, 11.8),
        new Vector3(-0.8, 0, 5.4),
        new Vector3(6.8, 0, 11.2)
      ]
    }
  ];

  const bots = botConfigs.map((cfg) =>
    createPatrolBot(cfg.id, cfg.spawn, cfg.yaw, cfg.route, scene, mats, shadowGen, mirrorList)
  );

  // Assign mirror renderList (bounded set of hero meshes + all 4 robots for real-time puddle reflections!)
  mirrorTex.renderList = mirrorList;

  return {
    colliders,
    roofZones,
    bots,
    shadowGen,
    mirrorTex,
    waypoints,
    playerSpawn: new Vector3(-4.4, 0, -14.2), // Sheltered behind left edge of containerSpawnCover with diagonal yard vista!
    playerSpawnYaw: 0.16 // Angled slightly toward central yard while protected by cover
  };
}
