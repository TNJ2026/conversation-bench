// Tracked patrol robots: model (tracks + road wheels + turret bearing + sensor head), AI state machine
// (patrol → alert → attack → search → patrol), shared-cover hitscan fire, hit / kill feedback.
import {
  Scene,
  TransformNode,
  Mesh,
  MeshBuilder,
  Vector3,
  Color3,
  PBRMaterial,
  StandardMaterial,
  AbstractMesh,
  Matrix,
  DynamicTexture,
} from "@babylonjs/core";
import { Mats, sharedCopy } from "./materials";
import { uvBox, mergeChildren } from "./geo";
import { World, NavGrid, rayBox } from "./world";
import { radialTexture } from "./textures";

export type RobotState = "patrol" | "alert" | "attack" | "search" | "dead";

export interface RobotHost {
  world: World;
  nav: NavGrid;
  playerEye(): Vector3;
  playerChest(): Vector3;
  playerRadius(): number;
  playerHeight(): number;
  playerPos(): Vector3;
  damagePlayer(amount: number, from: Vector3): void;
  onRobotFire(from: Vector3, to: Vector3, hitPlayer: boolean, hitSurface: string | null, normal: Vector3 | null): void;
  onAlert(r: Robot): void;
  onKilled(r: Robot): void;
  robots(): Robot[];
}

const RADIUS = 0.62;
const HEIGHT = 1.42;
const SENSOR_Y = 1.3;
const VIEW_DIST = 27;
const FOV_COS = Math.cos((62 * Math.PI) / 180);
const ALERT_TIME = 0.75;

let sharedTex: { glow: import("@babylonjs/core").Texture } | null = null;

export class Robot {
  root: TransformNode;
  hull: TransformNode;
  turret: TransformNode;
  gunPivot: TransformNode;
  sensor: TransformNode;
  muzzle: TransformNode;
  indicatorMat: StandardMaterial;
  lensMat: StandardMaterial;
  glow: Mesh;
  hullMat: PBRMaterial;
  accentMat: PBRMaterial;
  meshes: AbstractMesh[] = [];
  wheels: Mesh[] = [];
  trackMats: PBRMaterial[] = [];
  state: RobotState = "patrol";
  hp = 100;
  heading = 0;
  turretYaw = 0; // relative to hull
  gunPitch = 0;
  pos = new Vector3();
  private stateT = 0;
  private patrolIdx = 0;
  private path: { x: number; z: number }[] = [];
  private pathT = 0;
  lastSeen: Vector3 | null = null;
  private seeT = 0;
  private lostT = 0;
  private burstLeft = 0;
  private shotT = 0;
  private cooldown = 0;
  private flashT = 0;
  private searchSweep = 0;
  private stuckT = 0;
  private lastPos = new Vector3();
  private treadPhase = 0;
  hitsTaken = 0;
  shotsFired = 0;
  debugCanSee = false;
  smokeT = 0;

