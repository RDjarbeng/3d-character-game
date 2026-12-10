// Training and testing one DQN agent across numbered levels. Shared by the
// command line (`npm run curriculum`), the Training Lab and the game.
import { DQNAgent, DQNOptions } from './dqn';
import { BODIES, BodyKind, Episode, LEVELS2, LevelDef, OBS_SIZE, World, scriptAction } from './world';
import { mulberry32 } from './rng';

export const EVAL_EPISODES = 24;
export const EVAL_MAX_STEPS = 300;

export function newAgent(seed: number, over: Partial<DQNOptions> = {}): DQNAgent {
  return new DQNAgent({ obsSize: OBS_SIZE, actions: 4, seed, trainEvery: 4, ...over });
}

/** Train for `steps` environment steps on one level, starting episodes on random free cells. */
export function train(agent: DQNAgent, level: LevelDef, body: BodyKind, steps: number, seed: number) {
  const w = new World(level, BODIES[body], mulberry32(seed));
  const ep = new Episode(w, EVAL_MAX_STEPS);
  w.reset(w.randomStart());
  let episodes = 0;
  for (let k = 0; k < steps; k++) {
    const o = w.observe();
    const a = agent.chooseAction(o);
    const t = ep.step(a);
    agent.observe(o, a, t.reward, w.observe(), t.terminal);
    if (t.done) {
      episodes++;
      w.reset(w.randomStart());
    }
  }
  return episodes;
}

/**
 * Train with a level chosen afresh for every episode (`pick` gets a seeded random
 * function). Used for rehearsal and for mixed training.
 */
export function trainMixed(agent: DQNAgent, pick: (r: () => number) => LevelDef, body: BodyKind, steps: number, seed: number) {
  const rng = mulberry32(seed);
  const worlds = new Map<number, { w: World; ep: Episode }>();
  const get = (lv: LevelDef) => {
    let x = worlds.get(lv.id);
    if (!x) {
      const w = new World(lv, BODIES[body], mulberry32(seed + lv.id));
      x = { w, ep: new Episode(w, EVAL_MAX_STEPS) };
      worlds.set(lv.id, x);
    }
    return x;
  };
  let cur = get(pick(rng));
  cur.w.reset(cur.w.randomStart());
  for (let k = 0; k < steps; k++) {
    const o = cur.w.observe();
    const a = agent.chooseAction(o);
    const t = cur.ep.step(a);
    agent.observe(o, a, t.reward, cur.w.observe(), t.terminal);
    if (t.done) {
      cur = get(pick(rng));
      cur.w.reset(cur.w.randomStart());
    }
  }
}

export type Policy = (w: World) => number;

export const greedy = (agent: DQNAgent): Policy => w => agent.chooseAction(w.observe(), false);
export const script: Policy = w => scriptAction(w);

/** Greedy test from fixed random start cells: % cleared within the step limit, and mean steps (failures = limit). */
export function evaluate(policy: Policy, level: LevelDef, body: BodyKind) {
  const w = new World(level, BODIES[body], mulberry32(777));
  const ep = new Episode(w, EVAL_MAX_STEPS);
  const pick = mulberry32(4242);
  const cells = w.startCells();
  let cleared = 0;
  let steps = 0;
  for (let e = 0; e < EVAL_EPISODES; e++) {
    w.reset(cells[Math.floor(pick() * cells.length)]);
    let t;
    do t = ep.step(policy(w));
    while (!t.done);
    if (t.terminal) cleared++;
    steps += w.steps;
  }
  return { success: (100 * cleared) / EVAL_EPISODES, steps: steps / EVAL_EPISODES };
}

export { LEVELS2 };
