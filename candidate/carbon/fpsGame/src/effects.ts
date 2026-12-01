import {
  Color3,
  Matrix,
  Mesh,
  MeshBuilder,
  RawTexture,
  Scene,
  StandardMaterial,
  Texture,
  Vector3
} from '@babylonjs/core';
import type { MaterialLibrary } from './textures';
import type { RoofZone, SurfaceMaterialKind } from './types';

interface TransientParticle {
  mesh: Mesh;
  vel: Vector3;
  rotVel: Vector3;
  gravity: number;
  life: number;
  maxLife: number;
  scaleStart: number;
  scaleEnd: number;
  bounce: boolean;
}

interface TracerBolt {
  mesh: Mesh;
  pos: Vector3;
  dir: Vector3;
  speed: number;
  remainingDist: number;
}

interface ScrapDebris {
  mesh: Mesh;
  vel: Vector3;
  rotVel: Vector3;
  settled: boolean;
}

/**
 * Handles slanted dual-scale snowfall (with roof disappearance!),
 * thin short tracers, muzzle smoke, metal sparks, concrete dust, snow spray, and bot kill debris.
 */
export class EffectsManager {
  private scene: Scene;
  private roofZones: RoofZone[];
  private mats: MaterialLibrary;

  // Thin-instanced slanted snowfall (near larger flakes + far finer flakes = 1 draw call!)
  private snowMesh: Mesh;
  private snowCount = 820;
  private snowPos: Float32Array;
  private snowScale: Float32Array;
  private snowPhase: Float32Array;
  private snowMatrices: Float32Array;

  private particles: TransientParticle[] = [];
  private tracers: TracerBolt[] = [];
  private debrisList: ScrapDebris[] = [];
  private deadBotPositions: Vector3[] = [];
  private sparkTimer = 0;

  private sparkMat: StandardMaterial;
  private dustMat: StandardMaterial;
  private smokeMat: StandardMaterial;
  private snowBurstMat: StandardMaterial;
  private playerTracerMat: StandardMaterial;
  private botTracerMat: StandardMaterial;

  constructor(scene: Scene, roofZones: RoofZone[], mats: MaterialLibrary) {
    this.scene = scene;
    this.roofZones = roofZones;
    this.mats = mats;

    // Soft radial snowflake alpha texture
    const sz = 32;
    const flakeData = new Uint8Array(sz * sz * 4);
    for (let y = 0; y < sz; y++) {
      for (let x = 0; x < sz; x++) {
        const dx = (x + 0.5) / sz * 2 - 1;
        const dy = (y + 0.5) / sz * 2 - 1;
        const r = Math.hypot(dx, dy);
        const alpha = Math.max(0, 1 - r * r);
        const idx = (y * sz + x) * 4;
        flakeData[idx] = 236;
        flakeData[idx + 1] = 244;
        flakeData[idx + 2] = 255;
        flakeData[idx + 3] = Math.round(alpha * alpha * 235);
      }
    }
    const flakeTex = RawTexture.CreateRGBATexture(flakeData, sz, sz, scene, false, false, Texture.BILINEAR_SAMPLINGMODE);
    flakeTex.hasAlpha = true;

    const snowMat = new StandardMaterial('snowFlakeMat', scene);
    snowMat.diffuseTexture = flakeTex;
    snowMat.opacityTexture = flakeTex;
    snowMat.disableLighting = true;
    snowMat.emissiveColor = new Color3(0.86, 0.91, 0.98);
    snowMat.backFaceCulling = false;

    this.snowMesh = MeshBuilder.CreatePlane('snowFlakeProto', { size: 1.0 }, scene);
    this.snowMesh.billboardMode = Mesh.BILLBOARDMODE_ALL;
    this.snowMesh.material = snowMat;
    this.snowMesh.isPickable = false;

    this.snowPos = new Float32Array(this.snowCount * 3);
    this.snowScale = new Float32Array(this.snowCount);
    this.snowPhase = new Float32Array(this.snowCount);
    this.snowMatrices = new Float32Array(this.snowCount * 16);

    for (let i = 0; i < this.snowCount; i++) {
      const isNear = i < 280;
      this.respawnFlake(i, true, Vector3.Zero(), isNear);
      this.snowPhase[i] = Math.random() * Math.PI * 2;
    }
    this.snowMesh.thinInstanceSetBuffer('matrix', this.snowMatrices, 16, false);

    // VFX Materials
    this.sparkMat = new StandardMaterial('vfxSparkMat', scene);
    this.sparkMat.disableLighting = true;
    this.sparkMat.emissiveColor = new Color3(1.0, 0.72, 0.22);

    this.dustMat = new StandardMaterial('vfxDustMat', scene);
    this.dustMat.disableLighting = true;
    this.dustMat.emissiveColor = new Color3(0.52, 0.54, 0.56);
    this.dustMat.alpha = 0.68;

    this.smokeMat = new StandardMaterial('vfxSmokeMat', scene);
    this.smokeMat.disableLighting = true;
    this.smokeMat.emissiveColor = new Color3(0.62, 0.66, 0.70);
    this.smokeMat.alpha = 0.36;

    this.snowBurstMat = new StandardMaterial('vfxSnowBurstMat', scene);
    this.snowBurstMat.disableLighting = true;
    this.snowBurstMat.emissiveColor = new Color3(0.88, 0.93, 0.99);
    this.snowBurstMat.alpha = 0.85;

    this.playerTracerMat = new StandardMaterial('playerTracerMat', scene);
    this.playerTracerMat.disableLighting = true;
    this.playerTracerMat.emissiveColor = new Color3(1.0, 0.84, 0.45);

    this.botTracerMat = new StandardMaterial('botTracerMat', scene);
    this.botTracerMat.disableLighting = true;
    this.botTracerMat.emissiveColor = new Color3(1.0, 0.42, 0.16);
  }

