import { Scene } from '@babylonjs/core/scene';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { SolidParticleSystem } from '@babylonjs/core/Particles/solidParticleSystem';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import type { RoofZone, SurfaceType } from './types';
import { YARD_HALF_X, YARD_HALF_Z } from './map';

interface TransientParticle {
  mesh: Mesh;
  vel: Vector3;
  rotVel: Vector3;
  life: number;
  maxLife: number;
  gravity: number;
  scaleEnd: number;
  initialScale: number;
}

interface TracerBeam {
  mesh: Mesh;
  life: number;
  maxLife: number;
}

export class VFXManager {
  private scene: Scene;
  private roofZones: RoofZone[];
  private snowSPS: SolidParticleSystem;
  private snowCount = 420;
  private snowVels: Vector3[] = [];
  private particles: TransientParticle[] = [];
  private tracers: TracerBeam[] = [];

  private sparkMat: StandardMaterial;
  private dustMat: StandardMaterial;
  private smokeMat: StandardMaterial;
  private snowPuffMat: StandardMaterial;
  private debrisMat: StandardMaterial;
  private playerTracerMat: StandardMaterial;
  private enemyTracerMat: StandardMaterial;

  constructor(scene: Scene, roofZones: RoofZone[]) {
    this.scene = scene;
    this.roofZones = roofZones;

    this.sparkMat = new StandardMaterial('sparkMat', scene);
    this.sparkMat.emissiveColor = new Color3(1.0, 0.72, 0.22);
    this.sparkMat.disableLighting = true;

    this.dustMat = new StandardMaterial('dustMat', scene);
    this.dustMat.diffuseColor = new Color3(0.62, 0.65, 0.68);
    this.dustMat.emissiveColor = new Color3(0.22, 0.24, 0.26);
    this.dustMat.alpha = 0.72;

    this.smokeMat = new StandardMaterial('smokeMat', scene);
    this.smokeMat.diffuseColor = new Color3(0.75, 0.8, 0.86);
    this.smokeMat.emissiveColor = new Color3(0.28, 0.32, 0.36);
    this.smokeMat.alpha = 0.45;

    this.snowPuffMat = new StandardMaterial('snowPuffMat', scene);
    this.snowPuffMat.diffuseColor = new Color3(0.92, 0.96, 1.0);
    this.snowPuffMat.emissiveColor = new Color3(0.45, 0.5, 0.56);
    this.snowPuffMat.alpha = 0.8;

    this.debrisMat = new StandardMaterial('debrisMat', scene);
    this.debrisMat.diffuseColor = new Color3(0.26, 0.3, 0.36);
    this.debrisMat.emissiveColor = new Color3(0.42, 0.16, 0.04);

    this.playerTracerMat = new StandardMaterial('playerTracerMat', scene);
    this.playerTracerMat.emissiveColor = new Color3(1.0, 0.88, 0.58);
    this.playerTracerMat.disableLighting = true;
    this.playerTracerMat.alpha = 0.88;

    this.enemyTracerMat = new StandardMaterial('enemyTracerMat', scene);
    this.enemyTracerMat.emissiveColor = new Color3(1.0, 0.34, 0.18);
    this.enemyTracerMat.disableLighting = true;
    this.enemyTracerMat.alpha = 0.92;

    // GPU-friendly single-draw-call SolidParticleSystem for slanted winter snow
    this.snowSPS = new SolidParticleSystem('winterSnowSPS', scene, { updatable: true });
    const flakeModel = MeshBuilder.CreatePolyhedron('flakeModel', { type: 0, size: 0.026 }, scene);
    this.snowSPS.addShape(flakeModel, this.snowCount);
    flakeModel.dispose();

    const snowMesh = this.snowSPS.buildMesh();
    const snowMat = new StandardMaterial('flakeMat', scene);
    snowMat.emissiveColor = new Color3(0.88, 0.93, 0.99);
    snowMat.diffuseColor = new Color3(0.95, 0.98, 1.0);
    snowMat.disableLighting = true;
    snowMesh.material = snowMat;
    snowMesh.isPickable = false;
    snowMesh.alwaysSelectAsActiveMesh = true;

    for (let i = 0; i < this.snowCount; i++) {
      const p = this.snowSPS.particles[i];
      this.respawnFlake(p, true);
      // Varied sizes: near flakes appear larger, far flakes finer
      const s = 0.55 + Math.random() * 1.15;
      p.scaling.set(s, s, s);
      p.color = new Color4(0.9, 0.95, 1.0, 0.85);
      this.snowVels.push(new Vector3(
        -1.35 - Math.random() * 0.75,
        -2.2 - Math.random() * 1.35,
        0.55 + Math.random() * 0.6
      ));
    }
    this.snowSPS.setParticles();
  }