  constructor(private scene: Scene, M: Mats, public index: number, public patrol: { x: number; z: number }[], private host: RobotHost) {
    if (!sharedTex) sharedTex = { glow: radialTexture(scene, "robotGlow", [[0, "rgba(255,255,255,1)"], [0.25, "rgba(255,255,255,0.5)"], [1, "rgba(255,255,255,0)"]]) };
    this.root = new TransformNode("robot" + index, scene);
    this.hull = new TransformNode("hull", scene);
    this.hull.parent = this.root;
    this.hullMat = sharedCopy(M.robotHull, "robotHull" + index);
    this.accentMat = sharedCopy(M.robotAccent, "robotAccent" + index);
    const add = (m: Mesh, mat: PBRMaterial | StandardMaterial, parent: TransformNode) => {
      m.parent = parent;
      m.material = mat;
      m.isPickable = false;
      m.receiveShadows = true;
      this.meshes.push(m);
      return m;
    };
    const bx = (w: number, h: number, d: number, x: number, y: number, z: number, mat: PBRMaterial | StandardMaterial, parent: TransformNode, rx = 0, ry = 0, rz = 0) => {
      const m = uvBox("rb", w, h, d, scene);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      return add(m, mat, parent);
    };
    const cyl = (dia: number, h: number, x: number, y: number, z: number, mat: PBRMaterial | StandardMaterial, parent: TransformNode, axis: "x" | "y" | "z" = "y", tess = 20) => {
      const m = MeshBuilder.CreateCylinder("rc", { diameter: dia, height: h, tessellation: tess }, scene);
      m.position.set(x, y, z);
      if (axis === "x") m.rotation.z = Math.PI / 2;
      if (axis === "z") m.rotation.x = Math.PI / 2;
      return add(m, mat, parent);
    };

    // ---------------------------------------------------------- running gear (both sides)
    const TL = 1.28; // track length
    const TR = 0.2; // sprocket/idler radius
    const TW = 0.2; // track width
    const TX = 0.44; // track centre offset
    for (const side of [-1, 1]) {
      const sx = side * TX;
      // track belt: stadium loop extruded across the width
      const pts: Vector3[] = [];
      const segs = 18;
      for (let k = 0; k <= segs; k++) {
        const a = -Math.PI / 2 + (k / segs) * Math.PI;
        pts.push(new Vector3(0, TR + Math.sin(a) * TR, TL / 2 - TR + Math.cos(a) * TR));
      }
      for (let k = 0; k <= segs; k++) {
        const a = Math.PI / 2 + (k / segs) * Math.PI;
        pts.push(new Vector3(0, TR + Math.sin(a) * TR, -TL / 2 + TR + Math.cos(a) * TR));
      }
      pts.push(pts[0].clone());
      const shape = [new Vector3(-TW / 2, 0, 0), new Vector3(-TW / 2, 0.035, 0), new Vector3(TW / 2, 0.035, 0), new Vector3(TW / 2, 0, 0), new Vector3(-TW / 2, 0, 0)];
      const belt = MeshBuilder.ExtrudeShape("track", { shape, path: pts, sideOrientation: Mesh.DOUBLESIDE }, scene);
      belt.position.x = sx;
      const tm = sharedCopy(M.tread, "tread" + index + side);
      // own albedo texture instance so each belt can scroll independently
      const srcTex = M.tread.albedoTexture as DynamicTexture;
      const at = new DynamicTexture("treadAlb" + index + side, srcTex.getContext().canvas as HTMLCanvasElement, scene, true);
      at.update(true);
      at.wrapU = at.wrapV = 1;
      tm.albedoTexture = at;
      this.trackMats.push(tm);
      add(belt, tm, this.hull);
      // drive sprocket (rear, toothed), idler (front), road wheels
      const sp = cyl(TR * 2 - 0.05, TW - 0.04, sx, TR, -TL / 2 + TR, M.robotDark, this.hull, "x");
      this.wheels.push(sp);
      // sprocket teeth (static ring – reads as a toothed drive wheel)
      for (let t = 0; t < 12; t++) {
        const a = (t / 12) * Math.PI * 2;
        bx(TW - 0.07, 0.045, 0.035, sx, TR + Math.sin(a) * (TR - 0.03), -TL / 2 + TR + Math.cos(a) * (TR - 0.03), M.robotDark, this.hull, -a);
      }
      const idl = cyl(TR * 2 - 0.06, TW - 0.06, sx, TR, TL / 2 - TR, M.robotDark, this.hull, "x");
      this.wheels.push(idl);
      for (let k = 0; k < 4; k++) {
        const z = -0.32 + k * 0.21;
        const w = cyl(0.17, TW - 0.05, sx, 0.11, z, M.rubber as unknown as PBRMaterial, this.hull, "x", 16);
        this.wheels.push(w);
        cyl(0.09, TW - 0.02, sx, 0.11, z, M.galvanised, this.hull, "x", 12); // hubs
        // suspension arm
        bx(0.04, 0.035, 0.16, sx - side * 0.12, 0.17, z - 0.05, M.robotDark, this.hull, -0.4);
      }
      // return rollers on top
      for (const z of [-0.18, 0.18]) cyl(0.07, TW - 0.08, sx, TR * 2 - 0.035, z, M.robotDark, this.hull, "x", 12);
      // hubs of sprocket & idler with bolt pattern
      for (const z of [-TL / 2 + TR, TL / 2 - TR]) {
        cyl(0.12, TW + 0.01, sx, TR, z, M.galvanised, this.hull, "x", 6);
      }
      // mud guard over the track
      bx(0.24, 0.025, TL + 0.04, sx, 2 * TR + 0.06, 0, this.accentMat, this.hull);
      bx(0.025, 0.08, TL + 0.04, sx + side * 0.11, 2 * TR + 0.02, 0, this.accentMat, this.hull);
    }
    // ---------------------------------------------------------- hull body
    bx(0.62, 0.32, 1.1, 0, 0.4, 0, this.hullMat, this.hull);
    bx(0.6, 0.16, 0.3, 0, 0.44, 0.62, this.hullMat, this.hull, -0.6); // glacis
    bx(0.66, 0.06, 1.0, 0, 0.59, -0.02, this.hullMat, this.hull);
    // side panels with vents and hazard trims
    for (const side of [-1, 1]) {
      bx(0.02, 0.18, 0.5, side * 0.315, 0.42, -0.15, M.robotDark, this.hull);
      for (let k = 0; k < 6; k++) bx(0.024, 0.012, 0.42, side * 0.318, 0.36 + k * 0.024, -0.15, M.steelDark, this.hull);
    }
    bx(0.5, 0.06, 0.02, 0, 0.32, 0.68, M.hazard, this.hull);
    // rear battery pack & tow hook
    bx(0.54, 0.24, 0.18, 0, 0.48, -0.62, M.robotDark, this.hull);
    bx(0.12, 0.05, 0.08, 0, 0.3, -0.66, M.steelDark, this.hull);
    // headlights on glacis
    for (const side of [-1, 1]) {
      const hl = cyl(0.07, 0.04, side * 0.2, 0.5, 0.7, M.warmLamp, this.hull, "z", 12);
      void hl;
    }

    // ---------------------------------------------------------- turret bearing (slew ring with bolts)
    cyl(0.62, 0.05, 0, 0.645, 0, M.robotDark, this.hull, "y", 32);
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      cyl(0.022, 0.03, Math.cos(a) * 0.28, 0.68, Math.sin(a) * 0.28, M.galvanised, this.hull, "y", 6);
    }
    this.turret = new TransformNode("turret", scene);
    this.turret.parent = this.hull;
    this.turret.position.set(0, 0.67, 0);
    cyl(0.54, 0.06, 0, 0.03, 0, M.galvanised, this.turret, "y", 32); // upper race (bright machined)
    bx(0.56, 0.22, 0.66, 0, 0.17, -0.04, this.hullMat, this.turret);
    bx(0.52, 0.14, 0.24, 0, 0.16, 0.36, this.hullMat, this.turret, 0.5); // sloped front
    bx(0.58, 0.04, 0.12, 0, 0.29, -0.3, this.accentMat, this.turret);
    // side armour pods
    for (const side of [-1, 1]) bx(0.08, 0.16, 0.48, side * 0.31, 0.17, -0.02, this.accentMat, this.turret);

