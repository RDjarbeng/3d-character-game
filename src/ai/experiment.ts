// Seeded multi-run experiments. Pure TypeScript: the browser runs it in a Web Worker,
// and `npm run experiment` runs the same code in Node, so the numbers match.
import { Algorithm, QAgent } from './QAgent';
import { Action, PillarEnv, Shaping, StateRep, TileMap, Vec3, randomStart } from './env';
import { mulberry32 } from './rng';
import { LevelId, getLevel } from './levels';
import { plannerFor, scriptedAction } from './baselines';

/**
 * Who plays: the learning agent, or one of the two hand-made players in
 * baselines.ts (they don't learn, so their curves are flat).
 */
export type Player = 'learner' | 'script' | 'planner';

export interface VariantConfig {
  label: string;
  algorithm: Algorithm;
  stateRep: StateRep;
  shaping: Shaping;
  /** Hitbox the agent trains with, and the one it is tested with. */
  trainRadius: number;
  evalRadius: number;
  /** Train from random cells (true) or always from the centre (false). */
  randomStart: boolean;
  alpha?: number;
  gamma?: number;
  /** Episodes over which exploration falls from 100% to 2% (default 300). */
  epsilonDecay?: number;
  /** Floor layout (default: open floor). */
  level?: LevelId;
  player?: Player;
}

export interface ExperimentSpec {
  id: string;
  title: string;
  question: string;
  /** What to look for once the curves are in. */
  reading: string;
  variants: VariantConfig[];
  episodes: number;
  seeds: number;
  evalEvery: number;
}

/** Greedy test: same fixed random start cells for every run, all 8 pillars, no exploration. */
export const EVAL_STARTS = 32;
export const EVAL_MAX_STEPS = 300;

const BASE: VariantConfig = {
  label: '',
  algorithm: 'q-learning',
  stateRep: 'relative',
  shaping: 'undiscounted',
  trainRadius: 0.75,
  evalRadius: 0.75,
  randomStart: true,
};

const v = (label: string, over: Partial<VariantConfig>): VariantConfig => ({ ...BASE, ...over, label });

/** The same three learners against the two hand-made players, on one level. */
function whyLearn(level: LevelId, title: string, question: string, reading: string): ExperimentSpec {
  const on = { level, epsilonDecay: 1000 };
  return {
    id: `why-${level}`,
    title,
    question,
    reading,
    variants: [
      v('Script: walk to the nearest pillar', { ...on, player: 'script' }),
      v('Planner: told the rules', { ...on, player: 'planner' }),
      v('Q-learning, 25 states (sees no floor)', { ...on, stateRep: 'relative' }),
      v('Q-learning, cell + target', { ...on, stateRep: 'cell-target' }),
      v('Q-learning, cell + pillars left', { ...on, stateRep: 'absolute' }),
    ],
    episodes: 2000,
    seeds: 5,
    evalEvery: 100,
  };
}

const WHY: ExperimentSpec[] = [
  whyLearn(
    'open',
    'Script vs learning: Open floor',
    'A hand-written script that walks to the nearest pillar against an agent that learns. On the open floor nothing is hidden.',
    'With nothing hidden in the level, the script clears every start without any training, and the learners only match it after practice. Learning earns nothing here. The planner is a few steps faster because it also picks the best order of pillars.'
  ),
  whyLearn(
    'mud',
    'Script vs learning: Mud',
    'Mud covers the straight roads out of the middle. Nobody tells the players; a move that starts in mud fails two times in three.',
    'The script still clears every start, but it walks through the mud every time. The learners never see the rule either, yet the cell + target learner finds the dry routes and gets close to the planner, which was given the rules. The full-state learner is too slow to learn the routes separately for every set of pillars left, so it stays level with the script.'
  ),
  whyLearn(
    'moat',
    'Script vs learning: Moat',
    'A ring of pits around the middle with two narrow bridges. Fall in and you start again from the middle. No pillar lines up with a bridge.',
    'The script walks straight at the nearest pillar, falls in, respawns and does it again, so it almost never finishes. To succeed you have to walk away from the pillar first, to a bridge. The full-state learner learns this from falling and reaches the planner. The 25-state learner cannot see the floor, and the cell + target learner mixes up situations with different pillars left, so both stay unreliable. Learning only helps when the agent can perceive what matters.'
  ),
];

