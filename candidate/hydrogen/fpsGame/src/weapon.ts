import {
  AbstractMesh,
  Color3,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  PointLight,
  Ray,
  Scene,
  StandardMaterial,
  TransformNode,
  UniversalCamera,
  Vector3
} from '@babylonjs/core';
import { YardMaterials } from './textures';

export interface ShotResult {
  fired: boolean;
  hitPoint: Vector3 | null;
  hitNormal: Vector3 | null;
  hitMesh: AbstractMesh | null;
  isMetal: boolean;
  muzzleBlocked: boolean;
  muzzleWorldPos: Vector3;
}

export class K09Rifle {
  public readonly root: TransformNode;
  public readonly muzzleNode: TransformNode;
  private readonly flashMesh: Mesh;
  private readonly flashLight: PointLight;
  private readonly magMesh: Mesh;

  public mag = 24;
  public reserve = 96;
  public isReloading = false;
  public isAiming = false;

  private fireCooldown = 0;
  private reloadTimer = 0;
  private adsBlend = 0;
  private recoilKick = 0;
  private flashTimer = 0;
  private bobPhase = 0;

  private readonly hipPos = new Vector3(0.24, -0.22, 0.48);
  // Positioned so the ring sight center aligns with (0, 0) camera sightline
  private readonly adsPos = new Vector3(0.0, -0.115, 0.36);

  private readonly tracerMat: StandardMaterial;
  private readonly tracers: { mesh: Mesh; life: number }[] = [];
  private readonly scene: Scene;

  constructor(scene: Scene, camera: UniversalCamera, mats: YardMaterials) {
    this.scene = scene;
    this.root = new TransformNode('k09_root', scene);
    this.root.parent = camera;
    this.root.position.copyFrom(this.hipPos);

    // 1. Receiver (机匣)
    const receiver = MeshBuilder.CreateBox('k09_receiver', { width: 0.056, height: 0.078, depth: 0.28 }, scene);
    receiver.material = mats.gunMetal;
    receiver.parent = this.root;
    receiver.position.set(0, 0.02, 0.02);

    // Top Picatinny rail
    const rail = MeshBuilder.CreateBox('k09_rail', { width: 0.032, height: 0.016, depth: 0.24 }, scene);
    rail.material = mats.gunPolymer;
    rail.parent = this.root;
    rail.position.set(0, 0.066, 0.03);

    // 2. Handguard (护木) with cooling vents
    const handguard = MeshBuilder.CreateBox('k09_handguard', { width: 0.052, height: 0.064, depth: 0.24 }, scene);
    handguard.material = mats.gunPolymer;
    handguard.parent = this.root;
    handguard.position.set(0, 0.018, 0.28);

    // Barrel & Muzzle Brake
    const barrel = MeshBuilder.CreateCylinder('k09_barrel', { diameter: 0.022, height: 0.22, tessellation: 10 }, scene);
    barrel.rotation.x = Math.PI / 2;
    barrel.material = mats.gunMetal;
    barrel.parent = this.root;
    barrel.position.set(0, 0.024, 0.46);

    const brake = MeshBuilder.CreateCylinder('k09_brake', { diameter: 0.032, height: 0.055, tessellation: 10 }, scene);
    brake.rotation.x = Math.PI / 2;
    brake.material = mats.gunMetal;
    brake.parent = this.root;
    brake.position.set(0, 0.024, 0.57);

    // 3. Magazine & Grip
    this.magMesh = MeshBuilder.CreateBox('k09_mag', { width: 0.036, height: 0.16, depth: 0.075 }, scene);
    this.magMesh.material = mats.gunPolymer;
    this.magMesh.parent = this.root;
    this.magMesh.position.set(0, -0.09, 0.09);
    this.magMesh.rotation.x = 0.18;

    const grip = MeshBuilder.CreateBox('k09_grip', { width: 0.04, height: 0.11, depth: 0.052 }, scene);
    grip.material = mats.gunPolymer;
    grip.parent = this.root;
    grip.position.set(0, -0.065, -0.07);
    grip.rotation.x = -0.32;

    // 4. Ring / Aperture Sight (圆环瞄具) aligned at y = +0.115 so at adsPos (y = -0.115) it sits at y = 0!
    const sightBase = MeshBuilder.CreateBox('k09_sight_base', { width: 0.038, height: 0.025, depth: 0.04 }, scene);
    sightBase.material = mats.gunMetal;
    sightBase.parent = this.root;
    sightBase.position.set(0, 0.082, -0.04);

    const ring = MeshBuilder.CreateTorus('k09_sight_ring', { diameter: 0.042, thickness: 0.005, tessellation: 18 }, scene);
    ring.material = mats.gunMetal;
    ring.parent = this.root;
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0, 0.115, -0.04);

