import {
  Color3,
  Mesh,
  MeshBuilder,
  Scene,
  StandardMaterial,
  Vector3
} from '@babylonjs/core';

interface ParticleItem {
  mesh: Mesh;
  vel: Vector3;
  life: number;
  maxLife: number;
  gravity: number;
  shrink: boolean;
}

export class EffectsManager {
  private readonly scene: Scene;
  private readonly items: ParticleItem[] = [];
  private readonly sparkMat: StandardMaterial;
  private readonly dustMat: StandardMaterial;
  private readonly smokeMat: StandardMaterial;
  private readonly debrisMat: StandardMaterial;

  constructor(scene: Scene) {
    this.scene = scene;

    this.sparkMat = new StandardMaterial('fxSparkMat', scene);
    this.sparkMat.emissiveColor = new Color3(1.0, 0.72, 0.25);
    this.sparkMat.disableLighting = true;

    this.dustMat = new StandardMaterial('fxDustMat', scene);
    this.dustMat.diffuseColor = new Color3(0.68, 0.72, 0.76);
    this.dustMat.specularColor = Color3.Black();

    this.smokeMat = new StandardMaterial('fxSmokeMat', scene);
    this.smokeMat.diffuseColor = new Color3(0.75, 0.80, 0.86);
    this.smokeMat.emissiveColor = new Color3(0.18, 0.20, 0.24);
    this.smokeMat.alpha = 0.55;

    this.debrisMat = new StandardMaterial('fxDebrisMat', scene);
    this.debrisMat.diffuseColor = new Color3(0.25, 0.28, 0.32);
    this.debrisMat.emissiveColor = new Color3(0.25, 0.12, 0.04);
  }

  private addParticle(
    mesh: Mesh,
    vel: Vector3,
    life: number,
    gravity: number,
    shrink = true
  ): void {
    // Cap particle count for steady performance
    if (this.items.length >= 120) {
      const oldest = this.items.shift();
      oldest?.mesh.dispose();
    }
    this.items.push({ mesh, vel, life, maxLife: life, gravity, shrink });
  }

  public spawnMuzzleSmoke(pos: Vector3, dir: Vector3): void {
    for (let i = 0; i < 3; i++) {
      const m = MeshBuilder.CreateBox('fx_smoke', { size: 0.055 }, this.scene);
      m.material = this.smokeMat;
      m.position.copyFrom(pos);
      const vel = dir.scale(0.8 + Math.random() * 0.5).add(
        new Vector3((Math.random() - 0.5) * 0.35, 0.25 + Math.random() * 0.2, (Math.random() - 0.5) * 0.35)
      );
      this.addParticle(m, vel, 0.28, -0.4, true);
    }
  }

  public spawnImpact(pos: Vector3, normal: Vector3 | null, isMetal: boolean): void {
    const n = normal ? normal.normalizeToNew() : new Vector3(0, 1, 0);
    const count = isMetal ? 7 : 5;
    for (let i = 0; i < count; i++) {
      const size = isMetal ? 0.028 : 0.048;
      const m = MeshBuilder.CreateBox('fx_imp', { size }, this.scene);
      m.material = isMetal ? this.sparkMat : this.dustMat;
      m.position.copyFrom(pos).addInPlace(n.scale(0.03));

      const spread = new Vector3(
        (Math.random() - 0.5) * 2.4,
        (Math.random() - 0.2) * 2.0,
        (Math.random() - 0.5) * 2.4
      );
      const speed = isMetal ? 3.2 + Math.random() * 2.6 : 1.3 + Math.random() * 1.1;
      const vel = n.scale(speed).add(spread);
      this.addParticle(m, vel, isMetal ? 0.26 : 0.36, isMetal ? 9.5 : 4.2, true);
    }
  }

  public spawnKillDebris(pos: Vector3): void {
    for (let i = 0; i < 12; i++) {
      const isSpark = i < 6;
      const m = MeshBuilder.CreateBox('fx_deb', {
        width: isSpark ? 0.035 : 0.09,
        height: isSpark ? 0.035 : 0.05,
        depth: isSpark ? 0.035 : 0.11
      }, this.scene);
      m.material = isSpark ? this.sparkMat : this.debrisMat;
      m.position.set(pos.x, pos.y + 0.9, pos.z);
      const vel = new Vector3(
        (Math.random() - 0.5) * 5.2,
        2.2 + Math.random() * 3.5,
        (Math.random() - 0.5) * 5.2
      );
      this.addParticle(m, vel, isSpark ? 0.45 : 1.4, 9.8, isSpark);
    }
  }

  public update(dt: number): void {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const p = this.items[i];
      p.life -= dt;
      if (p.life <= 0) {
        p.mesh.dispose();
        this.items.splice(i, 1);
        continue;
      }
      p.vel.y -= p.gravity * dt;
      p.mesh.position.addInPlace(p.vel.scale(dt));
      if (p.mesh.position.y < 0.03 && p.vel.y < 0) {
        p.mesh.position.y = 0.03;
        p.vel.y *= -0.35;
        p.vel.x *= 0.7;
        p.vel.z *= 0.7;
      }
      if (p.shrink) {
        const s = Math.max(0.05, p.life / p.maxLife);
        p.mesh.scaling.setAll(s);
      } else {
        p.mesh.rotation.x += dt * 4;
        p.mesh.rotation.y += dt * 3;
      }
    }
  }

  public clear(): void {
    for (const p of this.items) p.mesh.dispose();
    this.items.length = 0;
  }
}
