import {
  AbstractMesh,
  Color3,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Ray,
  Scene,
  ShadowGenerator,
  StandardMaterial,
  TransformNode,
  Vector3
} from '@babylonjs/core';
import { AABB } from './map';
import { YardMaterials } from './textures';

export type RobotAIState = 'patrol' | 'alert' | 'attack' | 'search' | 'dead';

export interface RobotConfig {
  id: number;
  waypoints: Vector3[];
}

export class PatrolRobot {
  public readonly id: number;
  public readonly root: TransformNode;
  public readonly turret: TransformNode;
  public readonly hitMeshes: AbstractMesh[] = [];
  public readonly reflectionMeshes: AbstractMesh[] = [];

  private readonly indicatorMat: PBRMaterial;
  private readonly armorMat: PBRMaterial;
  private readonly tracerMat: StandardMaterial;
  private readonly tracers: { mesh: Mesh; life: number }[] = [];

  private readonly waypoints: Vector3[];
  private wpIndex = 0;

  public hp = 100;
  public state: RobotAIState = 'patrol';
  private alertTimer = 0;
  private fireCooldown = 0;
  private searchTimer = 0;
  private hitFlashTimer = 0;
  private lastSeenPos: Vector3 | null = null;
  private avoidSign = 1;

  private readonly scene: Scene;

  constructor(
    scene: Scene,
    cfg: RobotConfig,
    mats: YardMaterials,
    shadowGen: ShadowGenerator
  ) {
    this.scene = scene;
    this.id = cfg.id;
    this.waypoints = cfg.waypoints.map(v => v.clone());
    this.avoidSign = cfg.id % 2 === 0 ? 1 : -1;

    this.root = new TransformNode('robot_root_' + cfg.id, scene);
    this.root.position.copyFrom(this.waypoints[0]);

    this.armorMat = new PBRMaterial('robotArmor_' + cfg.id, scene);
    this.armorMat.albedoColor = Color3.FromHexString('#4b5563');
    this.armorMat.metallic = 0.78;
    this.armorMat.roughness = 0.36;

    this.indicatorMat = new PBRMaterial('robotInd_' + cfg.id, scene);
    this.indicatorMat.albedoColor = Color3.FromHexString('#f59e0b');
    this.indicatorMat.emissiveColor = new Color3(0.45, 0.25, 0.02);

    this.tracerMat = new StandardMaterial('robotTracer_' + cfg.id, scene);
    this.tracerMat.emissiveColor = new Color3(1.0, 0.35, 0.22);
    this.tracerMat.disableLighting = true;

    // 1. Tracked Chassis (履带) + Road Wheels (轮组)
    for (const side of [-1, 1]) {
      const track = MeshBuilder.CreateBox(`r${cfg.id}_track_${side}`, { width: 0.24, height: 0.34, depth: 1.15 }, scene);
      track.material = mats.gunPolymer;
      track.parent = this.root;
      track.position.set(side * 0.44, 0.19, 0);
      this.registerPart(track, shadowGen);

      for (const wz of [-0.38, 0, 0.38]) {
        const wheel = MeshBuilder.CreateCylinder(`r${cfg.id}_wheel_${side}_${wz}`, {
          diameter: 0.28,
          height: 0.27,
          tessellation: 12
        }, scene);
        wheel.rotation.z = Math.PI / 2;
        wheel.material = mats.steel;
        wheel.parent = this.root;
        wheel.position.set(side * 0.44, 0.17, wz);
      }
    }

    // Lower hull & Turret Bearing (炮塔轴承)
    const hull = MeshBuilder.CreateBox(`r${cfg.id}_hull`, { width: 0.68, height: 0.32, depth: 0.92 }, scene);
    hull.material = this.armorMat;
    hull.parent = this.root;
    hull.position.set(0, 0.36, 0);
    this.registerPart(hull, shadowGen);

    const bearing = MeshBuilder.CreateCylinder(`r${cfg.id}_bearing`, { diameter: 0.56, height: 0.16, tessellation: 16 }, scene);
    bearing.material = mats.steel;
    bearing.parent = this.root;
    bearing.position.set(0, 0.60, 0);
    this.registerPart(bearing, shadowGen);

    // 2. Articulated Turret + Sensor Pod + Indicator Light + Twin Barrels
    this.turret = new TransformNode(`r${cfg.id}_turret`, scene);
    this.turret.parent = this.root;
    this.turret.position.set(0, 0.72, 0);

    const turretBody = MeshBuilder.CreateBox(`r${cfg.id}_turretBody`, { width: 0.66, height: 0.48, depth: 0.74 }, scene);
    turretBody.material = this.armorMat;
    turretBody.parent = this.turret;
    turretBody.position.set(0, 0.24, 0);
    this.registerPart(turretBody, shadowGen);

    // Sensor housing & bright indicator visor
    const sensorHead = MeshBuilder.CreateBox(`r${cfg.id}_sensor`, { width: 0.38, height: 0.24, depth: 0.28 }, scene);
    sensorHead.material = mats.gunPolymer;
    sensorHead.parent = this.turret;
    sensorHead.position.set(0, 0.54, 0.12);
    this.registerPart(sensorHead, shadowGen);

    const visor = MeshBuilder.CreateBox(`r${cfg.id}_visor`, { width: 0.30, height: 0.10, depth: 0.06 }, scene);
    visor.material = this.indicatorMat;
    visor.parent = this.turret;
    visor.position.set(0, 0.54, 0.26);

    // Twin weapon barrels
    for (const bx of [-0.18, 0.18]) {
      const barrel = MeshBuilder.CreateCylinder(`r${cfg.id}_barrel_${bx}`, { diameter: 0.075, height: 0.62, tessellation: 10 }, scene);
      barrel.rotation.x = Math.PI / 2;
      barrel.material = mats.gunMetal;
      barrel.parent = this.turret;
      barrel.position.set(bx, 0.24, 0.56);
    }
  }