export const PRESETS: ExperimentSpec[] = [
  {
    id: 'hitbox',
    title: 'Hitbox shift',
    question:
      'The game used to train every character with the Robot hitbox (0.75), but the Alien hits pillars at 0.6. How much does that mismatch cost?',
    reading:
      'Only one number changes between training and test. Training on the body you test with is the only variant at 100% on every seed. The Robot-trained policy is less reliable on the Alien (the bug that shipped) and also unstable late in training, on both bodies. The reason is coverage: the Robot hits a pillar from two steps away, so it seldom stands one step away: in 400 episodes it updates those four states about half as often as the Alien does, which has to take that last step every time. Open Diagnostics and compare N(s,a) for the cells next to the centre of the policy map.',
    variants: [
      v('Train Robot, test Robot', { trainRadius: 0.75, evalRadius: 0.75, randomStart: false }),
      v('Train Robot, test Alien', { trainRadius: 0.75, evalRadius: 0.6, randomStart: false }),
      v('Train Alien, test Alien', { trainRadius: 0.6, evalRadius: 0.6, randomStart: false }),
    ],
    episodes: 400,
    seeds: 8,
    evalEvery: 20,
  },
  {
    id: 'shaping',
    title: 'Reward shaping',
    question:
      'The reward adds "distance closed this step" on top of +10 per pillar. Does that help, and does the textbook discounted form behave as well as the undiscounted one the game uses?',
    reading:
      'Sparse reward has to stumble onto pillars by chance, so it learns slower and plateaus lower. Discounted shaping is the form with the policy-invariance guarantee (Ng et al. 1999), but it pays (1 - gamma) * distance for standing still, which looked like a wall trap in earlier testing. With random starts the two shaped versions end up level.',
    variants: [
      v('No shaping (sparse)', { shaping: 'none' }),
      v("Discounted: γΦ(s') − Φ(s)", { shaping: 'discounted' }),
      v("Undiscounted: Φ(s') − Φ(s)", { shaping: 'undiscounted' }),
    ],
    episodes: 400,
    seeds: 8,
    evalEvery: 20,
  },
  {
    id: 'algorithms',
    title: 'Q-learning vs SARSA',
    question: 'Off-policy Q-learning, on-policy SARSA and Expected SARSA on the same task, same seeds.',
    reading:
      'There is no cliff here, so the classic SARSA "safe path" effect is small. Expected SARSA averages over the next action instead of sampling it, which removes one source of noise from every update.',
    variants: [
      v('Q-learning', { algorithm: 'q-learning' }),
      v('SARSA', { algorithm: 'sarsa' }),
      v('Expected SARSA', { algorithm: 'expected-sarsa' }),
    ],
    episodes: 400,
    seeds: 8,
    evalEvery: 20,
  },
  {
    id: 'representation',
    title: 'State representation x reward',
    question:
      'The agent sees only a 5x5 binned vector to the nearest pillar (25 states). What if it saw everything: exact position plus which pillars are left (about 74,000 states)? And does the answer depend on the reward?',
    reading:
      'With sparse reward the full state is hopeless for hundreds of episodes: every one of its states has to be reached by chance before it learns anything, while the 25-state abstraction shares what it learns across all pillars. With shaping, each single visit already says which way is closer, so the big table catches up. Dense reward and a good abstraction partly substitute for each other.',
    variants: [
      v('Relative, sparse reward', { stateRep: 'relative', shaping: 'none' }),
      v('Absolute, sparse reward', { stateRep: 'absolute', shaping: 'none' }),
      v('Relative, shaped reward', { stateRep: 'relative', shaping: 'undiscounted' }),
      v('Absolute, shaped reward', { stateRep: 'absolute', shaping: 'undiscounted' }),
    ],
    episodes: 800,
    seeds: 5,
    evalEvery: 40,
  },
  ...WHY,
];

