// Train the offline models the game can start from: `npm run train-models -- <body> [stepsPerLevel]`.
// One network per body, trained on a random level every episode (8 x stepsPerLevel
// steps in total). In `npm run curriculum` this kept every level best: training the
// levels in order forgot the early ones. Saved to public/models/<body>.json.
import { writeFileSync } from 'node:fs';
import { newAgent, trainMixed, evaluate, greedy, LEVELS2 } from '../src/ai/curriculum';
import type { BodyKind } from '../src/ai/world';

const body = process.argv[2] as BodyKind;
const T = Number(process.argv[3] ?? 30000);
const t0 = Date.now();
const agent = newAgent(7, { epsSteps: T * 8 * 0.6 });
trainMixed(agent, r => LEVELS2[Math.floor(r() * LEVELS2.length)], body, T * LEVELS2.length, 9001);
const success = Object.fromEntries(LEVELS2.map(l => [l.id, Math.round(evaluate(greedy(agent), l, body).success)]));
writeFileSync(`public/models/${body}.json`, JSON.stringify({ body, steps: T * LEVELS2.length, training: 'random level each episode', success, model: agent.online.toJSON() }));
console.log(body, `${((Date.now() - t0) / 60000).toFixed(1)} min`, 'success per level:', JSON.stringify(success));
