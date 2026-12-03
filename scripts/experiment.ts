// Run the Training Lab experiments headless: `npm run experiment [-- presetId ...]`.
// Same code and seeds as the in-browser lab, so the numbers match what it plots.
import { PRESETS, runExperiment, summarise, EvalPoint } from '../src/ai/experiment';

const wanted = process.argv.slice(2);
const specs = wanted.length ? PRESETS.filter(p => wanted.includes(p.id)) : PRESETS;
if (!specs.length) {
  console.error(`Unknown preset. Choose from: ${PRESETS.map(p => p.id).join(', ')}`);
  process.exit(1);
}

for (const spec of specs) {
  const t0 = Date.now();
  const points: EvalPoint[] = [];
  for (const batch of runExperiment(spec)) points.push(...batch);
  console.log(`\n${spec.title} (${spec.seeds} seeds, ${spec.episodes} episodes, ${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  console.table(
    summarise(points, spec).map(s => ({
      variant: s.label,
      'greedy success %': s.successRate.toFixed(1),
      'success AUC %': s.successAuc.toFixed(1),
      'steps to clear': s.evalSteps.toFixed(0),
      'states seen': s.statesSeen.toFixed(0),
    }))
  );
}
