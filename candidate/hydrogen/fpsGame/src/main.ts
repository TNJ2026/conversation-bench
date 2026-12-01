import {
  AbstractMesh,
  DefaultRenderingPipeline,
  Engine,
  Scene,
  UniversalCamera,
  Vector3
} from '@babylonjs/core';
import { SoundEngine } from './audio';
import { EffectsManager } from './effects';
import { buildWinterYardMap } from './map';
import { createPatrolRobots, PatrolRobot } from './robots';
import { K09Rifle } from './weapon';

type GamePhase = 'title' | 'playing' | 'paused' | 'won' | 'lost';

const PLAYER_RADIUS = 0.34;
const STAND_EYE_HEIGHT = 1.65;
const CROUCH_EYE_HEIGHT = 1.02;
const STAND_COLLIDER_HEIGHT = 1.82;
const CROUCH_COLLIDER_HEIGHT = 1.18;

const WALK_SPEED = 4.6;
const SPRINT_SPEED = 6.9;
const CROUCH_SPEED = 2.6;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function main(): void {
  const canvas = document.getElementById('render-canvas') as HTMLCanvasElement;
  const hudEl = document.getElementById('hud') as HTMLElement;
  const overlayEl = document.getElementById('overlay') as HTMLElement;
  const overlayTitle = document.getElementById('overlay-title') as HTMLElement;
  const overlayDesc = document.getElementById('overlay-desc') as HTMLElement;
  const btnStart = document.getElementById('btn-start') as HTMLButtonElement;
  const btnRestart = document.getElementById('btn-restart') as HTMLButtonElement;

  const hudHp = document.getElementById('hud-hp') as HTMLElement;
  const hpFill = document.getElementById('hp-fill') as HTMLElement;
  const hudAmmo = document.getElementById('hud-ammo') as HTMLElement;
  const hudReloadTip = document.getElementById('hud-reload-tip') as HTMLElement;
  const hudEnemies = document.getElementById('hud-enemies') as HTMLElement;
  const crosshair = document.getElementById('crosshair') as HTMLElement;
  const hitmarker = document.getElementById('hitmarker') as HTMLElement;
  const damageVignette = document.getElementById('damage-vignette') as HTMLElement;
  const muzzleBlockedTip = document.getElementById('muzzle-blocked-tip') as HTMLElement;

  const engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: false });
  const scene = new Scene(engine);

  const camera = new UniversalCamera('playerCam', new Vector3(0.4, STAND_EYE_HEIGHT, 14.8), scene);
  camera.minZ = 0.08;
  camera.maxZ = 180;
  camera.fov = 0.95;

  // Lightweight post-processing: subtle Bloom only on bright lights/sparks
  const pipeline = new DefaultRenderingPipeline('winterPipe', true, scene, [camera]);
  pipeline.bloomEnabled = true;
  pipeline.bloomThreshold = 0.88;
  pipeline.bloomWeight = 0.22;
  pipeline.bloomKernel = 24;
  pipeline.fxaaEnabled = true;

  const yard = buildWinterYardMap(scene);
  const rifle = new K09Rifle(scene, camera, yard.materials);
  const effects = new EffectsManager(scene);
  const sound = new SoundEngine();
  const robots: PatrolRobot[] = createPatrolRobots(scene, yard.materials, yard.shadowGenerator);

  // Register robot meshes for shooting and puddle reflection
  const robotHitMeshes: AbstractMesh[] = [];
  const robotReflectMeshes: AbstractMesh[] = [];
  const robotByMesh = new Map<AbstractMesh, PatrolRobot>();
  for (const r of robots) {
    for (const m of r.hitMeshes) {
      robotHitMeshes.push(m);
      robotByMesh.set(m, r);
    }
    for (const m of r.reflectionMeshes) {
      robotReflectMeshes.push(m);
    }
  }
  yard.updateReflectionTargets(robotReflectMeshes);
  const allShootable = [...yard.shootableMeshes, ...robotHitMeshes];

  // Player & game state
  let phase: GamePhase = 'title';
  let hp = 100;
  let playerPos = yard.spawnPosition.clone();
  let playerVel = Vector3.Zero();
  let yaw = yard.spawnYaw;
  let pitch = 0;
  let eyeHeight = STAND_EYE_HEIGHT;
  let isCrouching = false;
  let headBobPhase = 0;
  let hitmarkerTimer = 0;
  let damageFlashTimer = 0;
  let muzzleTipTimer = 0;

  // Input state
  const keys = new Set<string>();
  let mouseFireDown = false;
  let mouseAdsDown = false;

  function clearInputs(): void {
    keys.clear();
    mouseFireDown = false;
    mouseAdsDown = false;
    rifle.isAiming = false;
  }

  function setPhase(next: GamePhase): void {
    phase = next;
    sound.setMuted(phase !== 'playing');

    if (phase === 'playing') {
      overlayEl.hidden = true;
      hudEl.hidden = false;
    } else {
      overlayEl.hidden = false;
      hudEl.hidden = true;
      clearInputs();
      if (document.pointerLockElement === canvas) {
        document.exitPointerLock();
      }
      if (phase === 'title') {
        overlayTitle.textContent = 'RELAY / 09 · 风雪堆场';
        overlayDesc.textContent = '清除堆场内的 4 台巡逻战斗机器人。利用货柜、混凝土柱与低顶检修架作为掩体。注意贴近掩体时枪口与视线的视差。';
        btnStart.textContent = '点击进入堆场';
        btnStart.hidden = false;
        btnRestart.hidden = true;
      } else if (phase === 'paused') {
        overlayTitle.textContent = '行动已暂停';
        overlayDesc.textContent = '点击继续返回风雪堆场，或选择重新开始任务。';
        btnStart.textContent = '继续任务';
        btnStart.hidden = false;
        btnRestart.hidden = false;
      } else if (phase === 'won') {
        overlayTitle.textContent = '堆场已肃清';
        overlayDesc.textContent = '全部 4 台巡逻机器人已被摧毁。风雪堆场恢复安全。';
        btnStart.hidden = true;
        btnRestart.hidden = false;
      } else if (phase === 'lost') {
        overlayTitle.textContent = '生命归零';
        overlayDesc.textContent = '你在风雪堆场的交火中倒下了。调整掩体走位后可立即重开。';
        btnStart.hidden = true;
        btnRestart.hidden = false;
      }
    }
  }

  function resetMatch(): void {
    hp = 100;
    playerPos.copyFrom(yard.spawnPosition);
    playerVel.set(0, 0, 0);
    yaw = yard.spawnYaw;
    pitch = 0;
    eyeHeight = STAND_EYE_HEIGHT;
    isCrouching = false;
    hitmarkerTimer = 0;
    damageFlashTimer = 0;
    muzzleTipTimer = 0;
    muzzleBlockedTip.hidden = true;
    hitmarker.classList.remove('active');
    damageVignette.classList.remove('active');

    rifle.reset();
    effects.clear();
    for (const r of robots) r.reset();

    camera.position.set(playerPos.x, eyeHeight, playerPos.z);
    camera.rotation.set(pitch, yaw, 0);
    updateHUD();
  }

  function updateHUD(): void {
    hudHp.textContent = String(Math.max(0, Math.round(hp)));
    hpFill.style.width = clamp(hp, 0, 100) + '%';
    hudAmmo.textContent = `${rifle.mag} / ${rifle.reserve}`;
    hudReloadTip.hidden = !rifle.isReloading;
    const aliveCount = robots.filter(r => r.state !== 'dead').length;
    hudEnemies.textContent = `剩余目标: ${aliveCount} / ${robots.length}`;
    crosshair.classList.toggle('ads', rifle.isAiming && !rifle.isReloading);
  }

  function hasLowCeilingAbove(x: number, z: number): boolean {
    for (const box of yard.ceilingBoxes) {
      if (
        x + PLAYER_RADIUS > box.minX &&
        x - PLAYER_RADIUS < box.maxX &&
        z + PLAYER_RADIUS > box.minZ &&
        z - PLAYER_RADIUS < box.maxZ &&
        box.minY < STAND_COLLIDER_HEIGHT
      ) {
        return true;
      }
    }
    return false;
  }

  function resolvePlayerCollisions(colliderHeight: number): void {
    for (let pass = 0; pass < 2; pass++) {
      for (const box of yard.colliders) {
        // Ignore obstacles whose bottom is above player's current head height (low-ceiling rack when crouching!)
        if (box.minY >= colliderHeight) continue;
        if (box.maxY <= 0.05) continue;

        const cx = clamp(playerPos.x, box.minX, box.maxX);
        const cz = clamp(playerPos.z, box.minZ, box.maxZ);
        const dx = playerPos.x - cx;
        const dz = playerPos.z - cz;
        const distSq = dx * dx + dz * dz;

        if (distSq < PLAYER_RADIUS * PLAYER_RADIUS) {
          const dist = Math.sqrt(distSq);
          if (dist > 1e-6) {
            const push = PLAYER_RADIUS - dist;
            playerPos.x += (dx / dist) * push;
            playerPos.z += (dz / dist) * push;
          } else {
            const penL = playerPos.x - box.minX;
            const penR = box.maxX - playerPos.x;
            const penF = playerPos.z - box.minZ;
            const penB = box.maxZ - playerPos.z;
            const m = Math.min(penL, penR, penF, penB);
            if (m === penL) playerPos.x = box.minX - PLAYER_RADIUS;
            else if (m === penR) playerPos.x = box.maxX + PLAYER_RADIUS;
            else if (m === penF) playerPos.z = box.minZ - PLAYER_RADIUS;
            else playerPos.z = box.maxZ + PLAYER_RADIUS;
          }
        }
      }
    }
  }

  function requestLockAndPlay(): void {
    sound.unlock();
    setPhase('playing');
    if (canvas.requestPointerLock) {
      try {
        void canvas.requestPointerLock();
      } catch (_) {}
    }
  }

  btnStart.addEventListener('click', requestLockAndPlay);
  btnRestart.addEventListener('click', () => {
    resetMatch();
    requestLockAndPlay();
  });

  canvas.addEventListener('click', () => {
    if (phase === 'playing' && document.pointerLockElement !== canvas && canvas.requestPointerLock) {
      try {
        void canvas.requestPointerLock();
      } catch (_) {}
    }
  });

  // Pointer lock change & window blur -> auto pause
  document.addEventListener('pointerlockchange', () => {
    if (phase === 'playing' && document.pointerLockElement !== canvas) {
      // Allow browser Escape to release pointer lock and pause cleanly
      setPhase('paused');
    }
  });

  window.addEventListener('blur', () => {
    clearInputs();
    if (phase === 'playing') {
      setPhase('paused');
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape') {
      if (phase === 'playing') {
        setPhase('paused');
      }
      return;
    }
    if (phase !== 'playing') return;

    keys.add(e.code);
    if (e.code === 'KeyR') {
      if (rifle.startReload()) {
        sound.playReload();
        updateHUD();
      }
    }
  });

  window.addEventListener('keyup', (e) => {
    keys.delete(e.code);
  });

  window.addEventListener('mousedown', (e) => {
    if (phase !== 'playing') return;
    if (e.button === 0) mouseFireDown = true;
    if (e.button === 2) {
      mouseAdsDown = true;
      rifle.isAiming = true;
    }
  });

  window.addEventListener('mouseup', (e) => {
    if (e.button === 0) mouseFireDown = false;
    if (e.button === 2) {
      mouseAdsDown = false;
      rifle.isAiming = false;
    }
  });

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  window.addEventListener('mousemove', (e) => {
    if (phase !== 'playing') return;
    if (document.pointerLockElement === canvas || mouseFireDown || mouseAdsDown) {
      const sens = 0.0022 * rifle.getSensitivityScale();
      yaw += e.movementX * sens;
      pitch = clamp(pitch + e.movementY * sens, -1.35, 1.35);
    }
  });

  function handlePlayerFire(): void {
    const res = rifle.tryFire(camera, allShootable, () => {
      sound.playEmptyClick();
    });
    if (!res) return;

    sound.playRifleShot();
    const fwd = camera.getForwardRay(1).direction;
    effects.spawnMuzzleSmoke(res.muzzleWorldPos, fwd);

    if (res.muzzleBlocked) {
      muzzleTipTimer = 0.9;
      muzzleBlockedTip.hidden = false;
    }

    if (res.hitPoint) {
      effects.spawnImpact(res.hitPoint, res.hitNormal, res.isMetal);
      sound.playImpact(res.isMetal);
    }

    if (res.hitMesh) {
      const hitRobot = robotByMesh.get(res.hitMesh);
      if (hitRobot && hitRobot.state !== 'dead') {
        hitmarkerTimer = 0.14;
        hitmarker.classList.add('active');
        const killed = hitRobot.takeDamage(34);
        if (killed) {
          sound.playRobotKill();
          effects.spawnKillDebris(hitRobot.root.position);
          if (robots.every(r => r.state === 'dead')) {
            setPhase('won');
          }
        }
      }
    }
    updateHUD();
  }

  // Main render & simulation loop
  resetMatch();
  setPhase('title');

  let lastTime = performance.now();
  engine.runRenderLoop(() => {
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;

    // Snowfall always animates in background
    yard.updateSnow(dt);

    if (phase === 'playing') {
      // Crouch & low-ceiling restriction
      const wantsCrouch = keys.has('ControlLeft') || keys.has('ControlRight');
      isCrouching = wantsCrouch || hasLowCeilingAbove(playerPos.x, playerPos.z);

      const targetEye = isCrouching ? CROUCH_EYE_HEIGHT : STAND_EYE_HEIGHT;
      eyeHeight += (targetEye - eyeHeight) * Math.min(1, dt * 14);
      const colliderH = isCrouching ? CROUCH_COLLIDER_HEIGHT : STAND_COLLIDER_HEIGHT;

      // Movement input relative to yaw
      let fwdIn = 0;
      let strIn = 0;
      if (keys.has('KeyW')) fwdIn += 1;
      if (keys.has('KeyS')) fwdIn -= 1;
      if (keys.has('KeyD')) strIn += 1;
      if (keys.has('KeyA')) strIn -= 1;

      const mag = Math.hypot(fwdIn, strIn);
      if (mag > 1) {
        fwdIn /= mag;
        strIn /= mag;
      }

      const isSprinting = (keys.has('ShiftLeft') || keys.has('ShiftRight')) && fwdIn > 0 && !isCrouching && !rifle.isAiming;
      const maxSpeed = isCrouching ? CROUCH_SPEED : isSprinting ? SPRINT_SPEED : WALK_SPEED;

      const sinY = Math.sin(yaw);
      const cosY = Math.cos(yaw);
      const targetVx = (fwdIn * sinY + strIn * cosY) * maxSpeed;
      const targetVz = (fwdIn * cosY - strIn * sinY) * maxSpeed;

      // Smooth acceleration / deceleration
      const accel = mag > 0 ? 14 : 11;
      playerVel.x += (targetVx - playerVel.x) * Math.min(1, dt * accel);
      playerVel.z += (targetVz - playerVel.z) * Math.min(1, dt * accel);

      // Sub-stepped movement + collision sliding
      const moveDist = Math.hypot(playerVel.x, playerVel.z) * dt;
      const substeps = Math.max(1, Math.ceil(moveDist / 0.05));
      const subDt = dt / substeps;
      for (let s = 0; s < substeps; s++) {
        playerPos.x += playerVel.x * subDt;
        playerPos.z += playerVel.z * subDt;
        resolvePlayerCollisions(colliderH);
      }

      // Slight head-bob
      const speedRatio = clamp(Math.hypot(playerVel.x, playerVel.z) / SPRINT_SPEED, 0, 1);
      headBobPhase += dt * (4 + speedRatio * 9);
      const bobOffset = Math.sin(headBobPhase) * 0.018 * speedRatio * (rifle.isAiming ? 0.25 : 1);

      camera.position.set(playerPos.x, eyeHeight + bobOffset, playerPos.z);
      camera.rotation.set(pitch, yaw, 0);

      // Weapon update & firing
      const wRes = rifle.update(dt, speedRatio, camera);
      if (wRes.finishedReload) updateHUD();
      if (mouseFireDown) handlePlayerFire();

      // Update Robots
      const playerEye = camera.position.clone();
      for (const r of robots) {
        r.update(dt, playerPos, playerEye, yard.shootableMeshes, yard.colliders, {
          onAlert: () => sound.playRobotAlert(),
          onShootPlayer: (damage, hitWorldPos, hitWall) => {
            sound.playRobotShot();
            if (hitWall) {
              effects.spawnImpact(hitWorldPos, null, false);
            } else if (damage > 0) {
              hp = Math.max(0, hp - damage);
              sound.playPlayerHurt();
              damageFlashTimer = 0.22;
              damageVignette.classList.add('active');
              updateHUD();
              if (hp <= 0) {
                setPhase('lost');
              }
            }
          }
        });
      }

      effects.update(dt);

      // HUD feedback timers
      if (hitmarkerTimer > 0) {
        hitmarkerTimer -= dt;
        if (hitmarkerTimer <= 0) hitmarker.classList.remove('active');
      }
      if (damageFlashTimer > 0) {
        damageFlashTimer -= dt;
        if (damageFlashTimer <= 0) damageVignette.classList.remove('active');
      }
      if (muzzleTipTimer > 0) {
        muzzleTipTimer -= dt;
        if (muzzleTipTimer <= 0) muzzleBlockedTip.hidden = true;
      }
    }

    scene.render();
  });

  window.addEventListener('resize', () => engine.resize());

  // Expose read-only inspection state for verification
  (window as unknown as Record<string, unknown>).__relayState = () => ({
    phase,
    hp,
    mag: rifle.mag,
    reserve: rifle.reserve,
    isReloading: rifle.isReloading,
    isAiming: rifle.isAiming,
    isCrouching,
    eyeHeight,
    x: playerPos.x,
    z: playerPos.z,
    yaw,
    pitch,
    aliveRobots: robots.filter(r => r.state !== 'dead').length,
    robots: robots.map(r => ({ id: r.id, hp: r.hp, state: r.state, x: r.root.position.x, z: r.root.position.z }))
  });
}

main();
