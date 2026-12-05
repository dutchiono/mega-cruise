export const GAME_CONFIG = {
  width: 1280,
  height: 800,
  backgroundColor: '#1a2433',
  initialZoom: 0.68,
};

/** Isometric diamond size — same 2:1 ratio as parking-lot-tycoon. */
export const TILE_WIDTH = 64;
export const TILE_HEIGHT = 32;

/** Default shared X/Y footprint for every deck. */
export const DEFAULT_DECK_WIDTH = 12;
export const DEFAULT_DECK_HEIGHT = 8;

/** Starting number of decks (Z levels). */
export const DEFAULT_DECK_COUNT = 3;

/** Screen-space wall extrusion height (adapted from PLT fence extrusion). */
export const WALL_HEIGHT_PX = 28;

/** Vertical elevation (px) per stacked cruise deck story so the ship physically builds UP! */
export const DECK_STORY_HEIGHT_PX = 42;

/** Lower steel hull depth (px) from Deck 0 floor down to the ocean waterline. */
export const HULL_KEEL_HEIGHT_PX = 34;
