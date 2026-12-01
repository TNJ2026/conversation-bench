import {
  AbstractMesh,
  Camera,
  Color3,
  DynamicTexture,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  PointLight,
  Scene,
  ShadowGenerator,
  StandardMaterial,
  TransformNode,
  Vector3
} from '@babylonjs/core';
import type { MaterialLibrary } from './textures';
import type { BotEntity, OrientedBox2D, RoofZone } from './types';

export interface WeaponRig {
  root: TransformNode;
  recoilNode: TransformNode;
  magNode: TransformNode;
  boltNode: TransformNode;
  muzzleNode: TransformNode;
  flashMeshes: Mesh[];
  flashLight: PointLight;
  sightCenterY: number;
}

/**
 * Builds the fictional K-09 Winter Carbine with distinct receiver, MLOK handguard,
 * circular ghost-ring reflex aperture sight, detachable magazine, and winter tactical gloves.
 */
export function createK09WeaponRig(scene: Scene, camera: Camera, mats: MaterialLibrary): WeaponRig {
  const root = new TransformNode('k09Root', scene);
  root.parent = camera;
  root.position.set(0.21, -0.20, 0.46);

  const recoilNode = new TransformNode('k09Recoil', scene);
  recoilNode.parent = root;

  const setViewmodelMesh = (m: AbstractMesh) => {
    m.isPickable = false;
    m.receiveShadows = false;
    m.renderingGroupId = 1; // Render cleanly in foreground without clipping into walls
  };

  // 1. Milled Upper & Lower Receiver (机匣)
  const upperRec = MeshBuilder.CreateBox('k09Upper', { width: 0.052, height: 0.056, depth: 0.25 }, scene);
  upperRec.position.set(0, 0.024, 0.02);
  upperRec.material = mats.gunMetal;
  upperRec.parent = recoilNode;
  setViewmodelMesh(upperRec);

  const lowerRec = MeshBuilder.CreateBox('k09Lower', { width: 0.048, height: 0.046, depth: 0.19 }, scene);
  lowerRec.position.set(0, -0.022, 0.01);
  lowerRec.material = mats.gunPolymer;
  lowerRec.parent = recoilNode;
  setViewmodelMesh(lowerRec);

  // Picatinny Top Rail Teeth
  const topRail = MeshBuilder.CreateBox('k09Rail', { width: 0.028, height: 0.010, depth: 0.44 }, scene);
  topRail.position.set(0, 0.056, 0.12);
  topRail.material = mats.gunMetal;
  topRail.parent = recoilNode;
  setViewmodelMesh(topRail);

  // Ejection port & reciprocating bolt carrier (拉机柄 / 枪机)
  const boltNode = new TransformNode('k09BoltNode', scene);
  boltNode.parent = recoilNode;
  boltNode.position.set(0.026, 0.028, 0.05);

  const boltPlate = MeshBuilder.CreateBox('k09BoltPlate', { width: 0.008, height: 0.020, depth: 0.068 }, scene);
  boltPlate.material = mats.botBearing;
  boltPlate.parent = boltNode;
  setViewmodelMesh(boltPlate);

  const chargeHandle = MeshBuilder.CreateBox('k09ChargeHandle', { width: 0.024, height: 0.009, depth: 0.014 }, scene);
  chargeHandle.position.set(0.012, 0.002, 0.02);
  chargeHandle.material = mats.gunMetal;
  chargeHandle.parent = boltNode;
  setViewmodelMesh(chargeHandle);

  // Buttstock
  const stock = MeshBuilder.CreateBox('k09Stock', { width: 0.042, height: 0.088, depth: 0.20 }, scene);
  stock.position.set(0, -0.006, -0.18);
  stock.material = mats.gunPolymer;
  stock.parent = recoilNode;
  setViewmodelMesh(stock);

  // Angled Pistol Grip
  const grip = MeshBuilder.CreateBox('k09Grip', { width: 0.038, height: 0.105, depth: 0.048 }, scene);
  grip.position.set(0, -0.082, -0.045);
  grip.rotation.x = -0.28;
  grip.material = mats.gunPolymer;
  grip.parent = recoilNode;
  setViewmodelMesh(grip);

  // 2. Slotted Handguard (护木), Barrel & Pronged Flash Hider
  const handguard = MeshBuilder.CreateBox('k09Handguard', { width: 0.046, height: 0.052, depth: 0.24 }, scene);
  handguard.position.set(0, 0.022, 0.26);
  handguard.material = mats.gunPolymer;
  handguard.parent = recoilNode;
  setViewmodelMesh(handguard);

  // Handguard cooling rib accents
  for (let i = 0; i < 4; i++) {
    const slot = MeshBuilder.CreateBox(`k09Slot_${i}`, { width: 0.050, height: 0.012, depth: 0.032 }, scene);
    slot.position.set(0, 0.024, 0.175 + i * 0.052);
    slot.material = mats.gunMetal;
    slot.parent = recoilNode;
    setViewmodelMesh(slot);
  }

  // Teal tactical stripe & stencil accent on receiver
  const stripeMat = new PBRMaterial('k09StripeMat', scene);
  stripeMat.albedoColor = new Color3(0.16, 0.52, 0.58);
  stripeMat.metallic = 0.3;
  stripeMat.roughness = 0.5;
  const stripe = MeshBuilder.CreateBox('k09Stripe', { width: 0.054, height: 0.010, depth: 0.075 }, scene);
  stripe.position.set(0, 0.038, -0.03);
  stripe.material = stripeMat;
  stripe.parent = recoilNode;
  setViewmodelMesh(stripe);

  const barrel = MeshBuilder.CreateCylinder('k09Barrel', { diameter: 0.019, height: 0.19, tessellation: 14 }, scene);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.024, 0.45);
  barrel.material = mats.gunMetal;
  barrel.parent = recoilNode;
  setViewmodelMesh(barrel);

  const muzzleBrake = MeshBuilder.CreateCylinder('k09Brake', { diameter: 0.026, height: 0.048, tessellation: 12 }, scene);
  muzzleBrake.rotation.x = Math.PI / 2;
  muzzleBrake.position.set(0, 0.024, 0.55);
  muzzleBrake.material = mats.rustedSteel;
  muzzleBrake.parent = recoilNode;
  setViewmodelMesh(muzzleBrake);

  // Muzzle TransformNode & Muzzle Flash Star + Point Light
  const muzzleNode = new TransformNode('k09Muzzle', scene);
  muzzleNode.parent = recoilNode;
  muzzleNode.position.set(0, 0.024, 0.585);

  const flashMat = new StandardMaterial('k09FlashMat', scene);
  flashMat.disableLighting = true;
  flashMat.emissiveColor = new Color3(1.0, 0.78, 0.36);
  flashMat.alpha = 0.88;

  const flashMeshes: Mesh[] = [];
  for (let i = 0; i < 3; i++) {
    const fp = MeshBuilder.CreatePlane(`k09Flash_${i}`, { width: 0.16, height: 0.055 }, scene);
    fp.parent = muzzleNode;
    fp.position.z = 0.04;
    fp.rotation.z = (i * Math.PI) / 3;
    if (i === 2) fp.rotation.y = Math.PI / 2;
    fp.material = flashMat;
    fp.isVisible = false;
    setViewmodelMesh(fp);
    flashMeshes.push(fp);
  }

  const flashLight = new PointLight('k09FlashLight', Vector3.Zero(), scene);
  flashLight.parent = muzzleNode;
  flashLight.diffuse = new Color3(1.0, 0.76, 0.42);
  flashLight.specular = new Color3(1.0, 0.82, 0.55);
  flashLight.range = 6.5;
  flashLight.intensity = 0;

  // 3. Circular Reflex / Ghost-Ring Aperture Sight (圆环瞄具)
  // Sight optical center at Y = 0.092 in recoilNode local coordinates!
  const sightCenterY = 0.092;
  const sightBase = MeshBuilder.CreateBox('k09SightBase', { width: 0.034, height: 0.016, depth: 0.068 }, scene);
  sightBase.position.set(0, 0.066, 0.03);
  sightBase.material = mats.gunMetal;
  sightBase.parent = recoilNode;
  setViewmodelMesh(sightBase);

  const sightRing = MeshBuilder.CreateTorus(
    'k09SightRing',
    { diameter: 0.040, thickness: 0.0042, tessellation: 28 },
    scene
  );
  sightRing.rotation.x = Math.PI / 2;
  sightRing.position.set(0, sightCenterY, 0.03);
  sightRing.material = mats.gunMetal;
  sightRing.parent = recoilNode;
  setViewmodelMesh(sightRing);

  // Front post hood ring for crisp coaxial alignment
  const frontRing = MeshBuilder.CreateTorus(
    'k09FrontRing',
    { diameter: 0.026, thickness: 0.0028, tessellation: 24 },
    scene
  );
  frontRing.rotation.x = Math.PI / 2;
  frontRing.position.set(0, sightCenterY, 0.35);
  frontRing.material = mats.gunMetal;
  frontRing.parent = recoilNode;
  setViewmodelMesh(frontRing);

  const frontPost = MeshBuilder.CreateBox('k09FrontPost', { width: 0.0024, height: 0.013, depth: 0.004 }, scene);
  frontPost.position.set(0, sightCenterY - 0.0065, 0.35);
  frontPost.material = mats.gunMetal;
  frontPost.parent = recoilNode;
  setViewmodelMesh(frontPost);

  // Illuminated crisp center reticle dot inside circular sight
  const dotMat = new StandardMaterial('k09ReticleDotMat', scene);
  dotMat.disableLighting = true;
  dotMat.emissiveColor = new Color3(0.25, 0.95, 0.85);
  const reticleDot = MeshBuilder.CreateSphere('k09ReticleDot', { diameter: 0.0032, segments: 8 }, scene);
  reticleDot.position.set(0, sightCenterY, 0.032);
  reticleDot.material = dotMat;
  reticleDot.parent = recoilNode;
  setViewmodelMesh(reticleDot);

  // 4. Detachable Curved Magazine (弹匣)
  const magNode = new TransformNode('k09MagNode', scene);
  magNode.parent = recoilNode;
  magNode.position.set(0, -0.095, 0.075);

  const magBody = MeshBuilder.CreateBox('k09MagBody', { width: 0.030, height: 0.135, depth: 0.056 }, scene);
  magBody.rotation.x = 0.16;
  magBody.material = mats.gunMetal;
  magBody.parent = magNode;
  setViewmodelMesh(magBody);

  const magBaseplate = MeshBuilder.CreateBox('k09MagPlate', { width: 0.034, height: 0.014, depth: 0.062 }, scene);
  magBaseplate.position.set(0, -0.068, 0.011);
  magBaseplate.rotation.x = 0.16;
  magBaseplate.material = mats.hazardSteel;
  magBaseplate.parent = magNode;
  setViewmodelMesh(magBaseplate);

  // 5. Quilted Winter Tactical Gloves & Jacket Forearm Sleeves (冬季手套与袖口)
  // Left support glove cradling handguard
  const leftPalm = MeshBuilder.CreateBox('gloveLeftPalm', { width: 0.058, height: 0.044, depth: 0.098 }, scene);
  leftPalm.position.set(-0.016, -0.006, 0.235);
  leftPalm.rotation.z = -0.32;
  leftPalm.material = mats.gloveFabric;
  leftPalm.parent = recoilNode;
  setViewmodelMesh(leftPalm);

  // Wrapped fingers on left side of handguard
  for (let f = 0; f < 3; f++) {
    const finger = MeshBuilder.CreateCapsule(`gloveFinger_${f}`, { radius: 0.010, height: 0.046 }, scene);
    finger.position.set(-0.029, 0.014, 0.205 + f * 0.024);
    finger.rotation.set(0.15, 0, -0.45);
    finger.material = mats.gloveFabric;
    finger.parent = recoilNode;
    setViewmodelMesh(finger);
  }

  const leftThumb = MeshBuilder.CreateCapsule('gloveLeftThumb', { radius: 0.012, height: 0.054 }, scene);
  leftThumb.position.set(-0.026, 0.032, 0.235);
  leftThumb.rotation.set(1.05, 0.25, -0.48);
  leftThumb.material = mats.gloveFabric;
  leftThumb.parent = recoilNode;
  setViewmodelMesh(leftThumb);

  // Full forearm sleeve extending cleanly back to lower-left shoulder (never exposing a floating end cap!)
  const leftSleeve = MeshBuilder.CreateCapsule('gloveLeftSleeve', { radius: 0.042, height: 0.38 }, scene);
  leftSleeve.position.set(-0.095, -0.135, 0.065);
  leftSleeve.rotation.set(1.12, -0.40, -0.36);
  leftSleeve.material = mats.gloveFabric;
  leftSleeve.parent = recoilNode;
  setViewmodelMesh(leftSleeve);

  // Right firing glove wrapping pistol grip + right forearm sleeve
  const rightHand = MeshBuilder.CreateBox('gloveRightHand', { width: 0.058, height: 0.064, depth: 0.076 }, scene);
  rightHand.position.set(0.006, -0.070, -0.042);
  rightHand.rotation.x = -0.25;
  rightHand.material = mats.gloveFabric;
  rightHand.parent = recoilNode;
  setViewmodelMesh(rightHand);

  const rightSleeve = MeshBuilder.CreateCapsule('gloveRightSleeve', { radius: 0.044, height: 0.30 }, scene);
  rightSleeve.position.set(0.045, -0.155, -0.165);
  rightSleeve.rotation.set(1.18, 0.22, 0.18);
  rightSleeve.material = mats.gloveFabric;
  rightSleeve.parent = recoilNode;
  setViewmodelMesh(rightSleeve);

  return {
    root,
    recoilNode,
    magNode,
    boltNode,
    muzzleNode,
    flashMeshes,
    flashLight,
    sightCenterY
  };
}

