// Pure game physics + RL environment, shared by the 3D scene and headless training.
// Keeping one copy of the rules means the agent trains on exactly the game it plays.
import { Rng } from './rng';

export type Vec3 = [number, number, number];
export type Action = 'up' | 'down' | 'left' | 'right';

export const ACTIONS: Action[] = ['up', 'down', 'left', 'right'];
export const BOUND = 4;
export const HIT_MARGIN = 0.3;
export const PILLAR_COUNT = 8;
export const SPEED = 0.5;
const PILLAR_RING_RADIUS = 4;

export const PILLARS: Vec3[] = Array.from({ length: PILLAR_COUNT }, (_, i) => {
  const angle = (i / PILLAR_COUNT) * Math.PI * 2;
  return [Math.cos(angle) * PILLAR_RING_RADIUS, 0.75, Math.sin(angle) * PILLAR_RING_RADIUS];
});

/** Every position the agent can stand on: the arena on a SPEED-sized grid. */
export const GRID: number[] = Array.from({ length: Math.round((2 * BOUND) / SPEED) + 1 }, (_, i) => -BOUND + i * SPEED);

export function pillarIndex(p: Vec3): number {
  return PILLARS.findIndex(q => Math.abs(q[0] - p[0]) < 0.1 && Math.abs(q[2] - p[2]) < 0.1);
}

export function actionToVelocity(action: Action, speed: number): Vec3 {
  switch (action) {
    case 'up': return [0, 0, -speed];
    case 'down': return [0, 0, speed];
    case 'left': return [-speed, 0, 0];
    case 'right': return [speed, 0, 0];
  }
}

export function hitDistance(radius: number): number {
  return radius + HIT_MARGIN;
}

/**
 * Floor types a level can use. Nothing tells the agent what they do:
 * - mud:  a move that starts on mud only works one time in three (MUD_GRIP).
 * - pit:  stepping onto a pit drops you back at the level's spawn point.
 */
export type Tile = 'floor' | 'mud' | 'pit';
export const MUD_GRIP = 1 / 3;

export interface TileMap {
  tiles: Map<string, Tile>;
  spawn: Vec3;
}

export function cellKey(x: number, z: number): string {
  return `${Math.round(x * 2) / 2},${Math.round(z * 2) / 2}`;
}

export function tileAt(map: TileMap | undefined, pos: Vec3): Tile {
  return map?.tiles.get(cellKey(pos[0], pos[2])) ?? 'floor';
}

/** Pillars within reach of a point (bit i set = pillar i). */
export function reachMask(x: number, z: number, radius: number): number {
  let m = 0;
  for (let i = 0; i < PILLARS.length; i++) {
    if (Math.hypot(x - PILLARS[i][0], z - PILLARS[i][2]) < hitDistance(radius)) m |= 1 << i;
  }
  return m;
}

/**
 * One physics tick: returns the clamped next position and the pillars hit on the way.
 * With a level map, mud can stop a move and a pit sends you back to the spawn point.
 */
export function physicsStep(
  pos: Vec3,
  vel: Vec3,
  remaining: number[],
  radius: number,
  map?: TileMap,
  rng: () => number = Math.random
): { next: Vec3; hits: number[]; fell: boolean; stuck: boolean } {
  const moving = vel[0] !== 0 || vel[2] !== 0;
  const stuck = moving && tileAt(map, pos) === 'mud' && rng() >= MUD_GRIP;
  const raw: Vec3 = stuck ? [...pos] as Vec3 : [pos[0] + vel[0], pos[1], pos[2] + vel[2]];
  const next: Vec3 = [
    Math.max(-BOUND, Math.min(BOUND, raw[0])),
    raw[1],
    Math.max(-BOUND, Math.min(BOUND, raw[2])),
  ];
  if (map && tileAt(map, next) === 'pit') {
    return { next: [...map.spawn] as Vec3, hits: [], fell: true, stuck: false };
  }
  const reach = reachMask(raw[0], raw[2], radius);
  const hits = remaining.filter(i => reach & (1 << i));
  return { next, hits, fell: false, stuck };
}

