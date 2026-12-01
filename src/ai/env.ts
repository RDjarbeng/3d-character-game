// Pure game physics + RL environment, shared by the 3D scene and headless training.
// Keeping one copy of the rules means the agent trains on exactly the game it plays.

export type Vec3 = [number, number, number];
export type Action = 'up' | 'down' | 'left' | 'right';

export const ACTIONS: Action[] = ['up', 'down', 'left', 'right'];
export const BOUND = 4;
export const HIT_MARGIN = 0.3;
export const PILLAR_COUNT = 8;
const PILLAR_RING_RADIUS = 4;

export const PILLARS: Vec3[] = Array.from({ length: PILLAR_COUNT }, (_, i) => {
  const angle = (i / PILLAR_COUNT) * Math.PI * 2;
  return [Math.cos(angle) * PILLAR_RING_RADIUS, 0.75, Math.sin(angle) * PILLAR_RING_RADIUS];
});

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

/** One physics tick: returns the clamped next position and the pillars hit on the way. */
export function physicsStep(
  pos: Vec3,
  vel: Vec3,
  remaining: number[],
  radius: number
): { next: Vec3; hits: number[] } {
  const raw: Vec3 = [pos[0] + vel[0], pos[1], pos[2] + vel[2]];
  const hits = remaining.filter(i => {
    const p = PILLARS[i];
    return Math.hypot(raw[0] - p[0], raw[2] - p[2]) < radius + HIT_MARGIN;
  });
  const next: Vec3 = [
    Math.max(-BOUND, Math.min(BOUND, raw[0])),
    raw[1],
    Math.max(-BOUND, Math.min(BOUND, raw[2])),
  ];
  return { next, hits };
}

function nearest(pos: Vec3, remaining: number[]): { idx: number; dist: number } {
  let idx = -1;
  let dist = Infinity;
  for (const i of remaining) {
    const d = Math.hypot(pos[0] - PILLARS[i][0], pos[2] - PILLARS[i][2]);
    if (d < dist) { dist = d; idx = i; }
  }
  return { idx, dist };
}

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

export const REWARD = {
  pillar: 10,
  step: -0.05,
};

/** Potential = minus distance to nearest remaining pillar (0 when none are left). */
function potential(pos: Vec3, remaining: number[]): number {
  return remaining.length ? -nearest(pos, remaining).dist : 0;
}

/**
 * Reward for one transition: step cost + pillar bonus + shaping term
 * phi(s') - phi(s), i.e. "distance closed this step" (potential-based shaping,
 * Ng et al. 1999). Unlike a flat "near a pillar" bonus it can't be farmed by
 * hovering. The shaping term is deliberately undiscounted: with gamma * phi(s'),
 * standing still (pushed into a wall) earns (1 - gamma) * distance, which beats
 * the step cost when far from a pillar and became a trap in testing.
 */
export function transitionReward(
  pos: Vec3,
  remaining: number[],
  next: Vec3,
  nextRemaining: number[],
  hits: number
): number {
  const shaping = potential(next, nextRemaining) - potential(pos, remaining);
  return REWARD.step + hits * REWARD.pillar + shaping;
}

/** Headless copy of the game for fast offline training. */
export class PillarEnv {
  pos: Vec3 = [0, 0, 0];
  remaining: number[] = [];
  steps = 0;

  constructor(
    private speed = 0.5, // matches the characters in Character.tsx
    private radius = 0.75,
    private maxSteps = 1500
  ) {
    this.reset();
  }

  reset(): string {
    this.pos = [0, 0, 0];
    this.remaining = PILLARS.map((_, i) => i);
    this.steps = 0;
    return stateKey(this.pos, this.remaining);
  }

  /** terminal = all pillars gone (no bootstrap); done = terminal or step limit hit. */
  step(action: Action): { state: string; reward: number; terminal: boolean; done: boolean; hits: number } {
    const { next, hits } = physicsStep(this.pos, actionToVelocity(action, this.speed), this.remaining, this.radius);
    const nextRemaining = this.remaining.filter(i => !hits.includes(i));
    const reward = transitionReward(this.pos, this.remaining, next, nextRemaining, hits.length);
    this.pos = next;
    this.remaining = nextRemaining;
    this.steps++;
    const terminal = nextRemaining.length === 0;
    const done = terminal || this.steps >= this.maxSteps;
    return { state: stateKey(next, nextRemaining), reward, terminal, done, hits: hits.length };
  }
}
