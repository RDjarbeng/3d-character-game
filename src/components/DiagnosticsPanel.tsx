import { useState, type ReactNode } from 'react';
import { QAgent } from '../ai/QAgent';
import { ACTIONS, BINS, PILLARS, StateRep, encodeState, nearest } from '../ai/env';
import { telemetry } from '../ai/telemetry';
import { INK, SERIES, valueColor } from './viz';
import { useTick } from './useTick';

const ARROW: Record<string, string> = { up: '↑', down: '↓', left: '←', right: '→' };

const NEXT_VALUE: Record<QAgent['algorithm'], string> = {
  'q-learning': "max_a' Q(s',a')",
  sarsa: "Q(s',a'), a' sampled",
  'expected-sarsa': "Σ π(a'|s') Q(s',a')",
};

const STATE_NAMES: Record<StateRep, string> = {
  relative: 'where the nearest pillar is (25)',
  'cell-target': 'cell + nearest pillar',
  absolute: 'cell + pillars left',
};
const STATE_COUNTS: Record<StateRep, string> = { relative: '24', 'cell-target': '2,312', absolute: '73,984' };

const f = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '–');

function Row({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="flex justify-between gap-2" title={hint}>
      <span className="text-gray-400">{label}</span>
      <span className="font-mono text-gray-100">{value}</span>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-white/10 pt-2 mt-2">
      <h4 className="text-[11px] uppercase tracking-wide text-gray-400 mb-1">{title}</h4>
      {children}
    </section>
  );
}

/** |TD error| over the last updates: spikes = surprise, a flat floor near 0 = converged. */
function TdSparkline({ trace }: { trace: readonly number[] }) {
  const w = 300;
  const h = 40;
  if (trace.length < 2) return <p className="text-gray-500">No updates yet.</p>;
  const max = Math.max(...trace, 1e-6);
  const pts = trace.map((v, i) => `${(i / (trace.length - 1)) * w},${h - (v / max) * h}`).join(' ');
  const mean = trace.reduce((s, v) => s + v, 0) / trace.length;
  return (
    <div>
      <svg width="100%" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="block h-10" role="img" aria-label="TD error trace">
        <line x1={0} x2={w} y1={h - (mean / max) * h} y2={h - (mean / max) * h} stroke={INK.muted} strokeDasharray="3 3" strokeWidth={1} />
        <polyline points={pts} fill="none" stroke={SERIES[1]} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="flex justify-between text-gray-500">
        <span>last {trace.length} updates</span>
        <span>mean {f(mean, 3)} · max {f(max, 2)}</span>
      </div>
    </div>
  );
}

/**
 * The whole learned policy on one grid. The agent only ever sees "which way is the
 * nearest pillar, roughly", so these 24 cells are everything it knows.
 */
function PolicyMap({ agent, current, selected, onSelect }: { agent: QAgent; current: string; selected: string | null; onSelect: (s: string | null) => void }) {
  const values: number[] = [];
  for (const dz of BINS) for (const dx of BINS) {
    const k = `${dx},${dz}`;
    if (agent.hasState(k)) values.push(Math.max(...agent.peekQ(k)));
  }
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  return (
    <div>
      <div className="grid grid-cols-5 gap-[2px] w-fit mx-auto" role="grid" aria-label="Greedy policy per state">
        {BINS.map(dz =>
          BINS.map(dx => {
            const k = `${dx},${dz}`;
            const seen = agent.hasState(k);
            const q = agent.peekQ(k);
            const v = Math.max(...q);
            const n = agent.peekVisits(k).reduce((s, x) => s + x, 0);
            const t = hi > lo ? (v - lo) / (hi - lo) : 0.5;
            const isCur = k === current;
            const isSel = k === selected;
            return (
              <button
                key={k}
                onClick={() => onSelect(isSel ? null : k)}
                title={dx === 0 && dz === 0 ? 'On top of a pillar: never observed (it would already be hit)' : `state (${k}) · V = ${f(v)} · ${n} updates`}
                className="w-11 h-11 rounded-sm flex flex-col items-center justify-center leading-none"
                style={{
                  background: seen ? valueColor(t) : '#262624',
                  outline: isCur ? `2px solid ${INK.primary}` : isSel ? `2px dashed ${SERIES[3]}` : 'none',
                  outlineOffset: -2,
                  color: t > 0.6 ? '#111' : INK.primary,
                }}
              >
                <span className="text-lg">{seen ? ARROW[ACTIONS[q.indexOf(v)]] : dx === 0 && dz === 0 ? '✕' : '·'}</span>
                <span className="text-[9px] opacity-80">{seen ? (n > 999 ? `${(n / 1000).toFixed(0)}k` : n) : ''}</span>
              </button>
            );
          })
        )}
      </div>
      <p className="text-gray-500 mt-1 text-center">
        Cell = where the nearest pillar is (columns: left→right, rows: up→down). Arrow = greedy action, shade = V(s) = max Q, number = updates. Solid outline = now; click a cell to inspect it.
      </p>
    </div>
  );
}

