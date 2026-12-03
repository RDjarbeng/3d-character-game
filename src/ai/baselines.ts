// Two hand-made players to compare the learning agent against.
//
// - Script: what "just program it to walk to the pillars" means. Each step it
//   moves along the longer gap toward the nearest pillar. It needs no training
//   and is close to perfect on the open floor, but it knows nothing about the
//   level, so it walks straight through mud and into pits.
// - Planner: an upper bound. It is handed the level's true rules (where the mud
//   and pits are and what they do) and solves for the fastest way to clear every
//   pillar with value iteration. A real game rarely gives you this model.
import {
  ACTIONS,
  Action,
  BOUND,
  GRID,
  MUD_GRIP,
  PILLARS,
  SPEED,
  TileMap,
  Vec3,
  actionToVelocity,
  nearest,
  reachMask,
  tileAt,
} from './env';

export function scriptedAction(pos: Vec3, remaining: number[]): Action {
  const { idx } = nearest(pos, remaining);
  if (idx < 0) return 'up';
  const dx = PILLARS[idx][0] - pos[0];
  const dz = PILLARS[idx][2] - pos[2];
  if (Math.abs(dx) >= Math.abs(dz)) return dx > 0 ? 'right' : 'left';
  return dz > 0 ? 'down' : 'up';
}

const N = GRID.length;
const FULL = (1 << PILLARS.length) - 1;
const cellIndex = (x: number, z: number) => Math.round((x + BOUND) / SPEED) * N + Math.round((z + BOUND) / SPEED);
const clamp = (v: number) => Math.max(-BOUND, Math.min(BOUND, v));

interface Outcome {
  p: number;
  next: number;
  reach: number;
}

/** Expected steps to clear the remaining pillars, for every (pillars left, cell), under the true rules. */
export class Planner {
  /** V[mask * cells + cell] = expected steps to finish. */
  private readonly V: Float64Array;
  private readonly outcomes: Outcome[][][]; // [cell][action] -> outcomes

  constructor(radius: number, map?: TileMap) {
    const cells = N * N;
    const spawn = map ? cellIndex(map.spawn[0], map.spawn[2]) : cellIndex(0, 0);
    this.outcomes = [];
    for (const x of GRID) for (const z of GRID) {
      const here: Vec3 = [x, 0, z];
      const perAction = ACTIONS.map(a => {
        const v = actionToVelocity(a, SPEED);
        const move = (): Outcome => {
          const rx = x + v[0];
          const rz = z + v[2];
          const nx = clamp(rx);
          const nz = clamp(rz);
          if (map && tileAt(map, [nx, 0, nz]) === 'pit') return { p: 1, next: spawn, reach: 0 };
          return { p: 1, next: cellIndex(nx, nz), reach: reachMask(rx, rz, radius) };
        };
        if (tileAt(map, here) === 'mud') {
          const stay: Outcome = { p: 1 - MUD_GRIP, next: cellIndex(x, z), reach: reachMask(x, z, radius) };
          return [{ ...move(), p: MUD_GRIP }, stay];
        }
        return [move()];
      });
      this.outcomes.push(perAction);
    }

    this.V = new Float64Array((FULL + 1) * cells);
    // Fewer pillars left first: a hit only ever moves to a mask already solved.
    const masks = Array.from({ length: FULL }, (_, i) => i + 1).sort((a, b) => popcount(a) - popcount(b));
    for (const mask of masks) {
      const base = mask * cells;
      for (let c = 0; c < cells; c++) this.V[base + c] = 1e6;
      for (let sweep = 0; sweep < 5000; sweep++) {
        let delta = 0;
        for (let c = 0; c < cells; c++) {
          const best = Math.min(...this.outcomes[c].map(os => this.q(mask, os, cells)));
          delta = Math.max(delta, Math.abs(best - this.V[base + c]));
          this.V[base + c] = best;
        }
        if (delta < 1e-6) break;
      }
    }
  }

  private q(mask: number, os: Outcome[], cells: number): number {
    let total = 1;
    for (const o of os) {
      const m = mask & ~o.reach;
      total += o.p * (m === 0 ? 0 : this.V[m * cells + o.next]);
    }
    return total;
  }

  /** Expected steps to clear from here (for the docs and tests). */
  value(pos: Vec3, remaining: number[]): number {
    const mask = remaining.reduce((m, i) => m | (1 << i), 0);
    return mask === 0 ? 0 : this.V[mask * N * N + cellIndex(pos[0], pos[2])];
  }

  action(pos: Vec3, remaining: number[]): Action {
    const mask = remaining.reduce((m, i) => m | (1 << i), 0);
    const os = this.outcomes[cellIndex(pos[0], pos[2])];
    let best = 0;
    let bestQ = Infinity;
    os.forEach((o, a) => {
      const q = this.q(mask, o, N * N);
      if (q < bestQ - 1e-9) { bestQ = q; best = a; }
    });
    return ACTIONS[best];
  }
}

function popcount(m: number): number {
  let c = 0;
  while (m) { c += m & 1; m >>= 1; }
  return c;
}

const cache = new Map<string, Planner>();
export function plannerFor(radius: number, levelKey: string, map?: TileMap): Planner {
  const key = `${levelKey}:${radius}`;
  let p = cache.get(key);
  if (!p) { p = new Planner(radius, map); cache.set(key, p); }
  return p;
}
