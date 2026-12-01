import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { AABB, RoofZone } from './types';
import { YARD_HALF_X, YARD_HALF_Z } from './map';
import type { SoundEngine } from './audio';

export class PlayerController {
  public camera: FreeCamera;
  public position: Vector3;
  public velocity = new Vector3(0, 0, 0);
  public yaw = Math.PI; // Facing North (-Z) from South spawn
  public pitch = 0;

  public hp = 100;
  public readonly maxHp = 100;
  public readonly radius = 0.42;
  public readonly standHeight = 1.76;
  public readonly crouchHeight = 1.1;
  public readonly standEyeY = 1.64;
  public readonly crouchEyeY = 1.0;

  public currentHeight = 1.76;
  public currentEyeY = 1.64;
  public isCrouching = false;
  public isSprinting = false;
  public forcedCrouchUnderLowCeiling = false;

  private keys = new Set<string>();
  private colliders: AABB[];
  private roofZones: RoofZone[];
  private sound: SoundEngine;
  private bobTimer = 0;
  private stepAccum = 0;

  constructor(
    camera: FreeCamera,
    spawnPos: Vector3,
    colliders: AABB[],
    roofZones: RoofZone[],
    sound: SoundEngine
  ) {
    this.camera = camera;
    this.position = spawnPos.clone();
    this.colliders = colliders;
    this.roofZones = roofZones;
    this.sound = sound;
    this.syncCamera(0);
  }

  public reset(spawnPos: Vector3): void {
    this.position.copyFrom(spawnPos);
    this.velocity.set(0, 0, 0);
    this.yaw = Math.PI; // Look North (-Z)
    this.pitch = -0.02;
    this.hp = this.maxHp;
    this.isCrouching = false;
    this.isSprinting = false;
    this.forcedCrouchUnderLowCeiling = false;
    this.currentHeight = this.standHeight;
    this.currentEyeY = this.standEyeY;
    this.bobTimer = 0;
    this.stepAccum = 0;
    this.clearInputs();
    this.syncCamera(0);
  }

  public setKey(code: string, down: boolean): void {
    if (down) {
      this.keys.add(code);
    } else {
      this.keys.delete(code);
    }
  }

  public clearInputs(): void {
    this.keys.clear();
  }

  public applyMouseLook(dx: number, dy: number, sensitivityScale: number): void {
    const baseSens = 0.0021 * sensitivityScale;
    this.yaw += dx * baseSens;
    this.pitch = Math.max(-1.32, Math.min(1.32, this.pitch + dy * baseSens));
  }

  public canStandAt(x: number, z: number): boolean {
    const r = this.radius * 0.92;
    const headTop = this.standHeight + 0.05;
    for (const rz of this.roofZones) {
      if (
        x + r > rz.minX &&
        x - r < rz.maxX &&
        z + r > rz.minZ &&
        z - r < rz.maxZ &&
        rz.ceilingY < headTop
      ) {
        return false;
      }
    }
    for (const box of this.colliders) {
      if (
        x + r > box.minX &&
        x - r < box.maxX &&
        z + r > box.minZ &&
        z - r < box.maxZ &&
        box.minY >= 0.8 &&
        box.minY < headTop
      ) {
        return false;
      }
    }
    return true;
  }

  private collidesAt(x: number, z: number, height: number): boolean {
    const r = this.radius;
    if (Math.abs(x) > YARD_HALF_X - r - 0.32 || Math.abs(z) > YARD_HALF_Z - r - 0.32) {
      return true;
    }
    for (const box of this.colliders) {
      // Vertical overlap check (allows crouching under low-ceiling maintenance rack!)
      if (box.minY >= height || box.maxY <= 0.05) continue;
      if (
        x + r > box.minX &&
        x - r < box.maxX &&
        z + r > box.minZ &&
        z - r < box.maxZ
      ) {
        return true;
      }
    }
    return false;
  }

