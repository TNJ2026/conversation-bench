// K-09 rifle (fictional) – viewmodel, ring sights, winter gloves, ADS / recoil / reload animation.
import {
  Scene,
  TransformNode,
  Mesh,
  MeshBuilder,
  Vector3,
  Camera,
  PointLight,
  Color3,
  StandardMaterial,
  PBRMaterial,
  AbstractMesh,
  Quaternion,
} from "@babylonjs/core";
import { Mats } from "./materials";
import { uvBox, mergeChildren } from "./geo";
import { canvasTexture } from "./textures";

/** Height of the sight line above the bore (local units, metres). */
export const SIGHT_Y = 0.074;

const HIP = new Vector3(0.175, -0.228, 0.34);
const ADS = new Vector3(0, -SIGHT_Y, 0.215);

export class Weapon {
  root: TransformNode; // follows camera
  sway: TransformNode; // animated offsets
  model: TransformNode; // rifle-local frame (bore along +z, bore axis at y=0)
  muzzle: TransformNode;
  chamber: TransformNode;
  meshes: AbstractMesh[] = [];
  flash: Mesh[] = [];
  flashLight: PointLight;
  mag: TransformNode;
  ads = 0; // 0..1
  private kick = 0;
  private kickRot = 0;
  private flashT = 0;
  reloadT = -1;
  reloadDur = 2.15;
  private bobT = 0;
  private swayX = 0;
  private swayY = 0;
  private lowered = 0;

