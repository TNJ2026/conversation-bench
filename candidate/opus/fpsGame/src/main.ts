import "./style.css";
import {
  Engine,
  Scene,
  FreeCamera,
  Vector3,
  DirectionalLight,
  ShadowGenerator,
  Color3,
  Color4,
  DefaultRenderingPipeline,
  SSAO2RenderingPipeline,
  ImageProcessingConfiguration,
  MirrorTexture,
  Plane,
  MeshBuilder,
  StandardMaterial,
  PBRMaterial,
  FresnelParameters,
  Texture,
  AbstractMesh,
  Constants,
  SceneInstrumentation,
} from "@babylonjs/core";
import { createMaterials, Mats, MAX_LIGHTS } from "./materials";
import { buildLevel, LevelData } from "./level";
import { buildSky, SUN_DIR } from "./sky";
import { Snowfall } from "./snowfall";
import { Weapon } from "./weapon";
import { Robot, RobotHost } from "./robots";
import { FX } from "./fx";
import { Audio } from "./audio";
import { NavGrid, RayHit, Surface } from "./world";
import { canvasTexture } from "./textures";
import { ValueNoise, smooth } from "./noise";

type GameState = "loading" | "menu" | "playing" | "paused" | "won" | "lost";

const params = new URLSearchParams(location.search);
const TEST = params.has("test");
const DEBUG = params.has("debug");
// quality: "auto" (default, dynamic resolution), "high" or "low"
const QPARAM = params.get("q");
const QUALITY = QPARAM === "low" ? 0 : 1;
const AUTO_RES = QPARAM !== "high" && QPARAM !== "low";

const STAND_H = 1.75;
const CROUCH_H = 1.12;
const RADIUS = 0.34;
const MAG = 24;
const RESERVE = 96;

const $ = (id: string) => document.getElementById(id)!;

interface ShotInfo {
  aimPoint: Vector3;
  hitPoint: Vector3 | null;
  surface: string | null;
  robot: number | null;
  blocked: boolean;
  muzzle: Vector3;
  t: number;
}

class Game implements RobotHost {
  engine: Engine;
  scene!: Scene;
  camera!: FreeCamera;
  M!: Mats;
  L!: LevelData;
  world!: LevelData["world"];
  nav!: NavGrid;
  weapon!: Weapon;
  robotsArr: Robot[] = [];
  fx!: FX;
  audio = new Audio();
  snow!: Snowfall;
  sun!: DirectionalLight;
  shadow!: ShadowGenerator;
  mirror: MirrorTexture | null = null;
  pipeline!: DefaultRenderingPipeline;
  ssao: SSAO2RenderingPipeline | null = null;
  state: GameState = "loading";

  // player
  pos = new Vector3();
  vel = new Vector3();
  yaw = 0;
  pitch = 0;
  recoilPitch = 0;
  recoilYaw = 0;
  height = STAND_H;
  crouched = false;
  hp = 100;
  ammo = MAG;
  reserve = RESERVE;
  keys = new Set<string>();
  mouseL = false;
  mouseR = false;
  fireCD = 0;
  bloom = 0;
  stepDist = 0;
  bobPhase = 0;
  bobAmt = 0;
  lookDX = 0;
  lookDY = 0;
  hintT = 0;
  muzzleBlockedT = 0;
  hurtT = 0;
  hitMarkT = 0;
  dmgDirAngle = 0;
  dmgDirT = 0;
  timeScale = 1;
  camYOverride: number | null = null;
  freezeRobots = false;
  lastShot: ShotInfo | null = null;
  stats = { shots: 0, hits: 0, time: 0 };
  ceilingBlocked = false;
  private triggerHeld = false;
  private lockWanted = false;
  private fpsAcc = 0;
  private fpsN = 0;
  private fpsShow = 0;
  private puddleMeshes: AbstractMesh[] = [];
  instr: SceneInstrumentation | null = null;
  /** fraction of CSS-pixel resolution actually rendered (dynamic resolution) */
  renderScale = QPARAM === "low" ? 0.8 : 1;
  private dynT = 0;
  private dynAcc = 0;
  private dynN = 0;
  private dynSlow = 0;
  private dynCooldown = 0;
  private dynSteps = 0;
  private puddleVisible = true;

  applyRenderScale() {
    // never render above CSS-pixel density: Retina 2x/1.5x costs 2.2–4x the fill rate for little gain with FXAA
    this.engine.setHardwareScalingLevel(1 / this.renderScale);
  }

  /**
   * Resolution policy. Changing the render size reallocates every post-process target
   * (~70–110 ms hitch), so it must not oscillate during play:
   *  - calibrate once on the loading screen (see calibrateResolution)
   *  - in play, only step DOWN after 3 consecutive overloaded seconds, at most twice per round
   *  - never step back up mid-fight; restart / resume re-calibrates instead
   */
  private updateDynamicResolution(rawDtMs: number) {
    if (!AUTO_RES || this.state !== "playing") return;
    this.dynAcc += rawDtMs;
    this.dynN++;
    if (rawDtMs > 22) this.dynSlow++;
    this.dynT += rawDtMs;
    if (this.dynT < 1000) return;
    const avg = this.dynAcc / this.dynN;
    const slowFrac = this.dynSlow / this.dynN;
    this.dynT = this.dynAcc = this.dynN = this.dynSlow = 0;
    const over = avg > 20 || slowFrac > 0.15;
    this.dynCooldown = over ? this.dynCooldown + 1 : 0;
    if (this.dynCooldown >= 3 && this.dynSteps < 2 && this.renderScale > 0.6) {
      this.dynCooldown = 0;
      this.dynSteps++;
      this.renderScale = Math.max(0.6, +(this.renderScale - 0.15).toFixed(2));
      this.applyRenderScale();
    }
  }

  /** Render the real scene for a moment at candidate scales and keep the largest that holds ~60 fps. */
  private async calibrateResolution() {
    if (!AUTO_RES) return;
    const measure = async (frames: number) => {
      const t: number[] = [];
      let last = performance.now();
      for (let i = 0; i < frames; i++) {
        await new Promise((r) => requestAnimationFrame(r));
        const n = performance.now();
        t.push(n - last);
        last = n;
      }
      t.sort((a, b) => a - b);
      return t[Math.floor(t.length * 0.5)];
    };
    const target = 17.5; // ms; vsync at 60 Hz shows ~16.7 when we keep up
    for (const sc of [1, 0.85, 0.72, 0.6]) {
      this.renderScale = sc;
      this.applyRenderScale();
      await measure(6); // let the resize settle
      const med = await measure(24);
      if (med <= target) break;
    }
  }

