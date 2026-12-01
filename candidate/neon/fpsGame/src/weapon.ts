import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { PointLight } from '@babylonjs/core/Lights/pointLight';
import { Ray } from '@babylonjs/core/Culling/ray';
import { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { MaterialLibrary } from './textures';
import type { SoundEngine } from './audio';
import type { VFXManager } from './particles';
import { getMeshSurface, type CoverMetadata } from './types';

export interface ShotResult {
  fired: boolean;
  blockedByNearCover: boolean;
  hitPoint: Vector3 | null;
  hitRobotId: number | null;
  hitMeshName: string | null;
}

export class K09Weapon {
  public readonly magSize = 24;
  public readonly initialReserve = 96;
  public mag = 24;
  public reserve = 96;
  public isADS = false;
  public isReloading = false;
  public reloadProgress = 0;
  public adsAlpha = 0;

  private scene: Scene;
  private camera: FreeCamera;
  private sound: SoundEngine;
  private vfx: VFXManager;

  private root: TransformNode;
  private magMesh: Mesh;
  private muzzleNode: TransformNode;
  private flashMesh: Mesh;
  private flashLight: PointLight;

  private fireCooldown = 0;
  private recoilKick = 0;
  private recoilPitch = 0;
  private flashTimer = 0;
  private reloadTimer = 0;
  private readonly reloadDuration = 1.65;
  private reloadStagePlayed = 0;
  private swayTime = 0;

  // Hip vs ADS local positions relative to camera
  // Note: Ring sight center sits at local (0, +0.115, 0.02) on root -> at ADS (0, -0.115, 0.34), sight center is DEAD CENTER (0, 0)!
  private readonly hipPos = new Vector3(0.21, -0.21, 0.46);
  private readonly adsPos = new Vector3(0.0, -0.115, 0.34);
  private readonly hipFov = 1.22; // ~70 deg
  private readonly adsFov = 0.80; // ~46 deg

  constructor(
    scene: Scene,
    camera: FreeCamera,
    mats: MaterialLibrary,
    sound: SoundEngine,
    vfx: VFXManager
  ) {
    this.scene = scene;
    this.camera = camera;
    this.sound = sound;
    this.vfx = vfx;

    this.root = new TransformNode('k09_root', scene);
    this.root.parent = camera;
    this.root.position.copyFrom(this.hipPos);

    const makePart = (
      name: string,
      opts: { width: number; height: number; depth: number },
      pos: [number, number, number],
      mat: typeof mats.gunMetal,
      rot?: [number, number, number]
    ): Mesh => {
      const m = MeshBuilder.CreateBox(name, opts, scene);
      m.parent = this.root;
      m.position.set(pos[0], pos[1], pos[2]);
      if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
      m.material = mat;
      m.isPickable = false;
      m.renderingGroupId = 1;
      return m;
    };

    // 1. Upper & Lower Receiver
    makePart('k09_upper', { width: 0.052, height: 0.056, depth: 0.28 }, [0, 0.025, 0.04], mats.gunMetal);
    makePart('k09_lower', { width: 0.048, height: 0.046, depth: 0.20 }, [0, -0.018, 0.02], mats.gunPolymer);
    // Top Picatinny rail
    makePart('k09_rail', { width: 0.032, height: 0.012, depth: 0.44 }, [0, 0.058, 0.14], mats.gunMetal);

    // 2. Vented Handguard & Barrel
    makePart('k09_handguard', { width: 0.048, height: 0.056, depth: 0.25 }, [0, 0.022, 0.29], mats.gunPolymer);
    makePart('k09_hg_stripe', { width: 0.051, height: 0.012, depth: 0.09 }, [0, 0.022, 0.32], mats.hazardYellow);

    const barrel = MeshBuilder.CreateCylinder('k09_barrel', { diameter: 0.021, height: 0.26, tessellation: 10 }, scene);
    barrel.parent = this.root;
    barrel.rotation.x = Math.PI * 0.5;
    barrel.position.set(0, 0.026, 0.50);
    barrel.material = mats.gunMetal;
    barrel.isPickable = false;
    barrel.renderingGroupId = 1;

    const brake = MeshBuilder.CreateCylinder('k09_brake', { diameter: 0.030, height: 0.06, tessellation: 8 }, scene);
    brake.parent = this.root;
    brake.rotation.x = Math.PI * 0.5;
    brake.position.set(0, 0.026, 0.635);
    brake.material = mats.gunMetal;
    brake.isPickable = false;
    brake.renderingGroupId = 1;

    // 3. Stock & Pistol Grip & Angled Magazine
    makePart('k09_stock', { width: 0.042, height: 0.082, depth: 0.19 }, [0, -0.005, -0.17], mats.gunPolymer);
    makePart('k09_grip', { width: 0.036, height: 0.105, depth: 0.046 }, [0, -0.075, -0.035], mats.gunPolymer, [-0.26, 0, 0]);
    this.magMesh = makePart('k09_mag', { width: 0.034, height: 0.145, depth: 0.058 }, [0, -0.095, 0.11], mats.gunMetal, [0.18, 0, 0]);

    // 4. Circular Holographic Ring Sight (centered EXACTLY at local (0, +0.115, 0.02))
    makePart('k09_sight_base', { width: 0.04, height: 0.022, depth: 0.075 }, [0, 0.072, 0.02], mats.gunMetal);

    const ringOuter = MeshBuilder.CreateTorus(
      'k09_sight_ring',
      { diameter: 0.068, thickness: 0.0075, tessellation: 24 },
      scene
    );
    ringOuter.parent = this.root;
    ringOuter.rotation.x = Math.PI * 0.5;
    ringOuter.position.set(0, 0.115, 0.02);
    ringOuter.material = mats.gunMetal;
    ringOuter.isPickable = false;
    ringOuter.renderingGroupId = 1;

    const reticleMat = new StandardMaterial('reticleMat', scene);
    reticleMat.emissiveColor = new Color3(0.32, 0.92, 1.0);
    reticleMat.disableLighting = true;

    const innerRing = MeshBuilder.CreateTorus(
      'k09_reticle_ring',
      { diameter: 0.030, thickness: 0.0022, tessellation: 20 },
      scene
    );
    innerRing.parent = this.root;
    innerRing.rotation.x = Math.PI * 0.5;
    innerRing.position.set(0, 0.115, 0.02);
    innerRing.material = reticleMat;
    innerRing.isPickable = false;
    innerRing.renderingGroupId = 1;

    const centerDot = MeshBuilder.CreateSphere('k09_reticle_dot', { diameter: 0.0045, segments: 6 }, scene);
    centerDot.parent = this.root;
    centerDot.position.set(0, 0.115, 0.02);
    centerDot.material = reticleMat;
    centerDot.isPickable = false;
    centerDot.renderingGroupId = 1;

    // 5. Sculpted Winter Tactical Gloved Hands (right on grip, left supporting underside of handguard)
    makePart('glove_right_palm', { width: 0.058, height: 0.082, depth: 0.072 }, [0.004, -0.082, -0.042], mats.gloveFabric, [-0.22, 0, 0]);
    makePart('glove_right_wrist', { width: 0.068, height: 0.068, depth: 0.14 }, [0.032, -0.115, -0.14], mats.gloveFabric, [0.18, -0.22, 0]);

    makePart('glove_left_palm', { width: 0.064, height: 0.056, depth: 0.088 }, [-0.008, -0.022, 0.27], mats.gloveFabric, [0, 0.1, 0.15]);
    makePart('glove_left_wrist', { width: 0.068, height: 0.064, depth: 0.18 }, [-0.055, -0.075, 0.15], mats.gloveFabric, [0.22, 0.34, 0.12]);

    // 6. Muzzle anchor, Muzzle Flash & Dynamic Muzzle Light
    this.muzzleNode = new TransformNode('k09_muzzle', scene);
    this.muzzleNode.parent = this.root;
    this.muzzleNode.position.set(0, 0.026, 0.67);

    this.flashMesh = MeshBuilder.CreatePolyhedron('k09_flash', { type: 1, size: 0.075 }, scene);
    this.flashMesh.parent = this.muzzleNode;
    this.flashMesh.scaling.set(1.1, 1.1, 2.2);
    const flashMat = new StandardMaterial('flashMat', scene);
    flashMat.emissiveColor = new Color3(1.0, 0.82, 0.35);
    flashMat.disableLighting = true;
    flashMat.alpha = 0.92;
    this.flashMesh.material = flashMat;
    this.flashMesh.isPickable = false;
    this.flashMesh.isVisible = false;
    this.flashMesh.renderingGroupId = 1;

    this.flashLight = new PointLight('muzzleFlashLight', Vector3.Zero(), scene);
    this.flashLight.diffuse = new Color3(1.0, 0.78, 0.38);
    this.flashLight.intensity = 0;
    this.flashLight.range = 6.5;
  }

  public reset(): void {
    this.mag = this.magSize;
    this.reserve = this.initialReserve;
    this.isADS = false;
    this.isReloading = false;
    this.reloadProgress = 0;
    this.reloadTimer = 0;
    this.reloadStagePlayed = 0;
    this.adsAlpha = 0;
    this.fireCooldown = 0;
    this.recoilKick = 0;
    this.recoilPitch = 0;
    this.flashTimer = 0;
    this.flashMesh.isVisible = false;
    this.flashLight.intensity = 0;
    this.magMesh.position.y = -0.095;
    this.camera.fov = this.hipFov;
  }

  public getSensitivityScale(): number {
    return 1.0 - this.adsAlpha * 0.52;
  }

  public startReload(): boolean {
    if (this.isReloading) return false;
    if (this.mag >= this.magSize || this.reserve <= 0) return false;
    this.isReloading = true;
    this.reloadTimer = 0;
    this.reloadProgress = 0;
    this.reloadStagePlayed = 0;
    this.sound.playReloadStage('out');
    return true;
  }

  public tryFire(
    pickableMeshes: AbstractMesh[],
    onHitRobot: (robotId: number, damage: number, hitPos: Vector3) => void
  ): ShotResult {
    if (this.isReloading || this.fireCooldown > 0) {
      return { fired: false, blockedByNearCover: false, hitPoint: null, hitRobotId: null, hitMeshName: null };
    }

    if (this.mag <= 0) {
      this.fireCooldown = 0.24;
      this.sound.playDryFire();
      return { fired: false, blockedByNearCover: false, hitPoint: null, hitRobotId: null, hitMeshName: null };
    }

    // Consume ammo & trigger recoil + audio + flash
    this.mag -= 1;
    this.fireCooldown = 0.125;
    this.recoilKick = Math.min(0.055, this.recoilKick + 0.032);
    this.recoilPitch = Math.min(0.08, this.recoilPitch + 0.042);
    this.flashTimer = 0.052;
    this.flashMesh.isVisible = true;
    this.flashMesh.rotation.z = Math.random() * Math.PI;
    this.sound.playRifleShot();

    // Update world matrices before reading muzzle & camera ray
    this.camera.computeWorldMatrix();
    this.root.computeWorldMatrix(true);
    this.muzzleNode.computeWorldMatrix(true);

    const camOrigin = this.camera.globalPosition.clone();
    const camForward = this.camera.getForwardRay(1).direction.normalize();
    const maxDist = 75;

    const pickSet = new Set(pickableMeshes);
    const pred = (m: AbstractMesh) => pickSet.has(m) && m.isEnabled() && m.isVisible;

    // Step 1: Center-of-screen camera ray to determine aimPoint
    const camRay = new Ray(camOrigin, camForward, maxDist);
    const camHit = this.scene.pickWithRay(camRay, pred);
    const aimPoint = (camHit && camHit.hit && camHit.pickedPoint)
      ? camHit.pickedPoint.clone()
      : camOrigin.add(camForward.scale(maxDist));

    // Step 2: Check muzzle-to-aimPoint ray for near obstacles (corner peeking / muzzle obstruction!)
    const muzzleWorld = this.muzzleNode.getAbsolutePosition().clone();
    // Start slightly behind muzzle brake (at receiver front) so hugging a wall can't poke the muzzle *through* a thin cover!
    const muzzleStart = Vector3.Lerp(camOrigin, muzzleWorld, 0.65);
    const toAim = aimPoint.subtract(muzzleStart);
    const aimDist = toAim.length();
    const muzzleDir = aimDist > 0.001 ? toAim.scale(1 / aimDist) : camForward.clone();

    const muzzleRay = new Ray(muzzleStart, muzzleDir, aimDist + 0.25);
    const muzzleHit = this.scene.pickWithRay(muzzleRay, pred);

    let finalHit = muzzleHit && muzzleHit.hit && muzzleHit.pickedPoint ? muzzleHit : camHit;
    let blockedByNearCover = false;

    if (
      muzzleHit &&
      muzzleHit.hit &&
      muzzleHit.pickedPoint &&
      muzzleHit.distance < aimDist - 0.35
    ) {
      // Near obstacle obstructed the barrel even though eyes could see past it!
      finalHit = muzzleHit;
      blockedByNearCover = true;
    }

    const hitPoint = (finalHit && finalHit.hit && finalHit.pickedPoint)
      ? finalHit.pickedPoint.clone()
      : aimPoint;
    const hitNormal = (finalHit && finalHit.hit && finalHit.getNormal(true))
      ? finalHit.getNormal(true)!
      : muzzleDir.scale(-1);

    // Visuals: muzzle flash light, smoke, tracer, impact particles
    this.flashLight.position.copyFrom(muzzleWorld);
    this.flashLight.intensity = 10;
    this.vfx.spawnMuzzleSmoke(muzzleWorld, muzzleDir);
    this.vfx.spawnTracer(muzzleWorld, hitPoint, false);

    let hitRobotId: number | null = null;
    let hitMeshName: string | null = null;

    if (finalHit && finalHit.hit && finalHit.pickedMesh) {
      hitMeshName = finalHit.pickedMesh.name;
      const meta = finalHit.pickedMesh.metadata as CoverMetadata | undefined;
      const surface = getMeshSurface(finalHit.pickedMesh);
      this.vfx.spawnImpact(hitPoint, hitNormal, surface);
      this.sound.playImpact(surface);

      if (meta?.robotId !== undefined) {
        hitRobotId = meta.robotId;
        onHitRobot(meta.robotId, 34, hitPoint);
      }
    }

    return {
      fired: true,
      blockedByNearCover,
      hitPoint,
      hitRobotId,
      hitMeshName
    };
  }

  public update(dt: number, moveSpeed: number, isSprinting: boolean): void {
    if (this.fireCooldown > 0) this.fireCooldown = Math.max(0, this.fireCooldown - dt);

    // Flash decay
    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) {
        this.flashMesh.isVisible = false;
        this.flashLight.intensity = 0;
      } else {
        this.flashLight.position.copyFrom(this.muzzleNode.getAbsolutePosition());
      }
    }

    // Reload timeline
    if (this.isReloading) {
      this.reloadTimer += dt;
      this.reloadProgress = Math.min(1, this.reloadTimer / this.reloadDuration);

      if (this.reloadProgress > 0.45 && this.reloadStagePlayed < 1) {
        this.reloadStagePlayed = 1;
        this.sound.playReloadStage('in');
      }
      if (this.reloadProgress > 0.78 && this.reloadStagePlayed < 2) {
        this.reloadStagePlayed = 2;
        this.sound.playReloadStage('rack');
      }

      // Magazine drop & re-insert motion
      if (this.reloadProgress < 0.35) {
        this.magMesh.position.y = -0.095 - (this.reloadProgress / 0.35) * 0.14;
      } else if (this.reloadProgress < 0.65) {
        this.magMesh.position.y = -0.235 + ((this.reloadProgress - 0.35) / 0.3) * 0.14;
      } else {
        this.magMesh.position.y = -0.095;
      }

      if (this.reloadTimer >= this.reloadDuration) {
        const needed = this.magSize - this.mag;
        const load = Math.min(needed, this.reserve);
        this.mag += load;
        this.reserve -= load;
        this.isReloading = false;
        this.reloadProgress = 0;
        this.magMesh.position.y = -0.095;
      }
    }

    // Smooth ADS blend (automatically relaxes while reloading)
    const targetAds = this.isADS && !this.isReloading ? 1 : 0;
    this.adsAlpha += (targetAds - this.adsAlpha) * Math.min(1, dt * 14);
    this.camera.fov = this.hipFov + (this.adsFov - this.hipFov) * this.adsAlpha;

    // Recoil recovery
    this.recoilKick += (0 - this.recoilKick) * Math.min(1, dt * 18);
    this.recoilPitch += (0 - this.recoilPitch) * Math.min(1, dt * 16);

    // Subtle movement sway
    this.swayTime += dt * (isSprinting ? 10 : 6.5);
    const swayAmt = Math.min(1, moveSpeed / 5) * (1 - this.adsAlpha * 0.85);
    const swayX = Math.cos(this.swayTime) * 0.008 * swayAmt;
    const swayY = Math.abs(Math.sin(this.swayTime)) * 0.007 * swayAmt;

    // Compute final weapon transform
    const pos = Vector3.Lerp(this.hipPos, this.adsPos, this.adsAlpha);
    pos.x += swayX;
    pos.y -= swayY;
    pos.z -= this.recoilKick;

    if (this.isReloading) {
      const tilt = Math.sin(this.reloadProgress * Math.PI);
      pos.y -= tilt * 0.05;
      this.root.rotation.set(-0.24 * tilt, 0.22 * tilt, 0.35 * tilt);
    } else if (isSprinting && this.adsAlpha < 0.1) {
      this.root.rotation.set(0.14 - this.recoilPitch, -0.26, 0.12);
    } else {
      this.root.rotation.set(-this.recoilPitch, 0, 0);
    }

    this.root.position.copyFrom(pos);
  }
}