    // Glowing front sight post + solid base
    const frontBase = MeshBuilder.CreateBox('k09_front_base', { width: 0.018, height: 0.055, depth: 0.022 }, scene);
    frontBase.material = mats.gunMetal;
    frontBase.parent = this.root;
    frontBase.position.set(0, 0.078, 0.36);

    const postMat = new PBRMaterial('sightPostMat', scene);
    postMat.emissiveColor = new Color3(0.2, 0.9, 1.0);
    postMat.albedoColor = new Color3(0.2, 0.9, 1.0);
    const frontPost = MeshBuilder.CreateBox('k09_front_post', { width: 0.004, height: 0.014, depth: 0.004 }, scene);
    frontPost.material = postMat;
    frontPost.parent = this.root;
    frontPost.position.set(0, 0.112, 0.36);

    // 5. Winter Gloves (冬季手套)
    const rightGlove = MeshBuilder.CreateBox('k09_glove_r', { width: 0.065, height: 0.08, depth: 0.09 }, scene);
    rightGlove.material = mats.gloveFabric;
    rightGlove.parent = this.root;
    rightGlove.position.set(0.01, -0.06, -0.08);
    rightGlove.rotation.x = -0.25;

    const leftGlove = MeshBuilder.CreateBox('k09_glove_l', { width: 0.075, height: 0.065, depth: 0.11 }, scene);
    leftGlove.material = mats.gloveFabric;
    leftGlove.parent = this.root;
    leftGlove.position.set(-0.025, -0.01, 0.25);
    leftGlove.rotation.z = 0.22;

    // 6. Muzzle Node, Flash & Flash Light
    this.muzzleNode = new TransformNode('k09_muzzle', scene);
    this.muzzleNode.parent = this.root;
    this.muzzleNode.position.set(0, 0.024, 0.61);

    const flashMat = new StandardMaterial('muzzleFlashMat', scene);
    flashMat.emissiveColor = new Color3(1.0, 0.82, 0.4);
    flashMat.disableLighting = true;
    this.flashMesh = MeshBuilder.CreatePolyhedron('muzzleFlash', { type: 1, size: 0.065 }, scene);
    this.flashMesh.material = flashMat;
    this.flashMesh.parent = this.muzzleNode;
    this.flashMesh.isVisible = false;

    this.flashLight = new PointLight('muzzleFlashLight', Vector3.Zero(), scene);
    this.flashLight.parent = this.muzzleNode;
    this.flashLight.diffuse = new Color3(1.0, 0.78, 0.38);
    this.flashLight.intensity = 0;
    this.flashLight.range = 6.5;