  constructor(private canvas: HTMLCanvasElement) {
    this.engine = new Engine(canvas, true, { stencil: true, antialias: false, powerPreference: "high-performance", preserveDrawingBuffer: TEST }, true);
    this.applyRenderScale();
    window.addEventListener("resize", () => this.engine.resize());
  }

  async init() {
    const setLoad = (t: string) => {
      $("loadText").textContent = t;
      return new Promise((r) => setTimeout(r, 16));
    };
    if (this.engine.webGLVersion < 2) {
      $("loadText").textContent = "需要支持 WebGL 2 的桌面浏览器。";
      throw new Error("WebGL2 required");
    }
    const scene = (this.scene = new Scene(this.engine));
    scene.clearColor = new Color4(0.6, 0.65, 0.7, 1);
    scene.ambientColor = new Color3(0, 0, 0);
    scene.skipPointerMovePicking = true;
    scene.autoClear = true;
    // weapon is drawn in its own group with a cleared depth buffer (never clips into cover)
    scene.setRenderingAutoClearDepthStencil(1, true, true, true);

    const cam = (this.camera = new FreeCamera("cam", new Vector3(0, 1.62, -15), scene));
    cam.minZ = 0.02;
    cam.maxZ = 2000;
    cam.fov = 1.05;
    cam.inputs.clear();
    scene.activeCamera = cam;

    await setLoad("正在生成 PBR 材质（混凝土 / 货柜钢板 / 积雪 / 织物）…");
    this.M = createMaterials(scene);
    await setLoad("正在搭建堆场…");
    this.L = buildLevel(scene, this.M);
    this.world = this.L.world;
    await setLoad("正在生成天空、远山与林线…");
    const sky = buildSky(scene, this.M);

    // ----------------------------------------------------- lights & shadows
    const sun = (this.sun = new DirectionalLight("sun", SUN_DIR.clone(), scene));
    sun.position = SUN_DIR.scale(-45);
    sun.intensity = 2.1;
    sun.diffuse = new Color3(1.0, 0.93, 0.84);
    sun.specular = new Color3(1.0, 0.95, 0.88);
    sun.shadowMinZ = 1;
    sun.shadowMaxZ = 110;
    sun.autoUpdateExtends = true;
    const sg = (this.shadow = new ShadowGenerator(QUALITY ? 2048 : 1024, sun));
    sg.usePercentageCloserFiltering = true;
    sg.filteringQuality = QUALITY ? ShadowGenerator.QUALITY_MEDIUM : ShadowGenerator.QUALITY_LOW;
    sg.bias = 0.0012;
    sg.normalBias = 0.018;
    sg.darkness = 0.12;
    sg.transparencyShadow = false;
    for (const m of this.L.casters) sg.addShadowCaster(m, false);
    this.L.ground.receiveShadows = true;

    // ----------------------------------------------------- world systems
    this.nav = new NavGrid(this.world, 0.66, 1.45);
    this.fx = new FX(scene, this.world);
    await setLoad("正在组装 K-09 与巡逻机器人…");
    this.weapon = new Weapon(scene, cam, this.M);
    for (let i = 0; i < 4; i++) {
      const r = new Robot(scene, this.M, i, this.L.patrols[i], this);
      for (const m of r.meshes) sg.addShadowCaster(m, false);
      this.robotsArr.push(r);
    }
    this.snow = new Snowfall(scene, this.L.roofs, QUALITY ? 1 : 0.5);

    // ----------------------------------------------------- puddles with local planar reflection
    this.buildPuddles(sky.reflectables);

    // ----------------------------------------------------- post processing
    const pipe = (this.pipeline = new DefaultRenderingPipeline("pipe", true, scene, [cam]));
    pipe.samples = 1;
    pipe.fxaaEnabled = true;
    pipe.bloomEnabled = true;
    pipe.bloomThreshold = 0.92;
    pipe.bloomWeight = 0.28;
    pipe.bloomKernel = 32;
    pipe.bloomScale = 0.5;
    pipe.imageProcessingEnabled = true;
    const ip = pipe.imageProcessing;
    ip.toneMappingEnabled = true;
    ip.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
    ip.exposure = 1.25;
    ip.contrast = 1.18;
    ip.vignetteEnabled = true;
    ip.vignetteWeight = 1.6;
    ip.vignetteColor = new Color4(0.05, 0.07, 0.09, 1);
    ip.vignetteCameraFov = cam.fov;
    pipe.grainEnabled = false;
    pipe.sharpenEnabled = false;
    if (QUALITY) {
      const ssao = (this.ssao = new SSAO2RenderingPipeline("ssao", scene, { ssaoRatio: 0.5, blurRatio: 0.5 }, [cam], true));
      ssao.radius = 0.9;
      ssao.totalStrength = 1.15;
      ssao.base = 0.08;
      ssao.samples = 8;
      ssao.maxZ = 60;
      ssao.minZAspect = 0.4;
      ssao.expensiveBlur = false;
      ssao.bilateralSamples = 4;
      // the weapon (rendering group 1) and transparent layers stay out of the AO prepass
      const gbr = scene.geometryBufferRenderer;
      const skip = new Set<AbstractMesh>([...this.weapon.meshes, ...this.puddleMeshes, ...this.snow.layers.map((l) => l.mesh)]);
      if (gbr) gbr.renderList = scene.meshes.filter((m) => !skip.has(m) && !m.name.startsWith("indGlow") && !m.name.startsWith("sky") && !m.name.startsWith("ridge") && !m.name.startsWith("tree"));
    }

    await setLoad("正在预过滤 HDR 环境光…");
    // render while the IBL prefilter and shaders finish (both need the GPU to tick)
    this.engine.runRenderLoop(() => scene.render());
    const timeout = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
    await Promise.race([sky.envReady, timeout(8000)]);
    await setLoad("正在编译着色器…");
    await Promise.race([scene.whenReadyAsync(), timeout(20000)]);

    await setLoad("正在合成音效…");
    this.audio.init(); // builds noise / reverb buffers now instead of on the first click
    await setLoad("正在预热特效着色器…");
    await this.prewarm();
    await setLoad("正在根据显卡性能选择渲染分辨率…");
    this.camera.position.set(-1.5, 1.63, -6);
    this.camera.rotation.set(0.03, 0.2, 0);
    await this.calibrateResolution();

    this.instr = new SceneInstrumentation(scene);
    this.instr.captureFrameTime = true;
    this.bindInput();
    this.resetGame();
    scene.onBeforeRenderObservable.add(() => this.frame());
    $("loading").classList.add("hidden");
    this.setState("menu");
    (window as unknown as { __game: Game }).__game = this;
  }