export function nearest(pos: Vec3, remaining: number[]): { idx: number; dist: number } {
  let idx = -1;
  let dist = Infinity;
  for (const i of remaining) {
    const d = Math.hypot(pos[0] - PILLARS[i][0], pos[2] - PILLARS[i][2]);
    if (d < dist) { dist = d; idx = i; }
  }
  return { idx, dist };
}

/** Bin edges of the relative state, exported so the diagnostics view can label them. */
export const BINS = [-2, -1, 0, 1, 2];

function bin(d: number): number {
  const a = Math.abs(d);
  if (a < 0.25) return 0;
  return Math.sign(d) * (a < 1.5 ? 1 : 2);
}

/**
 * State = discretised vector from the agent to the nearest *remaining* pillar.
 * Relative, not absolute: "pillar is far right and a bit up" means the same thing
 * for every pillar, so what is learned on one pillar transfers to all of them
 * (25 states instead of thousands of position x pillar combinations).
 */
export function stateKey(pos: Vec3, remaining: number[]): string {
  const { idx } = nearest(pos, remaining);
  if (idx < 0) return 'done';
  return `${bin(PILLARS[idx][0] - pos[0])},${bin(PILLARS[idx][2] - pos[2])}`;
}

/**
 * Baseline representation for the ablation: exact grid position plus which pillars
 * are still standing. Markov and lossless, but 17 x 17 x 256 = 74k states, so
 * nothing learned in one place carries over to another.
 */
export function absoluteStateKey(pos: Vec3, remaining: number[]): string {
  if (!remaining.length) return 'done';
  const mask = remaining.reduce((m, i) => m | (1 << i), 0);
  return `${Math.round(pos[0] * 2) / 2},${Math.round(pos[2] * 2) / 2}|${mask}`;
}

/**
 * Middle ground: the exact grid cell plus which pillar is nearest. 289 x 8 = 2,312
 * states. It sees the floor (so it can learn where mud and pits are) and shares
 * what it learns across every combination of pillars already gone.
 */
export function cellTargetStateKey(pos: Vec3, remaining: number[]): string {
  const { idx } = nearest(pos, remaining);
  if (idx < 0) return 'done';
  return `${Math.round(pos[0] * 2) / 2},${Math.round(pos[2] * 2) / 2}>${idx}`;
}

export type StateRep = 'relative' | 'absolute' | 'cell-target';

export function encodeState(rep: StateRep, pos: Vec3, remaining: number[]): string {
  if (rep === 'relative') return stateKey(pos, remaining);
  if (rep === 'cell-target') return cellTargetStateKey(pos, remaining);
  return absoluteStateKey(pos, remaining);
}

export const REWARD = {
  pillar: 10,
  step: -0.05,
};

/**
 * How the dense "distance closed" signal is added on top of the sparse reward.
 * - none:         sparse reward only (step cost + pillar bonus).
 * - discounted:   F = gamma * phi(s') - phi(s), the textbook potential-based form
 *                 (Ng et al. 1999) that provably leaves the optimal policy unchanged.
 * - undiscounted: F = phi(s') - phi(s), what the game ships. Not covered by the
 *                 theorem for gamma < 1, but with gamma * phi(s') standing still
 *                 against a wall earns (1 - gamma) * distance, which beats the step
 *                 cost when far from a pillar. The Training Lab measures both.
 */
export type Shaping = 'none' | 'discounted' | 'undiscounted';

/** Potential = minus distance to nearest remaining pillar (0 when none are left). */
export function potential(pos: Vec3, remaining: number[]): number {
  return remaining.length ? -nearest(pos, remaining).dist : 0;
}

export interface RewardParts {
  step: number;
  pillar: number;
  shaping: number;
  total: number;
}

export function rewardParts(
  pos: Vec3,
  remaining: number[],
  next: Vec3,
  nextRemaining: number[],
  hits: number,
  shaping: Shaping = 'undiscounted',
  gamma = 0.9
): RewardParts {
  const phiNext = potential(next, nextRemaining);
  const phi = potential(pos, remaining);
  const f = shaping === 'none' ? 0 : shaping === 'discounted' ? gamma * phiNext - phi : phiNext - phi;
  const step = REWARD.step;
  const pillar = hits * REWARD.pillar;
  return { step, pillar, shaping: f, total: step + pillar + f };
}