  constructor(private scene: Scene, camera: Camera, M: Mats) {
    this.root = new TransformNode("weaponRoot", scene);
    this.root.parent = camera;
    this.sway = new TransformNode("weaponSway", scene);
    this.sway.parent = this.root;
    this.model = new TransformNode("rifle", scene);
    this.model.parent = this.sway;
    this.mag = new TransformNode("magPivot", scene);
    this.mag.parent = this.model;
    this.mag.position.set(0, -0.045, 0.045);

    const add = (m: Mesh, mat: StandardMaterial | PBRMaterial, parent: TransformNode = this.model) => {
      m.parent = parent;
      m.material = mat;
      m.isPickable = false;
      m.renderingGroupId = 1;
      m.receiveShadows = true;
      this.meshes.push(m);
      return m;
    };
    const bx = (w: number, h: number, d: number, x: number, y: number, z: number, mat: PBRMaterial, rx = 0, ry = 0, rz = 0, parent?: TransformNode) => {
      const m = uvBox("wpn", w, h, d, scene);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      return add(m, mat, parent);
    };
    const cy = (dia: number, len: number, x: number, y: number, z: number, mat: PBRMaterial, tess = 18, parent?: TransformNode, dTop?: number) => {
      const m = MeshBuilder.CreateCylinder("wpnC", { diameter: dia, diameterTop: dTop ?? dia, height: len, tessellation: tess }, scene);
      m.rotation.x = Math.PI / 2;
      m.position.set(x, y, z);
      return add(m, mat, parent);
    };

    // ---------------------------------------------------------- receiver group
    // upper receiver: main body + chamfered top edges
    bx(0.05, 0.05, 0.25, 0, 0.0, 0.0, M.gunMetal);
    bx(0.036, 0.012, 0.25, 0, 0.028, 0.0, M.gunMetal);
    // ejection port (recessed dark) + dust cover hinge rod
    bx(0.002, 0.018, 0.07, 0.0255, 0.004, 0.02, M.steelDark);
    cy(0.004, 0.08, 0.026, -0.008, 0.02, M.galvanised, 6);
    // forward assist & brass deflector
    cy(0.014, 0.03, 0.028, 0.012, -0.055, M.gunMetal, 10);
    bx(0.012, 0.022, 0.02, 0.028, 0.018, -0.02, M.gunMetal);
    // lower receiver & mag well (flared)
    bx(0.046, 0.042, 0.22, 0, -0.045, -0.01, M.gunMetal);
    bx(0.052, 0.05, 0.075, 0, -0.072, 0.045, M.gunMetal);
    // trigger guard and trigger
    bx(0.012, 0.006, 0.07, 0, -0.1, -0.035, M.gunMetal);
    bx(0.012, 0.03, 0.006, 0, -0.085, -0.07, M.gunMetal);
    bx(0.005, 0.022, 0.006, 0, -0.08, -0.03, M.galvanised, 0.3);
    // safety selector & mag release
    cy(0.012, 0.006, 0.026, -0.04, -0.07, M.galvanised, 10).rotation.set(0, 0, Math.PI / 2);
    bx(0.006, 0.012, 0.012, 0.025, -0.055, 0.015, M.gunMetal);
    // engraved marking plate
    const plate = MeshBuilder.CreatePlane("mark", { width: 0.08, height: 0.022 }, scene);
    const pm = new PBRMaterial("markMat", scene);
    pm.albedoTexture = canvasTexture(scene, "markTex", 256, 72, (ctx, w, h) => {
      ctx.fillStyle = "#1b1c1d";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#7f8285";
      ctx.font = "700 30px Arial";
      ctx.fillText("K-09", 8, 34);
      ctx.font = "16px Arial";
      ctx.fillText("RELAY ARMS · 5.8 MM", 8, 60);
    }, true, false);
    pm.roughness = 0.55;
    pm.metallic = 0.6;
    plate.rotation.y = -Math.PI / 2;
    plate.position.set(0.0236, -0.045, -0.02);
    add(plate, pm);
    // pistol grip (angled, textured polymer) with beavertail
    bx(0.03, 0.105, 0.042, 0, -0.105, -0.085, M.gunPolymer, -0.32);
    bx(0.032, 0.012, 0.046, 0, -0.158, -0.103, M.gunPolymer, -0.32);
    // buffer tube & stock
    cy(0.03, 0.14, 0, -0.01, -0.19, M.gunMetal);
    bx(0.042, 0.075, 0.15, 0, -0.025, -0.29, M.gunPolymer);
    bx(0.044, 0.1, 0.02, 0, -0.035, -0.37, M.rubber as unknown as PBRMaterial);
    // charging handle
    bx(0.014, 0.008, 0.05, 0, 0.034, -0.12, M.gunMetal);
    bx(0.06, 0.008, 0.012, 0, 0.034, -0.145, M.gunMetal);

    // ---------------------------------------------------------- handguard (octagonal, with M-LOK slots) & top rail
    const hg = MeshBuilder.CreateCylinder("handguard", { diameter: 0.054, height: 0.3, tessellation: 16 }, scene);
    hg.rotation.set(Math.PI / 2, 0, Math.PI / 8);
    hg.position.set(0, -0.004, 0.275);
    add(hg, M.gunPolymer);
    for (let k = 0; k < 5; k++) {
      for (const side of [-1, 1]) bx(0.003, 0.009, 0.026, side * 0.0262, -0.004, 0.17 + k * 0.05, M.steelDark);
      bx(0.009, 0.003, 0.026, 0, -0.0315, 0.17 + k * 0.05, M.steelDark);
    }
    bx(0.064, 0.01, 0.014, 0, -0.004, 0.128, M.gunMetal); // handguard nut
    // Picatinny top rail along receiver + handguard
    bx(0.022, 0.008, 0.52, 0, 0.038, 0.13, M.gunMetal);
    for (let k = 0; k < 50; k++) bx(0.022, 0.005, 0.0052, 0, 0.0445, -0.11 + k * 0.01, M.gunMetal);
    // ---------------------------------------------------------- barrel, gas block, muzzle brake
    cy(0.019, 0.17, 0, 0, 0.5, M.gunMetal, 14);
    bx(0.026, 0.026, 0.024, 0, -0.004, 0.44, M.gunMetal);
    cy(0.03, 0.065, 0, 0, 0.615, M.gunMetal, 12);
    for (let k = 0; k < 3; k++) bx(0.031, 0.006, 0.008, 0, 0.012, 0.597 + k * 0.016, M.steelDark);
    this.muzzle = new TransformNode("muzzle", scene);
    this.muzzle.parent = this.model;
    this.muzzle.position.set(0, 0, 0.655);
    this.chamber = new TransformNode("chamber", scene);
    this.chamber.parent = this.model;
    this.chamber.position.set(0, 0, -0.05);

    // ---------------------------------------------------------- ring sights (rear aperture & hooded front post)
    // rear: base clamp on rail, two ears and an aperture ring centred on the sight line
    bx(0.03, 0.012, 0.04, 0, 0.048, -0.055, M.gunMetal);
    bx(0.004, 0.026, 0.016, 0.0145, 0.063, -0.055, M.gunMetal);
    bx(0.004, 0.026, 0.016, -0.0145, 0.063, -0.055, M.gunMetal);
    const rr = MeshBuilder.CreateTorus("rearRing", { diameter: 0.019, thickness: 0.0034, tessellation: 32 }, scene);
    rr.rotation.x = Math.PI / 2;
    rr.position.set(0, SIGHT_Y, -0.055);
    add(rr, M.gunMetal);
    bx(0.012, 0.01, 0.008, 0, SIGHT_Y - 0.0135, -0.055, M.gunMetal);
    // front: base on rail, protective ring hood & centred post
    bx(0.026, 0.016, 0.03, 0, 0.05, 0.37, M.gunMetal);
    const fr = MeshBuilder.CreateTorus("frontRing", { diameter: 0.034, thickness: 0.0045, tessellation: 32 }, scene);
    fr.rotation.x = Math.PI / 2;
    fr.position.set(0, SIGHT_Y, 0.37);
    add(fr, M.gunMetal);
    bx(0.004, SIGHT_Y - 0.058, 0.004, 0, (SIGHT_Y + 0.058) / 2, 0.37, M.gunMetal);
    // tritium-ish dot on the post tip (subtle, helps the aim point read)
    const dot = MeshBuilder.CreateSphere("postDot", { diameter: 0.0032, segments: 6 }, scene);
    dot.position.set(0, SIGHT_Y, 0.37);
    const dm = new StandardMaterial("dotMat", scene);
    dm.disableLighting = true;
    dm.emissiveColor = new Color3(0.9, 0.55, 0.12);
    add(dot, dm);
    bx(0.004, 0.012, 0.03, 0.0, 0.058, 0.37, M.gunMetal);

    // ---------------------------------------------------------- magazine (curved polymer, ribbed)
    const magBody = (y: number, z: number, rx: number) => bx(0.026, 0.075, 0.064, 0, y, z, M.gunPolymer, rx, 0, 0, this.mag);
    magBody(-0.04, 0.0, 0.08);
    magBody(-0.108, 0.012, 0.22);
    magBody(-0.172, 0.03, 0.34);
    for (let k = 0; k < 5; k++) bx(0.028, 0.006, 0.05, 0, -0.06 - k * 0.026, 0.003 + k * 0.004, M.gunPolymer, 0.15 + k * 0.05, 0, 0, this.mag);
    bx(0.03, 0.012, 0.072, 0, -0.21, 0.044, M.gunPolymer, 0.36, 0, 0, this.mag);

    // ---------------------------------------------------------- gloved hands & sleeves
    this.buildHands(M, add);

    // ---------------------------------------------------------- muzzle flash (star + side petals), light
    const fm = new StandardMaterial("flashMat", scene);
    fm.disableLighting = true;
    fm.emissiveTexture = canvasTexture(scene, "flashTex", 128, 128, (ctx, w, h) => {
      ctx.translate(w / 2, h / 2);
      for (let k = 0; k < 7; k++) {
        ctx.rotate((Math.PI * 2) / 7 + Math.random() * 0.3);
        const len = w * (0.3 + Math.random() * 0.2);
        const g = ctx.createLinearGradient(0, 0, len, 0);
        g.addColorStop(0, "rgba(255,250,220,1)");
        g.addColorStop(0.5, "rgba(255,170,60,0.7)");
        g.addColorStop(1, "rgba(255,90,20,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(0, -5);
        ctx.lineTo(len, 0);
        ctx.lineTo(0, 5);
        ctx.fill();
      }
      const r = ctx.createRadialGradient(0, 0, 0, 0, 0, w * 0.2);
      r.addColorStop(0, "rgba(255,255,240,1)");
      r.addColorStop(1, "rgba(255,160,60,0)");
      ctx.fillStyle = r;
      ctx.fillRect(-w / 2, -h / 2, w, h);
    });
    fm.opacityTexture = fm.emissiveTexture;
    fm.emissiveColor = new Color3(2.2, 1.6, 1.0);
    fm.backFaceCulling = false;
    fm.alphaMode = 1; // additive
    const front = MeshBuilder.CreatePlane("flashF", { size: 0.13 }, scene);
    front.position.set(0, 0, 0.67);
    add(front, fm);
    for (const r of [0, Math.PI / 2]) {
      const side = MeshBuilder.CreatePlane("flashS", { width: 0.16, height: 0.07 }, scene);
      side.rotation.set(0, Math.PI / 2, r);
      side.position.set(0, 0, 0.7);
      add(side, fm);
      this.flash.push(side);
    }
    this.flash.push(front);
    this.flash.forEach((f) => f.setEnabled(false));
    this.flashLight = new PointLight("muzzleLight", new Vector3(0, 0, 0), scene);
    this.flashLight.parent = this.muzzle;
    this.flashLight.position.set(0, 0.05, 0.05);
    this.flashLight.diffuse = new Color3(1.0, 0.68, 0.36);
    this.flashLight.specular = new Color3(1.0, 0.7, 0.4);
    this.flashLight.range = 7;
    this.flashLight.intensity = 0;

    const ex = new Set<AbstractMesh>(this.flash);
    for (const n of [this.model, ...this.model.getChildTransformNodes(false)]) mergeChildren(n, ex);
    this.meshes = this.root.getChildMeshes(false);
    this.root.position.copyFrom(HIP);
  }

  private buildHands(M: Mats, add: (m: Mesh, mat: PBRMaterial, parent?: TransformNode) => Mesh) {
    const s = this.scene;
    const cap = (r: number, h: number, x: number, y: number, z: number, rx: number, ry: number, rz: number, mat: PBRMaterial, parent?: TransformNode) => {
      const m = MeshBuilder.CreateCapsule("hand", { radius: r, height: h, tessellation: 12, subdivisions: 2 }, s);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      return add(m, mat, parent);
    };
    // right hand on the pistol grip
    const rh = new TransformNode("rightHand", s);
    rh.parent = this.model;
    rh.position.set(0.0, -0.1, -0.09);
    rh.rotation.x = -0.32;
    cap(0.034, 0.115, 0.024, 0.005, -0.02, 0.2, 0, 0.1, M.glove, rh); // back of hand / palm wrapping the grip
    cap(0.03, 0.09, -0.018, 0.0, -0.012, 0.15, 0, -0.1, M.glovePalm, rh);
    for (let k = 0; k < 3; k++) {
      // fingers curling around the front of the grip
      cap(0.0115, 0.05, -0.012, -0.03 - k * 0.022, 0.028, 0, Math.PI / 2, 0, M.glove, rh);
      cap(0.011, 0.034, -0.03, -0.03 - k * 0.022, 0.008, 0.0, 0.25, 0, M.glove, rh);
    }
    // trigger finger resting along the frame
    cap(0.0105, 0.06, 0.018, 0.045, 0.05, Math.PI / 2 - 0.1, 0, 0, M.glove, rh);
    // thumb over the left side
    cap(0.012, 0.055, -0.026, 0.05, 0.025, Math.PI / 2 - 0.5, 0, 0, M.glove, rh);
    // knuckle pad & cuff
    const pad = uvBox("pad", 0.02, 0.07, 0.04, s);
    pad.position.set(0.04, 0.005, -0.012);
    pad.rotation.x = 0.2;
    add(pad, M.glovePalm, rh);
    cap(0.04, 0.11, 0.03, -0.04, -0.07, 0.75, 0.3, 0, M.glove, rh); // cuff
    cap(0.05, 0.5, 0.09, -0.2, -0.2, 0.6, 0.45, 0, M.sleeve, rh); // forearm sleeve, angled down out of frame

    // left hand: "C-clamp" grip – palm on the left flank, thumb over the top, fingers curled under
    const lh = new TransformNode("leftHand", s);
    lh.parent = this.model;
    lh.position.set(0, -0.004, 0.3);
    // back of the hand / palm hugging the left side of the handguard
    cap(0.036, 0.12, -0.052, -0.012, 0.0, Math.PI / 2, 0, -0.25, M.glove, lh).scaling.set(0.62, 1, 1);
    cap(0.03, 0.1, -0.036, -0.002, -0.004, Math.PI / 2, 0, 0, M.glovePalm, lh).scaling.set(0.5, 1, 1);
    // knuckle ridge & reinforcement pad
    const kp = uvBox("kpad", 0.018, 0.03, 0.075, s);
    kp.position.set(-0.075, -0.018, 0.005);
    kp.rotation.z = -0.3;
    add(kp, M.glovePalm, lh);
    // thumb along the top-left, pointing down the barrel
    cap(0.0125, 0.075, -0.022, 0.027, 0.035, Math.PI / 2 - 0.05, 0.12, 0, M.glove, lh);
    cap(0.011, 0.03, -0.019, 0.03, 0.075, Math.PI / 2 - 0.1, 0.12, 0, M.glovePalm, lh);
    // four fingers curled under the guard (segmented)
    for (let k = 0; k < 4; k++) {
      const z = 0.034 - k * 0.022;
      cap(0.0118, 0.045, -0.04, -0.034, z, 0, 0, 0.9, M.glove, lh);
      cap(0.011, 0.034, -0.006, -0.036, z, 0, 0, Math.PI / 2 + 0.25, M.glove, lh);
      cap(0.0105, 0.026, 0.02, -0.025, z, 0, 0, Math.PI / 2 + 1.0, M.glovePalm, lh);
    }
    // cuff and forearm sleeve dropping out of frame to the lower left
    cap(0.034, 0.09, -0.08, -0.07, -0.08, 0.7, -0.45, 0, M.glove, lh);
    cap(0.05, 0.55, -0.17, -0.3, -0.2, 0.45, -0.75, 0, M.sleeve, lh);
  }

  fire() {
    this.kick = 1;
    this.kickRot = 1;
    this.flashT = 0.05;
    const r = Math.random() * Math.PI;
    this.flash.forEach((f, i) => {
      f.setEnabled(true);
      if (i === this.flash.length - 1) f.rotation.z = r;
      f.scaling.setAll(0.75 + Math.random() * 0.5);
    });
    this.flashLight.intensity = 14;
  }

  startReload() {
    this.reloadT = 0;
  }

  get reloading() {
    return this.reloadT >= 0;
  }

  /** returns true at the moment the reload completes */
  update(dt: number, s: { aiming: boolean; moving: number; sprint: boolean; lookDX: number; lookDY: number; crouch: boolean; muzzleBlocked: number }): boolean {
    let finished = false;
    const target = s.aiming && !this.reloading && !s.sprint ? 1 : 0;
    this.ads += (target - this.ads) * Math.min(1, dt * 11);
    if (Math.abs(this.ads - target) < 0.002) this.ads = target;
    // bob (light) & look sway (lags behind the view)
    this.bobT += dt * (s.sprint ? 13 : 8.5) * Math.min(1, s.moving);
    const bobAmt = (1 - this.ads * 0.85) * Math.min(1, s.moving) * (s.sprint ? 1.6 : 1);
    const bx = Math.sin(this.bobT) * 0.006 * bobAmt;
    const by = -Math.abs(Math.cos(this.bobT)) * 0.006 * bobAmt;
    this.swayX += (-s.lookDX * 0.00025 - this.swayX) * Math.min(1, dt * 10);
    this.swayY += (s.lookDY * 0.00025 - this.swayY) * Math.min(1, dt * 10);
    this.swayX = Math.max(-0.02, Math.min(0.02, this.swayX));
    this.swayY = Math.max(-0.02, Math.min(0.02, this.swayY));
    // recoil
    this.kick = Math.max(0, this.kick - dt * 14);
    this.kickRot = Math.max(0, this.kickRot - dt * 10);
    // lowered when sprinting or muzzle pressed against cover
    const lowerTarget = s.sprint ? 1 : s.muzzleBlocked > 0 ? 0.35 : 0;
    this.lowered += (lowerTarget - this.lowered) * Math.min(1, dt * 8);

    const pos = Vector3.Lerp(HIP, ADS, smoothstep(this.ads));
    this.root.position.copyFrom(pos);
    const swayK = 1 - this.ads * 0.8;
    this.sway.position.set(bx + this.swayX * swayK, by + this.swayY * swayK - this.lowered * 0.05, -this.kick * (0.028 - this.ads * 0.012) - this.lowered * 0.04);
    let rx = -this.kickRot * (0.05 - this.ads * 0.03) + this.lowered * 0.5;
    let ry = this.swayX * 1.5 * swayK - this.lowered * 0.35;
    let rz = this.swayX * 2 * swayK + this.lowered * 0.25;
    // reload animation: tilt, drop mag, insert, slap bolt
    if (this.reloading) {
      this.reloadT += dt;
      const t = this.reloadT / this.reloadDur;
      const tilt = smoothstep(Math.min(1, t * 5)) * smoothstep(Math.min(1, (1 - t) * 6));
      rz += tilt * 0.55;
      rx += tilt * 0.12;
      this.sway.position.y -= tilt * 0.04;
      // magazine: out (0.15-0.35), away, back in (0.45-0.6)
      let my = 0;
      if (t > 0.12 && t < 0.62) {
        const out = smoothstep(Math.min(1, (t - 0.12) / 0.15));
        const back = smoothstep(Math.max(0, Math.min(1, (t - 0.42) / 0.18)));
        my = -0.35 * out * (1 - back);
      }
      this.mag.position.y = -0.045 + my;
      this.mag.setEnabled(!(t > 0.3 && t < 0.42));
      if (t > 0.72 && t < 0.85) rx -= Math.sin(((t - 0.72) / 0.13) * Math.PI) * 0.08;
      if (this.reloadT >= this.reloadDur) {
        this.reloadT = -1;
        this.mag.position.y = -0.045;
        this.mag.setEnabled(true);
        finished = true;
      }
    }
    const hipK = 1 - smoothstep(this.ads);
    this.sway.rotation.set(rx, ry - 0.045 * hipK, rz + 0.05 * hipK);
    // muzzle flash fade
    if (this.flashT > 0) {
      this.flashT -= dt;
      if (this.flashT <= 0) {
        this.flash.forEach((f) => f.setEnabled(false));
      }
    }
    this.flashLight.intensity = Math.max(0, this.flashLight.intensity - dt * 400);
    return finished;
  }

  setVisible(v: boolean) {
    this.root.setEnabled(v);
  }

  reset() {
    this.reloadT = -1;
    this.mag.position.y = -0.045;
    this.mag.setEnabled(true);
    this.ads = 0;
    this.kick = this.kickRot = 0;
  }

  void_() {
    void Quaternion;
  }
}

function smoothstep(t: number) {
  t = Math.max(0, Math.min(1, t));
  return t * t * (3 - 2 * t);
}
