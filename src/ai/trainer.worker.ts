/// <reference lib="webworker" />
// Runs Training Lab experiments off the main thread so the 3D scene stays smooth.
import { ExperimentSpec, EvalPoint, runExperiment } from './experiment';

export type WorkerIn = { type: 'start'; spec: ExperimentSpec } | { type: 'stop' };
export type WorkerOut =
  | { type: 'points'; points: EvalPoint[]; progress: number }
  | { type: 'done'; ms: number }
  | { type: 'error'; message: string };

let token = 0;

self.onmessage = (e: MessageEvent<WorkerIn>) => {
  const msg = e.data;
  token++;
  if (msg.type === 'stop') return;
  const mine = token;
  const t0 = performance.now();
  const gen = runExperiment(msg.spec);
  const total = Math.ceil(msg.spec.episodes / msg.spec.evalEvery) + 1;
  let n = 0;
  // One evaluation interval per macrotask, so a 'stop' message can get in between.
  const tick = () => {
    if (mine !== token) return;
    try {
      const r = gen.next();
      if (r.done) {
        postMessage({ type: 'done', ms: performance.now() - t0 } satisfies WorkerOut);
        return;
      }
      n++;
      postMessage({ type: 'points', points: r.value, progress: n / total } satisfies WorkerOut);
      setTimeout(tick, 0);
    } catch (err) {
      postMessage({ type: 'error', message: String(err) } satisfies WorkerOut);
    }
  };
  tick();
};