/** Reward for one transition with the shaping the game ships (undiscounted). */
export function transitionReward(
  pos: Vec3,
  remaining: number[],
  next: Vec3,
  nextRemaining: number[],
  hits: number
): number {
  return rewardParts(pos, remaining, next, nextRemaining, hits).total;
}

/** Grid cells where a fresh episode may start: not already touching a pillar, not a pit. */
export function startCells(radius: number, map?: TileMap): Vec3[] {
  const cells: Vec3[] = [];
  for (const x of GRID) for (const z of GRID) {
    const touching = PILLARS.some(p => Math.hypot(x - p[0], z - p[2]) < hitDistance(radius) + SPEED);
    if (!touching && tileAt(map, [x, 0, z]) !== 'pit') cells.push([x, 0, z]);
  }
  return cells;
}

export function randomStart(rng: Rng, radius: number, map?: TileMap): Vec3 {
  const cells = startCells(radius, map);
  return [...cells[Math.floor(rng() * cells.length)]] as Vec3;
}

export interface EnvOptions {
  speed?: number;
  radius?: number;
  maxSteps?: number;
  shaping?: Shaping;
  gamma?: number;
  stateRep?: StateRep;
  /** Start each episode on a random free cell instead of the centre. */
  randomStart?: boolean;
  rng?: Rng;
  /** Level layout (mud, pits); omit for the open floor. */
  map?: TileMap;
}

export interface StepResult {
  state: string;
  reward: number;
  parts: RewardParts;
  terminal: boolean;
  done: boolean;
  hits: number;
}

/** Headless copy of the game for fast offline training. */
export class PillarEnv {
  pos: Vec3 = [0, 0, 0];
  remaining: number[] = [];
  steps = 0;
  readonly speed: number;
  readonly radius: number;
  readonly maxSteps: number;
  readonly shaping: Shaping;
  readonly gamma: number;
  readonly stateRep: StateRep;
  readonly randomStart: boolean;
  readonly map: TileMap | undefined;
  private rng: Rng;

  constructor(opts: EnvOptions = {}) {
    this.speed = opts.speed ?? SPEED;
    this.radius = opts.radius ?? 0.75;
    this.maxSteps = opts.maxSteps ?? 1500;
    this.shaping = opts.shaping ?? 'undiscounted';
    this.gamma = opts.gamma ?? 0.9;
    this.stateRep = opts.stateRep ?? 'relative';
    this.randomStart = opts.randomStart ?? false;
    this.rng = opts.rng ?? Math.random;
    this.map = opts.map;
    this.reset();
  }

  get state(): string {
    return encodeState(this.stateRep, this.pos, this.remaining);
  }

  reset(start?: Vec3): string {
    this.pos = start
      ? [...start] as Vec3
      : this.randomStart
        ? randomStart(this.rng, this.radius, this.map)
        : this.map ? [...this.map.spawn] as Vec3 : [0, 0, 0];
    this.remaining = PILLARS.map((_, i) => i);
    this.steps = 0;
    return this.state;
  }

  /** terminal = all pillars gone (no bootstrap); done = terminal or step limit hit. */
  step(action: Action): StepResult {
    const { next, hits } = physicsStep(this.pos, actionToVelocity(action, this.speed), this.remaining, this.radius, this.map, this.rng);
    const nextRemaining = this.remaining.filter(i => !hits.includes(i));
    const parts = rewardParts(this.pos, this.remaining, next, nextRemaining, hits.length, this.shaping, this.gamma);
    this.pos = next;
    this.remaining = nextRemaining;
    this.steps++;
    const terminal = nextRemaining.length === 0;
    const done = terminal || this.steps >= this.maxSteps;
    return { state: this.state, reward: parts.total, parts, terminal, done, hits: hits.length };
  }
}
