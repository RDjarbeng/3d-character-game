// World v2: numbered levels, three bodies with their own physics, and an
// egocentric observation so one learner can carry skills from level to level.
//
// The arena is a 17 x 17 grid of 0.5-unit cells (cell 8,8 is the centre).
// Positions are integer cells; the 3D scene converts them to world units.
import { Rng } from './rng';

export const N = 17;
const HALF = 8;
export const CELL = 0.5;
export const toWorld = (i: number) => (i - HALF) * CELL;

export type Tile = 'floor' | 'mud' | 'pit' | 'ice' | 'wall';
export const MUD_GRIP = 1 / 4;

// ---------------------------------------------------------------- bodies

export type BodyKind = 'walker' | 'roller' | 'hopper';

export interface BodyDef {
  kind: BodyKind;
  name: string;
  /** Hitbox radius in world units; a pillar breaks when within radius + 0.3. */
  radius: number;
  /** One line on how it moves, for the UI. */
  moves: string;
}

export const BODIES: Record<BodyKind, BodyDef> = {
  walker: {
    kind: 'walker',
    name: 'Robot',
    radius: 0.75,
    moves: 'Walks one cell per step and stops dead. Slides across ice; cannot cross a gap.',
  },
  roller: {
    kind: 'roller',
    name: 'Rolling Alien',
    radius: 0.6,
    moves: 'Pushes to build speed up to 2 cells per step and keeps rolling. At full speed its lump bounces it over a one-cell gap. No grip on ice; mud stops it.',
  },
  hopper: {
    kind: 'hopper',
    name: 'Hopper',
    radius: 0.5,
    moves: 'Jumps two cells, clearing a gap or a mud cell between, then needs a step to wind up again. Grips ice.',
  },
};

export const BODY_ORDER: BodyKind[] = ['walker', 'roller', 'hopper'];

// ---------------------------------------------------------------- levels

export interface LevelDef {
  id: number;
  name: string;
  /** The skill this level asks for. */
  skill: string;
  tiles: Tile[];
  spawn: [number, number];
  pillars: [number, number][];
}

const RING: [number, number][] = [
  [16, 8], [14, 14], [8, 16], [2, 14], [0, 8], [2, 2], [8, 0], [14, 2],
];

function makeLevel(id: number, name: string, skill: string, rule: (i: number, j: number) => Tile): LevelDef {
  const tiles: Tile[] = [];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) tiles.push(rule(i, j));
  // Pillars and the spawn always stand on solid floor.
  for (const [i, j] of RING) tiles[j * N + i] = 'floor';
  tiles[HALF * N + HALF] = 'floor';
  return { id, name, skill, tiles, spawn: [HALF, HALF], pillars: RING };
}

const d = (i: number, j: number) => Math.hypot(i - HALF, j - HALF);
const box = (i: number, j: number) => Math.max(Math.abs(i - HALF), Math.abs(j - HALF));
const angle = (i: number, j: number) => ((Math.atan2(j - HALF, i - HALF) * 180) / Math.PI + 360) % 360;
const near = (a: number, b: number, w: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b)) <= w;

/** Zig-zag one-cell paths: right 3, down 3, right 3... from the middle out to the edge. */
function ledgeCells(): Set<number> {
  const cells = new Set<number>();
  const legs: [number, number][][] = [
    [[1, 0], [0, 1]], // right then down
    [[-1, 0], [0, -1]], // left then up
    [[0, -1], [1, 0]], // up then right
    [[0, 1], [-1, 0]], // down then left
  ];
  for (const [a, b] of legs) {
    let i = HALF;
    let j = HALF;
    cells.add(j * N + i);
    for (let leg = 0; leg < 6; leg++) {
      const [dx, dz] = leg % 2 === 0 ? a : b;
      for (let k = 0; k < 3; k++) {
        i += dx;
        j += dz;
        if (i < 0 || j < 0 || i >= N || j >= N) break;
        cells.add(j * N + i);
      }
    }
  }
  return cells;
}
const LEDGES = ledgeCells();

