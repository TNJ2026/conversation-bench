// Visual effects: pooled particle bursts (metal sparks, concrete dust, snow puffs, muzzle smoke,
// kill debris smoke), tracers, bullet decals and physical debris chunks.
import {
  Scene,
  ParticleSystem,
  Vector3,
  Color4,
  Mesh,
  MeshBuilder,
  StandardMaterial,
  Color3,
  Texture,
  Quaternion,
  AbstractMesh,
  Material,
} from "@babylonjs/core";
import { canvasTexture } from "./textures";
import { World } from "./world";

type Kind = "spark" | "dust" | "snow" | "smoke" | "kill" | "steam";

interface Pool {
  systems: ParticleSystem[];
  next: number;
}

function softTex(scene: Scene, name: string, draw: "soft" | "smoke" | "spark" | "chunk") {
  return canvasTexture(scene, name, 64, 64, (ctx, w, h) => {
    if (draw === "spark") {
      const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0, "rgba(255,255,255,1)");
      g.addColorStop(0.25, "rgba(255,240,200,0.9)");
      g.addColorStop(1, "rgba(255,180,80,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    } else if (draw === "smoke") {
      for (let i = 0; i < 14; i++) {
        const x = w / 2 + (Math.random() - 0.5) * w * 0.4;
        const y = h / 2 + (Math.random() - 0.5) * h * 0.4;
        const r = w * (0.18 + Math.random() * 0.2);
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, "rgba(255,255,255,0.32)");
        g.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      }
    } else if (draw === "chunk") {
      ctx.fillStyle = "rgba(255,255,255,1)";
      ctx.beginPath();
      ctx.moveTo(w * 0.3, h * 0.2);
      ctx.lineTo(w * 0.8, h * 0.35);
      ctx.lineTo(w * 0.7, h * 0.8);
      ctx.lineTo(w * 0.2, h * 0.7);
      ctx.fill();
    } else {
      const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0, "rgba(255,255,255,1)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }
  });
}

export class FX {
  private pools = new Map<Kind, Pool>();
  private tracers: { mesh: Mesh; t: number; dur: number; from: Vector3; to: Vector3; len: number }[] = [];
  private tracerPool: Mesh[] = [];
  private decals: Mesh[] = [];
  private decalIdx = 0;
  private debris: { mesh: AbstractMesh; v: Vector3; w: Vector3; life: number; rest: boolean }[] = [];
  private tracerMatP!: StandardMaterial;
  private tracerMatE!: StandardMaterial;
  private decalMats: Record<string, StandardMaterial> = {};
  totalParticles = 0;

