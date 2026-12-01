import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import { DefaultRenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent';
import '@babylonjs/core/Culling/ray';
import '@babylonjs/core/PostProcesses/RenderPipeline/postProcessRenderPipelineManagerSceneComponent';

import { createMaterialLibrary } from './textures';
import { SoundEngine } from './audio';
import { buildWinterYardMap, type YardMapData } from './map';
import { VFXManager } from './particles';
import { PlayerController } from './player';
import { K09Weapon } from './weapon';
import { PatrolRobot } from './robot';
import type { GamePhase } from './types';

export class Relay09Game {
  private canvas: HTMLCanvasElement;
  private engine: Engine;
  private scene: Scene;
  private camera: FreeCamera;
  private sound: SoundEngine;
  private map: YardMapData;
  private vfx: VFXManager;
  private player: PlayerController;
  private weapon: K09Weapon;
  private robots: PatrolRobot[] = [];

  private phase: GamePhase = 'menu';
  private fireHeld = false;
  private elapsedSec = 0;
  private hitmarkerTimer = 0;
  private muzzleWarnTimer = 0;
  private damageFlashTimer = 0;

  // HUD DOM elements
  private elHud = document.getElementById('hud')!;
  private elOverlay = document.getElementById('overlay')!;
  private elOverlayTitle = document.getElementById('overlay-title')!;
  private elOverlayDesc = document.getElementById('overlay-desc')!;
  private elOverlayStats = document.getElementById('overlay-stats')!;
  private btnPrimary = document.getElementById('btn-primary') as HTMLButtonElement;
  private btnRestart = document.getElementById('btn-restart') as HTMLButtonElement;

  private elHp = document.getElementById('hud-hp')!;
  private elHpFill = document.getElementById('hud-hp-fill')!;
  private elStance = document.getElementById('hud-stance')!;
  private elMag = document.getElementById('hud-mag')!;
  private elReserve = document.getElementById('hud-reserve')!;
  private elFireState = document.getElementById('hud-fire-state')!;
  private elEnemies = document.getElementById('hud-enemies')!;
  private elCrosshair = document.getElementById('crosshair')!;
  private elHitmarker = document.getElementById('hitmarker')!;
  private elMuzzleWarn = document.getElementById('muzzle-warning')!;
  private elReloadWrap = document.getElementById('reload-bar-wrap')!;
  private elReloadFill = document.getElementById('reload-fill')!;
  private elDamageVig = document.getElementById('damage-vignette')!;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.engine = new Engine(canvas, true, {
      preserveDrawingBuffer: true,
      stencil: true,
      antialias: true
    });

    this.scene = new Scene(this.engine);
    this.scene.clearColor = new Color4(0.62, 0.71, 0.8, 1);

    // Winter atmosphere exponential fog (separates ridges, treeline & factories while keeping combat crystal clear!)
    this.scene.fogMode = Scene.FOGMODE_EXP2;
    this.scene.fogColor = new Color3(0.68, 0.75, 0.82);
    this.scene.fogDensity = 0.0135;

    // First-person camera
    this.camera = new FreeCamera('fpsCam', new Vector3(0, 1.64, 14.0), this.scene);
    this.camera.minZ = 0.08;
    this.camera.maxZ = 320;
    this.camera.fov = 1.22;

    // Lighting Rig: 1 soft winter directional sun (only shadow-casting light!) + cool sky/snow hemispheric fill
    const hemi = new HemisphericLight('winterSkyFill', new Vector3(0.1, 1, 0.2), this.scene);
    hemi.diffuse = new Color3(0.76, 0.84, 0.94);
    hemi.groundColor = new Color3(0.45, 0.5, 0.57);
    hemi.intensity = 0.78;

    const sun = new DirectionalLight('winterSun', new Vector3(0.42, -0.78, 0.46).normalize(), this.scene);
    sun.position = new Vector3(-16, 26, -16);
    sun.diffuse = new Color3(0.95, 0.94, 0.92);
    sun.specular = new Color3(0.85, 0.9, 0.96);
    sun.intensity = 1.65;

    // Single shadow generator (1024px PCF soft shadows — crisp & fast!)
    const shadowGen = new ShadowGenerator(1024, sun);
    shadowGen.usePercentageCloserFiltering = true;
    shadowGen.filteringQuality = ShadowGenerator.QUALITY_LOW;
    shadowGen.bias = 0.0008;
    shadowGen.normalBias = 0.018;

    // Subtle controlled bloom + ACES tone mapping
    const pipeline = new DefaultRenderingPipeline('winterPipe', true, this.scene, [this.camera]);
    pipeline.imageProcessingEnabled = true;
    pipeline.imageProcessing.toneMappingEnabled = true;
    pipeline.imageProcessing.toneMappingType = 1; // ACES
    pipeline.imageProcessing.exposure = 1.08;
    pipeline.imageProcessing.contrast = 1.08;
    pipeline.bloomEnabled = true;
    pipeline.bloomThreshold = 0.86;
    pipeline.bloomWeight = 0.22;
    pipeline.bloomKernel = 24;
    pipeline.bloomScale = 0.45;

    const mats = createMaterialLibrary(this.scene);
    this.sound = new SoundEngine();
    this.map = buildWinterYardMap(this.scene, mats, shadowGen);
    this.vfx = new VFXManager(this.scene, this.map.roofZones);
    this.player = new PlayerController(
      this.camera,
      this.map.playerSpawn,
      this.map.colliders,
      this.map.roofZones,
      this.sound
    );
    this.weapon = new K09Weapon(this.scene, this.camera, mats, this.sound, this.vfx);

    // Spawn 4 articulated patrol robots
    const reflectList = this.map.mirrorTexture.renderList ?? [];
    for (let i = 0; i < 4; i++) {
      const bot = new PatrolRobot(
        i,
        this.scene,
        mats,
        this.map.robotPatrols[i],
        this.map.navGrid,
        shadowGen,
        reflectList,
        this.sound,
        this.vfx
      );
      this.robots.push(bot);
    }

    this.bindEvents();
    this.exposeDebugAPI();
    this.updateHUD();

    window.addEventListener('resize', () => this.engine.resize());

    this.engine.runRenderLoop(() => {
      const dt = Math.min(0.05, this.engine.getDeltaTime() / 1000);
      this.tick(dt);
      this.scene.render();
    });
  }

  private getPickableMeshes() {
    const list = this.map.coverMeshes.slice();
    for (const r of this.robots) {
      if (r.state !== 'dead') {
        for (const m of r.hitMeshes) list.push(m);
      }
    }
    return list;
  }

  private bindEvents(): void {
    this.btnPrimary.addEventListener('click', () => {
      this.sound.unlock();
      if (this.phase === 'menu' || this.phase === 'paused') {
        this.resumePlay();
      } else {
        this.restartMatch();
      }
    });

    this.btnRestart.addEventListener('click', () => {
      this.sound.unlock();
      this.restartMatch();
    });

    document.addEventListener('pointerlockchange', () => {
      const locked = document.pointerLockElement === this.canvas;
      if (!locked && this.phase === 'playing') {
        this.pauseGame();
      }
    });

    window.addEventListener('blur', () => {
      if (this.phase === 'playing') {
        this.pauseGame();
      }
      this.clearAllInputs();
    });

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape') {
        if (this.phase === 'playing') {
          this.pauseGame();
        }
        return;
      }
      if (this.phase !== 'playing') return;

      if (e.code === 'KeyR') {
        this.weapon.startReload();
      }
      this.player.setKey(e.code, true);
    });

    window.addEventListener('keyup', (e) => {
      this.player.setKey(e.code, false);
    });

    window.addEventListener('mousemove', (e) => {
      if (this.phase !== 'playing') return;
      if (document.pointerLockElement === this.canvas) {
        this.player.applyMouseLook(e.movementX, e.movementY, this.weapon.getSensitivityScale());
      }
    });

    this.canvas.addEventListener('mousedown', (e) => {
      if (this.phase !== 'playing') return;
      if (document.pointerLockElement !== this.canvas) {
        this.requestLockSafe();
      }
      if (e.button === 0) {
        this.fireHeld = true;
        this.performShot();
      } else if (e.button === 2) {
        this.weapon.isADS = true;
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.fireHeld = false;
      if (e.button === 2) this.weapon.isADS = false;
    });

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private clearAllInputs(): void {
    this.fireHeld = false;
    this.weapon.isADS = false;
    this.player.clearInputs();
  }

  private requestLockSafe(): void {
    try {
      const res = this.canvas.requestPointerLock() as unknown;
      if (res && typeof (res as Promise<void>).catch === 'function') {
        (res as Promise<void>).catch(() => {});
      }
    } catch (_) {}
  }

  public resumePlay(): void {
    this.phase = 'playing';
    this.elOverlay.classList.add('hidden');
    this.elHud.classList.remove('hidden');
    this.sound.setMuted(false);
    this.requestLockSafe();
  }

  public pauseGame(): void {
    if (this.phase !== 'playing') return;
    this.phase = 'paused';
    this.clearAllInputs();
    this.sound.setMuted(true);
    if (document.pointerLockElement === this.canvas) {
      try { document.exitPointerLock(); } catch (_) {}
    }
    this.elOverlayTitle.textContent = '任务已暂停';
    this.elOverlayDesc.textContent = '按继续返回风雪堆场，或随时重新开始。';
    this.elOverlayStats.classList.add('hidden');
    this.btnPrimary.textContent = '继续任务';
    this.btnRestart.classList.remove('hidden');
    this.elOverlay.classList.remove('hidden');
  }

  public restartMatch(): void {
    this.clearAllInputs();
    this.vfx.clearTransient();
    this.player.reset(this.map.playerSpawn);
    this.weapon.reset();
    for (const r of this.robots) r.reset();
    this.hitmarkerTimer = 0;
    this.muzzleWarnTimer = 0;
    this.damageFlashTimer = 0;
    this.updateHUD();
    this.resumePlay();
  }

  private endMatch(victory: boolean): void {
    this.phase = victory ? 'victory' : 'defeat';
    this.clearAllInputs();
    if (document.pointerLockElement === this.canvas) {
      try { document.exitPointerLock(); } catch (_) {}
    }
    const alive = this.robots.filter((r) => r.state !== 'dead').length;
    this.elOverlayTitle.textContent = victory ? '任务完成 · 堆场已肃清' : '行动失败 · 生命归零';
    this.elOverlayDesc.textContent = victory
      ? '全部四台巡逻机器人已被摧毁，RELAY / 09 通道恢复安全。'
      : '你在风雪堆场中阵亡。调整掩体路线与瞄准节奏后立即重开。';
    this.elOverlayStats.textContent = `剩余生命：${Math.ceil(this.player.hp)} / 100 · 剩余弹药：${this.weapon.mag} / ${this.weapon.reserve} · 剩余敌人：${alive}`;
    this.elOverlayStats.classList.remove('hidden');
    this.btnPrimary.textContent = '立即重开';
    this.btnRestart.classList.add('hidden');
    this.elOverlay.classList.remove('hidden');
  }

  private performShot() {
    const res = this.weapon.tryFire(this.getPickableMeshes(), (robotId, dmg) => {
      const target = this.robots[robotId];
      if (!target || target.state === 'dead') return;
      target.takeDamage(dmg);
      this.hitmarkerTimer = 0.14;
    });

    if (res.blockedByNearCover) {
      this.muzzleWarnTimer = 0.85;
    }

    // Check victory
    const alive = this.robots.filter((r) => r.state !== 'dead').length;
    if (alive === 0 && this.phase === 'playing') {
      this.endMatch(true);
    }
    return res;
  }

  private tick(dt: number): void {
    this.elapsedSec += dt;

    // Snow always gently falls in background even on title screen for living atmosphere
    if (this.phase !== 'paused') {
      this.vfx.update(dt);
    }

    if (this.phase !== 'playing') return;

    this.player.update(dt, this.weapon.isADS);
    const speed = Math.hypot(this.player.velocity.x, this.player.velocity.z);
    this.weapon.update(dt, speed, this.player.isSprinting);

    if (this.fireHeld && this.weapon.mag > 0 && !this.weapon.isReloading) {
      this.performShot();
    }

    const eye = this.player.getEyePosition();
    const torso = this.player.getCenterMassPosition();

    for (const r of this.robots) {
      r.update(dt, this.elapsedSec, eye, torso, this.map.coverMeshes, (dmg) => {
        if (this.phase !== 'playing') return;
        this.player.hp = Math.max(0, this.player.hp - dmg);
        this.damageFlashTimer = 0.35;
        if (this.player.hp <= 0) {
          this.endMatch(false);
        }
      });
    }

    if (this.hitmarkerTimer > 0) this.hitmarkerTimer = Math.max(0, this.hitmarkerTimer - dt);
    if (this.muzzleWarnTimer > 0) this.muzzleWarnTimer = Math.max(0, this.muzzleWarnTimer - dt);
    if (this.damageFlashTimer > 0) this.damageFlashTimer = Math.max(0, this.damageFlashTimer - dt);

    this.updateHUD();
  }

  private updateHUD(): void {
    const alive = this.robots.filter((r) => r.state !== 'dead').length;
    this.elEnemies.textContent = String(alive);
    this.elHp.textContent = String(Math.ceil(this.player.hp));
    this.elHpFill.style.width = `${Math.max(0, Math.min(100, this.player.hp))}%`;
    this.elHpFill.style.background =
      this.player.hp > 50
        ? 'linear-gradient(90deg, #22c55e, #4ade80)'
        : this.player.hp > 25
          ? 'linear-gradient(90deg, #f59e0b, #fbbf24)'
          : 'linear-gradient(90deg, #dc2626, #f87171)';

    this.elStance.textContent = this.player.forcedCrouchUnderLowCeiling
      ? '低顶受限（蹲）'
      : this.player.isCrouching
        ? '蹲姿'
        : this.player.isSprinting
          ? '冲刺'
          : '站立';

    this.elMag.textContent = String(this.weapon.mag);
    this.elReserve.textContent = String(this.weapon.reserve);
    this.elFireState.textContent = this.weapon.isReloading
      ? '换弹中'
      : this.weapon.mag === 0
        ? '空仓'
        : this.weapon.isADS
          ? '瞄准'
          : '待命';

    this.elCrosshair.classList.toggle('ads', this.weapon.adsAlpha > 0.55);
    this.elHitmarker.classList.toggle('active', this.hitmarkerTimer > 0);
    this.elMuzzleWarn.classList.toggle('hidden', this.muzzleWarnTimer <= 0);
    this.elReloadWrap.classList.toggle('hidden', !this.weapon.isReloading);
    if (this.weapon.isReloading) {
      this.elReloadFill.style.width = `${Math.round(this.weapon.reloadProgress * 100)}%`;
    }
    this.elDamageVig.style.opacity = this.damageFlashTimer > 0 ? String(Math.min(1, this.damageFlashTimer * 2.5)) : '0';
  }

  // Diagnostic/verification interface for automated playtesting & viewpoint capture
  private exposeDebugAPI(): void {
    (window as unknown as Record<string, unknown>).__relay09 = {
      getSnapshot: () => ({
        phase: this.phase,
        fps: Math.round(this.engine.getFps()),
        player: {
          x: Number(this.player.position.x.toFixed(3)),
          z: Number(this.player.position.z.toFixed(3)),
          eyeY: Number(this.player.currentEyeY.toFixed(3)),
          height: Number(this.player.currentHeight.toFixed(3)),
          hp: this.player.hp,
          crouching: this.player.isCrouching,
          forcedCrouch: this.player.forcedCrouchUnderLowCeiling,
          sprinting: this.player.isSprinting,
          yaw: Number(this.player.yaw.toFixed(3)),
          pitch: Number(this.player.pitch.toFixed(3))
        },
        weapon: {
          mag: this.weapon.mag,
          reserve: this.weapon.reserve,
          isADS: this.weapon.isADS,
          adsAlpha: Number(this.weapon.adsAlpha.toFixed(3)),
          fov: Number(this.camera.fov.toFixed(3)),
          isReloading: this.weapon.isReloading
        },
        robots: this.robots.map((r) => ({
          id: r.id,
          hp: r.hp,
          state: r.state,
          x: Number(r.root.position.x.toFixed(2)),
          z: Number(r.root.position.z.toFixed(2))
        }))
      }),
      startNoLock: () => {
        this.phase = 'playing';
        this.elOverlay.classList.add('hidden');
        this.elHud.classList.remove('hidden');
      },
      setPose: (x: number, z: number, yaw: number, pitch: number, ads = false, crouch = false) => {
        this.player.position.set(x, 0, z);
        this.player.yaw = yaw;
        this.player.pitch = pitch;
        this.player.isCrouching = crouch;
        this.player.currentHeight = crouch ? this.player.crouchHeight : this.player.standHeight;
        this.player.currentEyeY = crouch ? this.player.crouchEyeY : this.player.standEyeY;
        this.player.syncCamera(0);
        this.weapon.isADS = ads;
        this.weapon.adsAlpha = ads ? 1 : 0;
        this.weapon.update(0.016, 0, false);
        this.updateHUD();
      },
      setKey: (code: string, down: boolean) => this.player.setKey(code, down),
      fireOnce: () => this.performShot(),
      reload: () => this.weapon.startReload(),
      pause: () => this.pauseGame(),
      restart: () => this.restartMatch(),
      damagePlayer: (dmg: number) => {
        this.player.hp = Math.max(0, this.player.hp - dmg);
        if (this.player.hp <= 0 && this.phase === 'playing') this.endMatch(false);
        this.updateHUD();
      },
      killAllRobots: () => {
        for (const r of this.robots) {
          if (r.state !== 'dead') r.takeDamage(999);
        }
        if (this.phase === 'playing') this.endMatch(true);
        this.updateHUD();
      }
    };
  }
}