export interface EvalPoint {
  variant: number;
  seed: number;
  episode: number;
  /** Greedy test: % of start cells from which all 8 pillars are cleared within EVAL_MAX_STEPS. */
  successRate: number;
  /** Greedy test: mean steps to clear, failures counted as EVAL_MAX_STEPS. */
  evalSteps: number;
  /** Training episodes since the last point (exploration on). */
  trainReturn: number;
  trainSteps: number;
  statesSeen: number;
}

export function evalStarts(radius: number, map?: TileMap): Vec3[] {
  const rng = mulberry32(12345);
  return Array.from({ length: EVAL_STARTS }, () => randomStart(rng, radius, map));
}

function levelMap(cfg: VariantConfig): TileMap | undefined {
  return getLevel(cfg.level ?? 'open').map;
}

/** The action each kind of player takes in the current state (exploration off). */
function chooser(agent: QAgent, cfg: VariantConfig): (s: string, env: PillarEnv) => Action {
  const player = cfg.player ?? 'learner';
  if (player === 'script') return (_, env) => scriptedAction(env.pos, env.remaining);
  if (player === 'planner') {
    const planner = plannerFor(cfg.evalRadius, cfg.level ?? 'open', levelMap(cfg));
    return (_, env) => planner.action(env.pos, env.remaining);
  }
  return s => agent.chooseAction(s, false);
}

export function evaluate(agent: QAgent, cfg: VariantConfig, starts = evalStarts(cfg.evalRadius, levelMap(cfg))) {
  // Seeded, so mud gives every player the same luck.
  const env = new PillarEnv({
    radius: cfg.evalRadius,
    stateRep: cfg.stateRep,
    shaping: cfg.shaping,
    maxSteps: EVAL_MAX_STEPS,
    map: levelMap(cfg),
    rng: mulberry32(777),
  });
  const act = chooser(agent, cfg);
  let cleared = 0;
  let steps = 0;
  for (const start of starts) {
    let s = env.reset(start);
    for (;;) {
      const r = env.step(act(s, env));
      s = r.state;
      if (r.done) {
        if (r.terminal) cleared++;
        steps += env.steps;
        break;
      }
    }
  }
  return { successRate: (100 * cleared) / starts.length, evalSteps: steps / starts.length };
}

interface Run {
  variant: number;
  seed: number;
  cfg: VariantConfig;
  agent: QAgent;
  env: PillarEnv;
  starts: Vec3[];
  /** Training episodes so far (hand-made players don't train; this just moves them along the x-axis). */
  episodes: number;
}

function makeRuns(spec: ExperimentSpec): Run[] {
  const runs: Run[] = [];
  spec.variants.forEach((cfg, variant) => {
    const starts = evalStarts(cfg.evalRadius, levelMap(cfg));
    for (let seed = 0; seed < spec.seeds; seed++) {
      // Common random numbers: seed k uses the same env stream in every variant.
      const gamma = cfg.gamma ?? 0.9;
      const agent = new QAgent({
        persist: false,
        algorithm: cfg.algorithm,
        alpha: cfg.alpha,
        gamma,
        epsilonDecayEpisodes: cfg.epsilonDecay,
        rng: mulberry32(1000 + seed),
      });
      const env = new PillarEnv({
        radius: cfg.trainRadius,
        shaping: cfg.shaping,
        gamma,
        stateRep: cfg.stateRep,
        randomStart: cfg.randomStart,
        rng: mulberry32(2000 + seed),
        map: levelMap(cfg),
      });
      runs.push({ variant, seed, cfg, agent, env, starts, episodes: 0 });
    }
  });
  return runs;
}