/**
 * Creates a detailed ISO Shipping Container (2.44m x 2.59m x 6.06m) with corrugated panels,
 * corner castings, 4 vertical door locking bars, seams, safety placard, uneven roof snowdrift,
 * and soft ground contact shadow.
 */
export function createDetailedContainer(
  name: string,
  pos: Vector3,
  yawRad: number,
  isOrange: boolean,
  snowThickness: number,
  scene: Scene,
  mats: MaterialLibrary,
  shadowGen: ShadowGenerator,
  colliders: OrientedBox2D[],
  roofZones: RoofZone[],
  mirrorList: AbstractMesh[]
): TransformNode {
  const W = 2.44;
  const H = 2.59;
  const L = 6.06;

  const root = new TransformNode(name, scene);
  root.position.copyFrom(pos);
  root.rotation.y = yawRad;

  const bodyMat = isOrange ? mats.containerOrange : mats.containerTeal;

  // Main corrugated steel shell with properly oriented vertical ribs on all 4 vertical walls!
  const body = MeshBuilder.CreateBox(
    name + '_body',
    {
      width: W - 0.06,
      height: H - 0.06,
      depth: L - 0.06,
      wrap: true // Ensures U runs horizontally and V runs vertically on all 4 side walls!
    },
    scene
  );
  body.position.y = H / 2;
  body.material = bodyMat;
  body.parent = root;
  body.receiveShadows = true;
  body.metadata = { cover: true, surface: 'metal' };
  shadowGen.addShadowCaster(body);
  mirrorList.push(body);

  // Physical 3D vertical corrugation stiffener ribs along both long side walls for true silhouette relief
  for (const sideSign of [-1, 1]) {
    for (let r = -8; r <= 8; r += 2) {
      const ribMesh = MeshBuilder.CreateBox(
        `${name}_rib3d_${sideSign}_${r}`,
        { width: 0.032, height: H - 0.24, depth: 0.16 },
        scene
      );
      ribMesh.position.set(sideSign * (W / 2 - 0.022), H / 2, r * 0.31);
      ribMesh.material = bodyMat;
      ribMesh.parent = root;
      ribMesh.receiveShadows = true;
      ribMesh.isPickable = false;
    }
  }

  // Top & Bottom Structural Rails + 4 Corner Castings
  const railPositions: Array<[number, number, number, number, number, number]> = [
    [0, H - 0.06, L / 2 - 0.05, W, 0.12, 0.10],
    [0, H - 0.06, -L / 2 + 0.05, W, 0.12, 0.10],
    [W / 2 - 0.05, H - 0.06, 0, 0.10, 0.12, L],
    [-W / 2 + 0.05, H - 0.06, 0, 0.10, 0.12, L],
    [-W / 2 + 0.06, H / 2, L / 2 - 0.06, 0.12, H, 0.12],
    [W / 2 - 0.06, H / 2, L / 2 - 0.06, 0.12, H, 0.12],
    [-W / 2 + 0.06, H / 2, -L / 2 + 0.06, 0.12, H, 0.12],
    [W / 2 - 0.06, H / 2, -L / 2 + 0.06, 0.12, H, 0.12]
  ];
  railPositions.forEach(([rx, ry, rz, rw, rh, rd], idx) => {
    const rail = MeshBuilder.CreateBox(`${name}_frame_${idx}`, { width: rw, height: rh, depth: rd }, scene);
    rail.position.set(rx, ry, rz);
    rail.material = mats.rustedSteel;
    rail.parent = root;
    rail.receiveShadows = true;
    rail.metadata = { cover: true, surface: 'metal' };
  });

  // 4 Vertical Steel Door Locking Bars (锁杆) on both ends + center door gasket seam
  for (const endSign of [-1, 1]) {
    const zEnd = endSign * (L / 2 - 0.01);
    const seam = MeshBuilder.CreateBox(`${name}_seam_${endSign}`, { width: 0.025, height: H - 0.22, depth: 0.03 }, scene);
    seam.position.set(0, H / 2, zEnd);
    seam.material = mats.gunPolymer;
    seam.parent = root;
    seam.isPickable = false;

    for (const barX of [-0.72, -0.24, 0.24, 0.72]) {
      const bar = MeshBuilder.CreateCylinder(
        `${name}_lockbar_${endSign}_${barX}`,
        { diameter: 0.034, height: H - 0.24, tessellation: 8 },
        scene
      );
      bar.position.set(barX, H / 2, zEnd + endSign * 0.025);
      bar.material = mats.galvanizedPipe;
      bar.parent = root;
      bar.isPickable = false;
    }
  }

  // Yellow ISO / Safety Identification Placard (标牌) on both sides
  const placardTex = new DynamicTexture(name + '_placardTex', { width: 256, height: 128 }, scene, false);
  const pCtx = placardTex.getContext();
  pCtx.fillStyle = '#e5a91a';
  pCtx.fillRect(0, 0, 256, 128);
  pCtx.fillStyle = '#141920';
  pCtx.fillRect(8, 8, 240, 32);
  pCtx.fillStyle = '#f8fafc';
  pCtx.font = 'bold 20px monospace';
  pCtx.fillText('RELAY // 09-YD', 18, 31);
  pCtx.fillStyle = '#141920';
  pCtx.font = 'bold 26px monospace';
  pCtx.fillText(isOrange ? 'HZ-4092 [22G1]' : 'CR-0918 [22G1]', 16, 76);
  pCtx.font = 'bold 16px sans-serif';
  pCtx.fillText('CAUTION · COLD STORAGE', 16, 108);
  placardTex.update();

  const placardMat = new PBRMaterial(name + '_placardMat', scene);
  placardMat.albedoTexture = placardTex;
  placardMat.metallic = 0.25;
  placardMat.roughness = 0.45;

  for (const sideSign of [-1, 1]) {
    const sign = MeshBuilder.CreatePlane(`${name}_sign_${sideSign}`, { width: 0.86, height: 0.42 }, scene);
    sign.position.set(sideSign * (W / 2 + 0.008), 1.68, 1.35 * sideSign);
    sign.rotation.y = sideSign > 0 ? -Math.PI / 2 : Math.PI / 2;
    sign.material = placardMat;
    sign.parent = root;
    sign.isPickable = false;
  }

  // Uneven Roof Snowdrift Cap (货柜顶厚薄不一的积雪)
  if (snowThickness > 0.01) {
    const snowCap = MeshBuilder.CreateBox(
      name + '_snowCap',
      { width: W - 0.08, height: snowThickness, depth: L - 0.10, updatable: false },
      scene
    );
    snowCap.position.set(0, H + snowThickness * 0.42, 0);
    snowCap.material = mats.snowCapMat;
    snowCap.parent = root;
    snowCap.receiveShadows = true;
    snowCap.metadata = { cover: false, surface: 'snow' };
    mirrorList.push(snowCap);

    // Secondary wind-sculpted drift mound on one side of roof
    const drift = MeshBuilder.CreateCylinder(
      name + '_drift',
      { diameterTop: 0.9, diameterBottom: 1.9, height: snowThickness * 1.45, tessellation: 10 },
      scene
    );
    drift.scaling.set(0.95, 0.42, 2.2);
    drift.position.set(-0.32, H + snowThickness * 0.65, 0.65);
    drift.material = mats.snowCapMat;
    drift.parent = root;
    drift.isPickable = false;
  }

  // Soft Ambient Contact Shadow Skirt around container base (接触阴影)
  const csMat = new StandardMaterial(name + '_csMat', scene);
  csMat.diffuseColor = Color3.Black();
  csMat.specularColor = Color3.Black();
  csMat.alpha = 0.42;
  const contactShadow = MeshBuilder.CreateGround(name + '_contact', { width: W + 0.55, height: L + 0.55 }, scene);
  contactShadow.position.y = 0.012;
  contactShadow.material = csMat;
  contactShadow.parent = root;
  contactShadow.isPickable = false;

  // Register OBB solid movement & cover collider
  colliders.push({
    id: name,
    cx: pos.x,
    cz: pos.z,
    halfX: W / 2,
    halfZ: L / 2,
    yaw: yawRad,
    cosY: Math.cos(yawRad),
    sinY: Math.sin(yawRad),
    minY: 0,
    maxY: H,
    blocksMovement: true
  });

  // Register approximate AABB roof zone so snowflakes vanish on container roofs
  const absCos = Math.abs(Math.cos(yawRad));
  const absSin = Math.abs(Math.sin(yawRad));
  const extX = (W / 2) * absCos + (L / 2) * absSin;
  const extZ = (W / 2) * absSin + (L / 2) * absCos;
  roofZones.push({
    minX: pos.x - extX * 0.92,
    maxX: pos.x + extX * 0.92,
    minZ: pos.z - extZ * 0.92,
    maxZ: pos.z + extZ * 0.92,
    undersideY: H,
    topY: H + snowThickness + 0.08
  });

  return root;
}