  private hitRoofOrGround(x: number, y: number, z: number): boolean {
    if (y <= 0.02) return true;
    for (let i = 0; i < this.roofZones.length; i++) {
      const rz = this.roofZones[i];
      if (x >= rz.minX && x <= rz.maxX && z >= rz.minZ && z <= rz.maxZ && y <= rz.topY) {
        return true; // Vanishes immediately upon hitting roof canopy!
      }
    }
    return false;
  }

  private respawnFlake(i: number, randomHeight: boolean, camPos: Vector3, isNear: boolean): void {
    let x: number, y: number, z: number;
    if (isNear) {
      // Near camera flakes: larger & clearly readable in foreground
      x = camPos.x + (Math.random() - 0.5) * 14.0;
      z = camPos.z + (Math.random() - 0.5) * 14.0;
      y = randomHeight ? 0.6 + Math.random() * 6.8 : 6.2 + Math.random() * 2.5;
      this.snowScale[i] = 0.036 + Math.random() * 0.030;
    } else {
      // Yard-wide far flakes: finer scale across the 25x35m open yard
      x = (Math.random() - 0.5) * 28.0;
      z = (Math.random() - 0.5) * 38.0;
      y = randomHeight ? 0.8 + Math.random() * 13.5 : 11.5 + Math.random() * 3.5;
      this.snowScale[i] = 0.015 + Math.random() * 0.016;
    }

    // If random initial height spawned underneath a roof, lift above roof!
    for (let r = 0; r < this.roofZones.length; r++) {
      const rz = this.roofZones[r];
      if (x >= rz.minX && x <= rz.maxX && z >= rz.minZ && z <= rz.maxZ && y <= rz.topY) {
        y = rz.topY + 1.5 + Math.random() * 4.0;
      }
    }

    this.snowPos[i * 3] = x;
    this.snowPos[i * 3 + 1] = y;
    this.snowPos[i * 3 + 2] = z;
  }

  /** Spawns a thin, short visual tracer dart between muzzle and hit point */
  public spawnTracer(start: Vector3, end: Vector3, fromBot: boolean): void {
    const diff = end.subtract(start);
    const totalDist = diff.length();
    if (totalDist < 0.35) return;

    const dir = diff.scale(1 / totalDist);
    const len = Math.min(1.15, totalDist * 0.45);
    const mesh = MeshBuilder.CreateBox(
      'tracerDart',
      { width: 0.012, height: 0.012, depth: len },
      this.scene
    );
    mesh.material = fromBot ? this.botTracerMat : this.playerTracerMat;
    mesh.isPickable = false;
    mesh.position.copyFrom(start).addInPlace(dir.scale(len * 0.5));
    mesh.lookAt(end);

    this.tracers.push({
      mesh,
      pos: mesh.position.clone(),
      dir,
      speed: fromBot ? 105 : 165,
      remainingDist: totalDist - len * 0.5
    });
  }

  public spawnMuzzleSmoke(muzzleWorldPos: Vector3): void {
    if (this.particles.length > 90) return;
    const puff = MeshBuilder.CreateSphere('muzzleSmoke', { diameter: 0.09, segments: 6 }, this.scene);
    puff.position.copyFrom(muzzleWorldPos);
    puff.material = this.smokeMat;
    puff.isPickable = false;

    this.particles.push({
      mesh: puff,
      vel: new Vector3(-0.6 + (Math.random() - 0.5) * 0.4, 0.55 + Math.random() * 0.35, (Math.random() - 0.5) * 0.4),
      rotVel: Vector3.Zero(),
      gravity: -0.2,
      life: 0,
      maxLife: 0.34,
      scaleStart: 0.65,
      scaleEnd: 2.3,
      bounce: false
    });
  }

