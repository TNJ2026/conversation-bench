import {
  Color3,
  Ray,
  Scene,
  StandardMaterial,
  UniversalCamera,
  Vector3
} from '@babylonjs/core';
import type { SoundSystem } from './audio';
import type { EffectsManager } from './effects';
import type { WeaponRig } from './models';
import type {
  BotEntity,
  HitResultInfo,
  OrientedBox2D,
  RoofZone,
  SurfaceMaterialKind
} from './types';

/**
 * Resolves 2D circle vs height-filtered Oriented Bounding Boxes (OBBs) with smooth along-wall sliding.
 */
export function resolveCapsuleCollisions(
  pos: Vector3,
  radius: number,
  bodyBottomY: number,
  bodyTopY: number,
  colliders: OrientedBox2D[]
): boolean {
  let collided = false;

  for (let iter = 0; iter < 3; iter++) {
    for (let i = 0; i < colliders.length; i++) {
      const box = colliders[i];
      if (!box.blocksMovement) continue;
      // Height overlap check (allows crouched player under 1.44m gantry ceiling while blocking 1.72m standing!)
      if (bodyTopY <= box.minY + 0.02 || bodyBottomY >= box.maxY - 0.05) {
        continue;
      }

      // Transform circle center into OBB local XZ space
      const dx = pos.x - box.cx;
      const dz = pos.z - box.cz;
      const lx = dx * box.cosY - dz * box.sinY;
      const lz = dx * box.sinY + dz * box.cosY;

      const clampedX = Math.max(-box.halfX, Math.min(box.halfX, lx));
      const clampedZ = Math.max(-box.halfZ, Math.min(box.halfZ, lz));

      const errX = lx - clampedX;
      const errZ = lz - clampedZ;
      const distSq = errX * errX + errZ * errZ;

      if (distSq < radius * radius) {
        collided = true;
        let pushLX = 0;
        let pushLZ = 0;

        if (distSq > 1e-6) {
          const dist = Math.sqrt(distSq);
          const pen = radius - dist;
          pushLX = (errX / dist) * pen;
          pushLZ = (errZ / dist) * pen;
        } else {
          // Center deeply inside OBB: push out along nearest face
          const penX = box.halfX + radius - Math.abs(lx);
          const penZ = box.halfZ + radius - Math.abs(lz);
          if (penX < penZ) {
            pushLX = lx >= 0 ? penX : -penX;
          } else {
            pushLZ = lz >= 0 ? penZ : -penZ;
          }
        }

        // Transform push vector back to world XZ
        pos.x += pushLX * box.cosY + pushLZ * box.sinY;
        pos.z += -pushLX * box.sinY + pushLZ * box.cosY;
      }
    }
  }

  // Clamp strictly within yard perimeter
  pos.x = Math.max(-12.05, Math.min(12.05, pos.x));
  pos.z = Math.max(-17.05, Math.min(17.05, pos.z));
  return collided;
}

/**
 * Checks whether standing upright (required top height ~ 1.74m) is blocked by a low overhead roof/gantry.
 */
