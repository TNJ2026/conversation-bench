import { Scene } from '@babylonjs/core/scene';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Ray } from '@babylonjs/core/Culling/ray';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import type { MaterialLibrary } from './textures';
import type { SoundEngine } from './audio';
import type { VFXManager } from './particles';
import type { CoverMetadata, NavGrid, RobotAIState } from './types';

function findGridPath(grid: NavGrid, start: Vector3, goal: Vector3): Vector3[] {
  const toCell = (v: Vector3): [number, number] => [
    Math.max(0, Math.min(grid.cols - 1, Math.floor((v.x - grid.minX) / grid.cellSize))),
    Math.max(0, Math.min(grid.rows - 1, Math.floor((v.z - grid.minZ) / grid.cellSize)))
  ];
  const toWorld = (c: number, r: number): Vector3 =>
    new Vector3(grid.minX + (c + 0.5) * grid.cellSize, 0, grid.minZ + (r + 0.5) * grid.cellSize);

  const [sc, sr] = toCell(start);
  let [gc, gr] = toCell(goal);

  // If goal cell is blocked (e.g. player hugging a container), pick nearest unblocked neighbor
  if (grid.blocked[gr * grid.cols + gc]) {
    let bestD = 999;
    let bc = gc;
    let br = gr;
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -2; dc <= 2; dc++) {
        const nc = gc + dc;
        const nr = gr + dr;
        if (nc >= 0 && nc < grid.cols && nr >= 0 && nr < grid.rows && !grid.blocked[nr * grid.cols + nc]) {
          const d = dc * dc + dr * dr;
          if (d < bestD) {
            bestD = d;
            bc = nc;
            br = nr;
          }
        }
      }
    }
    gc = bc;
    gr = br;
  }

  const total = grid.cols * grid.rows;
  const gScore = new Float32Array(total).fill(1e9);
  const fScore = new Float32Array(total).fill(1e9);
  const cameFrom = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);
  const open: number[] = [];

  const startId = sr * grid.cols + sc;
  const goalId = gr * grid.cols + gc;
  gScore[startId] = 0;
  fScore[startId] = Math.hypot(gc - sc, gr - sr);
  open.push(startId);

  const dirs = [
    [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
    [1, 1, 1.414], [-1, 1, 1.414], [1, -1, 1.414], [-1, -1, 1.414]
  ];

  let iter = 0;
  while (open.length > 0 && iter++ < 600) {
    let bestIdx = 0;
    for (let i = 1; i < open.length; i++) {
      if (fScore[open[i]] < fScore[open[bestIdx]]) bestIdx = i;
    }
    const cur = open.splice(bestIdx, 1)[0];
    if (cur === goalId) break;
    if (closed[cur]) continue;
    closed[cur] = 1;

    const cc = cur % grid.cols;
    const cr = Math.floor(cur / grid.cols);

    for (const [dc, dr, cost] of dirs) {
      const nc = cc + dc;
      const nr = cr + dr;
      if (nc < 0 || nc >= grid.cols || nr < 0 || nr >= grid.rows) continue;
      const nid = nr * grid.cols + nc;
      if (closed[nid] || grid.blocked[nid]) continue;
      // Prevent diagonal corner cutting through solid obstacles
      if (dc !== 0 && dr !== 0) {
        if (grid.blocked[cr * grid.cols + nc] || grid.blocked[nr * grid.cols + cc]) continue;
      }
      const tentative = gScore[cur] + cost;
      if (tentative < gScore[nid]) {
        cameFrom[nid] = cur;
        gScore[nid] = tentative;
        fScore[nid] = tentative + Math.hypot(gc - nc, gr - nr);
        if (!open.includes(nid)) open.push(nid);
      }
    }
  }

  if (cameFrom[goalId] === -1) return [goal.clone()];

  const path: Vector3[] = [];
  let cur = goalId;
  while (cur !== -1 && cur !== startId) {
    path.push(toWorld(cur % grid.cols, Math.floor(cur / grid.cols)));
    cur = cameFrom[cur];
  }
  path.reverse();
  return path;
}

export class PatrolRobot {
  public readonly id: number;
  public root: TransformNode;
  public hitMeshes: AbstractMesh[] = [];
  public hp = 100;
  public readonly maxHp = 100;
  public state: RobotAIState = 'patrol';
  public lastKnownPlayerPos: Vector3 | null = null;

