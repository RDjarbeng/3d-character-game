import { useState } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { BODIES } from '../ai/world';
import { Driver, GameSession } from '../game/session';
import { SERIES, INK, axisProps, tooltipProps, downloadFile } from './viz';
import { useTick } from './useTick';

const WINDOW = 10;

const ORIGIN_LABEL = {
  untrained: 'Started untrained this session',
  saved: 'Continuing from what it learned last time',
  offline: 'Started from the offline-trained model',
} as const;

interface Props {
  session: GameSession;
  simSpeed: number;
  onSimSpeed: (s: number) => void;
  isAI: boolean;
  driver: Driver;
  onDriver: (d: Driver) => void;
  autoAdvance: boolean;
  onAutoAdvance: (v: boolean) => void;
  /** The agent was replaced (reset or loaded): App resets the board. */
  onAgentChanged: () => void;
}

/** The body's network learning live, across every level it has played. */
export function LivePanel({ session, simSpeed, onSimSpeed, isAI, driver, onDriver, autoAdvance, onAutoAdvance, onAgentChanged }: Props) {
  useTick(500);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const agent = session.agent();
  const body = BODIES[session.body];
  const history = session.history.get(session.body) ?? [];
  const rows = history.map((e, n) => {
    const win = history.slice(Math.max(0, n - WINDOW + 1), n + 1);
    return { n: n + 1, steps: Math.round(win.reduce((s, w) => s + w.steps, 0) / win.length), level: e.level };
  });
  const switches = rows.filter((r, n) => n === 0 || r.level !== rows[n - 1].level);
  const recent = session.recent();

  const loadOffline = async () => {
    setLoading(true);
    setError(null);
    try {
      await session.loadOffline();
      onAgentChanged();
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    }
    setLoading(false);
  };

  return (
    <div className="absolute bottom-4 right-4 z-10 w-[400px] bg-black/75 backdrop-blur-sm rounded-lg p-3 text-white text-xs">
      <div className="flex items-baseline justify-between">
        <h3 className="text-sm font-bold">{body.name}'s network</h3>
        <span className="text-gray-400">ε {(agent.epsilon * 100).toFixed(0)}%</span>
      </div>
      <p className="text-gray-400">{ORIGIN_LABEL[session.origin.get(session.body) ?? 'untrained']}. One network for every level.</p>
      <p className="text-gray-400 mt-1">Steps per episode ({WINDOW}-episode average). Episodes stop at 300 steps; fewer is better.</p>
      <div className="h-32">
        {rows.length ? (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows} margin={{ top: 12, right: 8, bottom: 0, left: -14 }}>
              <CartesianGrid stroke={INK.grid} strokeDasharray="2 4" vertical={false} />
              <XAxis dataKey="n" type="number" domain={[1, 'dataMax']} {...axisProps} />
              <YAxis domain={[0, 300]} ticks={[0, 100, 200, 300]} {...axisProps} />
              <Tooltip {...tooltipProps} formatter={(v: number) => [v, 'steps']} labelFormatter={l => `episode ${l}`} />
              {switches.map(s => (
                <ReferenceLine key={s.n} x={s.n} stroke={INK.muted} strokeDasharray="3 3" label={{ value: `L${s.level}`, fill: INK.secondary, fontSize: 10, position: 'top' }} />
              ))}
              <Line dataKey="steps" stroke={SERIES[0]} strokeWidth={2} dot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        ) : (
          <p className="text-gray-500 pt-10 text-center">No episodes yet. Press the robot button to let it play.</p>
        )}
      </div>
      <div className="grid grid-cols-3 gap-2 mt-1 text-gray-300">
        <span>Steps learned: {agent.envSteps.toLocaleString()}</span>
        <span>Episodes: {history.length}</span>
        <span>This level: {recent.episodes ? `${recent.cleared}/${recent.episodes} cleared` : 'none yet'}</span>
      </div>

      <div className="flex items-center gap-1 mt-2" role="radiogroup" aria-label="Who plays">
        <span className="text-gray-300 mr-1">Who plays</span>
        {([['dqn', 'Network (learning)'], ['script', 'Script']] as [Driver, string][]).map(([id, label]) => (
          <button
            key={id}
            role="radio"
            aria-checked={driver === id}
            onClick={() => onDriver(id)}
            title={id === 'script' ? 'Hand-written: head for the nearest pillar along the longer gap. Never learns.' : 'The network chooses every move and learns from it.'}
            className={`px-2 py-0.5 rounded-full ${driver === id ? 'bg-white text-black' : 'bg-white/10 hover:bg-white/20'}`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-2 mt-2">
        <label className="text-gray-300" htmlFor="sim-speed">Speed</label>
        <select id="sim-speed" value={simSpeed} onChange={e => onSimSpeed(Number(e.target.value))} className="bg-gray-800 rounded px-1 py-0.5" disabled={!isAI}>
          {[1, 4, 16, 32].map(s => <option key={s} value={s}>{s}×</option>)}
        </select>
        <label className="flex items-center gap-1 text-gray-300" title="Move to the next level once 8 of the last 10 episodes clear the board">
          <input type="checkbox" checked={autoAdvance} onChange={e => onAutoAdvance(e.target.checked)} />
          Next level at 8 of 10
        </label>
      </div>

      <div className="flex items-center gap-2 mt-2">
        <button
          onClick={loadOffline}
          disabled={loading}
          className="px-2 py-1 rounded bg-white/10 hover:bg-white/20 disabled:opacity-50"
          title="Replace this body's network with one trained offline on levels 1 to 8 in order"
        >
          {loading ? 'Loading…' : 'Use offline-trained model'}
        </button>
        <button
          onClick={() => {
            session.resetAgent();
            onAgentChanged();
          }}
          className="px-2 py-1 rounded bg-white/10 hover:bg-white/20"
          title="Forget everything: a new random network"
        >
          Reset to untrained
        </button>
        <button
          onClick={() => downloadFile(`network-${session.body}.json`, JSON.stringify({ model: agent.online.toJSON(), envSteps: agent.envSteps }))}
          className="ml-auto px-2 py-1 rounded bg-white/10 hover:bg-white/20"
          title="Download the network weights"
        >
          Export
        </button>
      </div>
      {error && <p className="text-red-300 mt-1">{error}</p>}
    </div>
  );
}