  private registerPart(mesh: Mesh, shadowGen: ShadowGenerator): void {
    mesh.metadata = { robotId: this.id, isMetal: true };
    shadowGen.addShadowCaster(mesh);
    mesh.receiveShadows = true;
    this.hitMeshes.push(mesh);
    this.reflectionMeshes.push(mesh);
  }

  public reset(): void {
    this.hp = 100;
    this.state = 'patrol';
    this.wpIndex = 0;
    this.alertTimer = 0;
    this.fireCooldown = 0.5;
    this.searchTimer = 0;
    this.hitFlashTimer = 0;
    this.lastSeenPos = null;
    this.root.position.copyFrom(this.waypoints[0]);
    this.root.rotation.set(0, 0, 0);
    this.turret.rotation.set(0, 0, 0);
    this.indicatorMat.emissiveColor = new Color3(0.45, 0.25, 0.02);
    this.armorMat.emissiveColor = Color3.Black();
    for (const t of this.tracers) t.mesh.dispose();
    this.tracers.length = 0;
  }

  public takeDamage(amount: number): boolean {
    if (this.state === 'dead') return false;
    this.hp = Math.max(0, this.hp - amount);
    this.hitFlashTimer = 0.1;
    this.armorMat.emissiveColor = new Color3(0.45, 0.12, 0.05);

    if (this.hp <= 0) {
      this.state = 'dead';
      this.indicatorMat.emissiveColor = Color3.Black();
      this.armorMat.emissiveColor = Color3.Black();
      // Slight tilt on shutdown
      this.turret.rotation.x = 0.28;
      this.turret.rotation.z = 0.14;
      return true;
    }
    return false;
  }

  public hasLineOfSight(playerEyePos: Vector3, coverMeshes: AbstractMesh[]): boolean {
    const origin = new Vector3(this.root.position.x, 1.24, this.root.position.z);
    const toPlayer = playerEyePos.subtract(origin);
    const dist = toPlayer.length();
    if (dist > 34 || dist < 0.1) return false;

    const ray = new Ray(origin, toPlayer.scale(1 / dist), dist);
    const coverSet = new Set(coverMeshes);
    const pick = this.scene.pickWithRay(ray, (m) => coverSet.has(m));
    return !(pick && pick.hit && pick.distance < dist - 0.15);
  }

  private moveToward(target: Vector3, speed: number, dt: number, colliders: AABB[]): void {
    const dx = target.x - this.root.position.x;
    const dz = target.z - this.root.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.05) return;

    let dirX = dx / dist;
    let dirZ = dz / dist;