  private scene: Scene;
  private turretNode: TransformNode;
  private muzzleNode: TransformNode;
  private wheels: Mesh[] = [];
  private indicatorMat: StandardMaterial;
  private visorMat: StandardMaterial;
  private hitFlashTimer = 0;

  private patrolPoints: Vector3[];
  private patrolIdx = 0;
  private navGrid: NavGrid;
  private currentPath: Vector3[] = [];
  private pathIdx = 0;
  private repathTimer = 0;

  private alertTimer = 0;
  private fireCooldown = 0;
  private searchTimer = 0;
  private lostSightTimer = 0;

  private sound: SoundEngine;
  private vfx: VFXManager;

  constructor(
    id: number,
    scene: Scene,
    mats: MaterialLibrary,
    patrolPoints: Vector3[],
    navGrid: NavGrid,
    shadowGen: ShadowGenerator,
    reflectList: AbstractMesh[],
    sound: SoundEngine,
    vfx: VFXManager
  ) {
    this.id = id;
    this.scene = scene;
    this.patrolPoints = patrolPoints.map((p) => p.clone());
    this.navGrid = navGrid;
    this.sound = sound;
    this.vfx = vfx;

    this.root = new TransformNode(`robot_${id}_root`, scene);
    this.root.position.copyFrom(this.patrolPoints[0]);

    this.indicatorMat = new StandardMaterial(`robot_${id}_indMat`, scene);
    this.indicatorMat.emissiveColor = new Color3(0.18, 0.78, 0.95);
    this.indicatorMat.diffuseColor = new Color3(0.2, 0.7, 0.85);

    this.visorMat = new StandardMaterial(`robot_${id}_visorMat`, scene);
    this.visorMat.emissiveColor = new Color3(0.15, 0.65, 0.85);
    this.visorMat.diffuseColor = new Color3(0.12, 0.2, 0.28);

    const tagMesh = (m: AbstractMesh, castShadow = true) => {
      const meta: CoverMetadata = { isCover: false, surface: 'robot', robotId: id };
      m.metadata = meta;
      m.isPickable = true;
      m.receiveShadows = true;
      this.hitMeshes.push(m);
      if (castShadow) shadowGen.addShadowCaster(m, false);
      reflectList.push(m);
    };

    // 1. Twin Tracked Treads & Road Wheels
    [-0.46, 0.46].forEach((sideX, si) => {
      const track = MeshBuilder.CreateBox(
        `robot_${id}_track_${si}`,
        { width: 0.24, height: 0.34, depth: 1.24 },
        scene
      );
      track.parent = this.root;
      track.position.set(sideX, 0.19, 0);
      track.material = mats.robotTread;
      tagMesh(track, true);

      // 4 road wheels along each track side
      for (let w = 0; w < 4; w++) {
        const wheel = MeshBuilder.CreateCylinder(
          `robot_${id}_wheel_${si}_${w}`,
          { diameter: 0.24, height: 0.28, tessellation: 10 },
          scene
        );
        wheel.parent = this.root;
        wheel.rotation.z = Math.PI * 0.5;
        wheel.position.set(sideX, 0.16, -0.44 + w * 0.29);
        wheel.material = mats.robotDarkMetal;
        wheel.isPickable = false;
        this.wheels.push(wheel);
      }
    });

    // 2. Armored Lower Chassis & Suspension Crossbeams
    const chassis = MeshBuilder.CreateBox(
      `robot_${id}_chassis`,
      { width: 0.78, height: 0.36, depth: 1.02 },
      scene
    );
    chassis.parent = this.root;
    chassis.position.set(0, 0.42, 0);
    chassis.material = mats.robotArmor;
    tagMesh(chassis, true);

    const bumper = MeshBuilder.CreateBox(
      `robot_${id}_bumper`,
      { width: 0.82, height: 0.14, depth: 0.14 },
      scene
    );
    bumper.parent = this.root;
    bumper.position.set(0, 0.34, 0.54);
    bumper.material = mats.hazardYellow;
    tagMesh(bumper, false);

    // 3. Exposed Turret Bearing Ring
    const bearing = MeshBuilder.CreateCylinder(
      `robot_${id}_bearing`,
      { diameter: 0.62, height: 0.16, tessellation: 14 },
      scene
    );
    bearing.parent = this.root;
    bearing.position.set(0, 0.68, 0);
    bearing.material = mats.robotDarkMetal;
    tagMesh(bearing, true);

    // 4. Rotating Turret Assembly
    this.turretNode = new TransformNode(`robot_${id}_turret`, scene);
    this.turretNode.parent = this.root;
    this.turretNode.position.set(0, 0.96, 0);

    const turretBody = MeshBuilder.CreateBox(
      `robot_${id}_turretBody`,
      { width: 0.72, height: 0.46, depth: 0.84 },
      scene
    );
    turretBody.parent = this.turretNode;
    turretBody.material = mats.robotArmor;
    tagMesh(turretBody, true);

    // Sensor Visor Pod (front of turret)
    const visor = MeshBuilder.CreateBox(
      `robot_${id}_visor`,
      { width: 0.54, height: 0.14, depth: 0.08 },
      scene
    );
    visor.parent = this.turretNode;
    visor.position.set(0, 0.06, 0.42);
    visor.material = this.visorMat;
    tagMesh(visor, false);

    // Top Status Beacon Mast + Warning Indicator Light
    const mast = MeshBuilder.CreateCylinder(
      `robot_${id}_mast`,
      { diameter: 0.06, height: 0.28, tessellation: 8 },
      scene
    );
    mast.parent = this.turretNode;
    mast.position.set(-0.2, 0.36, -0.14);
    mast.material = mats.robotDarkMetal;
    mast.isPickable = false;

    const beacon = MeshBuilder.CreateSphere(`robot_${id}_beacon`, { diameter: 0.19, segments: 8 }, scene);
    beacon.parent = this.turretNode;
    beacon.position.set(-0.2, 0.54, -0.14);
    beacon.material = this.indicatorMat;
    tagMesh(beacon, false);

    // Dual Autocannon Barrels on right side of turret
    [-0.06, 0.06].forEach((by, bi) => {
      const barrel = MeshBuilder.CreateCylinder(
        `robot_${id}_barrel_${bi}`,
        { diameter: 0.065, height: 0.68, tessellation: 8 },
        scene
      );
      barrel.parent = this.turretNode;
      barrel.rotation.x = Math.PI * 0.5;
      barrel.position.set(0.38, by, 0.36);
      barrel.material = mats.robotDarkMetal;
      tagMesh(barrel, false);
    });

    this.muzzleNode = new TransformNode(`robot_${id}_muzzle`, scene);
    this.muzzleNode.parent = this.turretNode;
    this.muzzleNode.position.set(0.38, 0, 0.72);
  }