  private respawnFlake(p: { position: Vector3 }, randomY: boolean): void {
    p.position.x = (Math.random() * 2 - 1) * (YARD_HALF_X + 2);
    p.position.z = (Math.random() * 2 - 1) * (YARD_HALF_Z + 2);
    p.position.y = randomY ? 0.5 + Math.random() * 13 : 11 + Math.random() * 3.5;
  }

  private hitsRoof(pos: Vector3): boolean {
    for (const r of this.roofZones) {
      if (
        pos.x >= r.minX &&
        pos.x <= r.maxX &&
        pos.z >= r.minZ &&
        pos.z <= r.maxZ &&
        pos.y <= r.roofTopY
      ) {
        return true;
      }
    }
    return false;
  }

  public spawnTracer(from: Vector3, to: Vector3, isEnemy = false): void {
    const delta = to.subtract(from);
    const dist = delta.length();
    if (dist < 0.15) return;

    // Keep tracers thin and short for crisp realism
    const segLen = Math.min(dist, isEnemy ? 5.5 : 4.2);
    const dir = delta.scale(1 / dist);
    const mid = from.add(dir.scale(Math.min(dist * 0.55, segLen * 0.55)));

    const beam = MeshBuilder.CreateCylinder(
      'tracer',
      { diameter: isEnemy ? 0.022 : 0.014, height: segLen, tessellation: 5 },
      this.scene
    );
    beam.position.copyFrom(mid);
    beam.lookAt(to);
    beam.rotate(Vector3.Right(), Math.PI * 0.5);
    beam.material = isEnemy ? this.enemyTracerMat : this.playerTracerMat;
    beam.isPickable = false;

    this.tracers.push({ mesh: beam, life: 0.055, maxLife: 0.055 });
  }

  public spawnMuzzleSmoke(pos: Vector3, forward: Vector3): void {
    if (this.particles.length > 75) return;
    for (let i = 0; i < 2; i++) {
      const m = MeshBuilder.CreateSphere('msmoke', { diameter: 0.09, segments: 4 }, this.scene);
      m.position.copyFrom(pos).addInPlace(forward.scale(0.08));
      m.material = this.smokeMat;
      m.isPickable = false;
      this.particles.push({
        mesh: m,
        vel: forward.scale(1.1 + Math.random() * 0.6).add(new Vector3((Math.random() - 0.5) * 0.4, 0.55, (Math.random() - 0.5) * 0.4)),
        rotVel: Vector3.Zero(),
        life: 0.28,
        maxLife: 0.28,
        gravity: -0.4,
        scaleEnd: 2.6,
        initialScale: 0.8
      });
    }
  }

  public spawnImpact(pos: Vector3, normal: Vector3, surface: SurfaceType): void {
    if (this.particles.length > 90) return;

    if (surface === 'metal' || surface === 'robot') {
      const count = surface === 'robot' ? 8 : 6;
      for (let i = 0; i < count; i++) {
        const spark = MeshBuilder.CreateBox('spark', { width: 0.024, height: 0.024, depth: 0.11 }, this.scene);
        spark.position.copyFrom(pos).addInPlace(normal.scale(0.04));
        spark.material = this.sparkMat;
        spark.isPickable = false;
        const spread = new Vector3(
          (Math.random() - 0.5) * 2.2,
          Math.random() * 1.6 + 0.4,
          (Math.random() - 0.5) * 2.2
        );
        const vel = normal.scale(2.8 + Math.random() * 2.2).add(spread);
        spark.lookAt(spark.position.add(vel));
        this.particles.push({
          mesh: spark,
          vel,
          rotVel: new Vector3(4, 5, 3),
          life: 0.24 + Math.random() * 0.14,
          maxLife: 0.36,
          gravity: 9.2,
          scaleEnd: 0.15,
          initialScale: 1.0
        });
      }
    } else if (surface === 'snow') {
      for (let i = 0; i < 5; i++) {
        const puff = MeshBuilder.CreateSphere('snowpuff', { diameter: 0.12, segments: 4 }, this.scene);
        puff.position.copyFrom(pos).addInPlace(normal.scale(0.05));
        puff.material = this.snowPuffMat;
        puff.isPickable = false;
        const vel = normal.scale(1.4 + Math.random() * 1.1).add(
          new Vector3((Math.random() - 0.5) * 1.4, Math.random() * 1.0 + 0.3, (Math.random() - 0.5) * 1.4)
        );
        this.particles.push({
          mesh: puff,
          vel,
          rotVel: Vector3.Zero(),
          life: 0.35 + Math.random() * 0.12,
          maxLife: 0.45,
          gravity: 2.8,
          scaleEnd: 2.1,
          initialScale: 0.85
        });
      }
    } else {
      // Concrete dust
      for (let i = 0; i < 5; i++) {
        const dust = MeshBuilder.CreateSphere('dust', { diameter: 0.11, segments: 4 }, this.scene);
        dust.position.copyFrom(pos).addInPlace(normal.scale(0.04));
        dust.material = this.dustMat;
        dust.isPickable = false;
        const vel = normal.scale(1.2 + Math.random() * 1.0).add(
          new Vector3((Math.random() - 0.5) * 1.1, Math.random() * 0.9, (Math.random() - 0.5) * 1.1)
        );
        this.particles.push({
          mesh: dust,
          vel,
          rotVel: Vector3.Zero(),
          life: 0.38 + Math.random() * 0.15,
          maxLife: 0.5,
          gravity: 1.4,
          scaleEnd: 2.4,
          initialScale: 0.8
        });
      }
    }
  }