  /** Distinct surface impact particles: metal sparks, concrete dust, snow spray */
  public spawnImpact(point: Vector3, normal: Vector3, kind: SurfaceMaterialKind): void {
    // Cap active transient particles for steady frame budget
    if (this.particles.length > 95) return;

    if (kind === 'metal' || kind === 'bot') {
      const count = kind === 'bot' ? 9 : 7;
      for (let i = 0; i < count; i++) {
        const sp = MeshBuilder.CreateBox('metalSpark', { width: 0.016, height: 0.016, depth: 0.085 }, this.scene);
        sp.position.copyFrom(point);
        sp.material = this.sparkMat;
        sp.isPickable = false;

        const spread = new Vector3(
          normal.x * 3.5 + (Math.random() - 0.5) * 5.2,
          normal.y * 3.5 + 1.4 + Math.random() * 3.2,
          normal.z * 3.5 + (Math.random() - 0.5) * 5.2
        );
        sp.lookAt(point.add(spread));

        this.particles.push({
          mesh: sp,
          vel: spread,
          rotVel: new Vector3(4, 6, 3),
          gravity: 13.5,
          life: 0,
          maxLife: 0.22 + Math.random() * 0.14,
          scaleStart: 1.0,
          scaleEnd: 0.15,
          bounce: true
        });
      }
    } else if (kind === 'snow') {
      for (let i = 0; i < 6; i++) {
        const sn = MeshBuilder.CreateSphere('snowPuff', { diameter: 0.08, segments: 5 }, this.scene);
        sn.position.copyFrom(point);
        sn.material = this.snowBurstMat;
        sn.isPickable = false;
        this.particles.push({
          mesh: sn,
          vel: new Vector3(
            normal.x * 1.5 + (Math.random() - 0.5) * 2.2,
            1.6 + Math.random() * 2.0,
            normal.z * 1.5 + (Math.random() - 0.5) * 2.2
          ),
          rotVel: Vector3.Zero(),
          gravity: 7.5,
          life: 0,
          maxLife: 0.36 + Math.random() * 0.14,
          scaleStart: 0.8,
          scaleEnd: 1.7,
          bounce: false
        });
      }
    } else {
      // Concrete dust puff + chip
      for (let i = 0; i < 5; i++) {
        const du = MeshBuilder.CreateSphere('concreteDust', { diameter: 0.11, segments: 5 }, this.scene);
        du.position.copyFrom(point);
        du.material = this.dustMat;
        du.isPickable = false;
        this.particles.push({
          mesh: du,
          vel: new Vector3(
            normal.x * 1.8 + (Math.random() - 0.5) * 1.9,
            0.8 + Math.random() * 1.5,
            normal.z * 1.8 + (Math.random() - 0.5) * 1.9
          ),
          rotVel: Vector3.Zero(),
          gravity: 3.2,
          life: 0,
          maxLife: 0.38 + Math.random() * 0.14,
          scaleStart: 0.65,
          scaleEnd: 2.2,
          bounce: false
        });
      }
    }
  }