  public reset(): void {
    this.hp = this.maxHp;
    this.state = 'patrol';
    this.patrolIdx = 0;
    this.currentPath = [];
    this.pathIdx = 0;
    this.lastKnownPlayerPos = null;
    this.alertTimer = 0;
    this.fireCooldown = 0.4;
    this.searchTimer = 0;
    this.lostSightTimer = 0;
    this.hitFlashTimer = 0;

    this.root.position.copyFrom(this.patrolPoints[0]);
    this.root.rotation.set(0, 0, 0);
    this.turretNode.rotation.set(0, 0, 0);
    this.setLightState('patrol', 0);
  }

  public takeDamage(amount: number): boolean {
    if (this.state === 'dead') return false;
    this.hp = Math.max(0, this.hp - amount);
    this.hitFlashTimer = 0.12;

    if (this.hp <= 0) {
      this.state = 'dead';
      this.currentPath = [];
      // Extinguish lights immediately & slump chassis slightly
      this.setLightState('dead', 0);
      this.root.rotation.z = 0.11;
      this.turretNode.rotation.x = 0.24;
      this.sound.playRobotDestroy();
      this.vfx.spawnRobotKillBurst(this.root.position.clone());
      return true;
    }
    return false;
  }

  private setLightState(mode: RobotAIState, pulse: number): void {
    if (mode === 'dead') {
      this.indicatorMat.emissiveColor.set(0.02, 0.02, 0.03);
      this.indicatorMat.diffuseColor.set(0.08, 0.08, 0.09);
      this.visorMat.emissiveColor.set(0.01, 0.01, 0.02);
    } else if (mode === 'alert') {
      const b = 0.85 + 0.35 * Math.sin(pulse * 22);
      this.indicatorMat.emissiveColor.set(1.0 * b, 0.55 * b, 0.05);
      this.visorMat.emissiveColor.set(1.0 * b, 0.42 * b, 0.06);
    } else if (mode === 'attack') {
      this.indicatorMat.emissiveColor.set(1.15, 0.16, 0.08);
      this.visorMat.emissiveColor.set(1.1, 0.18, 0.1);
    } else if (mode === 'search') {
      this.indicatorMat.emissiveColor.set(0.95, 0.72, 0.15);
      this.visorMat.emissiveColor.set(0.85, 0.62, 0.14);
    } else {
      // Patrol: cool cyan-blue
      this.indicatorMat.emissiveColor.set(0.18, 0.78, 0.95);
      this.visorMat.emissiveColor.set(0.15, 0.62, 0.82);
    }
  }

