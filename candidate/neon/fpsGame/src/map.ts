import { Scene } from '@babylonjs/core/scene';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Plane } from '@babylonjs/core/Maths/math.plane';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { MirrorTexture } from '@babylonjs/core/Materials/Textures/mirrorTexture';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import { PointLight } from '@babylonjs/core/Lights/pointLight';
import type { MaterialLibrary } from './textures';
import type { AABB, CoverMetadata, NavGrid, RoofZone, SurfaceType } from './types';

export interface YardMapData {
  colliders: AABB[];
  roofZones: RoofZone[];
  coverMeshes: AbstractMesh[];
  mirrorTexture: MirrorTexture;
  navGrid: NavGrid;
  playerSpawn: Vector3;
  robotPatrols: Vector3[][];
  shadowCasters: AbstractMesh[];
}

export const YARD_HALF_X = 12.5;
export const YARD_HALF_Z = 17.5;

export function buildWinterYardMap(
  scene: Scene,
  mats: MaterialLibrary,
  shadowGen: ShadowGenerator
): YardMapData {
  const colliders: AABB[] = [];
  const roofZones: RoofZone[] = [];
  const coverMeshes: AbstractMesh[] = [];
  const shadowCasters: AbstractMesh[] = [];
  const reflectables: AbstractMesh[] = [];

  const registerCover = (
    mesh: AbstractMesh,
    surface: SurfaceType,
    castShadow = true,
    reflect = true
  ) => {
    const meta: CoverMetadata = { isCover: true, surface };
    mesh.metadata = meta;
    mesh.isPickable = true;
    mesh.receiveShadows = true;
    coverMeshes.push(mesh);
    if (castShadow) {
      shadowGen.addShadowCaster(mesh, false);
      shadowCasters.push(mesh);
    }
    if (reflect) {
      reflectables.push(mesh);
    }
  };

  const addBoxCollider = (
    cx: number,
    cy: number,
    cz: number,
    w: number,
    h: number,
    d: number,
    surface: SurfaceType,
    label?: string
  ) => {
    colliders.push({
      minX: cx - w * 0.5,
      maxX: cx + w * 0.5,
      minY: cy - h * 0.5,
      maxY: cy + h * 0.5,
      minZ: cz - d * 0.5,
      maxZ: cz + d * 0.5,
      surface,
      label
    });
  };

  // ============================================================
  // 1. OPEN-AIR OVERCAST SKY DOME + DISTANT MOUNTAINS + FACTORIES
  // ============================================================
  const skyDome = MeshBuilder.CreateSphere('skyDome', { diameter: 260, segments: 24 }, scene);
  const skyMat = new StandardMaterial('skyMat', scene);
  skyMat.backFaceCulling = false;
  skyMat.disableLighting = true;
  skyMat.fogEnabled = false;
  const skyTex = new DynamicTexture('skyTex', { width: 512, height: 256 }, scene, false);
  const sctx = skyTex.getContext();
  const sgrad = sctx.createLinearGradient(0, 0, 0, 256);
  sgrad.addColorStop(0.0, '#495f76');
  sgrad.addColorStop(0.28, '#72899f');
  sgrad.addColorStop(0.46, '#a9bbc9');
  sgrad.addColorStop(0.54, '#c7d4df');
  sgrad.addColorStop(1.0, '#6a7886');
  sctx.fillStyle = sgrad;
  sctx.fillRect(0, 0, 512, 256);
  // Subtle overcast cloud strata
  for (let i = 0; i < 36; i++) {
    const cx = (i * 73) % 512;
    const cy = 18 + ((i * 37) % 92);
    const rx = 34 + (i % 5) * 18;
    const ry = 8 + (i % 3) * 5;
    const g = sctx.createRadialGradient(cx, cy, 2, cx, cy, rx);
    g.addColorStop(0, i % 2 === 0 ? 'rgba(225,236,246,0.22)' : 'rgba(62,79,98,0.2)');
    g.addColorStop(1, 'rgba(130,150,170,0)');
    sctx.save();
    sctx.translate(cx, cy);
    sctx.scale(1, ry / rx);
    sctx.fillStyle = g;
    sctx.beginPath();
    sctx.arc(0, 0, rx, 0, Math.PI * 2);
    sctx.fill();
    sctx.restore();
  }
  skyTex.update();
  skyMat.emissiveTexture = skyTex;
  skyDome.material = skyMat;
  skyDome.isPickable = false;
  reflectables.push(skyDome);

  // Distant winter mountain ring, treeline silhouettes & misty industrial skyline
  const ridgeMat = new StandardMaterial('ridgeMat', scene);
  ridgeMat.diffuseColor = new Color3(0.42, 0.5, 0.59);
  ridgeMat.specularColor = Color3.Black();
  ridgeMat.emissiveColor = new Color3(0.16, 0.21, 0.27);

  const treeMat = new StandardMaterial('treeMat', scene);
  treeMat.diffuseColor = new Color3(0.14, 0.2, 0.23);
  treeMat.specularColor = Color3.Black();

  const factoryMat = new StandardMaterial('factoryMat', scene);
  factoryMat.diffuseColor = new Color3(0.28, 0.34, 0.41);
  factoryMat.specularColor = Color3.Black();

  // Mountain peaks around horizon
  for (let i = 0; i < 18; i++) {
    const ang = (i / 18) * Math.PI * 2;
    const dist = 82 + (i % 3) * 14;
    const h = 18 + (i % 4) * 9;
    const w = 28 + (i % 3) * 12;
    const peak = MeshBuilder.CreateCylinder(
      'mountain_' + i,
      { diameterTop: 2.5, diameterBottom: w, height: h, tessellation: 5 },
      scene
    );
    peak.position.set(Math.cos(ang) * dist, h * 0.42 - 2, Math.sin(ang) * dist);
    peak.rotation.y = i * 0.7;
    peak.material = ridgeMat;
    peak.isPickable = false;
  }

  // Winter conifer treeline silhouettes
  for (let i = 0; i < 42; i++) {
    const ang = (i / 42) * Math.PI * 2 + 0.04;
    const dist = 36 + (i % 4) * 5;
    const h = 6.5 + (i % 3) * 2.8;
    const tree = MeshBuilder.CreateCylinder(
      'pine_' + i,
      { diameterTop: 0.2, diameterBottom: 2.8 + (i % 2) * 0.9, height: h, tessellation: 5 },
      scene
    );
    tree.position.set(Math.cos(ang) * dist, h * 0.5 - 0.3, Math.sin(ang) * dist);
    tree.material = treeMat;
    tree.isPickable = false;
  }

  // Distant winter-fogged industrial factories & silos
  const factorySpecs: [number, number, number, number, number][] = [
    [-34, -46, 18, 12, 10],
    [22, -48, 22, 14, 12],
    [36, -24, 12, 11, 16],
    [-38, 12, 14, 10, 18],
    [28, 38, 18, 9, 11]
  ];
  factorySpecs.forEach(([fx, fz, fw, fh, fd], idx) => {
    const b = MeshBuilder.CreateBox('factory_' + idx, { width: fw, height: fh, depth: fd }, scene);
    b.position.set(fx, fh * 0.5 - 0.5, fz);
    b.material = factoryMat;
    b.isPickable = false;
    // Smokestack
    const stack = MeshBuilder.CreateCylinder(
      'stack_' + idx,
      { diameterTop: 1.4, diameterBottom: 2.1, height: fh + 9, tessellation: 8 },
      scene
    );
    stack.position.set(fx + fw * 0.3, (fh + 9) * 0.5, fz - fd * 0.25);
    stack.material = factoryMat;
    stack.isPickable = false;
  });

  // ============================================================
  // 2. GROUND & SHALLOW WET PUDDLES (REAL-TIME PLANAR REFLECTION)
  // ============================================================
  const ground = MeshBuilder.CreateGround(
    'yardGround',
    { width: YARD_HALF_X * 2, height: YARD_HALF_Z * 2, subdivisions: 8 },
    scene
  );
  ground.material = mats.ground;
  ground.receiveShadows = true;
  ground.isPickable = true;
  ground.metadata = { isCover: true, surface: 'snow' } as CoverMetadata;
  coverMeshes.push(ground);

  // Outer snow apron beyond perimeter walls so no void is ever visible
  const outerGround = MeshBuilder.CreateGround('outerSnow', { width: 220, height: 220 }, scene);
  outerGround.position.y = -0.06;
  outerGround.material = mats.snow;
  outerGround.isPickable = false;

  // Real-time planar MirrorTexture for shallow meltwater puddles (512x512, updated every 2 frames)
  const mirrorTexture = new MirrorTexture('puddleMirror', 512, scene, true);
  mirrorTexture.mirrorPlane = new Plane(0, -1, 0, 0.018);
  mirrorTexture.level = 0.72;
  mirrorTexture.adaptiveBlurKernel = 8;
  mirrorTexture.refreshRate = 2; // Update every 2 frames to control GPU cost

  const puddleMat = new PBRMaterial('puddleMat', scene);
  puddleMat.albedoColor = new Color3(0.06, 0.08, 0.11);
  puddleMat.metallic = 0.12;
  puddleMat.roughness = 0.08;
  puddleMat.reflectionTexture = mirrorTexture;
  puddleMat.alpha = 0.84;

  const puddleSpecs: [number, number, number, number][] = [
    [0.1, 2.2, 4.4, 3.2],
    [-2.0, -4.6, 3.8, 2.8],
    [2.6, -1.2, 3.2, 2.6]
  ];

  puddleSpecs.forEach(([px, pz, pw, pd], idx) => {
    const pMesh = MeshBuilder.CreateDisc(
      'puddle_' + idx,
      { radius: 0.5, tessellation: 18 },
      scene
    );
    pMesh.rotation.x = Math.PI * 0.5;
    pMesh.scaling.set(pw, pd, 1);
    pMesh.position.set(px, 0.018, pz);
    pMesh.material = puddleMat;
    pMesh.receiveShadows = true;
    pMesh.isPickable = false;

    // Broken ice & slush rim patches around puddle edges to break up reflection border
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * Math.PI * 2 + idx * 0.5;
      const shard = MeshBuilder.CreateDisc(
        `puddle_ice_${idx}_${k}`,
        { radius: 0.32 + (k % 3) * 0.14, tessellation: 6 },
        scene
      );
      shard.rotation.x = Math.PI * 0.5;
      shard.rotation.y = a;
      shard.position.set(
        px + Math.cos(a) * pw * 0.44,
        0.022,
        pz + Math.sin(a) * pd * 0.44
      );
      shard.material = mats.iceSlush;
      shard.isPickable = false;
    }
  });

  // ============================================================
  // 3. HELPER: DETAILED SHIPPING CONTAINER (RIBS, LOCK RODS, SNOW)
  // ============================================================
  const addContainer = (
    name: string,
    cx: number,
    cz: number,
    width: number,
    depth: number,
    height: number,
    mat: PBRMaterial
  ) => {
    const root = new TransformNode(name + '_root', scene);
    root.position.set(cx, 0, cz);

    const body = MeshBuilder.CreateBox(name, { width, height, depth }, scene);
    body.position.set(cx, height * 0.5, cz);
    body.material = mat;
    registerCover(body, 'metal', true, true);
    addBoxCollider(cx, height * 0.5, cz, width, height, depth, 'metal', name);

    // Corner castings & vertical door locking rods on ends
    const endIsZ = width >= depth;
    const corners: [number, number][] = [
      [-width * 0.49, -depth * 0.49],
      [width * 0.49, -depth * 0.49],
      [-width * 0.49, depth * 0.49],
      [width * 0.49, depth * 0.49]
    ];
    corners.forEach(([ox, oz], ci) => {
      const post = MeshBuilder.CreateBox(
        `${name}_corner_${ci}`,
        { width: 0.14, height: height + 0.04, depth: 0.14 },
        scene
      );
      post.position.set(cx + ox, height * 0.5, cz + oz);
      post.material = mats.darkSteel;
      post.isPickable = false;
    });

    // 2 vertical steel locking rods on the visible door end
    for (let r = -1; r <= 1; r += 2) {
      const rod = MeshBuilder.CreateCylinder(
        `${name}_rod_${r}`,
        { diameter: 0.045, height: height - 0.18, tessellation: 6 },
        scene
      );
      if (endIsZ) {
        rod.position.set(cx + width * 0.5 + 0.03, height * 0.5, cz + r * depth * 0.18);
      } else {
        rod.position.set(cx + r * width * 0.18, height * 0.5, cz + depth * 0.5 + 0.03);
      }
      rod.material = mats.darkSteel;
      rod.isPickable = false;
    }

    // Uneven snow cap on container roof
    const snowCap = MeshBuilder.CreateBox(
      name + '_snow',
      { width: width - 0.18, height: 0.16, depth: depth - 0.18 },
      scene
    );
    snowCap.position.set(cx, height + 0.06, cz);
    snowCap.material = mats.snow;
    snowCap.receiveShadows = true;
    snowCap.isPickable = false;

    const snowDrift = MeshBuilder.CreateBox(
      name + '_drift',
      { width: width * 0.55, height: 0.14, depth: depth * 0.65 },
      scene
    );
    snowDrift.position.set(cx + width * 0.12, height + 0.15, cz - depth * 0.08);
    snowDrift.material = mats.snow;
    snowDrift.isPickable = false;

    // Ground contact snow bank along base
    const baseSnow = MeshBuilder.CreateBox(
      name + '_basesnow',
      { width: width + 0.35, height: 0.12, depth: depth + 0.35 },
      scene
    );
    baseSnow.position.set(cx, 0.04, cz);
    baseSnow.material = mats.snow;
    baseSnow.receiveShadows = true;
    baseSnow.isPickable = false;
  };

  // Spawn protective container (player spawns at (0, 0, 14.2) behind this!)
  addContainer('container_spawn', 0.2, 10.6, 5.4, 2.4, 2.6, mats.containerTeal);
  // West flank rust-orange container
  addContainer('container_west', -7.8, -6.6, 2.5, 5.8, 2.6, mats.containerRust);
  // East flank teal container
  addContainer('container_east', 8.0, -5.8, 2.5, 5.8, 2.6, mats.containerTeal);
  // North-center rust-orange container
  addContainer('container_north', -1.4, -11.0, 5.4, 2.4, 2.6, mats.containerRust);

  // ============================================================
  // 4. CONCRETE PILLARS (CENTRAL COVER)
  // ============================================================
  const addPillar = (name: string, px: number, pz: number, h = 3.8) => {
    const p = MeshBuilder.CreateBox(name, { width: 0.9, height: h, depth: 0.9 }, scene);
    p.position.set(px, h * 0.5, pz);
    p.material = mats.concrete;
    registerCover(p, 'concrete', true, true);
    addBoxCollider(px, h * 0.5, pz, 0.9, h, 0.9, 'concrete', name);

    // Yellow hazard band at chest height
    const band = MeshBuilder.CreateBox(name + '_band', { width: 0.94, height: 0.26, depth: 0.94 }, scene);
    band.position.set(px, 1.35, pz);
    band.material = mats.hazardYellow;
    band.isPickable = false;

    // Snow cap
    const cap = MeshBuilder.CreateBox(name + '_cap', { width: 0.84, height: 0.14, depth: 0.84 }, scene);
    cap.position.set(px, h + 0.06, pz);
    cap.material = mats.snow;
    cap.isPickable = false;
  };

  addPillar('pillar_west_mid', -4.2, 1.8, 3.8);
  addPillar('pillar_east_mid', 4.3, -2.0, 3.8);
  addPillar('pillar_east_south', 4.6, 8.8, 3.4);

  // ============================================================
  // 5. PERIMETER WALLS & NORTH INDUSTRIAL GATE (WARM BEACONS)
  // ============================================================
  const addWall = (name: string, cx: number, cz: number, w: number, h: number, d: number) => {
    const wall = MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, scene);
    wall.position.set(cx, h * 0.5, cz);
    wall.material = mats.concrete;
    registerCover(wall, 'concrete', false, true);
    addBoxCollider(cx, h * 0.5, cz, w, h, d, 'concrete', name);

    const cap = MeshBuilder.CreateBox(name + '_snow', { width: w + 0.08, height: 0.14, depth: d + 0.08 }, scene);
    cap.position.set(cx, h + 0.06, cz);
    cap.material = mats.snow;
    cap.isPickable = false;
  };

  // West, East, South walls
  addWall('wall_west', -YARD_HALF_X, 0, 0.6, 3.6, YARD_HALF_Z * 2);
  addWall('wall_east', YARD_HALF_X, 0, 0.6, 3.6, YARD_HALF_Z * 2);
  addWall('wall_south', 0, YARD_HALF_Z, YARD_HALF_X * 2, 3.6, 0.6);

  // North wall split by industrial security gate
  addWall('wall_north_L', -8.2, -YARD_HALF_Z, 9.2, 3.6, 0.6);
  addWall('wall_north_R', 8.2, -YARD_HALF_Z, 9.2, 3.6, 0.6);

  // Industrial Gate Door (solid steel shutter)
  const gateDoor = MeshBuilder.CreateBox('north_gate', { width: 7.4, height: 3.4, depth: 0.45 }, scene);
  gateDoor.position.set(0, 1.7, -YARD_HALF_Z + 0.1);
  gateDoor.material = mats.darkSteel;
  registerCover(gateDoor, 'metal', false, true);
  addBoxCollider(0, 1.7, -YARD_HALF_Z + 0.1, 7.4, 3.4, 0.5, 'metal', 'north_gate');

  // Gate top hazard lintel + warm amber beacon light
  const gateHeader = MeshBuilder.CreateBox('gate_header', { width: 8.2, height: 0.55, depth: 0.7 }, scene);
  gateHeader.position.set(0, 3.65, -YARD_HALF_Z + 0.15);
  gateHeader.material = mats.hazardYellow;
  gateHeader.isPickable = false;

  const warmEmissive = new StandardMaterial('warmEmissive', scene);
  warmEmissive.emissiveColor = new Color3(1.0, 0.68, 0.25);
  warmEmissive.diffuseColor = new Color3(1.0, 0.72, 0.3);

  [-3.6, 3.6].forEach((gx, gi) => {
    const lamp = MeshBuilder.CreateSphere('gate_lamp_' + gi, { diameter: 0.34 }, scene);
    lamp.position.set(gx, 3.65, -YARD_HALF_Z + 0.6);
    lamp.material = warmEmissive;
    lamp.isPickable = false;
  });

  const gateLight = new PointLight('gateWarmLight', new Vector3(0, 3.5, -YARD_HALF_Z + 1.4), scene);
  gateLight.diffuse = new Color3(1.0, 0.68, 0.32);
  gateLight.intensity = 14;
  gateLight.range = 11;

  // ============================================================
  // 6. WEST EQUIPMENT ROOM (设备间 — LOCAL ROOF CANOPY)
  // ============================================================
  const eqX = -9.6;
  const eqZ = 3.0;
  // Back (west) uses perimeter wall; add North & South walls + partial East front wall with wide doorway
  addWall('eq_north', eqX, eqZ - 2.8, 5.2, 3.1, 0.35);
  addWall('eq_south', eqX, eqZ + 2.8, 5.2, 3.1, 0.35);
  addWall('eq_east_post', eqX + 2.5, eqZ - 1.7, 0.35, 3.1, 2.1);

  // Equipment Room Roof Canopy
  const eqRoof = MeshBuilder.CreateBox('eq_roof', { width: 5.8, height: 0.28, depth: 6.4 }, scene);
  eqRoof.position.set(eqX + 0.2, 3.24, eqZ);
  eqRoof.material = mats.darkSteel;
  registerCover(eqRoof, 'metal', true, true);
  addBoxCollider(eqX + 0.2, 3.24, eqZ, 5.8, 0.28, 6.4, 'metal', 'eq_roof');
  roofZones.push({
    minX: eqX - 2.7,
    maxX: eqX + 3.1,
    minZ: eqZ - 3.2,
    maxZ: eqZ + 3.2,
    ceilingY: 3.1,
    roofTopY: 3.45
  });

  const eqRoofSnow = MeshBuilder.CreateBox('eq_roof_snow', { width: 5.5, height: 0.16, depth: 6.1 }, scene);
  eqRoofSnow.position.set(eqX + 0.2, 3.44, eqZ);
  eqRoofSnow.material = mats.snow;
  eqRoofSnow.isPickable = false;

  // Interior electrical cabinet + warm bulkhead lamp
  const cabinet = MeshBuilder.CreateBox('eq_cabinet', { width: 1.1, height: 2.0, depth: 2.2 }, scene);
  cabinet.position.set(eqX - 1.7, 1.0, eqZ - 0.8);
  cabinet.material = mats.darkSteel;
  registerCover(cabinet, 'metal', false, false);
  addBoxCollider(eqX - 1.7, 1.0, eqZ - 0.8, 1.1, 2.0, 2.2, 'metal', 'eq_cabinet');

  const eqLamp = MeshBuilder.CreateBox('eq_lamp', { width: 0.6, height: 0.14, depth: 0.25 }, scene);
  eqLamp.position.set(eqX + 0.4, 3.04, eqZ + 0.4);
  eqLamp.material = warmEmissive;
  eqLamp.isPickable = false;

  const eqLight = new PointLight('eqWarmLight', new Vector3(eqX + 0.4, 2.7, eqZ + 0.4), scene);
  eqLight.diffuse = new Color3(1.0, 0.72, 0.36);
  eqLight.intensity = 10;
  eqLight.range = 8.5;

  // ============================================================
  // 7. EAST LOW-CEILING MAINTENANCE RACK (低顶检修架 — CROUCH ZONE!)
  // ============================================================
  // Clearance = 1.44m -> standing (1.76m) CANNOT fit; crouched (1.06m) passes through cleanly!
  const rkX = 8.4;
  const rkZ = 4.6;
  const rkW = 4.6;
  const rkD = 5.0;
  const rkCeilingY = 1.44;
  const rkThick = 0.24;

  const rkDeck = MeshBuilder.CreateBox('rack_deck', { width: rkW, height: rkThick, depth: rkD }, scene);
  rkDeck.position.set(rkX, rkCeilingY + rkThick * 0.5, rkZ);
  rkDeck.material = mats.darkSteel;
  registerCover(rkDeck, 'metal', true, true);
  addBoxCollider(rkX, rkCeilingY + rkThick * 0.5, rkZ, rkW, rkThick, rkD, 'metal', 'rack_deck');

  // Yellow low-clearance warning beams on North & South entry edges
  [-rkD * 0.5, rkD * 0.5].forEach((dz, idx) => {
    const warnBar = MeshBuilder.CreateBox(
      'rack_warn_' + idx,
      { width: rkW + 0.04, height: 0.14, depth: 0.1 },
      scene
    );
    warnBar.position.set(rkX, rkCeilingY + 0.08, rkZ + dz);
    warnBar.material = mats.hazardYellow;
    warnBar.isPickable = false;
  });

  // 4 corner steel legs (thin so player can easily crouch in from north, south, or west!)
  const legOffsets: [number, number][] = [
    [-rkW * 0.46, -rkD * 0.46],
    [rkW * 0.46, -rkD * 0.46],
    [-rkW * 0.46, rkD * 0.46],
    [rkW * 0.46, rkD * 0.46]
  ];
  legOffsets.forEach(([lx, lz], li) => {
    const leg = MeshBuilder.CreateBox('rack_leg_' + li, { width: 0.22, height: rkCeilingY, depth: 0.22 }, scene);
    leg.position.set(rkX + lx, rkCeilingY * 0.5, rkZ + lz);
    leg.material = mats.darkSteel;
    registerCover(leg, 'metal', true, false);
    addBoxCollider(rkX + lx, rkCeilingY * 0.5, rkZ + lz, 0.22, rkCeilingY, 0.22, 'metal', 'rack_leg');
  });

  // Snow on top of maintenance rack
  const rkSnow = MeshBuilder.CreateBox('rack_snow', { width: rkW - 0.16, height: 0.14, depth: rkD - 0.16 }, scene);
  rkSnow.position.set(rkX, rkCeilingY + rkThick + 0.06, rkZ);
  rkSnow.material = mats.snow;
  rkSnow.receiveShadows = true;
  rkSnow.isPickable = false;

  roofZones.push({
    minX: rkX - rkW * 0.5,
    maxX: rkX + rkW * 0.5,
    minZ: rkZ - rkD * 0.5,
    maxZ: rkZ + rkD * 0.5,
    ceilingY: rkCeilingY,
    roofTopY: rkCeilingY + rkThick + 0.14
  });

  // ============================================================
  // 8. LIGHTING TOWERS & INDUSTRIAL PIPELINES
  // ============================================================
  const towerPositions: [number, number][] = [
    [-11.3, -15.4],
    [11.3, -15.4],
    [-11.3, 15.4],
    [11.3, 15.4]
  ];
  towerPositions.forEach(([tx, tz], ti) => {
    const pole = MeshBuilder.CreateCylinder(
      'tower_pole_' + ti,
      { diameterTop: 0.18, diameterBottom: 0.34, height: 9.2, tessellation: 8 },
      scene
    );
    pole.position.set(tx, 4.6, tz);
    pole.material = mats.darkSteel;
    registerCover(pole, 'metal', false, false);
    addBoxCollider(tx, 1.5, tz, 0.45, 3.0, 0.45, 'metal', 'tower');

    const head = MeshBuilder.CreateBox('tower_head_' + ti, { width: 1.2, height: 0.35, depth: 0.5 }, scene);
    head.position.set(tx * 0.94, 9.1, tz * 0.94);
    head.lookAt(new Vector3(0, 0, 0));
    head.material = mats.darkSteel;
    head.isPickable = false;

    const bulb = MeshBuilder.CreateBox('tower_bulb_' + ti, { width: 0.95, height: 0.16, depth: 0.18 }, scene);
    bulb.position.set(tx * 0.92, 8.95, tz * 0.92);
    bulb.lookAt(new Vector3(0, 0, 0));
    bulb.material = warmEmissive;
    bulb.isPickable = false;
  });

  // Industrial pipeline running along west wall + overhead cross-pipe at north end
  for (let p = 0; p < 2; p++) {
    const pipe = MeshBuilder.CreateCylinder(
      'west_pipe_' + p,
      { diameter: 0.24, height: 29, tessellation: 8 },
      scene
    );
    pipe.rotation.x = Math.PI * 0.5;
    pipe.position.set(-11.75, 2.35 + p * 0.42, -1.0);
    pipe.material = p === 0 ? mats.darkSteel : mats.hazardYellow;
    pipe.isPickable = false;
  }

  const crossPipe = MeshBuilder.CreateCylinder(
    'north_cross_pipe',
    { diameter: 0.28, height: 24, tessellation: 8 },
    scene
  );
  crossPipe.rotation.z = Math.PI * 0.5;
  crossPipe.position.set(0, 4.2, -14.2);
  crossPipe.material = mats.darkSteel;
  crossPipe.isPickable = false;

  // Bind reflectable static meshes to mirror texture
  mirrorTexture.renderList = reflectables;

  // ============================================================
  // 9. 2D NAVIGATION GRID FOR ROBOT PATHFINDING AROUND CONTAINERS
  // ============================================================
  const cellSize = 1.0;
  const cols = Math.ceil((YARD_HALF_X * 2) / cellSize);
  const rows = Math.ceil((YARD_HALF_Z * 2) / cellSize);
  const blocked = new Uint8Array(cols * rows);
  const robotRadius = 0.72;

  for (let r = 0; r < rows; r++) {
    const cz = -YARD_HALF_Z + (r + 0.5) * cellSize;
    for (let c = 0; c < cols; c++) {
      const cx = -YARD_HALF_X + (c + 0.5) * cellSize;
      // Keep away from perimeter walls
      if (Math.abs(cx) > YARD_HALF_X - 1.0 || Math.abs(cz) > YARD_HALF_Z - 1.0) {
        blocked[r * cols + c] = 1;
        continue;
      }
      // Robots are ~1.55m tall, so low-ceiling rack (1.44m) also blocks robots
      for (const box of colliders) {
        if (box.minY >= 1.7) continue; // overhead canopy
        if (
          cx + robotRadius > box.minX &&
          cx - robotRadius < box.maxX &&
          cz + robotRadius > box.minZ &&
          cz - robotRadius < box.maxZ
        ) {
          blocked[r * cols + c] = 1;
          break;
        }
      }
    }
  }

  const navGrid: NavGrid = {
    minX: -YARD_HALF_X,
    minZ: -YARD_HALF_Z,
    cellSize,
    cols,
    rows,
    blocked
  };

  // 4 distinct patrol routes covering central yard, west alley, east alley, and north sector
  const robotPatrols: Vector3[][] = [
    // Unit 1: Central-North patrol (visible in central arena reflections!)
    [
      new Vector3(-1.5, 0, -5.0),
      new Vector3(2.2, 0, -4.5),
      new Vector3(1.8, 0, 1.5),
      new Vector3(-2.0, 0, 1.0)
    ],
    // Unit 2: West flank patrol (around west rust container & equipment room)
    [
      new Vector3(-5.2, 0, -10.5),
      new Vector3(-5.2, 0, -2.5),
      new Vector3(-5.8, 0, 6.2),
      new Vector3(-5.2, 0, -2.5)
    ],
    // Unit 3: East flank patrol (around east teal container)
    [
      new Vector3(5.2, 0, -10.2),
      new Vector3(10.6, 0, -10.2),
      new Vector3(10.6, 0, -0.5),
      new Vector3(5.6, 0, -0.5)
    ],
    // Unit 4: North gate guardian patrol
    [
      new Vector3(-6.2, 0, -14.2),
      new Vector3(0.0, 0, -14.2),
      new Vector3(6.2, 0, -14.2),
      new Vector3(3.2, 0, -8.4)
    ]
  ];

  return {
    colliders,
    roofZones,
    coverMeshes,
    mirrorTexture,
    navGrid,
    playerSpawn: new Vector3(0.0, 0, 14.0),
    robotPatrols,
    shadowCasters
  };
}