  public update(dt: number, isADS: boolean): void {
    const wantCrouch = this.keys.has('ControlLeft') || this.keys.has('ControlRight');
    if (wantCrouch) {
      this.isCrouching = true;
      this.forcedCrouchUnderLowCeiling = false;
    } else if (this.isCrouching) {
      if (this.canStandAt(this.position.x, this.position.z)) {
        this.isCrouching = false;
        this.forcedCrouchUnderLowCeiling = false;
      } else {
        this.isCrouching = true;
        this.forcedCrouchUnderLowCeiling = true;
      }
    }

    // Smoothly interpolate collider height & eye height
    const targetH = this.isCrouching ? this.crouchHeight : this.standHeight;
    const targetEye = this.isCrouching ? this.crouchEyeY : this.standEyeY;
    const k = Math.min(1, dt * 13);
    this.currentHeight += (targetH - this.currentHeight) * k;
    this.currentEyeY += (targetEye - this.currentEyeY) * k;

    // Input direction in camera horizontal plane
    const fwdInput = (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0);
    const rightInput = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0);

    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const forward = new Vector3(sinY, 0, cosY);
    const right = new Vector3(cosY, 0, -sinY);

    const wishDir = forward.scale(fwdInput).add(right.scale(rightInput));
    const hasMove = wishDir.lengthSquared() > 0.001;
    if (hasMove) wishDir.normalize();

    const wantSprint =
      (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) &&
      fwdInput > 0 &&
      !this.isCrouching &&
      !isADS;
    this.isSprinting = wantSprint && hasMove;

    let maxSpeed = 4.6;
    if (this.isCrouching) maxSpeed = 2.6;
    else if (isADS) maxSpeed = 2.9;
    else if (this.isSprinting) maxSpeed = 7.0;

    // Smooth acceleration & deceleration
    const targetVx = hasMove ? wishDir.x * maxSpeed : 0;
    const targetVz = hasMove ? wishDir.z * maxSpeed : 0;
    const rate = hasMove ? 14.0 : 12.0;
    const blend = Math.min(1, dt * rate);
    this.velocity.x += (targetVx - this.velocity.x) * blend;
    this.velocity.z += (targetVz - this.velocity.z) * blend;

    // Axis-separated collision with clean edge sliding
    const checkH = this.isCrouching ? this.crouchHeight : this.currentHeight;
    const nextX = this.position.x + this.velocity.x * dt;
    if (!this.collidesAt(nextX, this.position.z, checkH)) {
      this.position.x = nextX;
    } else {
      this.velocity.x = 0;
    }

    const nextZ = this.position.z + this.velocity.z * dt;
    if (!this.collidesAt(this.position.x, nextZ, checkH)) {
      this.position.z = nextZ;
    } else {
      this.velocity.z = 0;
    }

    // Subtle head bob & footstep cadence
    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    let bobY = 0;
    if (horizSpeed > 0.4) {
      const freq = this.isSprinting ? 11.5 : (this.isCrouching ? 6.5 : 8.8);
      this.bobTimer += dt * freq;
      const amp = isADS ? 0.006 : (this.isSprinting ? 0.032 : (this.isCrouching ? 0.012 : 0.02));
      bobY = Math.sin(this.bobTimer) * amp;

      this.stepAccum += dt * (this.isSprinting ? 2.85 : (this.isCrouching ? 1.45 : 2.1));
      if (this.stepAccum >= 1) {
        this.stepAccum -= 1;
        this.sound.playFootstep(this.isSprinting);
      }
    } else {
      this.bobTimer = 0;
    }

    this.syncCamera(bobY);
  }

  public syncCamera(bobY: number): void {
    this.camera.position.set(this.position.x, this.currentEyeY + bobY, this.position.z);
    this.camera.rotation.set(this.pitch, this.yaw, 0);
  }

  public getEyePosition(): Vector3 {
    return new Vector3(this.position.x, this.currentEyeY, this.position.z);
  }

  public getCenterMassPosition(): Vector3 {
    return new Vector3(this.position.x, this.currentHeight * 0.56, this.position.z);
  }
}
