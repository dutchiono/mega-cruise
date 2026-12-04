import { TILE_WIDTH, TILE_HEIGHT } from '@/config/game.config';

/**
 * Convert isometric grid coordinates to screen coordinates (2:1 iso).
 * Ported from parking-lot-tycoon `src/utils/isometric.ts`.
 */
export function isoToScreen(isoX: number, isoY: number): { x: number; y: number } {
  const x = (isoX - isoY) * (TILE_WIDTH / 2);
  const y = (isoX + isoY) * (TILE_HEIGHT / 2);
  return { x, y };
}

/**
 * Convert screen coordinates to isometric grid coordinates.
 */
export function screenToIso(screenX: number, screenY: number): { x: number; y: number } {
  const isoX = (screenX / (TILE_WIDTH / 2) + screenY / (TILE_HEIGHT / 2)) / 2;
  const isoY = (screenY / (TILE_HEIGHT / 2) - screenX / (TILE_WIDTH / 2)) / 2;
  return { x: isoX, y: isoY };
}

/**
 * Diamond vertices for a tile at grid (isoX, isoY): top, right, bottom, left.
 */
export function getIsometricTilePoints(isoX: number, isoY: number): { x: number; y: number }[] {
  const center = isoToScreen(isoX, isoY);
  return [
    { x: center.x, y: center.y - TILE_HEIGHT / 2 },
    { x: center.x + TILE_WIDTH / 2, y: center.y },
    { x: center.x, y: center.y + TILE_HEIGHT / 2 },
    { x: center.x - TILE_WIDTH / 2, y: center.y },
  ];
}