  /**
   * First use of the muzzle flash, tracers, decals, particle kinds, robot kill state etc. used to
   * compile shaders mid-fight (180–470 ms hitches). Show them all once in front of the camera
   * while the loading screen is up, wait until everything is ready, then hide them again.
   */
  private async prewarm() {
    const cam = this.camera;
    const scene = this.scene;
    cam.position.set(0, 1.6, -9);
    cam.rotation.set(0.1, 0, 0);
    const front = new Vector3(0, 1.2, -6);
    this.weapon.fire();
    this.fx.impact("metal", front, new Vector3(0, 0, -1));
    this.fx.impact("concrete", front.add(new Vector3(0.5, 0, 0)), new Vector3(0, 0, -1));
    this.fx.impact("snow", front.add(new Vector3(-0.5, -1.1, 0)), new Vector3(0, 1, 0));
    this.fx.impact("robot", front, new Vector3(0, 0, -1));
    this.fx.muzzleSmoke(front, new Vector3(0, 0, 1));
    this.fx.killBurst(front);
    this.fx.smokeColumn(front);
    this.fx.burst("steam", front, new Vector3(0, 1, 0), 3);
    this.fx.tracer(new Vector3(-1, 1.4, -8), new Vector3(1, 1.2, 4), false);
    this.fx.tracer(new Vector3(1, 1.4, -8), new Vector3(-1, 1.2, 4), true);
    const debris = this.robotsArr[0].makeDebris(this.M);
    this.fx.spawnDebris(debris, front);
    for (const r of this.robotsArr) r.setIndicator("attack");
    // the puddle mirror renders with a clip plane — a separate shader variant per material.
    // Park a robot and live tracers right over a puddle in view so the mirror compiles them too.
    const pd = this.L.puddles[0];
    const r0 = this.robotsArr[0];
    r0.pos.set(pd.x, 0, pd.z + 1.2);
    r0.applyTransform();
    cam.position.set(pd.x, 0.9, pd.z - 4.5);
    cam.rotation.set(0.12, 0, 0);
    this.fx.tracer(new Vector3(pd.x - 1, 0.6, pd.z - 2), new Vector3(pd.x + 1, 0.4, pd.z + 3), false);
    this.fx.tracer(new Vector3(pd.x + 1, 0.6, pd.z - 2), new Vector3(pd.x - 1, 0.4, pd.z + 3), true);
    this.fx.killBurst(new Vector3(pd.x, 0.5, pd.z));
    this.updateMirrorVisibility();
    for (let i = 0; i < 8; i++) await new Promise((r) => requestAnimationFrame(r));
    // render real frames until every material / particle effect is compiled
    for (let i = 0; i < 6; i++) await new Promise((r) => requestAnimationFrame(r));
    await Promise.race([scene.whenReadyAsync(), new Promise((r) => setTimeout(r, 6000))]);
    for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r));
    // compile the main-pass variant for every mesh, including ones not yet in view
    const jobs: Promise<void>[] = [];
    for (const m of scene.meshes) if (m.material && m.getTotalVertices()) jobs.push(m.material.forceCompilationAsync(m).catch(() => {}));
    await Promise.race([Promise.all(jobs), new Promise((r) => setTimeout(r, 6000))]);
    for (const r of this.robotsArr) r.setIndicator("patrol");
    this.fx.clearDebris();
    this.fx.reset();
    this.weapon.reset();
  }

  // ===================================================================== puddles
  private buildPuddles(skyRefl: AbstractMesh[]) {
    const scene = this.scene;
    const mirror = (this.mirror = new MirrorTexture("puddleMirror", QUALITY ? 384 : 256, scene, true));
    mirror.mirrorPlane = new Plane(0, -1, 0, 0.012);
    // refreshing every 2nd frame produced alternating long/short frames (visible judder);
    // a smaller texture rendered every frame is both smoother and cheaper overall
    mirror.refreshRate = 1;
    mirror.adaptiveBlurKernel = 0;
    mirror.blurKernel = 4;
    // only what can actually appear in a puddle at ground level: yard geometry, robots, sky dome
    const list: AbstractMesh[] = [...this.L.reflectables.filter((m) => !m.name.includes("snow")), ...skyRefl.slice(0, 1)];
    for (const r of this.robotsArr) list.push(...r.meshes);
    mirror.renderList = list;
    mirror.level = 1;

    const N = new ValueNoise(5);
    const maskTex = (seed: number) =>
      canvasTexture(this.scene, "puddleMask" + seed, 256, 256, (ctx, w, h) => {
        const img = ctx.createImageData(w, h);
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++) {
            const u = x / w - 0.5,
              v = y / h - 0.5;
            const r = Math.hypot(u, v) * 2;
            const n = N.fbm(x / w + seed, y / h, 4, 4);
            const water = smooth(0.92, 0.7, r + (n - 0.5) * 0.55);
            const k = (y * w + x) * 4;
            img.data[k] = img.data[k + 1] = img.data[k + 2] = 255;
            img.data[k + 3] = water * 255;
          }
        ctx.putImageData(img, 0, 0);
      }, false, true);
    const iceTex = (seed: number) =>
      canvasTexture(this.scene, "puddleIce" + seed, 256, 256, (ctx, w, h) => {
        const img = ctx.createImageData(w, h);
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++) {
            const u = x / w - 0.5,
              v = y / h - 0.5;
            const r = Math.hypot(u, v) * 2;
            const n = N.fbm(x / w + seed, y / h, 4, 4);
            const f = N.fbm(x / w + seed * 3, y / h, 16, 3);
            // slush ring breaking the water's edge + floating ice plates
            const edge = smooth(0.55, 0.78, r + (n - 0.5) * 0.55) * smooth(1.02, 0.85, r + (n - 0.5) * 0.55);
            const slush = edge * smooth(0.42, 0.62, f);
            const plate = smooth(0.7, 0.74, f) * smooth(0.75, 0.4, r);
            const a = Math.max(slush, plate * 0.85);
            const k = (y * w + x) * 4;
            const c = plate > slush ? 205 : 160 + f * 50;
            img.data[k] = c * 0.97;
            img.data[k + 1] = c;
            img.data[k + 2] = c * 1.04;
            img.data[k + 3] = a * 255;
          }
        ctx.putImageData(img, 0, 0);
      }, true, true);
    const masks = [maskTex(1), maskTex(2)];
    const ices = [iceTex(1), iceTex(2)];
    this.L.puddles.forEach((p, i) => {
      const water = MeshBuilder.CreateGround("puddle" + i, { width: p.rx * 2.3, height: p.rz * 2.3 }, scene);
      water.position.set(p.x, 0.012, p.z);
      const wm = new StandardMaterial("puddleMat" + i, scene);
      wm.diffuseColor = new Color3(0.015, 0.017, 0.02);
      wm.specularColor = new Color3(0.6, 0.62, 0.65);
      wm.specularPower = 256;
      wm.reflectionTexture = mirror;
      wm.reflectionFresnelParameters = new FresnelParameters();
      wm.reflectionFresnelParameters.leftColor = new Color3(1, 1, 1);
      wm.reflectionFresnelParameters.rightColor = new Color3(0.32, 0.33, 0.35);
      wm.reflectionFresnelParameters.bias = 0.12;
      wm.reflectionFresnelParameters.power = 1.6;
      wm.opacityTexture = masks[i % 2];
      wm.maxSimultaneousLights = MAX_LIGHTS;
      water.material = wm;
      water.receiveShadows = true;
      water.alphaIndex = 5;
      const ice = MeshBuilder.CreateGround("puddleIce" + i, { width: p.rx * 2.3, height: p.rz * 2.3 }, scene);
      ice.position.set(p.x, 0.016, p.z);
      const im = new PBRMaterial("puddleIceMat" + i, scene);
      im.albedoTexture = ices[i % 2];
      im.useAlphaFromAlbedoTexture = true;
      im.albedoTexture.hasAlpha = true;
      im.roughness = 0.55;
      im.metallic = 0;
      im.maxSimultaneousLights = MAX_LIGHTS;
      im.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
      ice.material = im;
      ice.receiveShadows = true;
      ice.alphaIndex = 6;
      this.puddleMeshes.push(water, ice);
    });
  }

  // ===================================================================== input
  private bindInput() {
    const c = this.canvas;
    document.addEventListener("keydown", (e) => {
      if (this.state === "won" || this.state === "lost") {
        if (e.code === "Enter") this.restart();
        return;
      }
      if (e.code === "Escape" && this.state === "playing") {
        this.pause("已暂停");
        if (document.pointerLockElement) document.exitPointerLock();
        return;
      }
      if (this.state !== "playing") return;
      // keep browser shortcuts (ctrl+s, ctrl+d…) from firing while crouching
      if (e.ctrlKey || ["Space", "Tab", "KeyW", "KeyA", "KeyS", "KeyD", "KeyR", "KeyC", "ShiftLeft", "ControlLeft", "ControlRight"].includes(e.code)) e.preventDefault();
      this.keys.add(e.code);
      if (e.code === "KeyR") this.tryReload();
    });
    document.addEventListener("keyup", (e) => {
      this.keys.delete(e.code);
    });
    c.addEventListener("contextmenu", (e) => e.preventDefault());
    // Babylon prevents default on pointerdown, so legacy mouse events never fire: track the
    // pointer button mask instead (also covers chorded presses like holding RMB while firing).
    const buttons = (e: PointerEvent) => {
      if (this.state !== "playing") return;
      const l = (e.buttons & 1) !== 0;
      if (l && !this.mouseL) this.triggerHeld = false;
      this.mouseL = l;
      this.mouseR = (e.buttons & 2) !== 0;
    };
    document.addEventListener("pointerdown", buttons, true);
    document.addEventListener("pointerup", buttons, true);
    document.addEventListener("pointermove", buttons, true);
    document.addEventListener("mousemove", (e) => {
      if (this.state !== "playing" || !document.pointerLockElement) return;
      this.look(e.movementX, e.movementY);
    });
    document.addEventListener("pointerlockchange", () => {
      if (document.pointerLockElement === c) {
        if (this.lockWanted) {
          this.lockWanted = false;
          this.setState("playing");
        }
      } else if (this.state === "playing" && !TEST) {
        this.pause("鼠标已释放（Esc）");
      }
    });
    document.addEventListener("pointerlockerror", () => {
      $("pauseReason").textContent = "浏览器拒绝了鼠标锁定，请稍候再点击继续。";
    });
    window.addEventListener("blur", () => {
      if (this.state === "playing") this.pause("窗口失去焦点，已自动暂停");
      this.clearInput();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && this.state === "playing") this.pause("窗口已切换，已自动暂停");
      this.clearInput();
    });
    $("startBtn").addEventListener("click", () => this.begin(true));
    $("resumeBtn").addEventListener("click", () => this.begin(false));
    $("restartBtn").addEventListener("click", () => this.restart());
    $("restartBtn2").addEventListener("click", () => this.restart());
  }

  clearInput() {
    this.keys.clear();
    this.mouseL = this.mouseR = false;
  }

  look(dx: number, dy: number) {
    const sens = 0.0022 * (1 - this.weapon.ads * 0.45) * (this.camera.fov / 1.05);
    this.yaw += dx * sens;
    this.pitch += dy * sens;
    this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch));
    this.lookDX += dx;
    this.lookDY += dy;
  }

  /** start / resume: request pointer lock (and fullscreen + keyboard lock if enabled) */
  begin(first: boolean) {
    this.audio.init();
    if (first) this.resetGame();
    if (TEST) {
      this.setState("playing");
      return;
    }
    this.lockWanted = true;
    const full = ($("optFull") as HTMLInputElement).checked;
    if (full && !document.fullscreenElement) {
      document.documentElement
        .requestFullscreen()
        .then(() => (navigator as unknown as { keyboard?: { lock(k?: string[]): Promise<void> } }).keyboard?.lock().catch(() => {}))
        .catch(() => {});
    }
    const req = this.canvas.requestPointerLock({ unadjustedMovement: true } as never) as unknown as Promise<void> | undefined;
    if (req && typeof req.catch === "function") req.catch(() => this.canvas.requestPointerLock());
    this.canvas.focus();
  }

  pause(reason: string) {
    if (this.state !== "playing") return;
    $("pauseReason").textContent = reason + " · 点击继续将重新锁定鼠标。";
    this.clearInput();
    this.setState("paused");
  }

  setState(s: GameState) {
    this.state = s;
    $("menu").classList.toggle("hidden", s !== "menu");
    $("pause").classList.toggle("hidden", s !== "paused");
    $("result").classList.toggle("hidden", s !== "won" && s !== "lost");
    $("hud").classList.toggle("hidden", s === "loading" || s === "menu");
    this.audio.setPaused(s === "paused");
    if (s !== "playing" && document.pointerLockElement && (s === "won" || s === "lost")) document.exitPointerLock();
  }

  restart() {
    this.resetGame();
    this.begin(false);
  }

  resetGame() {
    const sp = this.L.spawn;
    this.pos.set(sp.x, 0, sp.z);
    this.vel.set(0, 0, 0);
    this.yaw = sp.yaw;
    this.pitch = 0.02;
    this.recoilPitch = this.recoilYaw = 0;
    this.height = STAND_H;
    this.crouched = false;
    this.hp = 100;
    this.ammo = MAG;
    this.reserve = RESERVE;
    this.fireCD = 0;
    this.bloom = 0;
    this.hurtT = 0;
    this.stats = { shots: 0, hits: 0, time: 0 };
    this.weapon.reset();
    this.fx.clearDebris();
    this.dynSteps = 0;
    this.dynCooldown = 0;
    for (const r of this.robotsArr) r.reset();
    this.clearInput();
    this.updateCamera(0);
    this.updateHUD();
  }

  // ===================================================================== RobotHost
  playerEye() {
    return new Vector3(this.pos.x, this.height - 0.12, this.pos.z);
  }
  playerChest() {
    return new Vector3(this.pos.x, this.height * 0.62, this.pos.z);
  }
  playerRadius() {
    return RADIUS;
  }
  playerHeight() {
    return this.height;
  }
  playerPos() {
    return this.pos;
  }
  robots() {
    return this.robotsArr;
  }
  damagePlayer(amount: number, from: Vector3) {
    if (this.state !== "playing") return;
    this.hp = Math.max(0, this.hp - amount);
    this.hurtT = 0.45;
    this.audio.hurt();
    const d = from.subtract(this.pos);
    this.dmgDirAngle = Math.atan2(d.x, d.z) - this.yaw;
    this.dmgDirT = 1.2;
    if (this.hp <= 0) this.endGame(false);
  }
  onRobotFire(from: Vector3, to: Vector3, hitPlayer: boolean, surface: string | null, normal: Vector3 | null) {
    this.fx.tracer(from, to, true);
    this.audio.robotGun(from);
    this.fx.muzzleSmoke(from, to.subtract(from).normalize());
    if (!hitPlayer && surface && normal) {
      this.fx.impact(surface, to, normal);
      if (Vector3.Distance(to, this.pos) < 12) this.audio.impact(surface as never, to);
    }
    // near-miss whiz
    if (!hitPlayer) {
      const eye = this.playerEye();
      const dir = to.subtract(from).normalize();
      const t = Vector3.Dot(eye.subtract(from), dir);
      if (t > 0 && t < Vector3.Distance(from, to)) {
        const closest = from.add(dir.scale(t));
        if (Vector3.Distance(closest, eye) < 1.2) this.audio.whiz(closest);
      }
    }
  }
  onAlert(r: Robot) {
    this.audio.alert(r.sensorWorld());
    this.audio.servo(r.sensorWorld());
  }
  onKilled(r: Robot) {
    const p = r.pos.add(new Vector3(0, 0.8, 0));
    this.fx.killBurst(p);
    this.fx.spawnDebris(r.makeDebris(this.M), p);
    this.audio.robotDeath(p);
    if (this.robotsArr.every((x) => !x.alive)) setTimeout(() => this.state === "playing" && this.endGame(true), 1200);
  }

  endGame(win: boolean) {
    this.setState(win ? "won" : "lost");
    this.audio.ui(win);
    const acc = this.stats.shots ? Math.round((this.stats.hits / this.stats.shots) * 100) : 0;
    $("resultTitle").textContent = win ? "堆场已肃清" : "行动失败";
    $("resultText").textContent = win
      ? `四台巡逻机器人全部停机。用时 ${this.stats.time.toFixed(1)} 秒 · 命中率 ${acc}% · 剩余生命 ${this.hp}`
      : `你倒在了风雪里。已击毁 ${this.robotsArr.filter((r) => !r.alive).length} / 4 台 · 命中率 ${acc}%`;
    if (document.pointerLockElement) document.exitPointerLock();
  }

  // ===================================================================== combat
  private traceAll(o: Vector3, d: Vector3, max: number): RayHit | null {
    let best = this.world.raycast(o, d, max);
    for (const r of this.robotsArr) {
      const h = r.raycast(o, d, best ? best.t : max);
      if (h && (!best || h.t < best.t)) best = { t: h.t, point: o.add(d.scale(h.t)), normal: h.n, surface: "robot", robotIndex: r.index, weak: h.weak };
    }
    return best;
  }

  private tryReload() {
    if (this.weapon.reloading || this.ammo >= MAG || this.reserve <= 0) return;
    this.weapon.startReload();
    this.audio.reload();
  }

  private fire() {
    const cam = this.camera;
    this.ammo--;
    this.stats.shots++;
    this.fireCD = 0.1;
    const eye = cam.globalPosition.clone();
    const fwd = cam.getDirection(Vector3.Forward());
    const right = cam.getDirection(Vector3.Right());
    const up = cam.getDirection(Vector3.Up());
    const moving = Math.hypot(this.vel.x, this.vel.z);
    const spread = (0.016 * (1 - this.weapon.ads) + 0.0015 + moving * 0.0035 * (1 - this.weapon.ads * 0.7) + this.bloom * 0.012) * (this.crouched ? 0.7 : 1);
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(Math.random()) * spread;
    const dir = fwd.add(right.scale(Math.cos(a) * r)).add(up.scale(Math.sin(a) * r)).normalize();
    this.bloom = Math.min(1, this.bloom + 0.22);

    // 1) aim point from the centre of view
    const aimHit = this.traceAll(eye, dir, 250);
    const aimPoint = aimHit ? aimHit.point : eye.add(dir.scale(250));
    // 2) the bullet physically leaves the muzzle: check chamber->muzzle, then muzzle->aim point
    const muzzle = this.weapon.muzzle.getAbsolutePosition().clone();
    const chamber = this.weapon.chamber.getAbsolutePosition().clone();
    let hit: RayHit | null = null;
    let blocked = false;
    const seg1 = muzzle.subtract(chamber);
    const l1 = seg1.length();
    const h1 = this.traceAll(chamber, seg1.normalize(), l1);
    if (h1) {
      hit = h1;
      blocked = true;
    } else {
      const seg2 = aimPoint.subtract(muzzle);
      const l2 = seg2.length();
      const d2 = seg2.normalize();
      const h2 = this.traceAll(muzzle, d2, Math.max(0, l2 - 0.03));
      if (h2) {
        hit = h2;
        const same = aimHit && ((h2.robotIndex !== undefined && h2.robotIndex === aimHit.robotIndex) || (h2.box && h2.box === aimHit.box));
        // only obstacles right in front of the muzzle count as "muzzle blocked" (far parallax is normal)
        blocked = !same && Vector3.Distance(h2.point, aimPoint) > 0.25 && Vector3.Distance(h2.point, muzzle) < 3.0;
      } else hit = aimHit;
    }
    if (blocked) {
      this.muzzleBlockedT = 0.7;
      this.showHint("枪口受阻 · 子弹打在近处掩体上", 0.9);
    }
    this.weapon.fire();
    this.audio.rifle();
    // recoil: view kick (recovering) + slight horizontal wander
    const kick = 0.011 * (1 - this.weapon.ads * 0.4) * (this.crouched ? 0.75 : 1);
    this.recoilPitch += kick;
    this.recoilYaw += (Math.random() - 0.4) * 0.004;
    this.fx.muzzleSmoke(muzzle, dir);
    const end = hit ? hit.point : aimPoint;
    if (Vector3.Distance(muzzle, end) > 1.0) this.fx.tracer(muzzle.add(dir.scale(0.3)), end, false);
    this.lastShot = { aimPoint, hitPoint: hit ? hit.point : null, surface: hit ? hit.surface : null, robot: hit?.robotIndex ?? null, blocked, muzzle, t: performance.now() };
    if (hit) {
      this.fx.impact(hit.surface, hit.point, hit.normal);
      this.audio.impact(hit.surface as "metal" | "concrete" | "snow" | "robot", hit.point);
      if (hit.robotIndex !== undefined) {
        const robot = this.robotsArr[hit.robotIndex];
        if (robot.alive) {
          this.stats.hits++;
          robot.takeHit(hit.weak ? 55 : 25, this.pos);
          this.hitMarkT = 0.18;
          $("hitmarker").classList.toggle("kill", !robot.alive);
          this.audio.hitMarker();
        }
      }
    }
    // gunshots are loud: robots within earshot investigate
    for (const rb of this.robotsArr) {
      if (rb.alive && rb.state === "patrol" && Vector3.Distance(rb.pos, this.pos) < 16) {
        rb.hear(this.pos);
      }
    }
  }

  showHint(t: string, dur = 1.2) {
    $("hint").textContent = t;
    this.hintT = dur;
  }

  // ===================================================================== per-frame
  private frame() {
    const rawDt = Math.min(0.05, this.engine.getDeltaTime() / 1000);
    const dt = rawDt * this.timeScale;
    this.fpsAcc += rawDt;
    this.fpsN++;
    if (this.fpsAcc > 0.5) {
      this.fpsShow = this.fpsN / this.fpsAcc;
      this.fpsAcc = 0;
      this.fpsN = 0;
    }
    if (this.state === "playing") {
      this.stats.time += dt;
      this.updatePlayer(dt);
      if (!this.freezeRobots) for (const r of this.robotsArr) r.update(dt);
      else for (const r of this.robotsArr) if (!r.alive) r.update(dt);
      for (const r of this.robotsArr) {
        if (r.alive || r.smokeT > 9) continue;
        if (Math.floor(r.smokeT * 2.5) !== Math.floor((r.smokeT - dt) * 2.5)) this.fx.smokeColumn(r.pos.add(new Vector3(0, 0.9, 0)));
      }
    }
    this.updateCamera(dt);
    this.updateMirrorVisibility();
    this.updateDynamicResolution(rawDt * 1000);
    this.snow.update(this.state === "paused" ? 0 : rawDt, this.camera);
    if (this.state !== "paused") this.fx.update(dt);
    this.audio.setListener(this.camera.globalPosition, this.camera.getDirection(Vector3.Right()));
    this.updateHUD();
    this.lookDX = this.lookDY = 0;
  }

  private updateMirrorVisibility() {
    if (!this.mirror) return;
    this.camera.computeWorldMatrix();
    const vis = this.puddleMeshes.some((m, i) => i % 2 === 0 && this.camera.isInFrustum(m));
    if (vis === this.puddleVisible) return;
    this.puddleVisible = vis;
    const list = this.scene.customRenderTargets;
    const i = list.indexOf(this.mirror);
    if (vis && i < 0) list.push(this.mirror);
    else if (!vis && i >= 0) list.splice(i, 1);
  }

  private updatePlayer(dt: number) {
    const k = this.keys;
    const fwdIn = (k.has("KeyW") ? 1 : 0) - (k.has("KeyS") ? 1 : 0);
    const strIn = (k.has("KeyD") ? 1 : 0) - (k.has("KeyA") ? 1 : 0);
    const wantCrouch = k.has("ControlLeft") || k.has("ControlRight") || k.has("KeyC");
    // ---- crouch / stand with low-ceiling check
    this.ceilingBlocked = false;
    if (wantCrouch) this.crouched = true;
    else if (this.crouched) {
      const ceil = this.world.ceilingAt(this.pos.x, this.pos.z, RADIUS);
      const blocked = ceil < STAND_H + 0.05 || this.world.circleBlocked(this.pos.x, this.pos.z, RADIUS - 0.02, this.height - 0.3, STAND_H + 0.02);
      if (blocked) this.ceilingBlocked = true;
      else this.crouched = false;
    }
    const targetH = this.crouched ? CROUCH_H : STAND_H;
    this.height += (targetH - this.height) * Math.min(1, dt * 12);
    if (Math.abs(this.height - targetH) < 0.002) this.height = targetH;

    const aiming = this.mouseR && !this.weapon.reloading;
    const sprint = k.has("ShiftLeft") || k.has("ShiftRight");
    const sprinting = sprint && fwdIn > 0 && !this.crouched && !aiming && !this.mouseL;
    let maxSpeed = sprinting ? 6.6 : 4.2;
    if (this.crouched) maxSpeed = 2.1;
    else if (aiming) maxSpeed = 2.7;
    const sin = Math.sin(this.yaw),
      cos = Math.cos(this.yaw);
    let wx = sin * fwdIn + cos * strIn;
    let wz = cos * fwdIn - sin * strIn;
    const wl = Math.hypot(wx, wz);
    if (wl > 0) {
      wx /= wl;
      wz /= wl;
    }
    const tx = wx * maxSpeed,
      tz = wz * maxSpeed;
    const accel = wl > 0 ? 24 : 30;
    const dvx = tx - this.vel.x,
      dvz = tz - this.vel.z;
    const dl = Math.hypot(dvx, dvz);
    const step = Math.min(dl, accel * dt);
    if (dl > 0) {
      this.vel.x += (dvx / dl) * step;
      this.vel.z += (dvz / dl) * step;
    }
    const prev = this.pos.clone();
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    const col = this.world.collideCircle(this.pos, RADIUS, 0, this.height);
    // robots are solid too
    for (const r of this.robotsArr) {
      const dx = this.pos.x - r.pos.x,
        dz = this.pos.z - r.pos.z;
      const d = Math.hypot(dx, dz);
      const min = RADIUS + 0.62;
      if (d < min && d > 1e-4) {
        this.pos.x += (dx / d) * (min - d);
        this.pos.z += (dz / d) * (min - d);
      }
    }
    if (col.hit) {
      // slide: remove the velocity component going into the obstacle
      const vn = this.vel.x * col.nx + this.vel.z * col.nz;
      if (vn < 0) {
        this.vel.x -= col.nx * vn;
        this.vel.z -= col.nz * vn;
      }
    }
    const moved = Math.hypot(this.pos.x - prev.x, this.pos.z - prev.z);
    const speed = moved / Math.max(dt, 1e-4);
    // footsteps & bob
    this.stepDist += moved;
    const stride = sprinting ? 1.0 : this.crouched ? 0.6 : 0.78;
    if (this.stepDist > stride) {
      this.stepDist = 0;
      this.audio.step(sprinting, this.crouched);
    }
    this.bobPhase += moved * (sprinting ? 2.9 : 3.6);
    this.bobAmt += (Math.min(1, speed / 4.2) - this.bobAmt) * Math.min(1, dt * 8);

    // ---- weapon
    this.fireCD -= dt;
    this.bloom = Math.max(0, this.bloom - dt * 2.2);
    if (this.mouseL && !sprinting) {
      if (this.weapon.reloading) {
        /* wait */
      } else if (this.ammo > 0) {
        if (this.fireCD <= 0) this.fire();
      } else if (!this.triggerHeld) {
        this.audio.dryFire();
        this.showHint(this.reserve > 0 ? "空仓 · 按 R 换弹" : "弹药耗尽", 1.4);
        this.triggerHeld = true;
      }
    }
    if (!this.mouseL) this.triggerHeld = false;
    // muzzle blocked check (lowers the weapon slightly when pressed against cover)
    this.muzzleBlockedT = Math.max(0, this.muzzleBlockedT - dt);
    const done = this.weapon.update(dt, {
      aiming,
      moving: Math.min(1, speed / 4.2),
      sprint: sprinting,
      lookDX: this.lookDX,
      lookDY: this.lookDY,
      crouch: this.crouched,
      muzzleBlocked: this.muzzleBlockedT,
    });
    if (done) {
      const need = MAG - this.ammo;
      const take = Math.min(need, this.reserve);
      this.ammo += take;
      this.reserve -= take;
    }
    // recoil recovery
    this.recoilPitch *= Math.exp(-dt * 9);
    this.recoilYaw *= Math.exp(-dt * 7);
    this.hurtT = Math.max(0, this.hurtT - dt);
    this.dmgDirT = Math.max(0, this.dmgDirT - dt);
    this.hitMarkT = Math.max(0, this.hitMarkT - dt);
    this.hintT = Math.max(0, this.hintT - dt);
    if (this.ceilingBlocked && wantCrouch === false && this.hintT <= 0) this.showHint("头顶低矮 · 无法起身", 0.3);
  }

  private updateCamera(dt: number) {
    const cam = this.camera;
    const bob = Math.sin(this.bobPhase) * 0.016 * this.bobAmt * (1 - this.weapon.ads * 0.8);
    const bobX = Math.cos(this.bobPhase * 0.5) * 0.012 * this.bobAmt * (1 - this.weapon.ads * 0.8);
    const eyeH = this.camYOverride ?? this.height - 0.12;
    cam.position.set(this.pos.x + Math.cos(this.yaw) * bobX, eyeH + bob, this.pos.z - Math.sin(this.yaw) * bobX);
    cam.rotation.set(this.pitch - this.recoilPitch, this.yaw + this.recoilYaw, 0);
    // ADS: smoothly narrow the FOV
    const fovT = 1.05 - this.weapon.ads * 0.36;
    cam.fov += (fovT - cam.fov) * Math.min(1, dt * 14 || 1);
    void dt;
  }

  private hudCache = "";
  private hudFxCache = "";
  private updateHUD() {
    const ads = this.weapon.ads;
    const ch = $("crosshair");
    const moving = Math.hypot(this.vel.x, this.vel.z);
    const gap = 7 + (moving * 1.6 + this.bloom * 12) * (1 - ads);
    const alert = this.robotsArr.some((r) => r.state === "attack" || r.state === "alert");
    const fx = [
      gap.toFixed(0),
      Math.max(0, 1 - ads * 2.2).toFixed(2),
      this.muzzleBlockedT > 0,
      this.hitMarkT > 0,
      this.hintT > 0,
      Math.min(1, this.hurtT * 2 + (this.hp < 35 ? 0.35 : 0)).toFixed(2),
      Math.min(1, this.dmgDirT).toFixed(2),
      this.dmgDirAngle.toFixed(2),
      alert && this.state === "playing",
    ].join("|");
    if (fx !== this.hudFxCache) {
      this.hudFxCache = fx;
      ch.style.setProperty("--g", gap.toFixed(0) + "px");
      ch.style.opacity = Math.max(0, 1 - ads * 2.2).toFixed(2);
      ch.classList.toggle("blocked", this.muzzleBlockedT > 0);
      $("hitmarker").style.opacity = this.hitMarkT > 0 ? "1" : "0";
      $("hint").style.opacity = this.hintT > 0 ? "1" : "0";
      $("vignette").style.opacity = Math.min(1, this.hurtT * 2 + (this.hp < 35 ? 0.35 : 0)).toFixed(2);
      const dd = $("dmgDir");
      dd.style.opacity = Math.min(1, this.dmgDirT).toFixed(2);
      dd.style.transform = `rotate(${this.dmgDirAngle.toFixed(2)}rad)`;
      $("alertTag").style.opacity = alert && this.state === "playing" ? "1" : "0";
    }
    const alive = this.robotsArr.filter((r) => r.alive).length;
    const rel = this.weapon.reloading ? Math.min(1, this.weapon.reloadT / this.weapon.reloadDur) : -1;
    const key = `${Math.ceil(this.hp)}|${this.ammo}|${this.reserve}|${alive}|${rel.toFixed(2)}|${this.crouched}|${this.ceilingBlocked}`;
    if (key !== this.hudCache) {
      this.hudCache = key;
      $("hpVal").textContent = String(Math.ceil(this.hp));
      ($("hpBar") as HTMLElement).style.width = this.hp + "%";
      $("hpPanel").classList.toggle("low", this.hp < 35);
      $("ammoVal").textContent = String(this.ammo);
      $("reserveVal").textContent = String(this.reserve);
      $("ammoPanel").classList.toggle("empty", this.ammo === 0);
      $("enemyVal").textContent = String(alive);
      const rb = $("reloadBar");
      rb.style.opacity = rel >= 0 ? "1" : "0";
      (rb.firstElementChild as HTMLElement).style.width = Math.max(0, rel) * 100 + "%";
      $("stance").textContent = this.crouched ? (this.ceilingBlocked ? "▼ 蹲姿 · 头顶受限" : "▼ 蹲姿") : "";
    }
    if (DEBUG) {
      const p = this.pos;
      $("perf").textContent =
        `${this.fpsShow.toFixed(0)} fps · draws ${this.instr?.drawCallsCounter.lastSecAverage.toFixed(0) ?? "-"} · ${(this.instr?.frameTimeCounter.lastSecAverage ?? 0).toFixed(1)} ms\n` +
        `pos ${p.x.toFixed(2)}, ${p.z.toFixed(2)} · h ${this.height.toFixed(2)} · res ${Math.round(this.renderScale * 100)}% ${this.engine.getRenderWidth()}×${this.engine.getRenderHeight()}\n` +
        `particles ${this.fx.totalParticles} · flakes ${this.snow.count}\n` +
        this.robotsArr.map((r) => `R${r.index} ${r.state} ${r.hp}`).join("  ");
    }
  }

  // ===================================================================== debug / automated verification API
  debug = {
    teleport: (x: number, z: number, yaw: number, pitch = 0) => {
      this.pos.set(x, 0, z);
      this.vel.set(0, 0, 0);
      this.yaw = yaw;
      this.pitch = pitch;
      this.updateCamera(0);
    },
    snapshot: () => ({
      state: this.state,
      hp: this.hp,
      ammo: this.ammo,
      reserve: this.reserve,
      pos: { x: +this.pos.x.toFixed(3), z: +this.pos.z.toFixed(3) },
      vel: Math.hypot(this.vel.x, this.vel.z),
      height: +this.height.toFixed(3),
      crouched: this.crouched,
      ceilingBlocked: this.ceilingBlocked,
      ads: +this.weapon.ads.toFixed(3),
      fov: +this.camera.fov.toFixed(3),
      reloading: this.weapon.reloading,
      lastShot: this.lastShot && {
        blocked: this.lastShot.blocked,
        surface: this.lastShot.surface,
        robot: this.lastShot.robot,
        hit: this.lastShot.hitPoint && { x: +this.lastShot.hitPoint.x.toFixed(2), y: +this.lastShot.hitPoint.y.toFixed(2), z: +this.lastShot.hitPoint.z.toFixed(2) },
        aim: { x: +this.lastShot.aimPoint.x.toFixed(2), y: +this.lastShot.aimPoint.y.toFixed(2), z: +this.lastShot.aimPoint.z.toFixed(2) },
      },
      robots: this.robotsArr.map((r) => ({ state: r.state, hp: r.hp, x: +r.pos.x.toFixed(2), z: +r.pos.z.toFixed(2), sees: r.debugCanSee, shots: r.shotsFired, indicator: r.indicatorMat.emissiveColor.r })),
      pointerLocked: !!document.pointerLockElement,
      fps: this.fpsShow,
      renderScale: this.renderScale,
    }),
    setRobot: (i: number, x: number, z: number, heading: number) => {
      const r = this.robotsArr[i];
      r.pos.set(x, 0, z);
      r.heading = heading;
      r.applyTransform();
    },
    parkRobots: (except: number[] = []) => {
      // move robots out of play (for isolated tests)
      this.robotsArr.forEach((r, i) => {
        if (except.includes(i)) return;
        r.pos.set(-11.4 + i * 0.01, 0, -16.6 + 0);
      });
    },
    lookAt: (x: number, y: number, z: number) => {
      const e = this.camera.globalPosition;
      const d = new Vector3(x - e.x, y - e.y, z - e.z);
      this.yaw = Math.atan2(d.x, d.z);
      this.pitch = -Math.atan2(d.y, Math.hypot(d.x, d.z));
      this.updateCamera(0);
    },
    look: (dx: number, dy: number) => this.look(dx, dy),
    shootRaw: () => this.fire(),
    world: () => this.world,
    game: this,
  };
}

const game = new Game(document.getElementById("game") as HTMLCanvasElement);
game.init().catch((e) => {
  console.error(e);
  $("loadText").textContent = "初始化失败：" + (e?.message ?? e);
});

void Texture;
void Constants;
void smooth;
export type { Surface };