  public hasLineOfSight(targetPos: Vector3, coverMeshes: AbstractMesh[]): boolean {
    const sensorPos = this.root.position.add(new Vector3(0, 1.12, 0));
    const delta = targetPos.subtract(sensorPos);
    const dist = delta.length();
    if (dist < 0.2) return true;
    if (dist > 28) return false;

    const dir = delta.scale(1 / dist);
    const ray = new Ray(sensorPos, dir, dist - 0.18);
    const coverSet = new Set(coverMeshes);
    const hit = this.scene.pickWithRay(ray, (m) => coverSet.has(m) && m.isEnabled());
    return !(hit && hit.hit && hit.distance < dist - 0.2);
  }

  private moveAlongPath(dt: number, speed: number): boolean {
    if (this.pathIdx >= this.currentPath.length) return true;
    const target = this.currentPath[this.pathIdx];
    const dx = target.x - this.root.position.x;
    const dz = target.z - this.root.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.35) {
      this.pathIdx++;
      return this.pathIdx >= this.currentPath.length;
    }

    const step = Math.min(dist, speed * dt);
    this.root.position.x += (dx / dist) * step;
    this.root.position.z += (dz / dist) * step;

    // Smoothly turn chassis toward movement direction
    const desiredYaw = Math.atan2(dx, dz);
    let diff = desiredYaw - this.root.rotation.y;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.root.rotation.y += diff * Math.min(1, dt * 6.5);

