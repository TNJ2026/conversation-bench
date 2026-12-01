import {
  DefaultRenderingPipeline,
  Engine,
  Scene,
  UniversalCamera,
  Vector3
} from '@babylonjs/core';
import { SoundSystem } from './audio';
import {
  applyDamageToBot,
  evaluatePlayerDualRay,
  isStandUpBlockedByCeiling,
  resetAllBots,
  resolveCapsuleCollisions,
  updateAllBots
} from './combat';
import { EffectsManager } from './effects';
import { createK09WeaponRig } from './models';
import { buildMaterialLibrary } from './textures';
import type { GameModeState } from './types';
import { buildSnowYardWorld } from './world';

const MAG_SIZE = 24;
const INITIAL_RESERVE = 96;
const MAX_HP = 100;

const STAND_EYE_Y = 1.66;
const CROUCH_EYE_Y = 1.00;
const STAND_COLLIDER_H = 1.74;
const CROUCH_COLLIDER_H = 1.12;
const PLAYER_RADIUS = 0.36;

const HIP_FOV = 1.22; // ~70 deg
const ADS_FOV = 0.80; // ~45.8 deg
const BASE_SENSITIVITY = 0.0021;
const ADS_SENSITIVITY_MULT = 0.50;

function bootstrap(): void {
  const canvas = document.getElementById('render-canvas') as HTMLCanvasElement;
  const hud = document.getElementById('hud') as HTMLDivElement;
  const overlay = document.getElementById('overlay') as HTMLDivElement;
  const modalKicker = document.getElementById('modal-kicker') as HTMLDivElement;
  const modalTitle = document.getElementById('modal-title') as HTMLHeadingElement;
  const modalDesc = document.getElementById('modal-desc') as HTMLParagraphElement;
  const btnPrimary = document.getElementById('btn-primary') as HTMLButtonElement;
  const btnRestart = document.getElementById('btn-restart') as HTMLButtonElement;

  const hpValueEl = document.getElementById('hp-value') as HTMLSpanElement;
  const hpBarFill = document.getElementById('hp-bar-fill') as HTMLDivElement;
  const stanceTagEl = document.getElementById('stance-tag') as HTMLSpanElement;
  const ammoMagEl = document.getElementById('ammo-mag') as HTMLSpanElement;
  const ammoResEl = document.getElementById('ammo-reserve') as HTMLSpanElement;
  const weaponStateEl = document.getElementById('weapon-state') as HTMLSpanElement;
  const enemyCountEl = document.getElementById('enemy-count') as HTMLSpanElement;
  const crosshairEl = document.getElementById('crosshair') as HTMLDivElement;
  const hitmarkerEl = document.getElementById('hitmarker') as HTMLDivElement;
  const muzzleBlockedEl = document.getElementById('muzzle-blocked') as HTMLDivElement;
  const alertIndicatorEl = document.getElementById('alert-indicator') as HTMLDivElement;
  const damageFlashEl = document.getElementById('damage-flash') as HTMLDivElement;

  const engine = new Engine(canvas, true, {
    preserveDrawingBuffer: false,
    stencil: false,
    powerPreference: 'high-performance'
  });
  engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio || 1, 1.75));

  const scene = new Scene(engine);
  const sound = new SoundSystem();
  const mats = buildMaterialLibrary(scene);
  const world = buildSnowYardWorld(scene, mats);
  const effects = new EffectsManager(scene, world.roofZones, mats);

  // First-person camera (detached from Babylon's built-in inertia so we run exact custom physics!)
  const camera = new UniversalCamera('playerCam', world.playerSpawn.add(new Vector3(0, STAND_EYE_Y, 0)), scene);
  camera.minZ = 0.06;
  camera.maxZ = 360;
  camera.fov = HIP_FOV;
  camera.inputs.clear();
  scene.activeCamera = camera;

  // Controlled post-processing pipeline (subtle ACES tone mapping + lightweight bloom)
  const pipeline = new DefaultRenderingPipeline('winterPipeline', true, scene, [camera]);
  pipeline.samples = 2;
  pipeline.imageProcessingEnabled = true;
  pipeline.imageProcessing.toneMappingEnabled = true;
  pipeline.imageProcessing.toneMappingType = 1; // ACES
  pipeline.imageProcessing.contrast = 1.08;
  pipeline.imageProcessing.exposure = 1.02;
  pipeline.bloomEnabled = true;
  pipeline.bloomThreshold = 0.86;
  pipeline.bloomWeight = 0.22;
  pipeline.bloomKernel = 32;
  pipeline.bloomScale = 0.5;

  const weapon = createK09WeaponRig(scene, camera, mats);

  // ==================== PLAYER & MATCH STATE ====================
  let mode: GameModeState = 'ready';
  const playerFootPos = world.playerSpawn.clone();
  const playerVel = new Vector3(0, 0, 0);
  let camYaw = world.playerSpawnYaw;
  let camPitch = 0;

  let hp = MAX_HP;
  let magAmmo = MAG_SIZE;
  let reserveAmmo = INITIAL_RESERVE;

  let isCrouching = false;
  let crouchBlend = 0; // 0 = standing, 1 = crouched
  let adsAlpha = 0;    // 0 = hip, 1 = ADS

  const keysDown = new Set<string>();
  let mouseLeftDown = false;
  let mouseRightDown = false;
  let dryFireClickedThisHold = false;

  let fireCooldown = 0;
  let muzzleFlashTimer = 0;
  let recoilKickZ = 0;
  let recoilPitch = 0;
  let hitmarkerTimer = 0;
  let damageFlashTimer = 0;
  let muzzleBlockedHoldTimer = 0;

  let reloading = false;
  let reloadTimer = 0;
  const RELOAD_DURATION = 1.55;
  let reloadSoundStage = 0;

  let bobPhase = 0;
  let totalTime = 0;

  function clearAllInputStates(): void {
    keysDown.clear();
    mouseLeftDown = false;
    mouseRightDown = false;
    dryFireClickedThisHold = false;
  }

  function aliveBotCount(): number {
    let c = 0;
    for (const b of world.bots) {
      if (b.state !== 'dead') c++;
    }
    return c;
  }

  function syncHUD(): void {
    hpValueEl.textContent = String(Math.max(0, Math.ceil(hp)));
    const hpPct = Math.max(0, Math.min(100, (hp / MAX_HP) * 100));
    hpBarFill.style.width = `${hpPct}%`;
    hpBarFill.style.background =
      hpPct > 35
        ? 'linear-gradient(90deg, #22c55e, #38bdf8)'
        : 'linear-gradient(90deg, #ef4444, #f59e0b)';

    ammoMagEl.textContent = String(magAmmo);
    ammoMagEl.style.color = magAmmo === 0 ? '#f87171' : '#f8fafc';
    ammoResEl.textContent = String(reserveAmmo);

    const alive = aliveBotCount();
    enemyCountEl.textContent = `${alive} / ${world.bots.length}`;

    if (reloading) {
      weaponStateEl.textContent = '换弹中…';
      weaponStateEl.style.color = '#fbbf24';
    } else if (magAmmo === 0) {
      weaponStateEl.textContent = reserveAmmo > 0 ? '空仓 [按 R]' : '弹药耗尽';
      weaponStateEl.style.color = '#f87171';
    } else if (adsAlpha > 0.5) {
      weaponStateEl.textContent = '精确瞄准';
      weaponStateEl.style.color = '#34d399';
    } else {
      weaponStateEl.textContent = '待发';
      weaponStateEl.style.color = '#7dd3fc';
    }
  }

  function enterPause(): void {
    if (mode !== 'playing') return;
    mode = 'paused';
    clearAllInputStates();
    sound.setWindActive(false);
    if (document.pointerLockElement === canvas) {
      document.exitPointerLock();
    }
    modalKicker.textContent = 'OPERATION PAUSED';
    modalTitle.textContent = '行动已暂停';
    modalDesc.textContent = '已释放鼠标并清空当前输入状态。点击“继续行动”返回战场，或点击“重新开始”重置战局。';
    btnPrimary.textContent = '继续行动（锁定鼠标）';
    btnRestart.classList.remove('hidden');
    overlay.classList.remove('hidden');
  }

  function enterEndScreen(victory: boolean): void {
    mode = victory ? 'victory' : 'defeat';
    clearAllInputStates();
    sound.setWindActive(false);
    if (document.pointerLockElement === canvas) {
      document.exitPointerLock();
    }
    if (victory) {
      modalKicker.textContent = 'SECTOR SECURED // VICTORY';
      modalTitle.textContent = '任务完成 · 堆场肃清';
      modalDesc.textContent = '全部 4 台武装巡逻机器人均已停机清除，09 号中继堆场恢复安全。';
    } else {
      modalKicker.textContent = 'OPERATOR DOWN // DEFEAT';
      modalTitle.textContent = '行动失败 · 装甲失守';
      modalDesc.textContent = '生命值归零。利用货柜边缘与混凝土柱掩护规避敌机预警火力。';
    }
    btnPrimary.textContent = '立即重开（恢复满状态）';
    btnRestart.classList.add('hidden');
    overlay.classList.remove('hidden');
    syncHUD();
  }

  function resetMatchState(): void {
    playerFootPos.copyFrom(world.playerSpawn);
    playerVel.set(0, 0, 0);
    camYaw = world.playerSpawnYaw;
    camPitch = 0;

    hp = MAX_HP;
    magAmmo = MAG_SIZE;
    reserveAmmo = INITIAL_RESERVE;

    isCrouching = false;
    crouchBlend = 0;
    adsAlpha = 0;
    reloading = false;
    reloadTimer = 0;
    fireCooldown = 0;
    muzzleFlashTimer = 0;
    recoilKickZ = 0;
    recoilPitch = 0;
    hitmarkerTimer = 0;
    damageFlashTimer = 0;
    muzzleBlockedHoldTimer = 0;

    clearAllInputStates();
    resetAllBots(world.bots);
    effects.clearDebrisOnRestart();

    camera.position.set(playerFootPos.x, STAND_EYE_Y, playerFootPos.z);
    camera.rotation.set(0, camYaw, 0);
    camera.fov = HIP_FOV;
    damageFlashEl.style.opacity = '0';
    hitmarkerEl.classList.add('hidden');
    muzzleBlockedEl.classList.add('hidden');
    alertIndicatorEl.classList.add('hidden');
    syncHUD();
  }

  function startOrResumePlaying(requestLock = true): void {
    sound.ensureInit();
    if (mode === 'victory' || mode === 'defeat') {
      resetMatchState();
    }
    mode = 'playing';
    overlay.classList.add('hidden');
    hud.classList.remove('hidden');
    sound.setWindActive(true);
    syncHUD();
    if (requestLock && document.pointerLockElement !== canvas) {
      try {
        const p = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
        if (p && typeof p.catch === 'function') {
          p.catch(() => {});
        }
      } catch {
        // Headless test environments without user-gesture lock support still allow gameplay
      }
    }
  }

  // ==================== INPUT LISTENERS ====================
  btnPrimary.addEventListener('click', () => {
    startOrResumePlaying(true);
  });

  btnRestart.addEventListener('click', () => {
    resetMatchState();
    startOrResumePlaying(true);
  });

  document.addEventListener('pointerlockchange', () => {
    // If pointer lock was lost while playing (e.g. user pressed Esc), automatically pause!
    if (document.pointerLockElement !== canvas && mode === 'playing') {
      enterPause();
    }
  });

  window.addEventListener('blur', () => {
    clearAllInputStates();
    if (mode === 'playing') {
      enterPause();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearAllInputStates();
      if (mode === 'playing') {
        enterPause();
      }
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape') {
      if (mode === 'playing') {
        e.preventDefault();
        enterPause();
      }
      return;
    }
    if (mode !== 'playing') return;

    keysDown.add(e.code);
    if (e.code === 'KeyR') {
      tryStartReload();
    }
    if (e.code === 'ControlLeft' || e.code === 'ControlRight') {
      e.preventDefault();
    }
  });

  window.addEventListener('keyup', (e) => {
    keysDown.delete(e.code);
  });

  window.addEventListener('pointerdown', (e) => {
    if (mode !== 'playing') return;
    if (e.button === 0) {
      mouseLeftDown = true;
      dryFireClickedThisHold = false;
      tryFireRound();
    } else if (e.button === 2) {
      mouseRightDown = true;
    }
  });

  window.addEventListener('pointerup', (e) => {
    if (e.button === 0) {
      mouseLeftDown = false;
      dryFireClickedThisHold = false;
    } else if (e.button === 2) {
      mouseRightDown = false;
    }
  });

  window.addEventListener('contextmenu', (e) => {
    e.preventDefault();
  });

  window.addEventListener('mousemove', (e) => {
    if (mode !== 'playing') return;
    const sens = BASE_SENSITIVITY * (1 - adsAlpha * (1 - ADS_SENSITIVITY_MULT));
    camYaw += e.movementX * sens;
    camPitch = Math.max(-1.42, Math.min(1.42, camPitch + e.movementY * sens));
  });

  // ==================== WEAPON RELOAD & FIRING ====================
  function tryStartReload(): void {
    if (reloading || magAmmo >= MAG_SIZE || reserveAmmo <= 0) return;
    reloading = true;
    reloadTimer = 0;
    reloadSoundStage = 0;
    sound.playReloadStage('out');
    syncHUD();
  }

  function tryFireRound(): void {
    if (reloading || fireCooldown > 0) return;

    if (magAmmo <= 0) {
      if (!dryFireClickedThisHold) {
        sound.playDryFire();
        dryFireClickedThisHold = true;
      }
      syncHUD();
      return;
    }

    magAmmo--;
    fireCooldown = 0.115; // ~520 RPM controlled automatic/semi-auto cadence

    // Dual-ray ballistics: sight ray -> aimPoint, then receiver/barrel ray -> nearest obstacle!
    const spread = (1 - adsAlpha) * 0.011 + (playerVel.length() * 0.0025 * (1 - adsAlpha * 0.7));
    const evalShot = evaluatePlayerDualRay(scene, camera, weapon, adsAlpha, spread);

    // Visual & acoustic shot feedback
    sound.playPlayerGunshot(adsAlpha > 0.5);
    muzzleFlashTimer = 0.048;
    for (const fm of weapon.flashMeshes) {
      fm.isVisible = true;
      fm.rotation.z += Math.random() * Math.PI;
    }
    weapon.flashLight.intensity = 3.8; // Illuminates gun body and nearby container/wall surfaces!

    recoilKickZ = Math.min(0.055, recoilKickZ + (adsAlpha > 0.5 ? 0.022 : 0.032));
    recoilPitch = Math.min(0.065, recoilPitch + (adsAlpha > 0.5 ? 0.012 : 0.019));
    camPitch = Math.max(-1.42, camPitch - (adsAlpha > 0.5 ? 0.006 : 0.010));

    effects.spawnMuzzleSmoke(evalShot.muzzleVisualOrigin);
    effects.spawnTracer(evalShot.muzzleVisualOrigin, evalShot.finalHit.point, false);

    if (evalShot.muzzleBlockedByNearCover) {
      muzzleBlockedHoldTimer = 0.45;
    }

    if (evalShot.finalHit.hit) {
      const hit = evalShot.finalHit;
      effects.spawnImpact(hit.point, hit.normal, hit.surface);

      if (hit.botId) {
        const targetBot = world.bots.find((b) => b.id === hit.botId);
        if (targetBot && targetBot.state !== 'dead') {
          const dmg = hit.isHeadshot ? 62 : 34;
          applyDamageToBot(targetBot, dmg, playerFootPos, sound, effects);
          sound.playImpact('bot', hit.distance);
          hitmarkerTimer = 0.14;
          hitmarkerEl.classList.remove('hidden');

          if (aliveBotCount() === 0) {
            syncHUD();
            enterEndScreen(true);
            return;
          }
        }
      } else {
        const sndKind = hit.surface === 'metal' ? 'metal' : hit.surface === 'snow' ? 'snow' : 'concrete';
        sound.playImpact(sndKind, hit.distance);
      }
    }

    syncHUD();
  }

  function onPlayerDamaged(amount: number): void {
    if (mode !== 'playing') return;
    hp = Math.max(0, hp - amount);
    damageFlashTimer = 0.26;
    damageFlashEl.style.opacity = '0.85';
    syncHUD();
    if (hp <= 0) {
      enterEndScreen(false);
    }
  }

  // ==================== MAIN SIMULATION STEP ====================
  function updateSimulation(dt: number): void {
    totalTime += dt;

    // 1. Crouch & Low-Ceiling Stand-up Lock
    const holdCtrl = keysDown.has('ControlLeft') || keysDown.has('ControlRight') || keysDown.has('KeyC');
    const ceilingBlocksStand = isStandUpBlockedByCeiling(
      playerFootPos.x,
      playerFootPos.z,
      PLAYER_RADIUS,
      STAND_COLLIDER_H,
      world.roofZones,
      world.colliders
    );

    if (holdCtrl) {
      isCrouching = true;
    } else if (isCrouching && !ceilingBlocksStand) {
      isCrouching = false;
    }

    const targetCrouch = isCrouching ? 1 : 0;
    crouchBlend += (targetCrouch - crouchBlend) * Math.min(1, dt * 11.0);

    // 2. Movement with smooth acceleration/deceleration & Shift forward sprint
    const fwdInput = (keysDown.has('KeyW') ? 1 : 0) - (keysDown.has('KeyS') ? 1 : 0);
    const strInput = (keysDown.has('KeyD') ? 1 : 0) - (keysDown.has('KeyA') ? 1 : 0);

    const sinY = Math.sin(camYaw);
    const cosY = Math.cos(camYaw);
    let wishX = sinY * fwdInput + cosY * strInput;
    let wishZ = cosY * fwdInput - sinY * strInput;
    const wishLen = Math.hypot(wishX, wishZ);
    if (wishLen > 1e-4) {
      wishX /= wishLen;
      wishZ /= wishLen;
    }

    const wantSprint =
      (keysDown.has('ShiftLeft') || keysDown.has('ShiftRight')) &&
      fwdInput > 0 &&
      !isCrouching &&
      !reloading &&
      !mouseRightDown;

    let maxSpeed = 4.65;
    if (isCrouching) maxSpeed = 2.45;
    else if (mouseRightDown) maxSpeed = 3.05;
    else if (wantSprint) maxSpeed = 6.85;

    stanceTagEl.textContent = isCrouching
      ? (ceilingBlocksStand && !holdCtrl ? '低顶限高蹲姿' : '蹲姿')
      : (wantSprint && wishLen > 0.1 ? '冲刺' : '站立');

    const targetVx = wishX * maxSpeed;
    const targetVz = wishZ * maxSpeed;
    const accelRate = wishLen > 0.05 ? 20.0 : 14.5;
    playerVel.x += (targetVx - playerVel.x) * Math.min(1, accelRate * dt);
    playerVel.z += (targetVz - playerVel.z) * Math.min(1, accelRate * dt);

    playerFootPos.x += playerVel.x * dt;
    playerFootPos.z += playerVel.z * dt;

    const currentColliderH = STAND_COLLIDER_H + (CROUCH_COLLIDER_H - STAND_COLLIDER_H) * crouchBlend;
    resolveCapsuleCollisions(playerFootPos, PLAYER_RADIUS, 0, currentColliderH, world.colliders);

    // 3. Subtle Head Bob & Camera Pose
    const horizSpeed = Math.hypot(playerVel.x, playerVel.z);
    if (horizSpeed > 0.25) {
      bobPhase += dt * (4.8 + horizSpeed * 1.15);
    }
    const bobScale = Math.min(1, horizSpeed / 5.0) * (1 - adsAlpha * 0.78);
    const bobY = Math.sin(bobPhase * 2) * 0.015 * bobScale;
    const bobX = Math.cos(bobPhase) * 0.010 * bobScale;

    const eyeY = STAND_EYE_Y + (CROUCH_EYE_Y - STAND_EYE_Y) * crouchBlend + bobY;
    camera.position.set(
      playerFootPos.x + Math.cos(camYaw) * bobX,
      eyeY,
      playerFootPos.z - Math.sin(camYaw) * bobX
    );
    camera.rotation.set(camPitch, camYaw, 0);
    camera.computeWorldMatrix();
    camera.getViewMatrix(true);

    // 4. Smooth ADS Transition (FOV, Crosshair, Weapon Alignment with Circular Sight!)
    const targetAds = mouseRightDown && !reloading && !wantSprint ? 1 : 0;
    adsAlpha += (targetAds - adsAlpha) * Math.min(1, dt * 14.0);
    camera.fov = HIP_FOV + (ADS_FOV - HIP_FOV) * adsAlpha;
    crosshairEl.style.opacity = String(Math.max(0, 1 - adsAlpha * 1.25));

    // Dynamic crosshair spread
    const chSpread = 6 + horizSpeed * 1.4 + recoilKickZ * 180;
    (crosshairEl.querySelector('.ch-top') as HTMLElement).style.top = `${-8 - chSpread}px`;
    (crosshairEl.querySelector('.ch-bottom') as HTMLElement).style.top = `${chSpread}px`;
    (crosshairEl.querySelector('.ch-left') as HTMLElement).style.left = `${-8 - chSpread}px`;
    (crosshairEl.querySelector('.ch-right') as HTMLElement).style.left = `${chSpread}px`;

    // Interpolate weapon root from hip (0.21, -0.20, 0.46) to exact coaxial ADS (0, -sightCenterY, 0.27)!
    const hipX = 0.21 + Math.cos(bobPhase) * 0.005 * bobScale;
    const hipY = -0.20 + Math.sin(bobPhase * 2) * 0.005 * bobScale;
    const hipZ = 0.46;

    const adsX = 0.0;
    const adsY = -weapon.sightCenterY; // Aligns circular sight ring dead-center with camera ray!
    const adsZ = 0.27;

    weapon.root.position.set(
      hipX + (adsX - hipX) * adsAlpha,
      hipY + (adsY - hipY) * adsAlpha,
      hipZ + (adsZ - hipZ) * adsAlpha
    );

    const sprintTiltX = wantSprint && wishLen > 0.1 ? 0.22 : 0;
    const sprintTiltY = wantSprint && wishLen > 0.1 ? -0.32 : 0;
    weapon.root.rotation.set(sprintTiltX * (1 - adsAlpha), sprintTiltY * (1 - adsAlpha), 0);

    // 5. Reload Animation & Ammo Update
    if (reloading) {
      reloadTimer += dt;
      if (reloadTimer >= 0.72 && reloadSoundStage === 0) {
        reloadSoundStage = 1;
        sound.playReloadStage('in');
      } else if (reloadTimer >= 1.22 && reloadSoundStage === 1) {
        reloadSoundStage = 2;
        sound.playReloadStage('bolt');
      }

      // Magazine drop/re-seat & weapon tilt choreography
      const p = reloadTimer / RELOAD_DURATION;
      if (p < 0.42) {
        const drop = p / 0.42;
        weapon.magNode.position.y = -0.095 - drop * 0.19;
        weapon.recoilNode.rotation.z = 0.34 * Math.sin(drop * Math.PI * 0.5);
      } else if (p < 0.78) {
        const ins = (p - 0.42) / 0.36;
        weapon.magNode.position.y = -0.285 + ins * 0.19;
        weapon.recoilNode.rotation.z = 0.34;
      } else {
        const rack = (p - 0.78) / 0.22;
        weapon.magNode.position.y = -0.095;
        weapon.boltNode.position.z = 0.05 - Math.sin(rack * Math.PI) * 0.055;
        weapon.recoilNode.rotation.z = 0.34 * (1 - rack);
      }

      if (reloadTimer >= RELOAD_DURATION) {
        const needed = MAG_SIZE - magAmmo;
        const transfer = Math.min(needed, reserveAmmo);
        magAmmo += transfer;
        reserveAmmo -= transfer;
        reloading = false;
        weapon.magNode.position.set(0, -0.095, 0.075);
        weapon.boltNode.position.set(0.026, 0.028, 0.05);
        weapon.recoilNode.rotation.z = 0;
        syncHUD();
      }
    }

    // 6. Firing, Recoil Recovery & Live Muzzle-Obstruction Preview
    if (fireCooldown > 0) fireCooldown = Math.max(0, fireCooldown - dt);
    if (mouseLeftDown && mode === 'playing') {
      tryFireRound();
    }

    recoilKickZ += (0 - recoilKickZ) * Math.min(1, dt * 16.0);
    recoilPitch += (0 - recoilPitch) * Math.min(1, dt * 14.0);
    weapon.recoilNode.position.z = -recoilKickZ;
    weapon.recoilNode.rotation.x = -recoilPitch;
    if (!reloading) {
      weapon.boltNode.position.z = 0.05 - recoilKickZ * 0.9;
    }

    if (muzzleFlashTimer > 0) {
      muzzleFlashTimer -= dt;
      if (muzzleFlashTimer <= 0) {
        for (const fm of weapon.flashMeshes) fm.isVisible = false;
        weapon.flashLight.intensity = 0;
      }
    }

    // Live check if barrel is blocked by nearby container edge while sight sees past it
    const livePreview = evaluatePlayerDualRay(scene, camera, weapon, adsAlpha, 0);
    if (muzzleBlockedHoldTimer > 0) muzzleBlockedHoldTimer -= dt;
    if (livePreview.muzzleBlockedByNearCover || muzzleBlockedHoldTimer > 0) {
      muzzleBlockedEl.classList.remove('hidden');
    } else {
      muzzleBlockedEl.classList.add('hidden');
    }

    if (hitmarkerTimer > 0) {
      hitmarkerTimer -= dt;
      if (hitmarkerTimer <= 0) hitmarkerEl.classList.add('hidden');
    }

    if (damageFlashTimer > 0) {
      damageFlashTimer -= dt;
      if (damageFlashTimer <= 0) damageFlashEl.style.opacity = '0';
    }

    // 7. Update Patrol Robots & Environmental VFX
    const botsAlerting = updateAllBots(
      dt,
      totalTime,
      scene,
      world.bots,
      playerFootPos,
      camera.globalPosition,
      world.colliders,
      world.waypoints,
      sound,
      effects,
      { onPlayerDamaged }
    );

    if (botsAlerting) {
      alertIndicatorEl.classList.remove('hidden');
    } else {
      alertIndicatorEl.classList.add('hidden');
    }

    effects.update(dt, camera.globalPosition, totalTime);
  }

  // Render loop: updates simulation when playing; keeps gentle snowfall on start screen
  engine.runRenderLoop(() => {
    const dt = Math.min(0.05, engine.getDeltaTime() / 1000);
    if (mode === 'playing') {
      updateSimulation(dt);
    } else if (mode === 'ready') {
      totalTime += dt;
      effects.update(dt, camera.globalPosition, totalTime);
    }
    scene.render();
  });

  window.addEventListener('resize', () => {
    engine.resize();
  });

  // Expose structured inspection & test harness hook for automated playtesting/verification
  (window as unknown as Record<string, unknown>).__relay09 = {
    getState: () => ({
      mode,
      hp,
      magAmmo,
      reserveAmmo,
      reloading,
      isCrouching,
      crouchBlend,
      adsAlpha,
      fov: camera.fov,
      pos: { x: playerFootPos.x, y: camera.position.y, z: playerFootPos.z },
      yaw: camYaw,
      pitch: camPitch,
      muzzleBlocked: !muzzleBlockedEl.classList.contains('hidden'),
      pointerLocked: document.pointerLockElement === canvas,
      keysHeldCount: keysDown.size,
      aliveBots: aliveBotCount(),
      bots: world.bots.map((b) => ({
        id: b.id,
        hp: b.hp,
        state: b.state,
        pos: { x: b.root.position.x, y: b.root.position.y, z: b.root.position.z },
        beaconLit:
          (b.beaconMesh.material as unknown as { emissiveColor: { r: number; g: number; b: number } }).emissiveColor.r > 0.05
      }))
    }),
    setPoseForCameraTest: (x: number, z: number, yaw: number, pitch = 0, ads = false) => {
      playerFootPos.set(x, 0, z);
      playerVel.set(0, 0, 0);
      camYaw = yaw;
      camPitch = pitch;
      mouseRightDown = ads;
      adsAlpha = ads ? 1 : 0;
      camera.fov = ads ? ADS_FOV : HIP_FOV;
      updateSimulation(0.016);
      scene.render();
    },
    startWithoutPointerLock: () => startOrResumePlaying(false),
    triggerDamageTest: (dmg: number) => onPlayerDamaged(dmg),
    damageBotById: (id: string, dmg: number) => {
      const b = world.bots.find((x) => x.id === id);
      if (b) applyDamageToBot(b, dmg, playerFootPos, sound, effects);
      if (aliveBotCount() === 0) enterEndScreen(true);
      syncHUD();
    }
  };

  syncHUD();
}

bootstrap();