const cup = (i: number, j: number, ax: 'x' | 'z', side: number) => {
  // A cup of walls that opens toward the middle, in front of an axis pillar.
  const u = ax === 'x' ? i - HALF : j - HALF; // along the axis
  const v = ax === 'x' ? j - HALF : i - HALF; // across it
  if (side * u === 4 && Math.abs(v) <= 2) return true;
  return Math.abs(v) === 2 && side * u >= 2 && side * u <= 4;
};

export const LEVELS2: LevelDef[] = [
  makeLevel(1, 'First steps', 'Walk to the pillars.', () => 'floor'),
  makeLevel(2, 'Mud', 'Find the dry way round.', (i, j) =>
    (Math.abs(i - HALF) <= 3 || Math.abs(j - HALF) <= 3) && d(i, j) >= 1.5 && d(i, j) < 7 ? 'mud' : 'floor'
  ),
  makeLevel(3, 'Moat', 'Walk away from the goal to reach a bridge.', (i, j) =>
    d(i, j) >= 4.5 && d(i, j) <= 5.5 && !near(angle(i, j), 22.5, 15) && !near(angle(i, j), 202.5, 15) ? 'pit' : 'floor'
  ),
  makeLevel(4, 'Dead ends', 'Back out of a dead end.', (i, j) =>
    cup(i, j, 'x', 1) || cup(i, j, 'x', -1) || cup(i, j, 'z', 1) || cup(i, j, 'z', -1) ? 'wall' : 'floor'
  ),
  makeLevel(5, 'Ice rink', 'Ice keeps you sliding; only two edges are safe.', (i, j) => {
    const b = box(i, j);
    if (b >= 1 && b <= 4) return 'ice';
    if (b === 5) return j === HALF && (i === 3 || i === 13) ? 'floor' : 'pit';
    return 'floor';
  }),
  makeLevel(6, 'Ledges', 'Turn sharply on narrow paths.', (i, j) =>
    box(i, j) >= 7 || LEDGES.has(j * N + i) ? 'floor' : 'pit'
  ),
  makeLevel(7, 'Stepping stones', 'Cross gaps that a walker cannot.', (i, j) => {
    const b = box(i, j);
    if (b < 3 || b > 6) return 'floor';
    if (i === HALF && j <= HALF) return 'floor'; // one walking route, to the top
    return (i + j) % 2 === 0 ? 'floor' : 'pit';
  }),
  makeLevel(8, 'Gauntlet', 'Everything at once.', (i, j) => {
    const ii = i - HALF;
    const jj = j - HALF;
    if (cup(i, j, 'x', 1)) return 'wall';
    if (ii <= -2 && d(i, j) >= 4.5 && d(i, j) <= 5.5 && !near(angle(i, j), 202.5, 12)) return 'pit';
    if (jj >= 2 && jj <= 4 && Math.abs(ii) <= 3) return 'ice';
    if (jj <= -2 && jj >= -5 && Math.abs(ii) <= 2) return 'mud';
    return 'floor';
  }),
];

// ---------------------------------------------------------------- physics

export const DIRS: [number, number][] = [[0, -1], [0, 1], [-1, 0], [1, 0]]; // up, down, left, right
export const ACTION_NAMES = ['up', 'down', 'left', 'right'] as const;

export interface BodyState {
  i: number;
  j: number;
  vx: number;
  vz: number;
  /** Hopper: winding up after a jump. */
  recover: boolean;
}

export interface StepInfo {
  /** Cells passed through this step, in order, ending where the body stops. */
  path: [number, number][];
  hits: number[];
  fell: boolean;
  stuck: boolean;
}

const inside = (i: number, j: number) => i >= 0 && j >= 0 && i < N && j < N;

