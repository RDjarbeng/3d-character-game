import { useEffect, useState } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { BODIES, BODY_ORDER, BodyKind } from '../ai/world';
import { INK, SERIES, axisProps, tooltipProps } from './viz';

interface Curve {
  seed: number;
  level: number;
  curve: { step: number; success: number; steps: number }[];
}
export interface CurriculumFile {
  body: BodyKind;
  stepsPerLevel: number;
  seeds: number;
  levels: { id: number; name: string; script: { success: number; steps: number } }[];
  fresh: Curve[];
  sequential: Curve[];
  rehearsal: Curve[];
  /** [seed][stage][level]: success on each level after each stage. */
  after: number[][][];
  afterRehearsal: number[][][];
  /** [seed][checkpoint]: mixed training, success on every level. */
  mixed: { step: number; success: number[] }[][];
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

/** Per level: average success during training (how fast it learns) and at the end. */
function summarise(d: CurriculumFile) {
  return d.levels.map(l => {
    const f = d.fresh.filter(r => r.level === l.id);
    const s = d.sequential.filter(r => r.level === l.id);
    const auc = (rs: Curve[]) => mean(rs.map(r => mean(r.curve.map(p => p.success))));
    const fin = (rs: Curve[]) => mean(rs.map(r => r.curve[r.curve.length - 1].success));
    const rh = d.rehearsal.filter(r => r.level === l.id);
    return {
      level: l.id,
      name: l.name,
      script: l.script.success,
      freshAuc: auc(f),
      seqAuc: auc(s),
      rehAuc: auc(rh),
      freshFinal: fin(f),
      seqFinal: fin(s),
      rightAfter: mean(d.after.map(m => m[l.id - 1][l.id - 1])),
      afterAll: mean(d.after.map(m => m[m.length - 1][l.id - 1])),
      rehearsalAll: mean(d.afterRehearsal.map(m => m[m.length - 1][l.id - 1])),
      mixedAll: mean(d.mixed.map(m => m[m.length - 1].success[l.id - 1])),
    };
  });
}

function Chart({ title, note, data, lines }: { title: string; note: string; data: object[]; lines: { key: string; name: string; color: string; dash?: string }[] }) {
  return (
    <figure className="bg-white/[0.03] rounded-md p-2">
      <figcaption className="mb-1">
        <span className="text-sm font-semibold text-gray-100">{title}</span>
        <span className="block text-[11px] text-gray-400">{note}</span>
      </figcaption>
      <div className="h-52">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 4, right: 12, bottom: 0, left: -8 }}>
            <CartesianGrid stroke={INK.grid} strokeDasharray="2 4" vertical={false} />
            <XAxis dataKey="level" {...axisProps} tickFormatter={v => `L${v}`} />
            <YAxis domain={[0, 100]} {...axisProps} />
            <Tooltip {...tooltipProps} formatter={(v: number, name: string) => [`${v.toFixed(0)}%`, name]} labelFormatter={l => `Level ${l}`} />
            {lines.map(l => (
              <Line key={l.key} dataKey={l.key} name={l.name} stroke={l.color} strokeDasharray={l.dash} strokeWidth={l.dash ? 1.5 : 2} dot={{ r: 3 }} isAnimationActive={false} />
            ))}
            <Legend wrapperStyle={{ fontSize: 11, color: INK.secondary }} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}

/** Results of `npm run curriculum`, loaded from public/results. */
export function CurriculumResults() {
  const [data, setData] = useState<Partial<Record<BodyKind, CurriculumFile>>>({});
  const [missing, setMissing] = useState<BodyKind[]>([]);
  const [body, setBody] = useState<BodyKind>('walker');

  useEffect(() => {
    for (const b of BODY_ORDER) {
      fetch(`${import.meta.env.BASE_URL}results/curriculum-${b}.json`)
        .then(r => (r.ok ? r.json() : Promise.reject()))
        .then(j => setData(d => ({ ...d, [b]: j })))
        .catch(() => setMissing(m => [...m, b]));
    }
  }, []);

  const d = data[body];
  const rows = d ? summarise(d) : [];
  const bodyRows = (d?.levels ?? []).map(l => {
    const row: Record<string, number> = { level: l.id };
    for (const b of BODY_ORDER) {
      const db = data[b];
      if (db) row[b] = summarise(db)[l.id - 1].freshFinal;
    }
    return row;
  });

  return (
    <div className="mt-3 text-sm">
      <p className="text-gray-200">
        One small neural network per body (DQN) sees only the floor around it, range sensors and the direction to the nearest pillar. Nothing in what it sees names the level, so what it learns on one level can carry over to the next. These runs come from <code>npm run curriculum</code>, and spend the same steps four ways: a fresh network for each level; one network through levels 1 to 8 in order; the same order while rehearsing old levels in half the episodes; and one network on a random level every episode.
      </p>
      {missing.length > 0 && <p className="text-xs text-gray-400 mt-1">No results yet for {missing.map(b => BODIES[b].name).join(', ')}. Run <code>npm run curriculum</code>.</p>}

      <nav className="flex gap-1 mt-3" role="tablist">
        {BODY_ORDER.map(b => (
          <button key={b} role="tab" aria-selected={b === body} onClick={() => setBody(b)} className={`px-3 py-1 rounded-full text-xs ${b === body ? 'bg-white text-black' : 'bg-white/10 hover:bg-white/20'}`}>
            {BODIES[b].name}
          </button>
        ))}
      </nav>

      {d && (
        <div className="grid gap-3 mt-3">
          <p className="text-xs text-gray-400">
            {d.seeds} seeds, {d.stepsPerLevel.toLocaleString()} steps per level. Success = share of 24 fixed start cells cleared within 300 steps, no exploration.
          </p>
          <Chart
            title="Learning speed: average success while training on each level"
            note="Higher means it learned the level sooner. If skills carry over, the carried-over network starts ahead on later levels."
            data={rows}
            lines={[
              { key: 'freshAuc', name: 'Fresh network for this level', color: SERIES[0] },
              { key: 'seqAuc', name: 'Carried over, levels in order', color: SERIES[1] },
              { key: 'rehAuc', name: 'Carried over, rehearsing old levels', color: SERIES[2] },
              { key: 'script', name: 'Script (no learning)', color: INK.secondary, dash: '6 4' },
            ]}
          />
          <Chart
            title="Forgetting: success on every level once training is over"
            note="In order, the network is tested on each old level after finishing level 8. Rehearsal replays a random earlier level in half the episodes. Mixed plays a random level every episode from the start. Same total steps for all three."
            data={rows}
            lines={[
              { key: 'afterAll', name: 'Levels in order', color: SERIES[1] },
              { key: 'rehearsalAll', name: 'In order, with rehearsal', color: SERIES[2] },
              { key: 'mixedAll', name: 'Random level each episode', color: SERIES[3] },
              { key: 'freshFinal', name: 'Fresh network, its level only', color: INK.secondary, dash: '6 4' },
            ]}
          />
        </div>
      )}

      {bodyRows.length > 0 && (
        <div className="mt-3">
          <Chart
            title="Which body suits which level: final success, fresh network"
            note="Same training budget for each body. The levels were designed so each body has levels it is good and bad at."
            data={bodyRows}
            lines={BODY_ORDER.filter(b => data[b]).map((b, k) => ({ key: b, name: BODIES[b].name, color: SERIES[k] }))}
          />
        </div>
      )}
    </div>
  );
}
