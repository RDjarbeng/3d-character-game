import { useEffect, useRef, useState } from 'react';
import { Area, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { X, Play, Square, Download } from 'lucide-react';
import {
  PRESETS,
  ExperimentSpec,
  EvalPoint,
  Metric,
  aggregate,
  summarise,
  EVAL_STARTS,
  EVAL_MAX_STEPS,
} from '../ai/experiment';
import type { WorkerIn, WorkerOut } from '../ai/trainer.worker';
import { SERIES, INK, SURFACE, axisProps, downloadFile } from './viz';
import { CurriculumResults } from './CurriculumResults';

interface RunState {
  spec: ExperimentSpec;
  points: EvalPoint[];
  progress: number;
  status: 'idle' | 'running' | 'done' | 'stopped' | 'error';
  ms?: number;
  error?: string;
}

/**
 * Learners take the categorical colours in order. The two hand-made players
 * (they don't learn) are drawn as neutral dashed reference lines.
 */
function seriesStyle(spec: ExperimentSpec, i: number): { color: string; dash?: string; baseline: boolean } {
  const player = spec.variants[i].player ?? 'learner';
  if (player === 'script') return { color: INK.secondary, dash: '6 4', baseline: true };
  if (player === 'planner') return { color: INK.primary, dash: '2 3', baseline: true };
  const learnerIndex = spec.variants.slice(0, i).filter(v => (v.player ?? 'learner') === 'learner').length;
  return { color: SERIES[learnerIndex], baseline: false };
}

function describe(v: ExperimentSpec['variants'][number]): string {
  const level = v.level && v.level !== 'open' ? `${v.level} level, ` : '';
  if (v.player === 'script') return `${level}hand-written, no training, knows nothing about the floor`;
  if (v.player === 'planner') return `${level}value iteration on the true rules of the level (an upper bound)`;
  return `${level}${v.algorithm}, ${v.stateRep} state, ${v.shaping === 'none' ? 'sparse reward' : `${v.shaping} shaping`}, train hitbox ${v.trainRadius}, test hitbox ${v.evalRadius}, ${v.randomStart ? 'random starts' : 'starts at centre'}`;
}

// Results survive closing the panel (module scope, per preset).
const results = new Map<string, RunState>();

const CHARTS: { metric: Metric; title: string; note: string; domain?: [number, number] }[] = [
  { metric: 'successRate', title: 'Greedy test: success %', note: `% of ${EVAL_STARTS} fixed start cells cleared within ${EVAL_MAX_STEPS} steps, ε = 0. Higher is better.`, domain: [0, 100] },
  { metric: 'evalSteps', title: 'Greedy test: steps to clear', note: `Failures count as ${EVAL_MAX_STEPS}. Lower is better.`, domain: [0, EVAL_MAX_STEPS] },
  { metric: 'trainReturn', title: 'Training return per episode', note: 'With exploration on, averaged over each interval. What a plain reward curve shows.' },
];

interface TooltipEntry {
  dataKey?: string | number;
  value?: number;
  payload: Record<string, number | [number, number]>;
}

function ChartTooltip({ active, payload, label, spec }: { active?: boolean; payload?: TooltipEntry[]; label?: number; spec: ExperimentSpec }) {
  if (!active || !payload?.length) return null;
  const means = payload.filter(p => String(p.dataKey).startsWith('m') && typeof p.value === 'number');
  return (
    <div style={{ background: SURFACE, border: `1px solid ${INK.grid}`, borderRadius: 6, padding: '6px 8px', fontSize: 12 }}>
      <div style={{ color: INK.primary, marginBottom: 2 }}>episode {label}</div>
      {means.map(p => {
        const vi = Number(String(p.dataKey).slice(1));
        const band = p.payload[`b${vi}`] as [number, number] | undefined;
        return (
          <div key={String(p.dataKey)} style={{ color: INK.secondary, display: 'flex', gap: 6, alignItems: 'center' }}>
            <span style={{ width: 8, height: 8, borderRadius: 2, background: seriesStyle(spec, vi).color, display: 'inline-block' }} />
            <span>{spec.variants[vi].label}:</span>
            <span style={{ color: INK.primary }}>{(p.value as number).toFixed(1)}</span>
            {band && <span>[{band[0].toFixed(1)}, {band[1].toFixed(1)}]</span>}
          </div>
        );
      })}
    </div>
  );
}

function CurveChart({ run, metric, title, note, domain }: { run: RunState } & (typeof CHARTS)[number]) {
  const data = aggregate(run.points, run.spec.variants.length, metric);
  return (
    <figure className="bg-white/[0.03] rounded-md p-2">
      <figcaption className="mb-1">
        <span className="text-sm font-semibold text-gray-100">{title}</span>
        <span className="block text-[11px] text-gray-400">{note}</span>
      </figcaption>
      <div className="h-48">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 4, right: 12, bottom: 0, left: -8 }}>
            <CartesianGrid stroke={INK.grid} strokeDasharray="2 4" vertical={false} />
            <XAxis dataKey="episode" type="number" domain={[0, run.spec.episodes]} {...axisProps} />
            <YAxis domain={domain ?? ['auto', 'auto']} allowDataOverflow={!!domain} {...axisProps} />
            <Tooltip content={<ChartTooltip spec={run.spec} />} />
            {run.spec.variants.map((_, i) =>
              seriesStyle(run.spec, i).baseline ? null : (
                <Area key={`b${i}`} dataKey={`b${i}`} stroke="none" fill={seriesStyle(run.spec, i).color} fillOpacity={0.16} isAnimationActive={false} legendType="none" activeDot={false} />
              )
            )}
            {run.spec.variants.map((v, i) => {
              const st = seriesStyle(run.spec, i);
              return (
                <Line key={`m${i}`} dataKey={`m${i}`} name={v.label} stroke={st.color} strokeDasharray={st.dash} strokeWidth={st.baseline ? 1.5 : 2} dot={false} isAnimationActive={false} />
              );
            })}
            <Legend wrapperStyle={{ fontSize: 11, color: INK.secondary }} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}

