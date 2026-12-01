import type { AbstractMesh, TransformNode, Vector3 } from '@babylonjs/core';

export type SurfaceMaterialKind = 'metal' | 'concrete' | 'snow' | 'water' | 'bot';

export interface OrientedBox2D {
  id: string;
  cx: number;
  cz: number;
  halfX: number;
  halfZ: number;
  yaw: number; // rotation around Y in radians (right-handed: cos/sin)
  cosY: number;
  sinY: number;
  minY: number;
  maxY: number;
  blocksMovement: boolean;
}

export interface RoofZone {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  undersideY: number; // ceiling bottom for player crouch lock
  topY: number;       // roof top where falling snow vanishes
}

export interface HitResultInfo {
  hit: boolean;
  point: Vector3;
  normal: Vector3;
  distance: number;
  mesh: AbstractMesh | null;
  surface: SurfaceMaterialKind;
  botId: string | null;
  isHeadshot: boolean;
}

export type BotAIState = 'patrol' | 'windup' | 'attack' | 'search' | 'dead';

export interface BotEntity {
  id: string;
  root: TransformNode;
  turret: TransformNode;
  barrel: TransformNode;
  muzzle: TransformNode;
  beaconMesh: AbstractMesh;
  sensorLens: AbstractMesh;
  hitboxes: AbstractMesh[];
  wheels: AbstractMesh[];
  hp: number;
  maxHp: number;
  state: BotAIState;
  stateTimer: number;
  fireCooldown: number;
  burstLeft: number;
  patrolPoints: Vector3[];
  patrolIndex: number;
  lastKnownPlayerPos: Vector3 | null;
  navPath: Vector3[];
  navIndex: number;
  repathTimer: number;
  hitFlashTimer: number;
  aimDir: Vector3;
  spawnPos: Vector3;
  spawnYaw: number;
}

export type GameModeState = 'ready' | 'playing' | 'paused' | 'victory' | 'defeat';