  public spawnRobotKillBurst(pos: Vector3): void {
    // Bright spark shower
    this.spawnImpact(pos.add(new Vector3(0, 0.9, 0)), Vector3.Up(), 'robot');

    // Falling metallic debris parts
    for (let i = 0; i < 10; i++) {
      const w = 0.08 + Math.random() * 0.14;
      const h = 0.04 + Math.random() * 0.08;
      const d = 0.08 + Math.random() * 0.14;
      const part = MeshBuilder.CreateBox('debris', { width: w, height: h, depth: d }, this.scene);
      part.position.copyFrom(pos).addInPlace(new Vector3(
        (Math.random() - 0.5) * 0.5,
        0.5 + Math.random() * 0.8,
        (Math.random() - 0.5) * 0.5
      ));
      part.material = i % 3 === 0 ? this.sparkMat : this.debrisMat;
      part.isPickable = false;

      this.particles.push({
        mesh: part,
        vel: new Vector3((Math.random() - 0.5) * 4.2, 2.4 + Math.random() * 2.8, (Math.random() - 0.5) * 4.2),
        rotVel: new Vector3(Math.random() * 9, Math.random() * 9, Math.random() * 9),
        life: 1.4 + Math.random() * 0.7,
        maxLife: 2.0,
        gravity: 9.8,
        scaleEnd: 0.9,
        initialScale: 1.0
      });
    }
  }

  public update(dt: number): void {
    // 1. Update slanted snow particles & vanish when hitting canopies
    const parts = this.snowSPS.particles;
    for (let i = 0; i < this.snowCount; i++) {
      const p = parts[i];
      const v = this.snowVels[i];
      p.position.x += v.x * dt;
      p.position.y += v.y * dt;
      p.position.z += v.z * dt;

      if (
        p.position.y <= 0.06 ||
        p.position.x < -YARD_HALF_X - 2.5 ||
        p.position.z > YARD_HALF_Z + 2.5 ||
        this.hitsRoof(p.position)
      ) {
        this.respawnFlake(p, false);
      }
    }
    this.snowSPS.setParticles();

    // 2. Update transient impact/smoke/debris particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const tp = this.particles[i];
      tp.life -= dt;
      if (tp.life <= 0) {
        tp.mesh.dispose();
        this.particles.splice(i, 1);
        continue;
      }
      tp.vel.y -= tp.gravity * dt;
      tp.mesh.position.addInPlace(tp.vel.scale(dt));
      // Bounce debris gently on ground
      if (tp.mesh.position.y < 0.05) {
        tp.mesh.position.y = 0.05;
        tp.vel.y = Math.abs(tp.vel.y) * 0.35;
        tp.vel.x *= 0.65;
        tp.vel.z *= 0.65;
      }
      tp.mesh.rotation.addInPlace(tp.rotVel.scale(dt));
      const t = 1 - tp.life / tp.maxLife;
      const sc = tp.initialScale + (tp.scaleEnd - tp.initialScale) * t;
      tp.mesh.scaling.set(sc, sc, sc);
    }

    // 3. Update short tracer beams
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tr = this.tracers[i];
      tr.life -= dt;
      if (tr.life <= 0) {
        tr.mesh.dispose();
        this.tracers.splice(i, 1);
      }
    }
  }

  public clearTransient(): void {
    for (const tp of this.particles) tp.mesh.dispose();
    this.particles.length = 0;
    for (const tr of this.tracers) tr.mesh.dispose();
    this.tracers.length = 0;
  }
}