function ResultsTable({ run }: { run: RunState }) {
  if (!run.points.length) return null;
  const rows = summarise(run.points, run.spec);
  const last = Math.max(...run.points.map(p => p.episode));
  const ci = (vi: number) => {
    const xs = run.points.filter(p => p.variant === vi && p.episode === last).map(p => p.successRate);
    const m = xs.reduce((s, x) => s + x, 0) / xs.length;
    const sd = xs.length > 1 ? Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1)) : 0;
    return (1.96 * sd) / Math.sqrt(xs.length);
  };
  return (
    <table className="w-full text-xs mt-2">
      <caption className="text-left text-gray-400 mb-1">At episode {last}, mean over {rows[0].seeds} seeds</caption>
      <thead className="text-gray-400">
        <tr>
          <th className="text-left font-normal">Variant</th>
          <th className="text-right font-normal">Success %</th>
          <th className="text-right font-normal" title="Area under the success curve as % of perfect: rewards learning fast, not just ending well">Success AUC %</th>
          <th className="text-right font-normal">Steps to clear</th>
          <th className="text-right font-normal">States seen</th>
        </tr>
      </thead>
      <tbody className="font-mono">
        {rows.map((r, i) => (
          <tr key={r.label}>
            <td className="font-sans text-gray-100">
              <span className="inline-block w-2 h-2 rounded-sm mr-1.5" style={{ background: seriesStyle(run.spec, i).color }} />
              {r.label}
            </td>
            <td className="text-right">{r.successRate.toFixed(1)} ± {ci(i).toFixed(1)}</td>
            <td className="text-right">{r.successAuc.toFixed(1)}</td>
            <td className="text-right">{r.evalSteps.toFixed(0)}</td>
            <td className="text-right">{seriesStyle(run.spec, i).baseline ? 'n/a' : Math.round(r.statesSeen).toLocaleString()}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function toCsv(run: RunState): string {
  const head = 'experiment,variant,seed,episode,success_rate,eval_steps,train_return,train_steps,states_seen';
  const lines = run.points.map(p =>
    [run.spec.id, JSON.stringify(run.spec.variants[p.variant].label), p.seed, p.episode, p.successRate, p.evalSteps, p.trainReturn, p.trainSteps, p.statesSeen].join(',')
  );
  return [head, ...lines].join('\n');
}

export function TrainingLab({ onClose }: { onClose: () => void }) {
  const [section, setSection] = useState<'levels' | 'tabular'>('levels');
  const [presetId, setPresetId] = useState(PRESETS[0].id);
  const preset = PRESETS.find(p => p.id === presetId)!;
  const [seeds, setSeeds] = useState(preset.seeds);
  const [, force] = useState(0);
  const worker = useRef<Worker | null>(null);
  const runningId = useRef<string | null>(null);

  useEffect(() => {
    const w = new Worker(new URL('../ai/trainer.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<WorkerOut>) => {
      const id = runningId.current;
      const run = id ? results.get(id) : undefined;
      if (!run) return;
      const msg = e.data;
      if (msg.type === 'points') {
        run.points = run.points.concat(msg.points);
        run.progress = msg.progress;
      } else if (msg.type === 'done') {
        run.status = 'done';
        run.progress = 1;
        run.ms = msg.ms;
        runningId.current = null;
      } else {
        run.status = 'error';
        run.error = msg.message;
        runningId.current = null;
      }
      force(n => n + 1);
    };
    worker.current = w;
    return () => {
      w.terminate();
      const id = runningId.current;
      const run = id ? results.get(id) : undefined;
      if (run && run.status === 'running') run.status = 'stopped';
    };
  }, []);

  useEffect(() => setSeeds(preset.seeds), [preset]);

  const run = results.get(presetId);
  const busy = runningId.current !== null;

  const start = () => {
    const spec: ExperimentSpec = { ...preset, seeds };
    results.set(presetId, { spec, points: [], progress: 0, status: 'running' });
    runningId.current = presetId;
    worker.current?.postMessage({ type: 'start', spec } satisfies WorkerIn);
    force(n => n + 1);
  };

  const stop = () => {
    worker.current?.postMessage({ type: 'stop' } satisfies WorkerIn);
    const id = runningId.current;
    const r = id ? results.get(id) : undefined;
    if (r) r.status = 'stopped';
    runningId.current = null;
    force(n => n + 1);
  };

  return (
    <aside
      className="absolute top-0 right-0 bottom-0 z-30 w-full max-w-[760px] overflow-y-auto text-white shadow-2xl"
      style={{ background: SURFACE }}
      aria-label="Training Lab"
    >
      <div className="p-4">
        <header className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold">Training Lab</h2>
            <p className="text-xs text-gray-400">
              Seeded experiments on a headless copy of the game, run in a Web Worker. Each curve is the mean of several independent
              runs with a 95% confidence band; every variant sees the same seeds.
            </p>
          </div>
          <button onClick={onClose} className="p-1 rounded hover:bg-white/10" aria-label="Close Training Lab">
            <X size={20} />
          </button>
        </header>

        <div className="flex gap-1 mt-3 border-b border-white/10" role="tablist" aria-label="Lab section">
          {([['levels', 'Levels and bodies (neural network)'], ['tabular', 'Open floor experiments (Q-table)']] as const).map(([id, label]) => (
            <button
              key={id}
              role="tab"
              aria-selected={section === id}
              onClick={() => setSection(id)}
              className={`px-3 py-1.5 text-xs -mb-px border-b-2 ${section === id ? 'border-white text-white' : 'border-transparent text-gray-400 hover:text-gray-200'}`}
            >
              {label}
            </button>
          ))}
        </div>

        {section === 'levels' && <CurriculumResults />}
        {section === 'tabular' && (
        <>

        <nav className="flex flex-wrap gap-1 mt-3" role="tablist">
          {PRESETS.map(p => (
            <button
              key={p.id}
              role="tab"
              aria-selected={p.id === presetId}
              onClick={() => setPresetId(p.id)}
              className={`px-3 py-1 rounded-full text-xs ${p.id === presetId ? 'bg-white text-black' : 'bg-white/10 hover:bg-white/20'}`}
            >
              {p.title}
              {results.get(p.id)?.status === 'done' ? ' ✓' : ''}
            </button>
          ))}
        </nav>

        <p className="text-sm text-gray-200 mt-3">{preset.question}</p>
        <ul className="text-xs text-gray-400 mt-1 list-disc pl-5">
          {preset.variants.map((v, i) => (
            <li key={v.label}>
              <span className="inline-block w-2 h-2 rounded-sm mr-1.5" style={{ background: seriesStyle(preset, i).color }} />
              {v.label}: {describe(v)}
            </li>
          ))}
        </ul>

        <div className="flex items-center gap-3 mt-3 text-xs">
          <label htmlFor="lab-seeds" className="text-gray-300">Seeds</label>
          <select id="lab-seeds" value={seeds} onChange={e => setSeeds(Number(e.target.value))} disabled={busy} className="bg-gray-800 rounded px-1 py-0.5">
            {[3, 5, 8, 16].map(n => <option key={n} value={n}>{n}</option>)}
          </select>
          <span className="text-gray-400">{preset.episodes} episodes, test every {preset.evalEvery}</span>
          {busy && runningId.current === presetId ? (
            <button onClick={stop} className="ml-auto flex items-center gap-1 px-3 py-1 rounded bg-white/10 hover:bg-white/20">
              <Square size={14} /> Stop
            </button>
          ) : (
            <button onClick={start} disabled={busy} className="ml-auto flex items-center gap-1 px-3 py-1 rounded bg-sky-600 hover:bg-sky-500 disabled:opacity-40">
              <Play size={14} /> {run ? 'Run again' : 'Run experiment'}
            </button>
          )}
        </div>
        {busy && runningId.current !== presetId && <p className="text-xs text-gray-400 mt-1">Another experiment is running; stop it first.</p>}

        {run && (
          <>
            <div className="h-1 bg-white/10 rounded mt-2 overflow-hidden" role="progressbar" aria-valuenow={Math.round(run.progress * 100)}>
              <div className="h-full bg-sky-500 transition-all" style={{ width: `${run.progress * 100}%` }} />
            </div>
            <p className="text-[11px] text-gray-400 mt-1">
              {run.status === 'running' && `Running… ${Math.round(run.progress * 100)}%`}
              {run.status === 'done' && `Done in ${((run.ms ?? 0) / 1000).toFixed(1)} s.`}
              {run.status === 'stopped' && 'Stopped.'}
              {run.status === 'error' && `Error: ${run.error}`}
            </p>

            <div className="grid gap-3 mt-2">
              {CHARTS.map(c => <CurveChart key={c.metric} run={run} {...c} />)}
            </div>

            <ResultsTable run={run} />

            <section className="mt-3 text-sm">
              <h3 className="text-xs uppercase tracking-wide text-gray-400">What to look for</h3>
              <p className="text-gray-200 mt-1">{preset.reading}</p>
            </section>

            <div className="flex gap-2 mt-3 text-xs">
              <button
                onClick={() => downloadFile(`${run.spec.id}-runs.csv`, toCsv(run), 'text/csv')}
                className="flex items-center gap-1 px-2 py-1 rounded bg-white/10 hover:bg-white/20"
              >
                <Download size={14} /> Raw runs (CSV)
              </button>
              <button
                onClick={() => downloadFile(`${run.spec.id}-spec.json`, JSON.stringify(run.spec, null, 2))}
                className="flex items-center gap-1 px-2 py-1 rounded bg-white/10 hover:bg-white/20"
              >
                <Download size={14} /> Config (JSON)
              </button>
              <span className="text-gray-500 self-center">Default seeds, same numbers headless: <code>npm run experiment {run.spec.id}</code></span>
            </div>
          </>
        )}
        </>
        )}
      </div>
    </aside>
  );
}