  /** Spawns sparks and physical falling mechanical parts when a patrol robot is destroyed */
  public spawnBotKillExplosion(botPos: Vector3): void {
    const center = botPos.add(new Vector3(0, 0.72, 0));
    this.spawnImpact(center, Vector3.Up(), 'bot');
    this.deadBotPositions.push(botPos.clone());

    for (let i = 0; i < 7; i++) {
      const part = i % 3 === 0
        ? MeshBuilder.CreateCylinder(`scrapGear_${i}`, { diameter: 0.16, height: 0.05, tessellation: 10 }, this.scene)
        : MeshBuilder.CreateBox(`scrapPlate_${i}`, { width: 0.16, height: 0.04, depth: 0.22 }, this.scene);
      part.position.copyFrom(center).addInPlaceFromFloats(
        (Math.random() - 0.5) * 0.4,
        Math.random() * 0.25,
        (Math.random() - 0.5) * 0.4
      );
      part.material = i % 2 === 0 ? this.mats.containerOrange : this.mats.rustedSteel;
      part.isPickable = false;

      this.debrisList.push({
        mesh: part,
        vel: new Vector3((Math.random() - 0.5) * 4.4, 2.8 + Math.random() * 2.6, (Math.random() - 0.5) * 4.4),
        rotVel: new Vector3((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12),
        settled: false
      });
    }
  }

  public clearDebrisOnRestart(): void {
    for (const d of this.debrisList) {
      d.mesh.dispose();
    }
    this.debrisList = [];
    this.deadBotPositions = [];
  }

  public update(dt: number, camPos: Vector3, timeSec: number): void {
    // 1. Update slanted snowfall & roof disappearance
    const windX = -2.15;
    const windY = -3.85;
    const windZ = -1.05;
    const tmpMat = Matrix.Identity();

    for (let i = 0; i < this.snowCount; i++) {
      const i3 = i * 3;
      const isNear = i < 280;
      const flutter = Math.sin(timeSec * 2.4 + this.snowPhase[i]) * 0.45;

      let x = this.snowPos[i3] + (windX + flutter) * dt;
      let y = this.snowPos[i3 + 1] + windY * dt;
      let z = this.snowPos[i3 + 2] + (windZ + flutter * 0.5) * dt;

      // Wrap near flakes around player camera; wrap far flakes around yard
      if (isNear) {
        if (x < camPos.x - 7.5) x += 15.0;
        if (x > camPos.x + 7.5) x -= 15.0;
        if (z < camPos.z - 7.5) z += 15.0;
        if (z > camPos.z + 7.5) z -= 15.0;
      } else {
        if (x < -14.0) x += 28.0;
        if (x > 14.0) x -= 28.0;
        if (z < -19.0) z += 38.0;
        if (z > 19.0) z -= 38.0;
      }

      if (this.hitRoofOrGround(x, y, z)) {
        this.respawnFlake(i, false, camPos, isNear);
      } else {
        this.snowPos[i3] = x;
        this.snowPos[i3 + 1] = y;
        this.snowPos[i3 + 2] = z;
      }

      const s = this.snowScale[i];
      Matrix.ScalingToRef(s, s, s, tmpMat);
      tmpMat.setTranslationFromFloats(this.snowPos[i3], this.snowPos[i3 + 1], this.snowPos[i3 + 2]);
      tmpMat.copyToArray(this.snowMatrices, i * 16);
    }
    this.snowMesh.thinInstanceBufferUpdated('matrix');

    // 2. Update fast visual tracers
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tr = this.tracers[i];
      const step = tr.speed * dt;
      tr.pos.addInPlace(tr.dir.scale(step));
      tr.mesh.position.copyFrom(tr.pos);
      tr.remainingDist -= step;
      if (tr.remainingDist <= 0) {
        tr.mesh.dispose();
        this.tracers.splice(i, 1);
      }
    }

    // 3. Update transient impact / smoke particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.mesh.dispose();
        this.particles.splice(i, 1);
        continue;
      }
      p.vel.y -= p.gravity * dt;
      p.mesh.position.addInPlace(p.vel.scale(dt));
      if (p.bounce && p.mesh.position.y < 0.03) {
        p.mesh.position.y = 0.03;
        p.vel.y = Math.abs(p.vel.y) * 0.42;
      }
      const ratio = p.life / p.maxLife;
      const sc = p.scaleStart + (p.scaleEnd - p.scaleStart) * ratio;
      p.mesh.scaling.setAll(sc);
    }

    // 4. Update falling scrap parts from destroyed bots
    for (let i = 0; i < this.debrisList.length; i++) {
      const d = this.debrisList[i];
      if (d.settled) continue;
      d.vel.y -= 12.5 * dt;
      d.mesh.position.addInPlace(d.vel.scale(dt));
      d.mesh.rotation.addInPlace(d.rotVel.scale(dt));
      if (d.mesh.position.y <= 0.04) {
        d.mesh.position.y = 0.04;
        if (Math.abs(d.vel.y) > 1.1) {
          d.vel.y = Math.abs(d.vel.y) * 0.32;
          d.vel.x *= 0.55;
          d.vel.z *= 0.55;
        } else {
          d.settled = true;
          d.mesh.rotation.x = 0;
          d.mesh.rotation.z = 0;
        }
      }
    }

    // 5. Intermittent sparks on wrecked robots
    this.sparkTimer += dt;
    if (this.sparkTimer > 0.65 && this.deadBotPositions.length > 0) {
      this.sparkTimer = 0;
      const idx = Math.floor(Math.random() * this.deadBotPositions.length);
      const pos = this.deadBotPositions[idx];
      this.spawnImpact(pos.add(new Vector3(0, 0.68, 0)), Vector3.Up(), 'metal');
    }
  }
}
