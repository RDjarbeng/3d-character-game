// Levels: the same arena and pillars with different floors. The agent is never
// told what a tile does; it only finds out by moving.
import { GRID, Tile, TileMap, Vec3 } from './env';

export type LevelId = 'open' | 'mud' | 'moat';

export interface Level {
  id: LevelId;
  name: string;
  /** One line for the level picker. */
  blurb: string;
  map?: TileMap;
}

function build(rule: (x: number, z: number) => Tile, spawn: Vec3 = [0, 0, 0]): TileMap {
  const tiles = new Map<string, Tile>();
  for (const x of GRID) for (const z of GRID) {
    const t = rule(x, z);
    if (t !== 'floor') tiles.set(`${x},${z}`, t);
  }
  return { tiles, spawn };
}

/**
 * A cross of mud on the straight roads from the middle to the four axis pillars.
 * The diagonals and the ring around the pillars are dry, so there is always a
 * dry way round; walking straight at an axis pillar goes through the mud.
 */
const MUD = build((x, z) => {
  const r = Math.hypot(x, z);
  const onRoad = Math.abs(x) <= 1 || Math.abs(z) <= 1;
  return onRoad && r >= 0.75 && r < 3 ? 'mud' : 'floor';
});

/**
 * A ring of pits around the spawn point with two narrow bridges. Every pillar is
 * outside the ring, and none of them lines up with a bridge, so walking straight
 * at a pillar always ends in a pit.
 */
const BRIDGES_DEG = [22.5, 202.5];
const BRIDGE_HALF_WIDTH_DEG = 15;
const MOAT = build((x, z) => {
  const r = Math.hypot(x, z);
  if (r < 2.25 || r > 2.75) return 'floor';
  const deg = ((Math.atan2(z, x) * 180) / Math.PI + 360) % 360;
  const onBridge = BRIDGES_DEG.some(b => Math.min(Math.abs(deg - b), 360 - Math.abs(deg - b)) <= BRIDGE_HALF_WIDTH_DEG);
  return onBridge ? 'floor' : 'pit';
});

export const LEVELS: Level[] = [
  { id: 'open', name: 'Open floor', blurb: 'Plain floor. Nothing hidden.' },
  { id: 'mud', name: 'Mud', blurb: 'Mud on the straight roads out of the middle. Moving out of mud often fails.', map: MUD },
  { id: 'moat', name: 'Moat', blurb: 'A ring of pits with two bridges. Fall in and you start again from the middle.', map: MOAT },
];

export function getLevel(id: LevelId): Level {
  return LEVELS.find(l => l.id === id)!;
}