export function isStandUpBlockedByCeiling(
  x: number,
  z: number,
  radius: number,
  standingHeight: number,
  roofZones: RoofZone[],
  colliders: OrientedBox2D[]
): boolean {
  for (let i = 0; i < roofZones.length; i++) {
    const rz = roofZones[i];
    if (
      rz.undersideY > 0.8 &&
      rz.undersideY < standingHeight + 0.04 &&
      x + radius * 0.75 > rz.minX &&
      x - radius * 0.75 < rz.maxX &&
      z + radius * 0.75 > rz.minZ &&
      z - radius * 0.75 < rz.maxZ
    ) {
      return true;
    }
  }
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (c.minY > 0.8 && c.minY < standingHeight + 0.04) {
      const dx = Math.abs(x - c.cx);
      const dz = Math.abs(z - c.cz);
      if (dx < c.halfX + radius * 0.7 && dz < c.halfZ + radius * 0.7) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Shared hitscan raycast used by BOTH player gunfire and robot gunfire!
 * Solid cover meshes (metadata.cover === true) block both sides identically.
 */
export function castBallisticRay(
  scene: Scene,
  origin: Vector3,
  direction: Vector3,
  maxDist: number,
  includeBots: boolean,
  ignoreBotId: string | null = null
): HitResultInfo {
  const dir = direction.normalizeToNew();
  const ray = new Ray(origin, dir, maxDist);

  const pick = scene.pickWithRay(ray, (mesh) => {
    if (!mesh.isEnabled() || !mesh.isVisible || !mesh.metadata) return false;
    if (mesh.metadata.cover === true) return true;
    if (includeBots && mesh.metadata.botId && mesh.metadata.botId !== ignoreBotId) {
      return true;
    }
    return false;
  });

  if (pick && pick.hit && pick.pickedPoint && pick.pickedMesh) {
    const meta = pick.pickedMesh.metadata || {};
    const nrm = pick.getNormal(true, true) || dir.scale(-1);
    return {
      hit: true,
      point: pick.pickedPoint.clone(),
      normal: nrm,
      distance: pick.distance,
      mesh: pick.pickedMesh,
      surface: (meta.surface as SurfaceMaterialKind) || 'concrete',
      botId: meta.botId || null,
      isHeadshot: Boolean(meta.isHeadshot)
    };
  }

  return {
    hit: false,
    point: origin.add(dir.scale(maxDist)),
    normal: dir.scale(-1),
    distance: maxDist,
    mesh: null,
    surface: 'concrete',
    botId: null,
    isHeadshot: false
  };
}

export interface DualRayShotEvaluation {
  aimPoint: Vector3;
  barrelOrigin: Vector3;
  muzzleVisualOrigin: Vector3;
  finalHit: HitResultInfo;
  muzzleBlockedByNearCover: boolean;
}

/**
 * Implements the exact two-step ballistic sight-to-muzzle obstruction check:
 * 1) Sight ray from camera center determines `aimPoint`.
 * 2) Barrel ray from weapon receiver/shoulder anchor through barrel toward `aimPoint` finds nearest obstacle.
 * Hugging a container edge where camera sees past the corner while the right-hand/lower gun barrel is blocked
 * makes the round strike the nearby container!
 */
export function evaluatePlayerDualRay(
  scene: Scene,
  camera: UniversalCamera,
  weapon: WeaponRig,
  adsAlpha: number,
  spreadRad: number
): DualRayShotEvaluation {
  const camOrigin = camera.globalPosition.clone();
  const forward = camera.getForwardRay(1).direction.normalizeToNew();
  const right = Vector3.Cross(Vector3.Up(), forward).normalize();
  const up = Vector3.Cross(forward, right).normalize();

  let rayDir = forward.clone();
  if (spreadRad > 0) {
    const sx = (Math.random() - 0.5) * 2 * spreadRad;
    const sy = (Math.random() - 0.5) * 2 * spreadRad;
    rayDir.addInPlace(right.scale(sx)).addInPlace(up.scale(sy)).normalize();
  }

  // Step 1: Sight center ray -> AimPoint
  const sightRes = castBallisticRay(scene, camOrigin, rayDir, 110, true, null);
  const aimPoint = sightRes.point;

  // Step 2: Physical weapon receiver/barrel origin (offset right & below camera eye, inside player collision radius)
  const lateralOffset = 0.21 * (1 - adsAlpha * 0.85);
  const verticalOffset = -0.18 * (1 - adsAlpha) - 0.072 * adsAlpha;
  const barrelOrigin = camOrigin
    .add(right.scale(lateralOffset))
    .add(up.scale(verticalOffset));

  weapon.muzzleNode.computeWorldMatrix(true);
  const muzzleVisualOrigin = weapon.muzzleNode.getAbsolutePosition().clone();

  const toAim = aimPoint.subtract(barrelOrigin);
  const aimDist = toAim.length();
  const barrelDir = aimDist > 1e-4 ? toAim.scale(1 / aimDist) : rayDir;

  const barrelRes = castBallisticRay(scene, barrelOrigin, barrelDir, Math.max(aimDist + 0.5, 110), true, null);

  // Muzzle is obstructed if barrel ray hits solid cover materially closer than the sight ray target!
  const muzzleBlockedByNearCover =
    barrelRes.hit &&
    barrelRes.botId === null &&
    barrelRes.distance < Math.min(sightRes.distance - 0.55, 4.2);

  return {
    aimPoint,
    barrelOrigin,
    muzzleVisualOrigin,
    finalHit: barrelRes,
    muzzleBlockedByNearCover
  };
}

/**
 * Shared cover line-of-sight check between any two 3D world points.
 */
export function hasClearCoverLineOfSight(scene: Scene, from: Vector3, to: Vector3): boolean {
  const diff = to.subtract(from);
  const dist = diff.length();
  if (dist < 0.25) return true;
  const dir = diff.scale(1 / dist);
  const ray = new Ray(from, dir, dist - 0.18);
  const hit = scene.pickWithRay(ray, (m) => Boolean(m.isEnabled() && m.metadata && m.metadata.cover === true));
  return !(hit && hit.hit);
}

/**
 * Shortest-path navigation over yard waypoints using visibility edges around containers/walls.
 */
export function computeWaypointPath(
  scene: Scene,
  start: Vector3,
  goal: Vector3,
  waypoints: Vector3[]
): Vector3[] {
  const eyeOffset = new Vector3(0, 0.75, 0);
  if (hasClearCoverLineOfSight(scene, start.add(eyeOffset), goal.add(eyeOffset))) {
    return [goal.clone()];
  }

  // Nodes: [0 = start, 1..N = waypoints, N+1 = goal]
  const nodes: Vector3[] = [start.clone(), ...waypoints.map((w) => w.clone()), goal.clone()];
  const total = nodes.length;
  const distArr = new Float64Array(total).fill(Infinity);
  const prev = new Int32Array(total).fill(-1);
  const visited = new Uint8Array(total);
  distArr[0] = 0;

  for (let step = 0; step < total; step++) {
    let u = -1;
    let bestD = Infinity;
    for (let i = 0; i < total; i++) {
      if (!visited[i] && distArr[i] < bestD) {
        bestD = distArr[i];
        u = i;
      }
    }
    if (u < 0 || u === total - 1) break;
    visited[u] = 1;

    for (let v = 1; v < total; v++) {
      if (visited[v]) continue;
      const d = Vector3.Distance(nodes[u], nodes[v]);
      if (d > 19.0) continue;
      if (!hasClearCoverLineOfSight(scene, nodes[u].add(eyeOffset), nodes[v].add(eyeOffset))) {
        continue;
      }
      const cand = distArr[u] + d;
      if (cand < distArr[v]) {
        distArr[v] = cand;
        prev[v] = u;
      }
    }
  }

  if (prev[total - 1] < 0) {
    // Fallback: pick nearest visible waypoint to start that reduces distance to goal
    let bestWp: Vector3 | null = null;
    let bestGoalDist = Infinity;
    for (const wp of waypoints) {
      if (hasClearCoverLineOfSight(scene, start.add(eyeOffset), wp.add(eyeOffset))) {
        const gd = Vector3.Distance(wp, goal);
        if (gd < bestGoalDist) {
          bestGoalDist = gd;
          bestWp = wp;
        }
      }
    }
    return bestWp ? [bestWp.clone(), goal.clone()] : [goal.clone()];
  }

  const path: Vector3[] = [];
  let cur = total - 1;
  while (cur > 0) {
    path.push(nodes[cur]);
    cur = prev[cur];
  }
  path.reverse();
  return path;
}

function normalizeAngle(a: number): number {
  let v = a % (Math.PI * 2);
  if (v > Math.PI) v -= Math.PI * 2;
  if (v < -Math.PI) v += Math.PI * 2;
  return v;
}

export interface BotUpdateCallbacks {
  onPlayerDamaged: (amount: number) => void;
}

/**
 * Updates all 4 Patrol Sentry Robots: Patrol -> Windup Warning Telegraph -> Burst Fire -> Search / Flanking -> Dead.
 */
export function updateAllBots(
  dt: number,
  timeSec: number,
  scene: Scene,
  bots: BotEntity[],
  playerPos: Vector3,
  playerEyePos: Vector3,
  colliders: OrientedBox2D[],
  waypoints: Vector3[],
  sound: SoundSystem,
  effects: EffectsManager,
  callbacks: BotUpdateCallbacks
): boolean {
  let anyWindupOrAttack = false;

  for (let i = 0; i < bots.length; i++) {
    const bot = bots[i];

    // Hit flash decay
    if (bot.hitFlashTimer > 0) {
      bot.hitFlashTimer = Math.max(0, bot.hitFlashTimer - dt);
    }

    if (bot.state === 'dead') {
      continue;
    }

    const botSensorWorld = bot.root.position.add(new Vector3(0, 1.02, 0));
    const playerTarget = Vector3.Lerp(playerPos.add(new Vector3(0, 0.75, 0)), playerEyePos, 0.65);
    const toPlayer = playerTarget.subtract(botSensorWorld);
    const distToPlayer = toPlayer.length();

    // Check shared-cover line of sight & FOV
    let canSeePlayer = false;
    if (distToPlayer < 29.5) {
      const horizDir = new Vector3(toPlayer.x, 0, toPlayer.z).normalize();
      const turretWorldYaw = bot.root.rotation.y + bot.turret.rotation.y;
      const turretFwd = new Vector3(Math.sin(turretWorldYaw), 0, Math.cos(turretWorldYaw));
      const cosAngle = Vector3.Dot(horizDir, turretFwd);
      // Wide 145 deg optical sensor cone (or 360 deg once alerted/searching or very close < 6.5m)
      const fovThreshold = bot.state === 'patrol' && distToPlayer > 6.5 ? -0.15 : -0.95;
      if (cosAngle > fovThreshold && hasClearCoverLineOfSight(scene, botSensorWorld, playerEyePos)) {
        canSeePlayer = true;
        bot.lastKnownPlayerPos = playerPos.clone();
      }
    }

    // Beacon & Lens emissive color state machine
    const beaconMat = bot.beaconMesh.material as StandardMaterial;
    const lensMat = bot.sensorLens.material as StandardMaterial;

    if (bot.hitFlashTimer > 0) {
      beaconMat.emissiveColor.set(1.0, 1.0, 1.0);
      lensMat.emissiveColor.set(1.0, 0.95, 0.85);
    } else if (bot.state === 'windup') {
      const pulse = 0.75 + 0.25 * Math.sin(timeSec * 32);
      beaconMat.emissiveColor.set(1.0 * pulse, 0.28 * pulse, 0.05);
      lensMat.emissiveColor.set(1.0, 0.32, 0.08);
    } else if (bot.state === 'attack') {
      beaconMat.emissiveColor.set(1.0, 0.22, 0.06);
      lensMat.emissiveColor.set(1.0, 0.25, 0.06);
    } else if (bot.state === 'search') {
      const sPulse = 0.55 + 0.45 * Math.abs(Math.sin(timeSec * 6));
      beaconMat.emissiveColor.set(0.95 * sPulse, 0.58 * sPulse, 0.08);
      lensMat.emissiveColor.set(0.92 * sPulse, 0.55 * sPulse, 0.10);
    } else {
      // Calm patrol standby amber
      beaconMat.emissiveColor.set(0.42, 0.28, 0.08);
      lensMat.emissiveColor.set(0.55, 0.36, 0.10);
    }

    // State transitions
    if (bot.state === 'patrol') {
      if (canSeePlayer) {
        bot.state = 'windup';
        bot.stateTimer = 0.58; // Clear 0.58s warning chirp + bright lamp telegraph before firing!
        bot.burstLeft = 3;
        sound.playBotAlert(distToPlayer);
      } else {
        const wp = bot.patrolPoints[bot.patrolIndex];
        moveBotToward(bot, wp, 1.95, dt, colliders, bots);
        if (Vector3.Distance(new Vector3(bot.root.position.x, 0, bot.root.position.z), wp) < 0.55) {
          bot.patrolIndex = (bot.patrolIndex + 1) % bot.patrolPoints.length;
        }
        // Gently center turret forward during patrol
        bot.turret.rotation.y += (0 - bot.turret.rotation.y) * Math.min(1, dt * 4);
        bot.barrel.rotation.x += (0 - bot.barrel.rotation.x) * Math.min(1, dt * 4);
      }
    } else if (bot.state === 'windup') {
      anyWindupOrAttack = true;
      aimTurretAt(bot, playerTarget, dt * 7.5);
      bot.stateTimer -= dt;
      if (!canSeePlayer && bot.stateTimer < 0.25) {
        enterSearchState(scene, bot, waypoints);
      } else if (bot.stateTimer <= 0) {
        bot.state = 'attack';
        bot.fireCooldown = 0.05;
      }
    } else if (bot.state === 'attack') {
      anyWindupOrAttack = true;
      if (!canSeePlayer) {
        enterSearchState(scene, bot, waypoints);
        continue;
      }

      aimTurretAt(bot, playerTarget, dt * 6.8);

      // Strafe/advance slightly if far, hold if optimal combat range (9..16m)
      if (distToPlayer > 14.5) {
        moveBotToward(bot, playerPos, 1.55, dt, colliders, bots);
      }

      bot.fireCooldown -= dt;
      if (bot.fireCooldown <= 0) {
        fireBotRound(scene, bot, playerTarget, distToPlayer, sound, effects, callbacks);
        bot.burstLeft--;
        if (bot.burstLeft <= 0) {
          // Re-telegraph briefly before next burst
          bot.state = 'windup';
          bot.stateTimer = 0.72;
          bot.burstLeft = 3;
          sound.playBotAlert(distToPlayer);
        } else {
          bot.fireCooldown = 0.24;
        }
      }
    } else if (bot.state === 'search') {
      if (canSeePlayer) {
        bot.state = 'windup';
        bot.stateTimer = 0.52;
        bot.burstLeft = 3;
        sound.playBotAlert(distToPlayer);
        continue;
      }

      bot.stateTimer -= dt;
      bot.repathTimer -= dt;
      if (bot.lastKnownPlayerPos && bot.repathTimer <= 0 && bot.navIndex >= bot.navPath.length) {
        bot.navPath = computeWaypointPath(scene, bot.root.position, bot.lastKnownPlayerPos, waypoints);
        bot.navIndex = 0;
        bot.repathTimer = 1.5;
      }

      if (bot.navIndex < bot.navPath.length) {
        const targetNode = bot.navPath[bot.navIndex];
        moveBotToward(bot, targetNode, 2.35, dt, colliders, bots);
        // Look toward movement + scan side-to-side
        const scanOffset = Math.sin(timeSec * 3.2) * 0.48;
        bot.turret.rotation.y += (scanOffset - bot.turret.rotation.y) * Math.min(1, dt * 5);
        if (Vector3.Distance(new Vector3(bot.root.position.x, 0, bot.root.position.z), targetNode) < 0.65) {
          bot.navIndex++;
        }
      } else {
        // Reached last known position: scan left/right before returning to patrol
        bot.turret.rotation.y = Math.sin(timeSec * 2.8) * 0.95;
      }

      if (bot.stateTimer <= 0) {
        bot.state = 'patrol';
        bot.lastKnownPlayerPos = null;
      }
    }
  }

  return anyWindupOrAttack;
}

function enterSearchState(scene: Scene, bot: BotEntity, waypoints: Vector3[]): void {
  bot.state = 'search';
  bot.stateTimer = 7.5;
  if (bot.lastKnownPlayerPos) {
    bot.navPath = computeWaypointPath(scene, bot.root.position, bot.lastKnownPlayerPos, waypoints);
    bot.navIndex = 0;
    bot.repathTimer = 1.5;
  }
}

function moveBotToward(
  bot: BotEntity,
  target: Vector3,
  speed: number,
  dt: number,
  colliders: OrientedBox2D[],
  allBots: BotEntity[]
): void {
  const dx = target.x - bot.root.position.x;
  const dz = target.z - bot.root.position.z;
  const dist = Math.hypot(dx, dz);
  if (dist < 0.05) return;

  const desiredYaw = Math.atan2(dx, dz);
  const diffYaw = normalizeAngle(desiredYaw - bot.root.rotation.y);
  bot.root.rotation.y = normalizeAngle(bot.root.rotation.y + Math.max(-3.6 * dt, Math.min(3.6 * dt, diffYaw)));

  const moveScale = Math.max(0.25, Math.cos(diffYaw));
  const step = speed * moveScale * dt;
  bot.root.position.x += Math.sin(bot.root.rotation.y) * step;
  bot.root.position.z += Math.cos(bot.root.rotation.y) * step;

  // Collide bot chassis (radius 0.62m) with all yard cover AND other bots
  resolveCapsuleCollisions(bot.root.position, 0.62, 0, 1.35, colliders);

  for (const other of allBots) {
    if (other === bot || other.state === 'dead') continue;
    const ox = bot.root.position.x - other.root.position.x;
    const oz = bot.root.position.z - other.root.position.z;
    const od = Math.hypot(ox, oz);
    if (od > 1e-4 && od < 1.25) {
      const push = (1.25 - od) * 0.5;
      bot.root.position.x += (ox / od) * push;
      bot.root.position.z += (oz / od) * push;
    }
  }

  // Spin visible track wheels proportionally to linear speed
  const wheelSpin = (step / 0.12);
  for (let w = 0; w < bot.wheels.length; w++) {
    bot.wheels[w].rotation.x += wheelSpin;
  }
}

function aimTurretAt(bot: BotEntity, worldTarget: Vector3, maxTurnStep: number): void {
  const turretWorldPos = bot.root.position.add(new Vector3(0, 0.94, 0));
  const diff = worldTarget.subtract(turretWorldPos);
  const desiredWorldYaw = Math.atan2(diff.x, diff.z);
  const desiredLocalYaw = normalizeAngle(desiredWorldYaw - bot.root.rotation.y);
  const deltaYaw = normalizeAngle(desiredLocalYaw - bot.turret.rotation.y);
  bot.turret.rotation.y = normalizeAngle(
    bot.turret.rotation.y + Math.max(-maxTurnStep, Math.min(maxTurnStep, deltaYaw))
  );

  const horizDist = Math.hypot(diff.x, diff.z);
  const desiredPitch = -Math.atan2(diff.y, Math.max(0.5, horizDist));
  bot.barrel.rotation.x = Math.max(-0.45, Math.min(0.45, desiredPitch));
}

function fireBotRound(
  scene: Scene,
  bot: BotEntity,
  playerTarget: Vector3,
  distToPlayer: number,
  sound: SoundSystem,
  effects: EffectsManager,
  callbacks: BotUpdateCallbacks
): void {
  bot.muzzle.computeWorldMatrix(true);
  const muzzlePos = bot.muzzle.getAbsolutePosition().clone();
  sound.playBotShot(distToPlayer);

  // Add slight tactical spread (~0.032 rad) so strafing & cover play feel authentic
  const baseDir = playerTarget.subtract(muzzlePos).normalize();
  const shotDir = new Vector3(
    baseDir.x + (Math.random() - 0.5) * 0.055,
    baseDir.y + (Math.random() - 0.5) * 0.045,
    baseDir.z + (Math.random() - 0.5) * 0.055
  ).normalize();

  // Shared cover raycast: any container, pillar, or wall between bot muzzle and player blocks the shot!
  const coverHit = castBallisticRay(scene, muzzlePos, shotDir, distToPlayer + 4.0, true, bot.id);

  // Check ray-to-player-capsule intersection if cover wasn't hit closer
  const toPlayer = playerTarget.subtract(muzzlePos);
  const proj = Vector3.Dot(toPlayer, shotDir);
  let hitPlayer = false;
  let endPoint = coverHit.point;

  if (proj > 0 && proj < coverHit.distance) {
    const closestPt = muzzlePos.add(shotDir.scale(proj));
    const missDist = Vector3.Distance(closestPt, playerTarget);
    if (missDist < 0.44) {
      hitPlayer = true;
      endPoint = closestPt;
    }
  }

  effects.spawnTracer(muzzlePos, endPoint, true);

  if (hitPlayer) {
    callbacks.onPlayerDamaged(11);
  } else if (coverHit.hit) {
    effects.spawnImpact(coverHit.point, coverHit.normal, coverHit.surface);
    sound.playImpact(coverHit.surface === 'bot' ? 'metal' : coverHit.surface === 'water' ? 'snow' : coverHit.surface, coverHit.distance);
  }
}

export function applyDamageToBot(
  bot: BotEntity,
  damage: number,
  attackerPos: Vector3,
  sound: SoundSystem,
  effects: EffectsManager
): boolean {
  if (bot.state === 'dead') return false;

  bot.hp = Math.max(0, bot.hp - damage);
  bot.hitFlashTimer = 0.09;
  bot.lastKnownPlayerPos = attackerPos.clone();

  if (bot.hp <= 0) {
    // Immediate shutdown: stop movement & attacks, extinguish indicator lights, spawn sparks & falling parts!
    bot.state = 'dead';
    bot.burstLeft = 0;
    const beaconMat = bot.beaconMesh.material as StandardMaterial;
    const lensMat = bot.sensorLens.material as StandardMaterial;
    beaconMat.emissiveColor.set(0, 0, 0);
    beaconMat.diffuseColor.set(0.08, 0.08, 0.09);
    lensMat.emissiveColor.set(0, 0, 0);
    lensMat.diffuseColor.set(0.06, 0.06, 0.07);
    bot.barrel.rotation.x = 0.38; // Barrel droops limp on shutdown
    sound.playBotKill();
    effects.spawnBotKillExplosion(bot.root.position);
    return true;
  }

  if (bot.state === 'patrol') {
    bot.state = 'windup';
    bot.stateTimer = 0.45;
    bot.burstLeft = 3;
    sound.playBotAlert(Vector3.Distance(bot.root.position, attackerPos));
  }
  return false;
}

export function resetAllBots(bots: BotEntity[]): void {
  for (const bot of bots) {
    bot.hp = bot.maxHp;
    bot.state = 'patrol';
    bot.stateTimer = 0;
    bot.fireCooldown = 0;
    bot.burstLeft = 0;
    bot.patrolIndex = 0;
    bot.lastKnownPlayerPos = null;
    bot.navPath = [];
    bot.navIndex = 0;
    bot.repathTimer = 0;
    bot.hitFlashTimer = 0;
    bot.root.position.copyFrom(bot.spawnPos);
    bot.root.rotation.set(0, bot.spawnYaw, 0);
    bot.turret.rotation.set(0, 0, 0);
    bot.barrel.rotation.set(0, 0, 0);

    const beaconMat = bot.beaconMesh.material as StandardMaterial;
    const lensMat = bot.sensorLens.material as StandardMaterial;
    beaconMat.diffuseColor.set(0.2, 0.12, 0.05);
    beaconMat.emissiveColor.set(0.42, 0.28, 0.08);
    lensMat.diffuseColor.set(0.1, 0.1, 0.12);
    lensMat.emissiveColor.set(0.55, 0.36, 0.10);
  }
}