    // gun mantlet + twin barrels
    this.gunPivot = new TransformNode("gunPivot", scene);
    this.gunPivot.parent = this.turret;
    this.gunPivot.position.set(0, 0.17, 0.36);
    bx(0.24, 0.13, 0.12, 0, 0, 0.04, M.robotDark, this.gunPivot);
    for (const side of [-1, 1]) {
      cyl(0.045, 0.44, side * 0.055, 0, 0.3, M.steelDark, this.gunPivot, "z", 12);
      cyl(0.06, 0.06, side * 0.055, 0, 0.5, M.robotDark, this.gunPivot, "z", 12);
    }
    this.muzzle = new TransformNode("rMuzzle", scene);
    this.muzzle.parent = this.gunPivot;
    this.muzzle.position.set(0, 0, 0.55);

    // sensor mast & head
    this.sensor = new TransformNode("sensor", scene);
    this.sensor.parent = this.turret;
    this.sensor.position.set(-0.14, 0.28, -0.12);
    cyl(0.05, 0.28, 0, 0.14, 0, M.galvanised, this.sensor, "y", 10);
    cyl(0.12, 0.05, 0, 0.3, 0, M.robotDark, this.sensor, "y", 16); // pan bearing
    bx(0.26, 0.15, 0.18, 0, 0.4, 0.02, this.hullMat, this.sensor);
    bx(0.27, 0.025, 0.2, 0, 0.48, 0.02, this.accentMat, this.sensor);
    this.lensMat = new StandardMaterial("lens" + index, scene);
    this.lensMat.disableLighting = true;
    this.lensMat.emissiveColor = new Color3(0.2, 0.8, 0.95);
    const lens = cyl(0.075, 0.03, -0.05, 0.4, 0.115, this.lensMat, this.sensor, "z", 20);
    void lens;
    cyl(0.09, 0.02, -0.05, 0.4, 0.105, M.robotDark, this.sensor, "z", 20);
    // lidar puck
    cyl(0.07, 0.05, 0.07, 0.4, 0.12, M.glassDark, this.sensor, "z", 16);
    // indicator lamp (warm amber -> red on alert)
    this.indicatorMat = new StandardMaterial("ind" + index, scene);
    this.indicatorMat.disableLighting = true;
    this.indicatorMat.emissiveColor = new Color3(1.6, 0.7, 0.1);
    const ind = MeshBuilder.CreateSphere("indicator", { diameter: 0.07, segments: 10 }, scene);
    ind.position.set(0.08, 0.5, -0.04);
    add(ind, this.indicatorMat, this.sensor);
    // antenna
    cyl(0.012, 0.5, 0.1, 0.25 + 0.25, -0.3, M.steelDark, this.turret, "y", 6);
    // glow sprite for the indicator
    this.glow = MeshBuilder.CreatePlane("indGlow", { size: 0.5 }, scene);
    const gm = new StandardMaterial("glowMat" + index, scene);
    gm.disableLighting = true;
    gm.emissiveTexture = sharedTex.glow;
    gm.opacityTexture = sharedTex.glow;
    gm.emissiveColor = new Color3(1.0, 0.5, 0.1);
    gm.alphaMode = 1;
    gm.disableDepthWrite = true;
    gm.backFaceCulling = false;
    this.glow.material = gm;
    this.glow.billboardMode = Mesh.BILLBOARDMODE_ALL;
    this.glow.parent = this.sensor;
    this.glow.position.set(0.08, 0.5, -0.04);
    this.glow.isPickable = false;
    // collapse the part list into a few draw calls per moving sub-assembly
    // wheels are merged too: tread scrolling carries the motion, and each separate wheel cost a
    // draw call in four passes (main, shadow, reflection, AO prepass)
    const ex = new Set<AbstractMesh>([this.glow]);
    for (const n of [this.hull, this.turret, this.gunPivot, this.sensor]) mergeChildren(n, ex);
    this.meshes = this.root.getChildMeshes(false).filter((m) => m !== this.glow);
    this.reset();
  }

  reset() {
    const p = this.patrol[0];
    this.pos.set(p.x, 0, p.z);
    this.lastPos.copyFrom(this.pos);
    const n = this.patrol[1 % this.patrol.length];
    this.heading = Math.atan2(n.x - p.x, n.z - p.z);
    this.turretYaw = 0;
    this.gunPitch = 0;
    this.state = "patrol";
    this.hp = 100;
    this.patrolIdx = 1 % this.patrol.length;
    this.path = [];
    this.lastSeen = null;
    this.seeT = this.lostT = 0;
    this.burstLeft = 0;
    this.cooldown = 0;
    this.stateT = 0;
    this.hitsTaken = 0;
    this.shotsFired = 0;
    this.smokeT = 0;
    this.root.setEnabled(true);
    this.root.rotation.set(0, 0, 0);
    this.turret.rotation.set(0, 0, 0);
    this.gunPivot.rotation.set(0, 0, 0);
    this.sensor.rotation.set(0, 0, 0);
    this.hull.position.set(0, 0, 0);
    this.hull.rotation.set(0, 0, 0);
    this.setIndicator("patrol");
    this.hullMat.emissiveColor = Color3.Black();
    this.accentMat.emissiveColor = Color3.Black();
    this.applyTransform();
  }

  get alive() {
    return this.state !== "dead";
  }

  setIndicator(s: RobotState) {
    const gm = this.glow.material as StandardMaterial;
    if (s === "dead") {
      this.indicatorMat.emissiveColor = new Color3(0.02, 0.01, 0.01);
      this.lensMat.emissiveColor = new Color3(0.0, 0.01, 0.015);
      this.glow.setEnabled(false);
      return;
    }
    this.glow.setEnabled(true);
    if (s === "patrol") {
      this.indicatorMat.emissiveColor = new Color3(1.4, 0.65, 0.12);
      gm.emissiveColor = new Color3(0.7, 0.35, 0.06);
      this.glow.scaling.setAll(0.7);
      this.lensMat.emissiveColor = new Color3(0.15, 0.6, 0.75);
    } else if (s === "search") {
      this.indicatorMat.emissiveColor = new Color3(2.6, 1.4, 0.1);
      gm.emissiveColor = new Color3(1.2, 0.7, 0.05);
      this.glow.scaling.setAll(1.0);
      this.lensMat.emissiveColor = new Color3(0.3, 0.9, 1.0);
    } else {
      this.indicatorMat.emissiveColor = new Color3(7.0, 0.6, 0.15);
      gm.emissiveColor = new Color3(3.2, 0.3, 0.06);
      this.glow.scaling.setAll(1.7);
      this.lensMat.emissiveColor = new Color3(1.6, 0.2, 0.1);
    }
  }

  applyTransform() {
    this.root.position.copyFrom(this.pos);
    this.root.rotation.y = this.heading;
    this.turret.rotation.y = this.turretYaw;
    this.gunPivot.rotation.x = this.gunPitch;
  }

  // --------------------------------------------------------------------- hit volumes (local-space boxes)
  /** ray test against this robot. Returns distance & whether the sensor was hit. */
  raycast(o: Vector3, d: Vector3, maxT: number): { t: number; n: Vector3; weak: boolean } | null {
    if (this.state === "dead" && this.root.position.y < -5) return null;
    const inv = Matrix.Invert(Matrix.RotationY(this.heading).multiply(Matrix.Translation(this.pos.x, this.pos.y, this.pos.z)));
    const lo = Vector3.TransformCoordinates(o, inv);
    const ld = Vector3.TransformNormal(d, inv);
    let best: { t: number; n: Vector3; weak: boolean } | null = null;
    const test = (b: { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number }, weak: boolean) => {
      const r = rayBox(lo, ld, b, best ? best.t : maxT);
      if (r && (!best || r.t < best.t)) best = { t: r.t, n: Vector3.TransformNormal(r.n, Matrix.RotationY(this.heading)), weak };
    };
    test({ minX: -0.56, maxX: 0.56, minY: 0.0, maxY: 0.66, minZ: -0.7, maxZ: 0.72 }, false); // hull + tracks
    // turret volume rotates with turret yaw: approximate by a centred box (turret is near-square)
    test({ minX: -0.34, maxX: 0.34, minY: 0.66, maxY: 0.98, minZ: -0.42, maxZ: 0.52 }, false);
    // sensor head (weak point) – transform to turret space
    const ty = this.turretYaw;
    const sx = -0.14 * Math.cos(ty) + -0.12 * Math.sin(ty);
    const sz = 0.14 * Math.sin(ty) + -0.12 * Math.cos(ty);
    test({ minX: sx - 0.15, maxX: sx + 0.15, minY: 1.17, maxY: 1.4, minZ: sz - 0.13, maxZ: sz + 0.13 }, true);
    return best;
  }

  sensorWorld(): Vector3 {
    return this.sensor.getAbsolutePosition().add(new Vector3(0, 0.4, 0));
  }

  // --------------------------------------------------------------------- damage
  takeHit(dmg: number, from: Vector3) {
    if (!this.alive) return;
    this.hp -= dmg;
    this.hitsTaken++;
    this.flashT = 0.12;
    if (this.hp <= 0) {
      this.die();
      return;
    }
    // being shot always reveals the shooter's position
    this.lastSeen = from.clone();
    if (this.state === "patrol" || this.state === "search") this.enter("alert");
  }

  /** a nearby gunshot: go and investigate */
  hear(p: Vector3) {
    if (!this.alive || this.state !== "patrol") return;
    this.lastSeen = p.clone();
    this.enter("search");
  }

  private die() {
    this.state = "dead";
    this.hp = 0;
    this.setIndicator("dead");
    this.hullMat.emissiveColor = Color3.Black();
    this.accentMat.emissiveColor = Color3.Black();
    // slump: turret knocked askew, gun drooped, hull settles on one side
    this.turret.rotation.y += 0.5 + Math.random() * 0.6;
    this.turret.rotation.z = 0.12;
    this.gunPivot.rotation.x = 0.35;
    this.sensor.rotation.z = 0.9;
    this.hull.rotation.z = 0.04;
    this.host.onKilled(this);
  }

  private enter(s: RobotState) {
    if (this.state === s) return;
    this.state = s;
    this.stateT = 0;
    this.setIndicator(s);
    if (s === "alert") this.host.onAlert(this);
    if (s === "search") {
      this.searchSweep = 0;
      if (this.lastSeen) this.planPath(this.lastSeen.x, this.lastSeen.z);
    }
    if (s === "patrol") {
      // walk back to the nearest patrol point
      let bi = 0,
        bd = Infinity;
      this.patrol.forEach((p, i) => {
        const d = Math.hypot(p.x - this.pos.x, p.z - this.pos.z);
        if (d < bd) (bd = d), (bi = i);
      });
      this.patrolIdx = bi;
      this.planPath(this.patrol[bi].x, this.patrol[bi].z);
    }
  }

  private planPath(x: number, z: number) {
    this.path = this.host.nav.findPath(this.pos.x, this.pos.z, x, z) ?? [];
    this.pathT = 0;
  }

  // --------------------------------------------------------------------- perception
  private canSee(): boolean {
    const eye = this.sensorWorld();
    const target = this.host.playerEye();
    const to = target.subtract(eye);
    const dist = to.length();
    if (dist > VIEW_DIST) return false;
    // field of view relative to turret facing (alerted robots look wider)
    const facing = this.heading + this.turretYaw;
    const fwd = new Vector3(Math.sin(facing), 0, Math.cos(facing));
    const flat = new Vector3(to.x, 0, to.z).normalize();
    const cos = Vector3.Dot(fwd, flat);
    const wide = this.state === "attack" || this.state === "alert" || this.state === "search";
    if (cos < (wide ? -0.2 : FOV_COS) && dist > 2.5) return false;
    // LOS to eye or chest, through the shared cover boxes
    if (this.host.world.segmentClear(eye, target)) return true;
    return this.host.world.segmentClear(eye, this.host.playerChest());
  }

  // --------------------------------------------------------------------- update
  update(dt: number) {
    if (this.flashT > 0) {
      this.flashT -= dt;
      const k = Math.max(0, this.flashT / 0.12);
      this.hullMat.emissiveColor = new Color3(1.4 * k, 0.6 * k, 0.25 * k);
      this.accentMat.emissiveColor = new Color3(1.2 * k, 0.5 * k, 0.2 * k);
      this.hull.position.x = (Math.random() - 0.5) * 0.03 * k;
    }
    if (this.state === "dead") {
      // wreck keeps smouldering for a while (puffs are emitted by the game loop)
      this.smokeT += dt;
      return;
    }
    this.stateT += dt;
    const sees = this.canSee();
    this.debugCanSee = sees;
    if (sees) {
      this.lastSeen = this.host.playerPos().clone();
      this.seeT += dt;
      this.lostT = 0;
    } else {
      this.lostT += dt;
      this.seeT = 0;
    }
    let moveTarget: { x: number; z: number } | null = null;
    let speed = 1.35;
    let aimAt: Vector3 | null = null;

    switch (this.state) {
      case "patrol": {
        if (sees) {
          this.enter("alert");
          break;
        }
        if (!this.path.length) {
          const wp = this.patrol[this.patrolIdx];
          if (Math.hypot(wp.x - this.pos.x, wp.z - this.pos.z) < 0.5) this.patrolIdx = (this.patrolIdx + 1) % this.patrol.length;
          const nx = this.patrol[this.patrolIdx];
          this.planPath(nx.x, nx.z);
        }
        moveTarget = this.followPath();
        // gentle sensor scan while patrolling
        this.turretYaw = this.approach(this.turretYaw, Math.sin(this.stateT * 0.7) * 0.5, 0.8 * dt);
        break;
      }
      case "alert": {
        // turn to face, warn (beep + bright lamp), then open fire
        if (this.lastSeen) aimAt = this.lastSeen.add(new Vector3(0, 1.2, 0));
        if (this.stateT > ALERT_TIME) {
          if (sees) this.enter("attack");
          else this.enter("search");
        }
        break;
      }
      case "attack": {
        aimAt = this.host.playerChest();
        if (!sees && this.lostT > 0.9) {
          this.enter("search");
          break;
        }
        const d = Vector3.Distance(this.pos, this.host.playerPos());
        if (d > 15 && sees) {
          if (!this.path.length || this.stateT % 1.5 < dt) this.planPath(this.lastSeen!.x, this.lastSeen!.z);
          moveTarget = this.followPath();
          speed = 1.2;
        }
        this.fireLogic(dt, sees);
        break;
      }
      case "search": {
        if (sees && this.seeT > 0.15) {
          this.enter("alert");
          break;
        }
        speed = 2.1;
        if (this.path.length) {
          moveTarget = this.followPath();
          if (this.lastSeen) aimAt = this.lastSeen.add(new Vector3(0, 1.2, 0));
        } else {
          // at the last known position: sweep the sensor around
          this.searchSweep += dt;
          this.turretYaw = this.approach(this.turretYaw, Math.sin(this.searchSweep * 1.6) * 1.6, 2.4 * dt);
          if (this.searchSweep > 4.5) this.enter("patrol");
        }
        break;
      }
    }

    // ---- aim the turret toward aimAt
    if (aimAt) {
      const m = this.muzzle.getAbsolutePosition();
      const to = aimAt.subtract(new Vector3(this.pos.x, m.y, this.pos.z));
      const desired = Math.atan2(to.x, to.z) - this.heading;
      const rel = wrapAngle(desired - this.turretYaw);
      this.turretYaw = wrapAngle(this.turretYaw + Math.sign(rel) * Math.min(Math.abs(rel), 2.6 * dt));
      const flat = Math.hypot(to.x, to.z);
      const pitch = -Math.atan2(aimAt.y - m.y, flat);
      this.gunPitch = this.approach(this.gunPitch, Math.max(-0.5, Math.min(0.35, pitch)), 1.5 * dt);
      // hull follows turret slowly when stationary in combat
      if (!moveTarget && Math.abs(this.turretYaw) > 1.2) {
        const turn = Math.sign(this.turretYaw) * Math.min(Math.abs(this.turretYaw), 1.2 * dt);
        this.heading = wrapAngle(this.heading + turn);
        this.turretYaw -= turn;
      }
    }
    // ---- move the hull
    if (moveTarget) {
      const dx = moveTarget.x - this.pos.x;
      const dz = moveTarget.z - this.pos.z;
      const desired = Math.atan2(dx, dz);
      const rel = wrapAngle(desired - this.heading);
      const turn = Math.sign(rel) * Math.min(Math.abs(rel), 2.2 * dt);
      this.heading = wrapAngle(this.heading + turn);
      if (!aimAt) this.turretYaw = this.approach(this.turretYaw, this.state === "patrol" ? this.turretYaw : 0, 1.5 * dt);
      else this.turretYaw = wrapAngle(this.turretYaw - turn);
      const facing = Math.cos(rel);
      if (facing > 0.5) {
        const v = speed * Math.min(1, facing);
        this.pos.x += Math.sin(this.heading) * v * dt;
        this.pos.z += Math.cos(this.heading) * v * dt;
        this.treadPhase += v * dt;
      }
    }
    // ---- collide with cover, other robots and the player
    this.host.world.collideCircle(this.pos, RADIUS, 0, HEIGHT);
    for (const o of this.host.robots()) {
      if (o === this) continue;
      const dx = this.pos.x - o.pos.x;
      const dz = this.pos.z - o.pos.z;
      const d = Math.hypot(dx, dz);
      const min = RADIUS * 2;
      if (d < min && d > 1e-4) {
        this.pos.x += (dx / d) * (min - d) * 0.5;
        this.pos.z += (dz / d) * (min - d) * 0.5;
      }
    }
    const pp = this.host.playerPos();
    {
      const dx = this.pos.x - pp.x;
      const dz = this.pos.z - pp.z;
      const d = Math.hypot(dx, dz);
      const min = RADIUS + this.host.playerRadius();
      if (d < min && d > 1e-4) {
        this.pos.x += (dx / d) * (min - d);
        this.pos.z += (dz / d) * (min - d);
      }
    }
    // stuck detection -> replan
    const moved = Vector3.Distance(this.pos, this.lastPos);
    if (moveTarget && moved < 0.05 * dt) {
      this.stuckT += dt;
      if (this.stuckT > 1.2) {
        this.stuckT = 0;
        const goal = this.path[this.path.length - 1];
        if (goal) this.planPath(goal.x, goal.z);
      }
    } else this.stuckT = 0;
    this.lastPos.copyFrom(this.pos);
    // tread scroll & wheel spin for visual readability of the running gear
    for (const tm of this.trackMats) {
      const t = tm.albedoTexture as import("@babylonjs/core").Texture;
      if (t) t.uOffset = -this.treadPhase / 1.28 / 3;
    }
    this.applyTransform();
  }

  private followPath(): { x: number; z: number } | null {
    while (this.path.length) {
      const p = this.path[0];
      if (Math.hypot(p.x - this.pos.x, p.z - this.pos.z) < 0.45) this.path.shift();
      else return p;
    }
    return null;
  }

  private fireLogic(dt: number, sees: boolean) {
    this.cooldown -= dt;
    this.shotT -= dt;
    const target = this.host.playerChest();
    const m = this.muzzle.getAbsolutePosition();
    const to = target.subtract(m);
    const facing = this.heading + this.turretYaw;
    const fwd = new Vector3(Math.sin(facing), 0, Math.cos(facing));
    const flat = new Vector3(to.x, 0, to.z).normalize();
    const aimed = Vector3.Dot(fwd, flat) > Math.cos(0.12);
    if (this.burstLeft <= 0 && this.cooldown <= 0 && sees && aimed) {
      this.burstLeft = 4;
      this.shotT = 0;
    }
    if (this.burstLeft > 0 && this.shotT <= 0) {
      this.burstLeft--;
      this.shotT = 0.11;
      if (this.burstLeft === 0) this.cooldown = 1.0 + Math.random() * 0.7;
      this.shoot(m, target);
    }
  }

  private shoot(from: Vector3, target: Vector3) {
    this.shotsFired++;
    const dist = Vector3.Distance(from, target);
    const spread = 0.028 + dist * 0.0012;
    const dir = target.subtract(from).normalize();
    dir.x += (Math.random() - 0.5) * spread * 2;
    dir.y += (Math.random() - 0.5) * spread * 1.6;
    dir.z += (Math.random() - 0.5) * spread * 2;
    dir.normalize();
    const maxD = 60;
    const hit = this.host.world.raycast(from, dir, maxD);
    // player as a vertical cylinder
    const pp = this.host.playerPos();
    const pt = rayCylinder(from, dir, pp, this.host.playerRadius() * 0.9, this.host.playerHeight());
    if (pt !== null && (!hit || pt < hit.t)) {
      const at = from.add(dir.scale(pt));
      this.host.onRobotFire(from, at, true, null, null);
      this.host.damagePlayer(6 + Math.round(Math.random() * 3), from);
    } else {
      const end = hit ? hit.point : from.add(dir.scale(maxD));
      this.host.onRobotFire(from, end, false, hit ? hit.surface : null, hit ? hit.normal : null);
    }
  }

  private approach(v: number, target: number, step: number) {
    const d = target - v;
    return Math.abs(d) <= step ? target : v + Math.sign(d) * step;
  }

  /** parts for kill debris */
  makeDebris(M: Mats): AbstractMesh[] {
    const out: AbstractMesh[] = [];
    const mats = [this.accentMat, M.robotDark, this.hullMat, M.galvanised, M.robotDark, this.accentMat, M.steelDark];
    for (let i = 0; i < 9; i++) {
      const m = uvBox("debris", 0.06 + Math.random() * 0.14, 0.02 + Math.random() * 0.05, 0.05 + Math.random() * 0.16, this.scene);
      m.material = mats[i % mats.length];
      m.receiveShadows = true;
      out.push(m);
    }
    return out;
  }
}

function wrapAngle(a: number) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/** ray vs vertical capped cylinder standing at base.y=0 */
export function rayCylinder(o: Vector3, d: Vector3, base: Vector3, r: number, h: number): number | null {
  const ox = o.x - base.x;
  const oz = o.z - base.z;
  const a = d.x * d.x + d.z * d.z;
  if (a < 1e-9) return null;
  const b = 2 * (ox * d.x + oz * d.z);
  const c = ox * ox + oz * oz - r * r;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const s = Math.sqrt(disc);
  const t0 = (-b - s) / (2 * a);
  const t1 = (-b + s) / (2 * a);
  for (const t of [t0, t1]) {
    if (t < 0) continue;
    const y = o.y + d.y * t;
    if (y >= 0 && y <= h) return t;
  }
  return null;
}