export function DiagnosticsPanel({ agent, characterName }: { agent: QAgent; characterName: string }) {
  useTick(100);
  const [pinned, setPinned] = useState<string | null>(null);
  // What the agent would observe right now, whoever is driving.
  const current = telemetry.remaining.length ? encodeState(agent.stateRep, telemetry.pos, telemetry.remaining) : '';
  const inspect = pinned ?? current;
  const q = agent.peekQ(inspect);
  const pi = agent.policy(inspect);
  const visits = agent.peekVisits(inspect);
  const best = Math.max(...q);
  const qMin = Math.min(...q, 0);
  const qSpan = Math.max(best - qMin, 1e-6);
  const u = agent.lastUpdate;
  const parts = telemetry.parts;
  const near = nearest(telemetry.pos, telemetry.remaining);

  return (
    <div className="absolute top-44 left-4 z-10 w-[340px] max-h-[calc(100vh-12rem)] overflow-y-auto bg-black/75 backdrop-blur-sm rounded-lg p-3 text-white text-xs">
      <h3 className="text-sm font-bold">Diagnostics: {characterName} agent</h3>

      <Section title="Agent">
        <Row label="algorithm" value={agent.algorithm} />
        <Row label="α (learning rate)" value={agent.learningRate} />
        <Row label="γ (discount)" value={agent.discountFactor} hint="Weight on future value. 0.9 ≈ a 10-step horizon." />
        <Row
          label="ε (exploration)"
          value={`${f(agent.epsilon * 100, 1)}%`}
          hint={`Linear decay ${agent.epsilonStart} → ${agent.epsilonMin} over ${agent.epsilonDecayEpisodes} episodes`}
        />
        <Row label="episodes · updates" value={`${agent.trainedEpisodes} · ${agent.totalUpdates.toLocaleString()}`} />
        <Row label="state" value={STATE_NAMES[agent.stateRep]} />
        <Row label="states in table" value={`${agent.tableSize.toLocaleString()} / ${STATE_COUNTS[agent.stateRep]}`} />
      </Section>

      <Section title={pinned ? `Inspecting state (${inspect}), pinned` : 'Current state'}>
        {!pinned && (
          <>
            <Row label={agent.stateRep === 'relative' ? 's (dx, dz bins)' : 's'} value={current || '–'} />
            <Row
              label="nearest pillar"
              value={near.idx >= 0 ? `#${near.idx} at (${f(PILLARS[near.idx][0], 1)}, ${f(PILLARS[near.idx][2], 1)}), d = ${f(near.dist)}` : '–'}
            />
            <Row label="position" value={`(${f(telemetry.pos[0], 1)}, ${f(telemetry.pos[2], 1)})`} />
            <Row
              label="last action"
              value={telemetry.action ? `${ARROW[telemetry.action]} ${telemetry.action} (${agent.lastExplored ? 'explore' : 'greedy'})` : 'AI off: you are driving'}
            />
          </>
        )}
        <table className="w-full mt-1 font-mono">
          <thead className="text-gray-400">
            <tr>
              <th className="text-left font-normal">a</th>
              <th className="text-left font-normal">Q(s,a)</th>
              <th className="text-right font-normal" title="Probability under the ε-greedy policy">π(a|s)</th>
              <th className="text-right font-normal" title="Times this pair was updated">N(s,a)</th>
            </tr>
          </thead>
          <tbody>
            {ACTIONS.map((a, i) => (
              <tr key={a} className={q[i] === best ? 'text-white' : 'text-gray-400'}>
                <td>{ARROW[a]} {a}</td>
                <td className="w-32">
                  <div className="flex items-center gap-1">
                    <div className="h-2 rounded-sm" style={{ width: `${Math.max(2, ((q[i] - qMin) / qSpan) * 64)}px`, background: q[i] === best ? SERIES[0] : INK.muted }} />
                    <span>{f(q[i])}</span>
                  </div>
                </td>
                <td className="text-right">{f(pi[i] * 100, 0)}%</td>
                <td className="text-right">{visits[i]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section title="Last update">
        {u ? (
          <>
            {parts && (
              <Row
                label="r = step + pillar + shaping"
                value={`${f(parts.total)} = ${f(parts.step)} + ${f(parts.pillar, 0)} + ${f(parts.shaping)}`}
                hint="Shaping = distance to the nearest pillar closed this step"
              />
            )}
            <Row label={`V(s') = ${NEXT_VALUE[agent.algorithm]}`} value={u.terminal ? '0 (terminal)' : f(u.nextValue)} />
            <Row label="target = r + γ·V(s')" value={f(u.target)} />
            <Row label="δ = target − Q(s,a)" value={f(u.tdError, 3)} />
            <Row label={`Q(${u.state}, ${u.action})`} value={`${f(u.qBefore, 3)} → ${f(u.qAfter, 3)}`} hint="Q += α·δ" />
          </>
        ) : (
          <p className="text-gray-500">No updates yet.</p>
        )}
      </Section>

      <Section title="|TD error|">
        <TdSparkline trace={agent.tdTrace} />
      </Section>

      <Section title="Policy over the whole state space">
        {agent.stateRep === 'relative' ? (
          <PolicyMap agent={agent} current={current} selected={pinned} onSelect={setPinned} />
        ) : (
          <p className="text-gray-400">
            This level's agent sees its exact cell, so it has too many states for a 5 x 5 map. Its policy is painted on the floor instead.
          </p>
        )}
      </Section>

      <p className="text-gray-500 mt-2">The floor shows the same policy in world space: tile shade = V, cone = greedy move, line = recent path.</p>
    </div>
  );
}