  constructor(private scene: Scene, private world: World) {
    const tex = {
      spark: softTex(scene, "fxSpark", "spark"),
      soft: softTex(scene, "fxSoft", "soft"),
      smoke: softTex(scene, "fxSmoke", "smoke"),
      chunk: softTex(scene, "fxChunk", "chunk"),
    };
    this.makePool("spark", 6, 48, (ps) => {
      ps.particleTexture = tex.spark;
      ps.blendMode = ParticleSystem.BLENDMODE_ADD;
      ps.billboardMode = ParticleSystem.BILLBOARDMODE_STRETCHED;
      ps.color1 = new Color4(4.0, 2.6, 1.2, 1);
      ps.color2 = new Color4(3.0, 1.6, 0.6, 1);
      ps.colorDead = new Color4(0.6, 0.1, 0, 0);
      ps.minSize = 0.012;
      ps.maxSize = 0.03;
      ps.minScaleY = 4;
      ps.maxScaleY = 8;
      ps.minLifeTime = 0.12;
      ps.maxLifeTime = 0.38;
      ps.minEmitPower = 3;
      ps.maxEmitPower = 8;
      ps.gravity = new Vector3(0, -9.8, 0);
    });
    this.makePool("dust", 6, 40, (ps) => {
      ps.particleTexture = tex.smoke;
      ps.blendMode = ParticleSystem.BLENDMODE_STANDARD;
      ps.color1 = new Color4(0.62, 0.6, 0.57, 0.75);
      ps.color2 = new Color4(0.5, 0.49, 0.46, 0.6);
      ps.colorDead = new Color4(0.55, 0.55, 0.53, 0);
      ps.minSize = 0.08;
      ps.maxSize = 0.24;
      ps.minLifeTime = 0.4;
      ps.maxLifeTime = 0.9;
      ps.minEmitPower = 0.6;
      ps.maxEmitPower = 2.4;
      ps.gravity = new Vector3(0, -1.2, 0);
      ps.addSizeGradient(0, 0.5);
      ps.addSizeGradient(1, 2.2);
      ps.minAngularSpeed = -2;
      ps.maxAngularSpeed = 2;
    });
    this.makePool("snow", 5, 50, (ps) => {
      ps.particleTexture = tex.soft;
      ps.blendMode = ParticleSystem.BLENDMODE_STANDARD;
      ps.color1 = new Color4(0.95, 0.97, 1, 0.95);
      ps.color2 = new Color4(0.85, 0.88, 0.93, 0.85);
      ps.colorDead = new Color4(0.9, 0.92, 0.95, 0);
      ps.minSize = 0.02;
      ps.maxSize = 0.06;
      ps.minLifeTime = 0.35;
      ps.maxLifeTime = 0.9;
      ps.minEmitPower = 1.2;
      ps.maxEmitPower = 3.6;
      ps.gravity = new Vector3(0, -6, 0);
    });
    this.makePool("smoke", 4, 30, (ps) => {
      ps.particleTexture = tex.smoke;
      ps.blendMode = ParticleSystem.BLENDMODE_STANDARD;
      ps.color1 = new Color4(0.78, 0.79, 0.8, 0.28);
      ps.color2 = new Color4(0.7, 0.72, 0.74, 0.2);
      ps.colorDead = new Color4(0.75, 0.76, 0.78, 0);
      ps.minSize = 0.05;
      ps.maxSize = 0.12;
      ps.minLifeTime = 0.5;
      ps.maxLifeTime = 1.1;
      ps.minEmitPower = 0.2;
      ps.maxEmitPower = 0.8;
      ps.gravity = new Vector3(0.4, 0.5, 0.15);
      ps.addSizeGradient(0, 0.6);
      ps.addSizeGradient(1, 4.0);
      ps.minAngularSpeed = -1;
      ps.maxAngularSpeed = 1;
    });
    this.makePool("kill", 3, 70, (ps) => {
      ps.particleTexture = tex.smoke;
      ps.blendMode = ParticleSystem.BLENDMODE_STANDARD;
      ps.color1 = new Color4(0.32, 0.31, 0.3, 0.42);
      ps.color2 = new Color4(0.42, 0.41, 0.4, 0.32);
      ps.colorDead = new Color4(0.55, 0.56, 0.58, 0);
      ps.minSize = 0.12;
      ps.maxSize = 0.3;
      ps.minEmitBox = new Vector3(-0.3, 0, -0.3);
      ps.maxEmitBox = new Vector3(0.3, 0.3, 0.3);
      ps.minLifeTime = 1.6;
      ps.maxLifeTime = 3.2;
      ps.minEmitPower = 0.3;
      ps.maxEmitPower = 1.2;
      ps.gravity = new Vector3(0.6, 0.9, 0.25);
      ps.addSizeGradient(0, 0.5);
      ps.addSizeGradient(1, 3.0);
    });
    this.makePool("steam", 2, 24, (ps) => {
      ps.particleTexture = tex.smoke;
      ps.blendMode = ParticleSystem.BLENDMODE_STANDARD;
      ps.color1 = new Color4(0.85, 0.87, 0.9, 0.35);
      ps.color2 = new Color4(0.8, 0.82, 0.85, 0.25);
      ps.colorDead = new Color4(0.8, 0.82, 0.86, 0);
      ps.minSize = 0.3;
      ps.maxSize = 0.6;
      ps.minLifeTime = 1.2;
      ps.maxLifeTime = 2.2;
      ps.minEmitPower = 0.4;
      ps.maxEmitPower = 1.0;
      ps.gravity = new Vector3(0.5, 0.6, 0.2);
    });

    this.tracerMatP = new StandardMaterial("tracerP", scene);
    this.tracerMatP.disableLighting = true;
    this.tracerMatP.emissiveColor = new Color3(4.5, 3.4, 1.8);
    this.tracerMatP.alpha = 0.85;
    this.tracerMatE = new StandardMaterial("tracerE", scene);
    this.tracerMatE.disableLighting = true;
    this.tracerMatE.emissiveColor = new Color3(5.0, 0.9, 0.4);
    this.tracerMatE.alpha = 0.9;
    for (let i = 0; i < 24; i++) {
      const m = MeshBuilder.CreateCylinder("tracer", { diameter: 1, height: 1, tessellation: 4 }, scene);
      m.isPickable = false;
      m.setEnabled(false);
      m.rotationQuaternion = new Quaternion();
      // non-uniform from the start so the shader variant (NONUNIFORMSCALING) is compiled up front
      m.scaling.set(0.012, 1, 0.012);
      this.tracerPool.push(m);
    }
    // decals
    const mk = (name: string, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void) => {
      const m = new StandardMaterial(name, scene);
      const t = canvasTexture(scene, name + "Tex", 64, 64, draw);
      m.diffuseTexture = t;
      m.diffuseTexture.hasAlpha = true;
      m.useAlphaFromDiffuseTexture = true;
      m.specularColor = new Color3(0.2, 0.2, 0.2);
      m.zOffset = -2;
      m.backFaceCulling = true;
      m.maxSimultaneousLights = 4;
      this.decalMats[name] = m;
    };
    mk("holeMetal", (ctx, w, h) => {
      const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0, "rgba(8,8,8,1)");
      g.addColorStop(0.22, "rgba(20,18,16,1)");
      g.addColorStop(0.3, "rgba(170,168,160,0.95)");
      g.addColorStop(0.5, "rgba(120,110,100,0.5)");
      g.addColorStop(1, "rgba(60,50,40,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    });
    mk("holeConcrete", (ctx, w, h) => {
      const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0, "rgba(30,30,30,1)");
      g.addColorStop(0.3, "rgba(70,68,66,0.9)");
      g.addColorStop(0.55, "rgba(190,186,180,0.55)");
      g.addColorStop(1, "rgba(160,160,160,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    });
    const base = MeshBuilder.CreatePlane("decal", { size: 1 }, scene);
    for (let i = 0; i < 48; i++) {
      const d = base.clone("decal" + i);
      d.isPickable = false;
      d.setEnabled(false);
      this.decals.push(d);
    }
    base.dispose();
  }

  private makePool(kind: Kind, n: number, cap: number, cfg: (ps: ParticleSystem) => void) {
    const systems: ParticleSystem[] = [];
    for (let i = 0; i < n; i++) {
      const ps = new ParticleSystem(kind + i, cap, this.scene);
      ps.emitter = new Vector3();
      ps.emitRate = 0;
      ps.manualEmitCount = 0;
      ps.minEmitBox = new Vector3();
      ps.maxEmitBox = new Vector3();
      ps.updateSpeed = 1 / 60;
      cfg(ps);
      ps.start();
      systems.push(ps);
    }
    this.pools.set(kind, { systems, next: 0 });
  }

  burst(kind: Kind, pos: Vector3, normal: Vector3, count: number, spread = 0.6) {
    const p = this.pools.get(kind)!;
    const ps = p.systems[p.next];
    p.next = (p.next + 1) % p.systems.length;
    (ps.emitter as Vector3).copyFrom(pos);
    const n = normal.normalizeToNew();
    const t = Math.abs(n.y) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
    const a = Vector3.Cross(n, t).normalize().scale(spread);
    const b = Vector3.Cross(n, a).normalize().scale(spread);
    ps.direction1 = n.add(a).add(b);
    ps.direction2 = n.subtract(a).subtract(b);
    ps.manualEmitCount = count;
  }

  impact(surface: string, pos: Vector3, normal: Vector3) {
    if (surface === "metal" || surface === "robot") {
      this.burst("spark", pos, normal, surface === "robot" ? 22 : 16, 0.9);
      this.burst("dust", pos, normal, 3, 0.4);
      this.decal(pos, normal, surface === "robot" ? null : "holeMetal", 0.07);
    } else if (surface === "concrete") {
      this.burst("dust", pos, normal, 14, 0.7);
      this.burst("spark", pos, normal, 3, 1.0);
      this.decal(pos, normal, "holeConcrete", 0.09);
    } else {
      this.burst("snow", pos, normal.add(new Vector3(0, 0.6, 0)), 26, 0.55);
      this.burst("dust", pos, normal, 2, 0.4);
    }
  }

  muzzleSmoke(pos: Vector3, dir: Vector3) {
    this.burst("smoke", pos, dir, 3, 0.25);
  }

  killBurst(pos: Vector3) {
    this.burst("spark", pos, new Vector3(0, 1, 0), 45, 1.4);
    this.burst("kill", pos, new Vector3(0, 1, 0), 40, 0.6);
    this.burst("spark", pos.add(new Vector3(0, 0.3, 0)), new Vector3(0.3, 1, 0), 30, 1.2);
  }

  smokeColumn(pos: Vector3) {
    this.burst("kill", pos, new Vector3(0, 1, 0), 12, 0.3);
  }

  private decal(pos: Vector3, normal: Vector3, mat: string | null, size: number) {
    if (!mat) return;
    const d = this.decals[this.decalIdx];
    this.decalIdx = (this.decalIdx + 1) % this.decals.length;
    d.material = this.decalMats[mat];
    d.setEnabled(true);
    d.scaling.setAll(size * (0.8 + Math.random() * 0.5));
    d.position.copyFrom(pos.add(normal.scale(0.004)));
    // plane faces -Z by default; orient its front (-Z normal) along the surface normal
    const fwd = normal.scale(-1);
    const up = Math.abs(normal.y) > 0.9 ? new Vector3(0, 0, 1) : new Vector3(0, 1, 0);
    d.rotationQuaternion = Quaternion.FromLookDirectionLH(fwd, up);
    d.rotate(new Vector3(0, 0, 1), Math.random() * Math.PI * 2);
  }

  tracer(from: Vector3, to: Vector3, enemy: boolean) {
    const m = this.tracerPool.find((t) => !t.isEnabled());
    if (!m) return;
    const len = Vector3.Distance(from, to);
    if (len < 0.5) return;
    m.material = enemy ? this.tracerMatE : this.tracerMatP;
    m.setEnabled(true);
    const speed = enemy ? 120 : 260;
    this.tracers.push({ mesh: m, t: 0, dur: len / speed, from: from.clone(), to: to.clone(), len });
  }

  spawnDebris(meshes: AbstractMesh[], origin: Vector3) {
    for (const m of meshes) {
      const dir = new Vector3(Math.random() - 0.5, 0.8 + Math.random() * 0.8, Math.random() - 0.5);
      m.position.copyFrom(origin.add(new Vector3((Math.random() - 0.5) * 0.4, 0.2 + Math.random() * 0.4, (Math.random() - 0.5) * 0.4)));
      m.rotationQuaternion = null;
      m.setEnabled(true);
      this.debris.push({ mesh: m, v: dir.scale(2.5 + Math.random() * 3), w: new Vector3(Math.random() * 10 - 5, Math.random() * 10 - 5, Math.random() * 10 - 5), life: 0, rest: false });
    }
  }

  /** stop every live particle & tracer (used after the shader warm-up) */
  reset() {
    for (const p of this.pools.values()) for (const s of p.systems) s.reset();
    for (const t of this.tracers) t.mesh.setEnabled(false);
    this.tracers = [];
  }

  clearDebris() {
    for (const d of this.debris) d.mesh.dispose();
    this.debris = [];
    for (const d of this.decals) d.setEnabled(false);
  }

  update(dt: number) {
    // tracers: short bright segments travelling along the shot line
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tr = this.tracers[i];
      tr.t += dt;
      const head = Math.min(1, tr.t / tr.dur + 0.08);
      const segLen = Math.min(tr.len * 0.35, 1.6);
      const tail = Math.max(0, head - segLen / tr.len);
      if (tail >= 1 || tr.t > tr.dur + 0.05) {
        tr.mesh.setEnabled(false);
        this.tracers.splice(i, 1);
        continue;
      }
      const a = Vector3.Lerp(tr.from, tr.to, tail);
      const b = Vector3.Lerp(tr.from, tr.to, head);
      const mid = a.add(b).scale(0.5);
      const dir = b.subtract(a);
      const l = dir.length();
      tr.mesh.position.copyFrom(mid);
      tr.mesh.scaling.set(0.012, l, 0.012);
      const up = dir.normalize();
      // align cylinder Y axis with the direction
      const axis = Vector3.Cross(Vector3.Up(), up);
      const ang = Math.acos(Math.max(-1, Math.min(1, Vector3.Dot(Vector3.Up(), up))));
      if (axis.lengthSquared() < 1e-8) tr.mesh.rotationQuaternion!.set(0, 0, 0, 1);
      else Quaternion.RotationAxisToRef(axis.normalize(), ang, tr.mesh.rotationQuaternion!);
    }
    // debris: simple rigid-ish chunks bouncing on ground and cover tops
    for (const d of this.debris) {
      if (d.rest) continue;
      d.life += dt;
      d.v.y -= 9.8 * dt;
      const p = d.mesh.position;
      p.addInPlace(d.v.scale(dt));
      d.mesh.rotation.addInPlace(d.w.scale(dt));
      let floor = 0.03;
      for (const b of this.world.boxes) {
        if (p.x > b.minX && p.x < b.maxX && p.z > b.minZ && p.z < b.maxZ && p.y >= b.maxY - 0.2) floor = Math.max(floor, b.maxY + 0.03);
      }
      if (p.y < floor) {
        p.y = floor;
        d.v.y = -d.v.y * 0.3;
        d.v.x *= 0.55;
        d.v.z *= 0.55;
        d.w.scaleInPlace(0.5);
        if (Math.abs(d.v.y) < 0.4 && d.v.length() < 0.6) d.rest = true;
      }
    }
    let n = 0;
    for (const p of this.pools.values()) for (const s of p.systems) n += s.getActiveCount();
    this.totalParticles = n;
  }
}

export type { Material, Texture };
