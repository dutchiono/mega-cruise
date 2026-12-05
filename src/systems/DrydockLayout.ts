export interface DockRect { minX: number; minZ: number; maxX: number; maxZ: number }
export interface DockLock { centerZ: number; width: number; outerX: number; innerX: number }
export const DRYDOCK_DETAIL_SCALE = 0.68;

/** Two drained berths, a central working quay and full-length entrance locks. */
export function createDrydockLayout(width: number, height: number) {
  const left = -8;
  const right = width + 8;
  const back = height + 3.6;
  const front = -5.5;
  // The existing lock centers, channel lengths and gate widths are fixed.
  // Compact the drained floors around them instead of scaling the whole port.
  const secondCenter = -Math.max(12, height + 5) - 5 - Math.max(24, height * 2 + 10) / 2;
  const secondBack = secondCenter + (height + 9.5) / 2;
  const secondFront = secondCenter - (height + 9.5) / 2;
  const coast = left - Math.max(18, width + 6);
  const extent = 768;
  const basins: DockRect[] = [
    { minX: left, minZ: front, maxX: right, maxZ: back },
    { minX: left, minZ: secondFront, maxX: right, maxZ: secondBack },
  ];
  const locks: DockLock[] = [
    { centerZ: (height - 1) / 2, width: height + 5, outerX: coast, innerX: left },
    { centerZ: secondCenter, width: height + 5, outerX: coast, innerX: left },
  ];
  const land: DockRect[] = [
    { minX: coast, minZ: back, maxX: extent, maxZ: extent },
    { minX: right, minZ: secondFront, maxX: extent, maxZ: back },
    { minX: coast, minZ: -extent, maxX: extent, maxZ: secondFront },
    { minX: left, minZ: secondBack, maxX: right, maxZ: front },
  ];
  let cursor = secondFront;
  for (const lock of [...locks].sort((a, b) => a.centerZ - b.centerZ)) {
    const start = lock.centerZ - lock.width / 2;
    land.push({ minX: coast, minZ: cursor, maxX: left, maxZ: start });
    cursor = lock.centerZ + lock.width / 2;
  }
  land.push({ minX: coast, minZ: cursor, maxX: left, maxZ: back });
  return { left, right, back, front, secondBack, secondFront, coast, basins, locks, land };
}