    this.tracerMat = new StandardMaterial('tracerMat', scene);
    this.tracerMat.emissiveColor = new Color3(1.0, 0.88, 0.55);
    this.tracerMat.disableLighting = true;
  }

  public reset(): void {
    this.mag = 24;
    this.reserve = 96;
    this.isReloading = false;
    this.isAiming = false;
    this.fireCooldown = 0;
    this.reloadTimer = 0;
    this.adsBlend = 0;
    this.recoilKick = 0;
    this.flashTimer = 0;
    this.flashMesh.isVisible = false;
    this.flashLight.intensity = 0;
    this.magMesh.position.set(0, -0.09, 0.09);
    this.root.position.copyFrom(this.hipPos);
    this.root.rotation.set(0, 0, 0);
    for (const t of this.tracers) t.mesh.dispose();
    this.tracers.length = 0;
  }

  public startReload(): boolean {
    if (this.isReloading || this.mag >= 24 || this.reserve <= 0) return false;
    this.isReloading = true;
    this.reloadTimer = 1.35;
    return true;
  }

  public canFire(): boolean {
    return !this.isReloading && this.fireCooldown <= 0 && this.mag > 0;
  }

  public tryFire(
    camera: UniversalCamera,
    shootableMeshes: AbstractMesh[],
    onEmpty: () => void
  ): ShotResult | null {
    if (this.isReloading || this.fireCooldown > 0) return null;
    if (this.mag <= 0) {
      this.fireCooldown = 0.16;
      onEmpty();
      return null;
    }

    this.mag--;
    this.fireCooldown = 0.125; // ~480 RPM semi/auto feel
    this.recoilKick = 1.0;
    this.flashTimer = 0.045;
    this.flashMesh.isVisible = true;
    this.flashMesh.rotation.z = Math.random() * Math.PI * 2;
    this.flashLight.intensity = 7.5;

    // Step 1: Sightline ray from camera center
    camera.getWorldMatrix();
    const camRay = camera.getForwardRay(120);
    const meshSet = new Set(shootableMeshes);
    const camPick = this.scene.pickWithRay(camRay, (m) => meshSet.has(m));
    const aimPoint = camPick && camPick.hit && camPick.pickedPoint
      ? camPick.pickedPoint.clone()
      : camRay.origin.add(camRay.direction.scale(80));

    // Step 2: Muzzle-to-aimPoint obstruction check
    this.muzzleNode.computeWorldMatrix(true);
    const muzzleWorldPos = this.muzzleNode.getAbsolutePosition().clone();
    const toAim = aimPoint.subtract(muzzleWorldPos);
    const aimDist = toAim.length();
    const dir = aimDist > 1e-4 ? toAim.scale(1 / aimDist) : camRay.direction.clone();

    const muzzleRay = new Ray(muzzleWorldPos, dir, aimDist + 0.05);
    const muzzlePick = this.scene.pickWithRay(muzzleRay, (m) => meshSet.has(m));

    let hitPoint = aimPoint;
    let hitNormal = camPick?.getNormal(true) ?? null;
    let hitMesh = camPick?.pickedMesh ?? null;
    let muzzleBlocked = false;

    if (muzzlePick && muzzlePick.hit && muzzlePick.pickedPoint) {
      if (muzzlePick.distance < aimDist - 0.18 && muzzlePick.pickedMesh !== hitMesh) {
        muzzleBlocked = true;
      }
      hitPoint = muzzlePick.pickedPoint.clone();
      hitNormal = muzzlePick.getNormal(true);
      hitMesh = muzzlePick.pickedMesh;
    }

    const isMetal = Boolean(hitMesh?.metadata?.isMetal);
    this.spawnTracer(muzzleWorldPos, hitPoint);

    return {
      fired: true,
      hitPoint,
      hitNormal,
      hitMesh,
      isMetal,
      muzzleBlocked,
      muzzleWorldPos
    };
  }

  private spawnTracer(start: Vector3, end: Vector3): void {
    const seg = end.subtract(start);
    const len = seg.length();
    if (len < 0.2) return;
    const tracerLen = Math.min(2.2, len * 0.45);
    const mid = start.add(seg.scale(0.35));

    const mesh = MeshBuilder.CreateBox('tracer', { width: 0.012, height: 0.012, depth: tracerLen }, this.scene);
    mesh.material = this.tracerMat;
    mesh.position.copyFrom(mid);
    mesh.lookAt(end);
    this.tracers.push({ mesh, life: 0.055 });
  }

  public update(dt: number, moveSpeedRatio: number, camera: UniversalCamera): { finishedReload: boolean } {
    let finishedReload = false;

    if (this.fireCooldown > 0) this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    if (this.recoilKick > 0) this.recoilKick = Math.max(0, this.recoilKick - dt * 9.5);

    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) {
        this.flashMesh.isVisible = false;
        this.flashLight.intensity = 0;
      }
    }

    // Reload timer & animation
    if (this.isReloading) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        this.isReloading = false;
        const needed = 24 - this.mag;
        const take = Math.min(needed, this.reserve);
        this.mag += take;
        this.reserve -= take;
        this.magMesh.position.set(0, -0.09, 0.09);
        finishedReload = true;
      } else {
        const p = 1 - this.reloadTimer / 1.35;
        this.magMesh.position.y = -0.09 - Math.sin(p * Math.PI) * 0.14;
      }
    }

    // ADS blend & FOV smoothing
    const targetAds = this.isAiming && !this.isReloading ? 1 : 0;
    this.adsBlend += (targetAds - this.adsBlend) * Math.min(1, dt * 14);
    camera.fov = 0.95 + (0.60 - 0.95) * this.adsBlend;

    // Viewmodel bob + recoil + reload tilt
    this.bobPhase += dt * (2.2 + moveSpeedRatio * 7.5);
    const bobAmp = (0.002 + moveSpeedRatio * 0.009) * (1 - this.adsBlend * 0.72);
    const bobX = Math.cos(this.bobPhase * 0.5) * bobAmp;
    const bobY = Math.abs(Math.sin(this.bobPhase)) * bobAmp;

    const base = Vector3.Lerp(this.hipPos, this.adsPos, this.adsBlend);
    this.root.position.set(
      base.x + bobX,
      base.y - bobY - (this.isReloading ? 0.07 : 0),
      base.z - this.recoilKick * 0.045
    );
    this.root.rotation.set(
      -this.recoilKick * 0.065 + (this.isReloading ? 0.35 : 0),
      this.isReloading ? 0.28 : 0,
      0
    );

    // Update active tracers
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      this.tracers[i].life -= dt;
      if (this.tracers[i].life <= 0) {
        this.tracers[i].mesh.dispose();
        this.tracers.splice(i, 1);
      }
    }

    return { finishedReload };
  }

  public getSensitivityScale(): number {
    return 1.0 - 0.45 * this.adsBlend;
  }
}
