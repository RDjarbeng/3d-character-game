// Does learning carry over from level to level, and does it stay?
//
//   npm run curriculum -- run <body> <seed> [stepsPerLevel]   one body and seed -> public/results/parts/
//   npm run curriculum -- merge                                parts -> public/results/curriculum-<body>.json
//
// Four ways to spend the same 8 x T steps, per body and seed:
// - fresh:      a new network for every level, trained only on that level (T steps each);
// - sequential: one network through levels 1..8 in order (T steps each);
// - rehearsal:  the same order, but on level k half the episodes replay a random earlier level;
// - mixed:      one network, every episode a random level from 1..8, 8 x T steps.
// The sequential and rehearsal networks start each new level by exploring again from 50%.
// Every network is tested greedily: on its current level 8 times during each stage,
// and on all levels after each stage (to see forgetting).
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { newAgent, train, trainMixed, evaluate, greedy, script, LEVELS2 } from '../src/ai/curriculum';
import type { DQNAgent } from '../src/ai/dqn';
import type { BodyKind } from '../src/ai/world';

const CHECKS = 8;
const PARTS = 'public/results/parts';
const [mode, ...rest] = process.argv.slice(2);

type Point = { step: number; success: number; steps: number };
interface Part {
  body: BodyKind;
  seed: number;
  stepsPerLevel: number;
  fresh: { level: number; curve: Point[] }[];
  sequential: { level: number; curve: Point[] }[];
  rehearsal: { level: number; curve: Point[] }[];
  /** [stage][level] success after finishing stage, for sequential / rehearsal. */
  afterSequential: number[][];
  afterRehearsal: number[][];
  /** Mixed training: success on every level at 8 checkpoints. */
  mixed: { step: number; success: number[] }[];
}

const all = (agent: DQNAgent, body: BodyKind) => LEVELS2.map(l => evaluate(greedy(agent), l, body).success);

function staged(body: BodyKind, seed: number, T: number, rehearse: boolean) {
  const agent = newAgent(seed, { epsSteps: T * 0.6 });
  const curves: { level: number; curve: Point[] }[] = [];
  const after: number[][] = [];
  for (const lv of LEVELS2) {
    if (lv.id > 1) agent.restartExploration(0.5, T * 0.6);
    const earlier = LEVELS2.filter(l => l.id < lv.id);
    const curve: Point[] = [];
    for (let c = 1; c <= CHECKS; c++) {
      const s = seed * 1000 + lv.id * 10 + c;
      if (rehearse && earlier.length) trainMixed(agent, r => (r() < 0.5 ? lv : earlier[Math.floor(r() * earlier.length)]), body, T / CHECKS, s);
      else train(agent, lv, body, T / CHECKS, s);
      curve.push({ step: (c * T) / CHECKS, ...evaluate(greedy(agent), lv, body) });
    }
    curves.push({ level: lv.id, curve });
    after.push(all(agent, body));
  }
  return { curves, after };
}

if (mode === 'run') {
  const body = rest[0] as BodyKind;
  const seed = Number(rest[1]);
  const T = Number(rest[2] ?? 30000);
  const t0 = Date.now();
  const part: Part = { body, seed, stepsPerLevel: T, fresh: [], sequential: [], rehearsal: [], afterSequential: [], afterRehearsal: [], mixed: [] };
  for (const lv of LEVELS2) {
    const agent = newAgent(seed, { epsSteps: T * 0.6 });
    const curve: Point[] = [];
    for (let c = 1; c <= CHECKS; c++) {
      train(agent, lv, body, T / CHECKS, seed * 1000 + lv.id * 10 + c);
      curve.push({ step: (c * T) / CHECKS, ...evaluate(greedy(agent), lv, body) });
    }
    part.fresh.push({ level: lv.id, curve });
  }
  const seq = staged(body, seed, T, false);
  part.sequential = seq.curves;
  part.afterSequential = seq.after;
  const reh = staged(body, seed, T, true);
  part.rehearsal = reh.curves;
  part.afterRehearsal = reh.after;
  const mixed = newAgent(seed, { epsSteps: T * 8 * 0.6 });
  for (let c = 1; c <= CHECKS; c++) {
    trainMixed(mixed, r => LEVELS2[Math.floor(r() * LEVELS2.length)], body, T, seed * 1000 + 900 + c);
    part.mixed.push({ step: c * T, success: all(mixed, body) });
  }
  mkdirSync(PARTS, { recursive: true });
  writeFileSync(`${PARTS}/curriculum-${body}-s${seed}.json`, JSON.stringify(part));
  console.log(`${body} seed ${seed} done in ${((Date.now() - t0) / 60000).toFixed(1)} min`);
} else if (mode === 'merge') {
  const parts: Part[] = readdirSync(PARTS).map(f => JSON.parse(readFileSync(`${PARTS}/${f}`, 'utf8')));
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  for (const body of [...new Set(parts.map(p => p.body))]) {
    const ps = parts.filter(p => p.body === body).sort((a, b) => a.seed - b.seed);
    const out = {
      body,
      stepsPerLevel: ps[0].stepsPerLevel,
      seeds: ps.length,
      levels: LEVELS2.map(l => ({ id: l.id, name: l.name, script: evaluate(script, l, body) })),
      fresh: ps.flatMap(p => p.fresh.map(r => ({ seed: p.seed, ...r }))),
      sequential: ps.flatMap(p => p.sequential.map(r => ({ seed: p.seed, ...r }))),
      rehearsal: ps.flatMap(p => p.rehearsal.map(r => ({ seed: p.seed, ...r }))),
      after: ps.map(p => p.afterSequential),
      afterRehearsal: ps.map(p => p.afterRehearsal),
      mixed: ps.map(p => p.mixed),
    };
    writeFileSync(`public/results/curriculum-${body}.json`, JSON.stringify(out));
    const fin = (rs: { level: number; curve: Point[] }[], id: number) => mean(rs.filter(r => r.level === id).map(r => r.curve[r.curve.length - 1].success));
    console.log(`\n${body} (${ps.length} seeds)`);
    console.table(
      LEVELS2.map(l => ({
        level: `${l.id} ${l.name}`,
        script: out.levels[l.id - 1].script.success.toFixed(0),
        fresh: fin(out.fresh, l.id).toFixed(0),
        'sequential (at its stage)': fin(out.sequential, l.id).toFixed(0),
        'sequential after all 8': mean(out.after.map(m => m[7][l.id - 1])).toFixed(0),
        'rehearsal after all 8': mean(out.afterRehearsal.map(m => m[7][l.id - 1])).toFixed(0),
        'mixed at end': mean(out.mixed.map(m => m[m.length - 1].success[l.id - 1])).toFixed(0),
      }))
    );
  }
} else {
  console.error('Usage: npm run curriculum -- run <walker|roller|hopper> <seed> [stepsPerLevel] | merge');
  process.exit(1);
}