export class World {
  readonly level: LevelDef;
  readonly body: BodyDef;
  s: BodyState = { i: HALF, j: HALF, vx: 0, vz: 0, recover: false };
  /** Bit k set = pillar k still standing. */
  remaining = 0;
  steps = 0;
  private reach: number[][]; // [cell] -> pillar indices within reach

  constructor(level: LevelDef, body: BodyDef, private rng: Rng = Math.random) {
    this.level = level;
    this.body = body;
    const r = body.radius + 0.3;
    this.reach = [];
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      this.reach.push(
        level.pillars.flatMap(([pi, pj], k) => (Math.hypot(pi - i, pj - j) * CELL < r ? [k] : []))
      );
    }
    this.reset();
  }

  tile(i: number, j: number): Tile {
    return inside(i, j) ? this.level.tiles[j * N + i] : 'wall';
  }

  private blocked(i: number, j: number) {
    return this.tile(i, j) === 'wall';
  }

  reset(start?: [number, number]) {
    const [i, j] = start ?? this.level.spawn;
    this.s = { i, j, vx: 0, vz: 0, recover: false };
    this.remaining = (1 << this.level.pillars.length) - 1;
    this.steps = 0;
  }

  /** Free cells where an episode may start (not a pit, wall or already touching a pillar). */
  startCells(): [number, number][] {
    const out: [number, number][] = [];
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const t = this.tile(i, j);
      if (t === 'pit' || t === 'wall' || this.reach[j * N + i].length) continue;
      out.push([i, j]);
    }
    return out;
  }

  randomStart(): [number, number] {
    const cells = this.startCells();
    return cells[Math.floor(this.rng() * cells.length)];
  }

  private fall(): StepInfo {
    const [i, j] = this.level.spawn;
    this.s = { i, j, vx: 0, vz: 0, recover: false };
    return { path: [[i, j]], hits: [], fell: true, stuck: false };
  }

  private collect(path: [number, number][]): number[] {
    const hits: number[] = [];
    for (const [i, j] of path) {
      for (const k of this.reach[j * N + i]) {
        if (this.remaining & (1 << k)) {
          this.remaining &= ~(1 << k);
          hits.push(k);
        }
      }
    }
    return hits;
  }

  /**
   * Apply one action. Returns what happened; pillars hit are removed from `remaining`.
   * action -1 = no input (a human not pressing anything): the walker and hopper
   * stand still, the roller keeps rolling at its current speed.
   */
  move(action: number): StepInfo {
    this.steps++;
    if (action < 0) {
      this.s.recover = false;
      if (this.body.kind !== 'roller' || (this.s.vx === 0 && this.s.vz === 0)) {
        return { path: [[this.s.i, this.s.j]], hits: [], fell: false, stuck: true };
      }
    }
    const [dx, dz] = action >= 0 ? DIRS[action] : [0, 0];
    const here = this.tile(this.s.i, this.s.j);
    const stuckInMud = () => here === 'mud' && this.rng() >= MUD_GRIP;
    const path: [number, number][] = [];

    if (this.body.kind === 'walker') {
      if (stuckInMud()) return { path: [[this.s.i, this.s.j]], hits: this.collect([[this.s.i, this.s.j]]), fell: false, stuck: true };
      let ni = this.s.i + dx;
      let nj = this.s.j + dz;
      if (this.blocked(ni, nj)) return { path: [[this.s.i, this.s.j]], hits: [], fell: false, stuck: true };
      for (;;) {
        path.push([ni, nj]);
        if (this.tile(ni, nj) === 'pit') return this.fall();
        this.s.i = ni;
        this.s.j = nj;
        // Ice: keep sliding the same way until off the ice or against a wall.
        if (this.tile(ni, nj) !== 'ice' || this.blocked(ni + dx, nj + dz)) break;
        ni += dx;
        nj += dz;
      }
      return { path, hits: this.collect(path), fell: false, stuck: false };
    }

    if (this.body.kind === 'hopper') {
      if (this.s.recover) {
        this.s.recover = false;
        return { path: [[this.s.i, this.s.j]], hits: [], fell: false, stuck: true };
      }
      if (stuckInMud()) return { path: [[this.s.i, this.s.j]], hits: [], fell: false, stuck: true };
      const mi = this.s.i + dx;
      const mj = this.s.j + dz;
      if (this.blocked(mi, mj)) return { path: [[this.s.i, this.s.j]], hits: [], fell: false, stuck: true };
      let li = mi + dx;
      let lj = mj + dz;
      if (this.blocked(li, lj)) { li = mi; lj = mj; } // short hop against a wall
      path.push([mi, mj]);
      if (li !== mi || lj !== mj) path.push([li, lj]);
      if (this.tile(li, lj) === 'pit') return this.fall();
      this.s.i = li;
      this.s.j = lj;
      this.s.recover = true;
      return { path, hits: this.collect(path), fell: false, stuck: false };
    }

    // Roller: momentum. Pushing changes speed only where there is grip.
    if (here !== 'ice' && action >= 0) {
      if (stuckInMud()) {
        this.s.vx = 0;
        this.s.vz = 0;
        return { path: [[this.s.i, this.s.j]], hits: [], fell: false, stuck: true };
      }
      const decay = (v: number) => v - Math.sign(v);
      if (dx) { this.s.vx = Math.max(-2, Math.min(2, this.s.vx + dx)); this.s.vz = decay(this.s.vz); }
      if (dz) { this.s.vz = Math.max(-2, Math.min(2, this.s.vz + dz)); this.s.vx = decay(this.s.vx); }
    }
    const sub = Math.max(Math.abs(this.s.vx), Math.abs(this.s.vz));
    if (sub === 0) return { path: [[this.s.i, this.s.j]], hits: this.collect([[this.s.i, this.s.j]]), fell: false, stuck: true };
    let ci = this.s.i;
    let cj = this.s.j;
    for (let k = 1; k <= sub; k++) {
      const ni = ci + (k <= Math.abs(this.s.vx) ? Math.sign(this.s.vx) : 0);
      const nj = cj + (k <= Math.abs(this.s.vz) ? Math.sign(this.s.vz) : 0);
      if (this.blocked(ni, nj)) { this.s.vx = 0; this.s.vz = 0; break; }
      ci = ni;
      cj = nj;
      path.push([ci, cj]);
      // At full speed the lump bounces it over the cells it passes; only the landing cell counts.
      const landing = k === sub;
      if (this.tile(ci, cj) === 'pit' && (landing || sub < 2)) return this.fall();
    }
    this.s.i = ci;
    this.s.j = cj;
    if (this.tile(ci, cj) === 'mud') { this.s.vx = 0; this.s.vz = 0; }
    if (!path.length) path.push([ci, cj]);
    return { path, hits: this.collect(path), fell: false, stuck: false };
  }

  /** Distance (world units) to the nearest standing pillar, and its index. */
  nearest(): { k: number; dist: number } {
    let k = -1;
    let dist = Infinity;
    this.level.pillars.forEach(([pi, pj], idx) => {
      if (!(this.remaining & (1 << idx))) return;
      const dd = Math.hypot(pi - this.s.i, pj - this.s.j) * CELL;
      if (dd < dist) { dist = dd; k = idx; }
    });
    return { k, dist };
  }

  // ------------------------------------------------------------ observation

  /**
   * What the agent sees, from its own position (world-aligned, not rotated):
   * a 5 x 5 window of the floor around it (mud, pit, ice, wall-or-edge, pillar),
   * the direction and distance to the nearest pillar, range sensors in 8
   * directions for seeing gaps and walls further away, and its own motion
   * (velocity for the roller, winding up for the hopper). Nothing about the
   * level's id or layout beyond the window, so skills carry over between levels.
   */
  observe(): Float32Array {
    const o = new Float32Array(OBS_SIZE);
    const pillarCell = new Set(
      this.level.pillars.flatMap(([pi, pj], k) => (this.remaining & (1 << k) ? [pj * N + pi] : []))
    );
    let p = 0;
    for (let wj = -2; wj <= 2; wj++) for (let wi = -2; wi <= 2; wi++) {
      const i = this.s.i + wi;
      const j = this.s.j + wj;
      const t = this.tile(i, j);
      o[p++] = t === 'mud' ? 1 : 0;
      o[p++] = t === 'pit' ? 1 : 0;
      o[p++] = t === 'ice' ? 1 : 0;
      o[p++] = t === 'wall' ? 1 : 0;
      o[p++] = inside(i, j) && pillarCell.has(j * N + i) ? 1 : 0;
    }
    const { k, dist } = this.nearest();
    if (k >= 0) {
      const [pi, pj] = this.level.pillars[k];
      o[p++] = Math.max(-1, Math.min(1, ((pi - this.s.i) * CELL) / 4));
      o[p++] = Math.max(-1, Math.min(1, ((pj - this.s.j) * CELL) / 4));
      o[p++] = Math.min(1, dist / 6);
    } else p += 3;
    // Range sensors: along 8 directions, how close the nearest mud, pit, ice and
    // wall-or-edge cells are (1 = adjacent, 0 = none within the arena).
    for (const [rx, rz] of RAYS) {
      const first = [0, 0, 0, 0];
      for (let step = 1; step < N; step++) {
        const i = this.s.i + rx * step;
        const j = this.s.j + rz * step;
        const t = this.tile(i, j);
        const ch = t === 'mud' ? 0 : t === 'pit' ? 1 : t === 'ice' ? 2 : t === 'wall' ? 3 : -1;
        if (ch >= 0 && !first[ch]) first[ch] = 1 - (step - 1) / N;
        if (t === 'wall') break;
      }
      for (const v of first) o[p++] = v;
    }
    o[p++] = this.s.vx / 2;
    o[p++] = this.s.vz / 2;
    o[p++] = this.s.recover ? 1 : 0;
    return o;
  }
}