    // Simple obstacle avoidance steer around containers/pillars
    const probeX = this.root.position.x + dirX * 1.1;
    const probeZ = this.root.position.z + dirZ * 1.1;
    if (this.hitsCollider(probeX, probeZ, 0.58, colliders)) {
      const perpX = -dirZ * this.avoidSign;
      const perpZ = dirX * this.avoidSign;
      dirX = perpX;
      dirZ = perpZ;
    }

    const step = Math.min(dist, speed * dt);
    const nx = this.root.position.x + dirX * step;
    const nz = this.root.position.z + dirZ * step;

    if (!this.hitsCollider(nx, this.root.position.z, 0.52, colliders)) {
      this.root.position.x = nx;
    }
    if (!this.hitsCollider(this.root.position.x, nz, 0.52, colliders)) {
      this.root.position.z = nz;
    }

    const desiredYaw = Math.atan2(dirX, dirZ);
    this.root.rotation.y = lerpAngle(this.root.rotation.y, desiredYaw, Math.min(1, dt * 6));
  }

  private hitsCollider(x: number, z: number, radius: number, colliders: AABB[]): boolean {
    for (const c of colliders) {
      if (c.minY > 1.3) continue; // ignore high roofs
      const cx = Math.max(c.minX, Math.min(c.maxX, x));
      const cz = Math.max(c.minZ, Math.min(c.maxZ, z));
      const dx = x - cx;
      const dz = z - cz;
      if (dx * dx + dz * dz < radius * radius) return true;
    }
    return false;
  }

  public update(
    dt: number,
    playerPos: Vector3,
    playerEyePos: Vector3,
    coverMeshes: AbstractMesh[],
    colliders: AABB[],
    callbacks: {
      onAlert: () => void;
      onShootPlayer: (damage: number, hitWorldPos: Vector3, hitWall: boolean) => void;
    }
  ): void {
    // Decay tracers even after death
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      this.tracers[i].life -= dt;
      if (this.tracers[i].life <= 0) {
        this.tracers[i].mesh.dispose();
        this.tracers.splice(i, 1);
      }
    }

    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer -= dt;
      if (this.hitFlashTimer <= 0) {
        this.armorMat.emissiveColor = Color3.Black();
      }
    }

    if (this.state === 'dead') return;

    if (this.fireCooldown > 0) this.fireCooldown -= dt;

    const canSee = this.hasLineOfSight(playerEyePos, coverMeshes);
    if (canSee) {
      this.lastSeenPos = playerPos.clone();
    }

    if (this.state === 'patrol') {
      this.indicatorMat.emissiveColor = new Color3(0.45, 0.25, 0.02);
      const wp = this.waypoints[this.wpIndex];
      if (Math.hypot(wp.x - this.root.position.x, wp.z - this.root.position.z) < 0.45) {
        this.wpIndex = (this.wpIndex + 1) % this.waypoints.length;
      } else {
        this.moveToward(wp, 1.55, dt, colliders);
      }
      this.turret.rotation.y = lerpAngle(this.turret.rotation.y, 0, Math.min(1, dt * 4));

      if (canSee) {
        this.state = 'alert';
        this.alertTimer = 0.55; // telegraph duration before firing
        this.indicatorMat.emissiveColor = new Color3(1.0, 0.22, 0.06);
        callbacks.onAlert();
      }
    } else if (this.state === 'alert') {
      this.aimTurretAt(playerEyePos, dt);
      this.alertTimer -= dt;
      if (!canSee) {
        this.state = 'search';
        this.searchTimer = 4.5;
      } else if (this.alertTimer <= 0) {
        this.state = 'attack';
        this.fireCooldown = 0.1;
      }
    } else if (this.state === 'attack') {
      this.indicatorMat.emissiveColor = new Color3(1.0, 0.14, 0.05);
      if (!canSee) {
        this.state = 'search';
        this.searchTimer = 5.0;
        return;
      }
      this.aimTurretAt(playerEyePos, dt);

      // Keep comfortable engagement distance
      const dist = Math.hypot(playerPos.x - this.root.position.x, playerPos.z - this.root.position.z);
      if (dist > 8.5) {
        this.moveToward(playerPos, 1.75, dt, colliders);
      }

      if (this.fireCooldown <= 0) {
        this.fireCooldown = 0.95;
        this.fireAtPlayer(playerEyePos, coverMeshes, callbacks.onShootPlayer);
      }
    } else if (this.state === 'search') {
      this.indicatorMat.emissiveColor = new Color3(0.95, 0.55, 0.05);
      if (canSee) {
        this.state = 'alert';
        this.alertTimer = 0.35;
        callbacks.onAlert();
        return;
      }
      this.searchTimer -= dt;
      if (this.lastSeenPos && Math.hypot(this.lastSeenPos.x - this.root.position.x, this.lastSeenPos.z - this.root.position.z) > 0.7) {
        this.moveToward(this.lastSeenPos, 1.9, dt, colliders);
      }
      if (this.searchTimer <= 0) {
        this.state = 'patrol';
      }
    }
  }

  private aimTurretAt(target: Vector3, dt: number): void {
    const dx = target.x - this.root.position.x;
    const dz = target.z - this.root.position.z;
    const worldYaw = Math.atan2(dx, dz);
    const localYaw = worldYaw - this.root.rotation.y;
    this.turret.rotation.y = lerpAngle(this.turret.rotation.y, localYaw, Math.min(1, dt * 8));
  }

  private fireAtPlayer(
    playerEyePos: Vector3,
    coverMeshes: AbstractMesh[],
    onShootPlayer: (damage: number, hitWorldPos: Vector3, hitWall: boolean) => void
  ): void {
    const muzzle = new Vector3(this.root.position.x, 1.02, this.root.position.z);
    // Slight spread so player can strafe/dodge or use cover
    const jitter = new Vector3(
      (Math.random() - 0.5) * 0.42,
      (Math.random() - 0.5) * 0.28 - 0.1,
      (Math.random() - 0.5) * 0.42
    );
    const target = playerEyePos.add(jitter);
    const seg = target.subtract(muzzle);
    const dist = seg.length();
    const dir = seg.scale(1 / Math.max(0.01, dist));

    const ray = new Ray(muzzle, dir, dist + 0.5);
    const coverSet = new Set(coverMeshes);
    const pick = this.scene.pickWithRay(ray, (m) => coverSet.has(m));

    if (pick && pick.hit && pick.pickedPoint && pick.distance < dist - 0.15) {
      this.spawnTracer(muzzle, pick.pickedPoint);
      onShootPlayer(0, pick.pickedPoint, true);
    } else {
      this.spawnTracer(muzzle, target);
      const hitChance = Math.hypot(jitter.x, jitter.y, jitter.z) < 0.36;
      onShootPlayer(hitChance ? 14 : 0, target, false);
    }
  }

  private spawnTracer(start: Vector3, end: Vector3): void {
    const seg = end.subtract(start);
    const len = seg.length();
    if (len < 0.2) return;
    const tLen = Math.min(2.0, len * 0.5);
    const mesh = MeshBuilder.CreateBox('r_tracer', { width: 0.025, height: 0.025, depth: tLen }, this.scene);
    mesh.material = this.tracerMat;
    mesh.position.copyFrom(start).addInPlace(seg.scale(0.4));
    mesh.lookAt(end);
    this.tracers.push({ mesh, life: 0.08 });
  }
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

export function createPatrolRobots(
  scene: Scene,
  mats: YardMaterials,
  shadowGen: ShadowGenerator
): PatrolRobot[] {
  const configs: RobotConfig[] = [
    {
      id: 1,
      waypoints: [new Vector3(-1.5, 0, -2.5), new Vector3(2.8, 0, -2.5), new Vector3(2.8, 0, 3.0), new Vector3(-1.5, 0, 3.0)]
    },
    {
      id: 2,
      waypoints: [new Vector3(-9.5, 0, -8.5), new Vector3(-9.5, 0, 6.5), new Vector3(-7.6, 0, 6.5), new Vector3(-7.6, 0, -8.5)]
    },
    {
      id: 3,
      waypoints: [new Vector3(9.2, 0, -7.5), new Vector3(9.2, 0, 6.8), new Vector3(7.6, 0, 6.8), new Vector3(7.6, 0, -7.5)]
    },
    {
      id: 4,
      waypoints: [new Vector3(-2.5, 0, -13.5), new Vector3(2.5, 0, -13.5), new Vector3(0, 0, -8.5)]
    }
  ];
  return configs.map(cfg => new PatrolRobot(scene, cfg, mats, shadowGen));
}
