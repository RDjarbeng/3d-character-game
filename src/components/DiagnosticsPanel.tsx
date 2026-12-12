import { type ReactNode } from 'react';
import { ACTION_NAMES, BODIES } from '../ai/world';
import { GameSession } from '../game/session';
import { INK, SERIES } from './viz';
import { useTick } from './useTick';

const ARROW = ['↑', '↓', '←', '→'];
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

const TILE_COLOR = { mud: '#5b4128', pit: '#05060a', ice: '#a5d8ff', wall: '#718096', floor: '#2d3748' } as const;

/** The 5 x 5 patch of floor the network sees, centred on the agent (top = up). */
function LocalView({ session }: { session: GameSession }) {
  const w = session.world;
  const pillars = new Set(w.level.pillars.flatMap(([i, j], k) => (w.remaining & (1 << k) ? [`${i},${j}`] : [])));
  const cells = [];
  for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
    const i = w.s.i + di;
    const j = w.s.j + dj;
    const t = w.tile(i, j);
    const here = di === 0 && dj === 0;
    cells.push(
      <div
        key={`${di},${dj}`}
        className="w-7 h-7 rounded-sm flex items-center justify-center text-[10px]"
        style={{ background: TILE_COLOR[t], outline: here ? `2px solid ${INK.primary}` : 'none', outlineOffset: -2 }}
        title={`${t}${pillars.has(`${i},${j}`) ? ', pillar' : ''}`}
      >
        {pillars.has(`${i},${j}`) ? '▮' : here ? '●' : ''}
      </div>
    );
  }
  return <div className="grid grid-cols-5 gap-[2px] w-fit">{cells}</div>;
}

function LossSparkline({ trace }: { trace: readonly number[] }) {
  const w = 300;
  const h = 36;
  if (trace.length < 2) return <p className="text-gray-500">No updates yet (learning starts after 1,000 steps).</p>;
  const max = Math.max(...trace, 1e-6);
  const pts = trace.map((v, i) => `${(i / (trace.length - 1)) * w},${h - (v / max) * h}`).join(' ');
  return (
    <div>
      <svg width="100%" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="block h-9" role="img" aria-label="Training loss">
        <polyline points={pts} fill="none" stroke={SERIES[1]} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="flex justify-between text-gray-500">
        <span>last {trace.length} updates</span>
        <span>latest {f(trace[trace.length - 1], 4)}</span>
      </div>
    </div>
  );
}

export function DiagnosticsPanel({ session }: { session: GameSession }) {
  useTick(150);
  const agent = session.agent();
  const o = agent.opts;
  const w = session.world;
  const q = agent.q(w.observe());
  const best = Math.max(...q);
  const lo = Math.min(...q);
  const span = Math.max(best - lo, 1e-6);
  const near = w.nearest();

  return (
    <div className="absolute top-44 left-4 z-10 w-[340px] max-h-[calc(100vh-12rem)] overflow-y-auto bg-black/75 backdrop-blur-sm rounded-lg p-3 text-white text-xs">
      <h3 className="text-sm font-bold">Diagnostics: {BODIES[session.body].name}, level {w.level.id}</h3>
      <p className="text-gray-400">{BODIES[session.body].moves}</p>

      <Section title="Network">
        <Row label="layers" value={[o.obsSize, ...o.hidden, o.actions].join(' → ')} hint="Inputs → hidden ReLU layers → one Q-value per move" />
        <Row label="learning rate · γ" value={`${o.lr} · ${o.gamma}`} />
        <Row label="ε (exploration)" value={`${f(agent.epsilon * 100, 0)}%`} />
        <Row label="steps · updates" value={`${agent.envSteps.toLocaleString()} · ${agent.updates.toLocaleString()}`} />
        <Row label="replay memory" value={`${agent.replaySize.toLocaleString()} / ${o.replay.toLocaleString()}`} />
      </Section>

      <Section title="What it sees">
        <div className="flex gap-3">
          <LocalView session={session} />
          <div className="flex-1 space-y-0.5">
            <Row label="nearest pillar" value={near.k >= 0 ? `${f(near.dist, 1)} away` : '–'} />
            <Row label="velocity" value={`${w.s.vx}, ${w.s.vz}`} hint="Roller only, cells per step" />
            <Row label="winding up" value={w.s.recover ? 'yes' : 'no'} hint="Hopper only" />
            <p className="text-gray-500 pt-1">Plus range sensors in 8 directions for pits, walls, mud and ice further away.</p>
          </div>
        </div>
      </Section>

      <Section title="Q-values here">
        <table className="w-full font-mono">
          <tbody>
            {ACTION_NAMES.map((a, k) => (
              <tr key={a} className={q[k] === best ? 'text-white' : 'text-gray-400'}>
                <td>{ARROW[k]} {a}</td>
                <td className="w-40">
                  <div className="flex items-center gap-1">
                    <div className="h-2 rounded-sm" style={{ width: `${Math.max(2, ((q[k] - lo) / span) * 80)}px`, background: q[k] === best ? SERIES[0] : INK.muted }} />
                    <span>{f(q[k], 3)}</span>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Row label="last move" value={session.lastAction >= 0 ? `${ARROW[session.lastAction]} ${agent.lastExplored ? '(random)' : '(greedy)'}` : '–'} />
      </Section>

      <Section title="Training loss (Huber)">
        <LossSparkline trace={agent.lossTrace} />
      </Section>

      <p className="text-gray-500 mt-2">The floor shows the same network everywhere at once: tile shade = best Q-value from that cell, cone = the move it would make, line = recent path.</p>
    </div>
  );
}