/**
 * Builds an articulated Tracked Patrol Sentry Robot showing clear mechanical relationships:
 * Dual crawler tracks -> Road wheel bogies & drive sprockets -> Lower hull ->
 * Visible turret slewing ring bearing -> Rotating armored turret -> Coaxial barrel & optical sensor pod.
 */
export function createPatrolBot(
  id: string,
  spawnPos: Vector3,
  spawnYaw: number,
  patrolPoints: Vector3[],
  scene: Scene,
  mats: MaterialLibrary,
  shadowGen: ShadowGenerator,
  mirrorList: AbstractMesh[]
): BotEntity {
  const root = new TransformNode(`bot_${id}`, scene);
  root.position.copyFrom(spawnPos);
  root.rotation.y = spawnYaw;

  const hitboxes: AbstractMesh[] = [];
  const wheels: AbstractMesh[] = [];

  const registerBotPart = (m: AbstractMesh, isHead = false) => {
    m.receiveShadows = true;
    m.metadata = { cover: false, surface: 'bot', botId: id, isHeadshot: isHead };
    shadowGen.addShadowCaster(m);
    mirrorList.push(m);
    hitboxes.push(m);
  };

  // 1. Dual Armored Crawler Tracks (履带) & Visible Wheelsets (轮组)
  for (const side of [-1, 1]) {
    const trackX = side * 0.44;
    const trackBelt = MeshBuilder.CreateBox(
      `${id}_track_${side}`,
      { width: 0.20, height: 0.34, depth: 1.18 },
      scene
    );
    trackBelt.position.set(trackX, 0.22, 0);
    trackBelt.material = mats.botTrack;
    trackBelt.parent = root;
    registerBotPart(trackBelt, false);

    // Armored upper fender with yellow safety accent & frost
    const fender = MeshBuilder.CreateBox(
      `${id}_fender_${side}`,
      { width: 0.23, height: 0.06, depth: 1.24 },
      scene
    );
    fender.position.set(trackX, 0.41, 0);
    fender.material = mats.botArmor;
    fender.parent = root;
    registerBotPart(fender, false);

    // 4 Visible Road Wheels / Sprockets per side (轮组)
    for (let w = 0; w < 4; w++) {
      const wz = -0.42 + w * 0.28;
      const wheel = MeshBuilder.CreateCylinder(
        `${id}_wheel_${side}_${w}`,
        { diameter: 0.24, height: 0.23, tessellation: 14 },
        scene
      );
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(trackX, 0.18, wz);
      wheel.material = mats.botBearing;
      wheel.parent = root;
      wheel.isPickable = false;
      wheels.push(wheel);
    }
  }

  // 2. Lower Armored Chassis Hull
  const lowerHull = MeshBuilder.CreateBox(`${id}_hull`, { width: 0.72, height: 0.34, depth: 0.96 }, scene);
  lowerHull.position.set(0, 0.44, -0.02);
  lowerHull.material = mats.botArmor;
  lowerHull.parent = root;
  registerBotPart(lowerHull, false);

  // Hazard bumper plate at front & rear of chassis
  const frontBumper = MeshBuilder.CreateBox(`${id}_bumper`, { width: 0.68, height: 0.12, depth: 0.08 }, scene);
  frontBumper.position.set(0, 0.34, 0.48);
  frontBumper.material = mats.hazardSteel;
  frontBumper.parent = root;
  registerBotPart(frontBumper, false);

  // 3. Exposed Azimuthal Turret Slewing Ring Bearing (炮塔轴承)
  const bearingRing = MeshBuilder.CreateCylinder(
    `${id}_bearingRing`,
    { diameter: 0.58, height: 0.12, tessellation: 20 },
    scene
  );
  bearingRing.position.set(0, 0.67, 0);
  bearingRing.material = mats.botBearing;
  bearingRing.parent = root;
  registerBotPart(bearingRing, false);

  const bearingCollar = MeshBuilder.CreateTorus(
    `${id}_bearingCollar`,
    { diameter: 0.60, thickness: 0.045, tessellation: 20 },
    scene
  );
  bearingCollar.position.set(0, 0.67, 0);
  bearingCollar.material = mats.rustedSteel;
  bearingCollar.parent = root;
  bearingCollar.isPickable = false;

  // 4. Rotating Armored Turret & Sensor Pod (炮塔与传感器)
  const turret = new TransformNode(`${id}_turret`, scene);
  turret.parent = root;
  turret.position.set(0, 0.74, 0);

  const turretHead = MeshBuilder.CreateBox(`${id}_turretBody`, { width: 0.62, height: 0.38, depth: 0.74 }, scene);
  turretHead.position.set(0, 0.20, -0.04);
  turretHead.material = mats.botArmor;
  turretHead.parent = turret;
  registerBotPart(turretHead, false);

  // Orange-rust high-visibility armor cheek plates for silhouette readability in snow
  const cheekPlates = MeshBuilder.CreateBox(`${id}_cheeks`, { width: 0.66, height: 0.16, depth: 0.42 }, scene);
  cheekPlates.position.set(0, 0.22, 0.06);
  cheekPlates.material = mats.containerOrange;
  cheekPlates.parent = turret;
  registerBotPart(cheekPlates, false);

  // Articulated Gun Mantlet & Barrel
  const barrel = new TransformNode(`${id}_barrelPivot`, scene);
  barrel.parent = turret;
  barrel.position.set(0.16, 0.20, 0.32);

  const gunTube = MeshBuilder.CreateCylinder(
    `${id}_gunTube`,
    { diameter: 0.065, height: 0.58, tessellation: 12 },
    scene
  );
  gunTube.rotation.x = Math.PI / 2;
  gunTube.position.set(0, 0, 0.25);
  gunTube.material = mats.gunMetal;
  gunTube.parent = barrel;
  registerBotPart(gunTube, false);

  const muzzle = new TransformNode(`${id}_muzzle`, scene);
  muzzle.parent = barrel;
  muzzle.position.set(0, 0, 0.56);

  // Optical Sensor Pod (传感器 — counts as critical weakpoint / headshot!)
  const sensorPod = MeshBuilder.CreateBox(`${id}_sensorPod`, { width: 0.26, height: 0.20, depth: 0.28 }, scene);
  sensorPod.position.set(-0.14, 0.24, 0.26);
  sensorPod.material = mats.gunMetal;
  sensorPod.parent = turret;
  registerBotPart(sensorPod, true);

  const lensMat = new StandardMaterial(`${id}_lensMat`, scene);
  lensMat.diffuseColor = new Color3(0.1, 0.1, 0.12);
  lensMat.emissiveColor = new Color3(0.95, 0.52, 0.12);

  const sensorLens = MeshBuilder.CreateCylinder(
    `${id}_sensorLens`,
    { diameter: 0.13, height: 0.04, tessellation: 16 },
    scene
  );
  sensorLens.rotation.x = Math.PI / 2;
  sensorLens.position.set(-0.14, 0.24, 0.405);
  sensorLens.material = lensMat;
  sensorLens.parent = turret;
  registerBotPart(sensorLens, true);

  // Top Warning Beacon Mast & Indicator Lamp (预警指示灯)
  const mast = MeshBuilder.CreateCylinder(`${id}_mast`, { diameter: 0.04, height: 0.22, tessellation: 8 }, scene);
  mast.position.set(0, 0.48, -0.14);
  mast.material = mats.gunMetal;
  mast.parent = turret;
  mast.isPickable = false;

  const beaconMat = new StandardMaterial(`${id}_beaconMat`, scene);
  beaconMat.diffuseColor = new Color3(0.2, 0.12, 0.05);
  beaconMat.emissiveColor = new Color3(0.85, 0.48, 0.10);

  const beaconMesh = MeshBuilder.CreateSphere(`${id}_beacon`, { diameter: 0.16, segments: 12 }, scene);
  beaconMesh.position.set(0, 0.61, -0.14);
  beaconMesh.material = beaconMat;
  beaconMesh.parent = turret;
  registerBotPart(beaconMesh, true);

  // Soft Ground Contact Shadow under robot tracks
  const botShadowMat = new StandardMaterial(`${id}_csMat`, scene);
  botShadowMat.diffuseColor = Color3.Black();
  botShadowMat.specularColor = Color3.Black();
  botShadowMat.alpha = 0.45;
  const botContact = MeshBuilder.CreateGround(`${id}_contact`, { width: 1.45, height: 1.65 }, scene);
  botContact.position.y = 0.015;
  botContact.material = botShadowMat;
  botContact.parent = root;
  botContact.isPickable = false;

  return {
    id,
    root,
    turret,
    barrel,
    muzzle,
    beaconMesh,
    sensorLens,
    hitboxes,
    wheels,
    hp: 100,
    maxHp: 100,
    state: 'patrol',
    stateTimer: 0,
    fireCooldown: 0,
    burstLeft: 0,
    patrolPoints,
    patrolIndex: 0,
    lastKnownPlayerPos: null,
    navPath: [],
    navIndex: 0,
    repathTimer: 0,
    hitFlashTimer: 0,
    aimDir: new Vector3(Math.sin(spawnYaw), 0, Math.cos(spawnYaw)),
    spawnPos: spawnPos.clone(),
    spawnYaw
  };
}