    // Spin road wheels
    for (const w of this.wheels) {
      w.rotation.x += step * 6.5;
    }
    return false;
  }

  private aimTurretAt(targetPos: Vector3, dt: number): void {
    const dx = targetPos.x - this.root.position.x;
    const dz = targetPos.z - this.root.position.z;
    const worldYaw = Math.atan2(dx, dz);
    const localDesired = worldYaw - this.root.rotation.y;
    let diff = localDesired - this.turretNode.rotation.y;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.turretNode.rotation.y += diff * Math.min(1, dt * 8.5);
  }

  public update(
    dt: number,
    timeSec: number,
    playerEye: Vector3,
    playerTorso: Vector3,
    coverMeshes: AbstractMesh[],
    onHitPlayer: (damage: number) => void
  ): void {
    if (this.state === 'dead') return;

    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer -= dt;
      this.visorMat.emissiveColor.set(1.5, 1.5, 1.5);
    } else {
      this.setLightState(this.state, timeSec);
    }

    const canSee = this.hasLineOfSight(playerEye, coverMeshes) || this.hasLineOfSight(playerTorso, coverMeshes);
    if (canSee) {
      this.lastKnownPlayerPos = new Vector3(playerEye.x, 0, playerEye.z);
      this.lostSightTimer = 0;
    } else {
      this.lostSightTimer += dt;
    }

    if (this.state === 'patrol') {
      if (canSee) {
        this.state = 'alert';
        this.alertTimer = 0.65;
        this.sound.playRobotWarning();
        return;
      }
      // Follow patrol waypoints using A* grid path so we always route cleanly around containers
      if (this.currentPath.length === 0 || this.pathIdx >= this.currentPath.length) {
        this.patrolIdx = (this.patrolIdx + 1) % this.patrolPoints.length;
        this.currentPath = findGridPath(this.navGrid, this.root.position, this.patrolPoints[this.patrolIdx]);
        this.pathIdx = 0;
      }
      this.moveAlongPath(dt, 1.85);
      // Center turret gently forward while patrolling
      this.turretNode.rotation.y *= Math.max(0, 1 - dt * 4);
    } else if (this.state === 'alert') {
      this.aimTurretAt(playerTorso, dt);
      this.alertTimer -= dt;
      if (!canSee && this.lostSightTimer > 0.4) {
        this.enterSearch();
        return;
      }
      if (this.alertTimer <= 0) {
        this.state = 'attack';
        this.fireCooldown = 0.15;
      }
    } else if (this.state === 'attack') {
      if (!canSee && this.lostSightTimer > 0.65) {
        this.enterSearch();
        return;
      }
      this.aimTurretAt(playerTorso, dt);
      this.fireCooldown -= dt;

      if (this.fireCooldown <= 0 && canSee) {
        this.fireCooldown = 0.72 + Math.random() * 0.25;
        this.fireAtPlayer(playerTorso, coverMeshes, onHitPlayer);
      }
    } else if (this.state === 'search') {
      if (canSee) {
        this.state = 'alert';
        this.alertTimer = 0.55;
        this.sound.playRobotWarning();
        return;
      }
      this.repathTimer -= dt;
      if (this.lastKnownPlayerPos && this.repathTimer <= 0 && this.currentPath.length === 0) {
        this.currentPath = findGridPath(this.navGrid, this.root.position, this.lastKnownPlayerPos);
        this.pathIdx = 0;
        this.repathTimer = 1.2;
      }
      const reached = this.moveAlongPath(dt, 2.35);
      if (reached) {
        // Scan turret left and right while searching
        this.turretNode.rotation.y = Math.sin(timeSec * 3.2) * 0.95;
        this.searchTimer -= dt;
        if (this.searchTimer <= 0) {
          this.state = 'patrol';
          this.currentPath = findGridPath(this.navGrid, this.root.position, this.patrolPoints[this.patrolIdx]);
          this.pathIdx = 0;
        }
      }
    }
  }

  private enterSearch(): void {
    this.state = 'search';
    this.searchTimer = 4.2;
    this.repathTimer = 0;
    if (this.lastKnownPlayerPos) {
      this.currentPath = findGridPath(this.navGrid, this.root.position, this.lastKnownPlayerPos);
      this.pathIdx = 0;
    } else {
      this.state = 'patrol';
    }
  }

  private fireAtPlayer(
    playerTorso: Vector3,
    coverMeshes: AbstractMesh[],
    onHitPlayer: (damage: number) => void
  ): void {
    this.root.computeWorldMatrix(true);
    this.turretNode.computeWorldMatrix(true);
    this.muzzleNode.computeWorldMatrix(true);

    const muzzlePos = this.muzzleNode.getAbsolutePosition().clone();
    // Slight realistic inaccuracy spread
    const aimTarget = playerTorso.add(
      new Vector3((Math.random() - 0.5) * 0.45, (Math.random() - 0.5) * 0.35, (Math.random() - 0.5) * 0.45)
    );
    const delta = aimTarget.subtract(muzzlePos);
    const dist = delta.length();
    const dir = delta.scale(1 / Math.max(0.001, dist));

    this.sound.playRobotShot();

    // Shared solid cover raycast: if cover blocks robot fire, sparks hit cover instead of player!
    const coverSet = new Set(coverMeshes);
    const ray = new Ray(muzzlePos, dir, dist);
    const hit = this.scene.pickWithRay(ray, (m) => coverSet.has(m) && m.isEnabled());

    if (hit && hit.hit && hit.pickedPoint && hit.distance < dist - 0.25) {
      this.vfx.spawnTracer(muzzlePos, hit.pickedPoint, true);
      const normal = hit.getNormal(true) ?? dir.scale(-1);
      this.vfx.spawnImpact(hit.pickedPoint, normal, 'metal');
      this.sound.playImpact('metal');
      return;
    }

    this.vfx.spawnTracer(muzzlePos, aimTarget, true);
    // Hit check against player body cylinder
    const horizMiss = Math.hypot(aimTarget.x - playerTorso.x, aimTarget.z - playerTorso.z);
    if (horizMiss < 0.42) {
      onHitPlayer(11);
    }
  }
}
