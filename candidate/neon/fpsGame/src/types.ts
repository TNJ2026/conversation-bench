import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';

export type SurfaceType = 'metal' | 'concrete' | 'snow' | 'robot';

export interface AABB {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  surface: SurfaceType;
  label?: string;
}

export interface RoofZone {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  ceilingY: number;
  roofTopY: number;
}

export interface NavGrid {
  minX: number;
  minZ: number;
  cellSize: number;
  cols: number;
  rows: number;
  blocked: Uint8Array;
}

export type GamePhase = 'menu' | 'playing' | 'paused' | 'victory' | 'defeat';

export type RobotAIState = 'patrol' | 'alert' | 'attack' | 'search' | 'dead';

export interface CoverMetadata {
  isCover?: boolean;
  surface?: SurfaceType;
  robotId?: number;
}

export function getMeshSurface(mesh: AbstractMesh | null): SurfaceType {
  const meta = mesh?.metadata as CoverMetadata | undefined;
  return meta?.surface ?? 'concrete';
}