function point(run: Run, trainReturn: number, trainSteps: number): EvalPoint {
  const { successRate, evalSteps } = evaluate(run.agent, run.cfg, run.starts);
  return {
    variant: run.variant,
    seed: run.seed,
    episode: run.episodes,
    successRate,
    evalSteps,
    trainReturn,
    trainSteps,
    statesSeen: run.agent.tableSize,
  };
}

/**
 * Advance every run in lockstep, one evaluation interval at a time, so all curves
 * grow together. Yields the new points after each interval.
 */
export function* runExperiment(spec: ExperimentSpec): Generator<EvalPoint[]> {
  const runs = makeRuns(spec);
  yield runs.map(r => point(r, NaN, NaN));
  for (let done = 0; done < spec.episodes; done += spec.evalEvery) {
    const n = Math.min(spec.evalEvery, spec.episodes - done);
    const batch: EvalPoint[] = [];
    for (const run of runs) {
      run.episodes += n;
      if ((run.cfg.player ?? 'learner') !== 'learner') {
        batch.push(point(run, NaN, NaN));
        continue;
      }
      run.agent.pretrain(n, run.env);
      const recent = run.agent.history.slice(-n);
      const mean = (f: (e: (typeof recent)[number]) => number) => recent.reduce((s, e) => s + f(e), 0) / recent.length;
      batch.push(point(run, mean(e => e.return), mean(e => e.steps)));
    }
    yield batch;
  }
}

export type Metric = 'successRate' | 'evalSteps' | 'trainReturn' | 'trainSteps' | 'statesSeen';

export interface AggRow {
  episode: number;
  [key: string]: number | [number, number] | undefined;
}

/**
 * Per episode and variant: mean across seeds and a 95% confidence band
 * (mean +- 1.96 standard errors). Keys: m{variant} and b{variant}.
 */
export function aggregate(points: EvalPoint[], nVariants: number, metric: Metric): AggRow[] {
  const byEp = new Map<number, EvalPoint[]>();
  for (const p of points) {
    if (!Number.isFinite(p[metric])) continue;
    const list = byEp.get(p.episode) ?? [];
    list.push(p);
    byEp.set(p.episode, list);
  }
  return [...byEp.keys()].sort((a, b) => a - b).map(episode => {
    const row: AggRow = { episode };
    for (let vi = 0; vi < nVariants; vi++) {
      const xs = byEp.get(episode)!.filter(p => p.variant === vi).map(p => p[metric]);
      if (!xs.length) continue;
      const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
      const sd = xs.length > 1 ? Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / (xs.length - 1)) : 0;
      const half = (1.96 * sd) / Math.sqrt(xs.length);
      row[`m${vi}`] = mean;
      row[`b${vi}`] = [mean - half, mean + half];
    }
    return row;
  });
}

/** Final-point summary per variant, for the results table and the CLI. */
export function summarise(points: EvalPoint[], spec: ExperimentSpec) {
  const last = Math.max(...points.map(p => p.episode));
  const auc = aggregate(points, spec.variants.length, 'successRate');
  return spec.variants.map((cfg, vi) => {
    const fin = points.filter(p => p.variant === vi && p.episode === last);
    const m = (f: (p: EvalPoint) => number) => fin.reduce((s, p) => s + f(p), 0) / (fin.length || 1);
    // Area under the success curve, as a % of the best possible: rewards learning fast, not just ending well.
    const ys = auc.map(r => (r[`m${vi}`] as number | undefined) ?? 0);
    const area = ys.length > 1 ? ys.slice(1).reduce((s, y, i) => s + (y + ys[i]) / 2, 0) / (ys.length - 1) : ys[0] ?? 0;
    return {
      label: cfg.label,
      episode: last,
      seeds: fin.length,
      successRate: m(p => p.successRate),
      evalSteps: m(p => p.evalSteps),
      statesSeen: m(p => p.statesSeen),
      successAuc: area,
    };
  });
}