const RAYS: [number, number][] = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];
export const OBS_SIZE = 25 * 5 + 3 + RAYS.length * 4 + 3;

// ---------------------------------------------------------------- episodes

export const REWARD2 = { pillar: 1, step: -0.005, shaping: 0.1 };

export interface Transition {
  reward: number;
  done: boolean;
  /** All pillars gone (no bootstrap). A step-limit cut-off is not terminal. */
  terminal: boolean;
  info: StepInfo;
}

/**
 * Rewards are scaled for a neural network: +1 per pillar, a small cost per
 * step, and 0.1 x the distance closed toward the nearest pillar.
 */
export class Episode {
  constructor(public world: World, public maxSteps = 300) {}

  step(action: number): Transition {
    const before = this.world.nearest().dist;
    const info = this.world.move(action);
    const after = this.world.remaining ? this.world.nearest().dist : 0;
    const terminal = this.world.remaining === 0;
    const phiBefore = Number.isFinite(before) ? -before : 0;
    const phiAfter = terminal ? 0 : -after;
    const reward =
      REWARD2.step + info.hits.length * REWARD2.pillar + REWARD2.shaping * (phiAfter - phiBefore);
    return { reward, terminal, done: terminal || this.world.steps >= this.maxSteps, info };
  }
}

/** Hand-written player: step, push or jump toward the nearest pillar along the longer gap. */
export function scriptAction(w: World): number {
  const { k } = w.nearest();
  if (k < 0) return 0;
  const [pi, pj] = w.level.pillars[k];
  const dx = pi - w.s.i;
  const dz = pj - w.s.j;
  if (Math.abs(dx) >= Math.abs(dz)) return dx > 0 ? 3 : 2;
  return dz > 0 ? 1 : 0;
}
