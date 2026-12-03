import { useEffect, useRef, useState } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { QAgent } from '../ai/QAgent';
import { characterEnv, characterList, PRETRAIN_EPISODES } from './Character';
import { SERIES, INK, axisProps, tooltipProps, downloadFile } from './viz';
import { useTick } from './useTick';

const WINDOW = 20;

interface Props {
  agent: QAgent;
  characterIndex: number;
  simSpeed: number;
  onSimSpeed: (s: number) => void;
  isAI: boolean;
}

/** Learning curve of the in-game agent: offline pretraining, then the episodes it plays on screen. */
export function LivePanel({ agent, characterIndex, simSpeed, onSimSpeed, isAI }: Props) {
  useTick(500);
  const [retraining, setRetraining] = useState(false);
  const raf = useRef(0);

  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  useEffect(() => {
    cancelAnimationFrame(raf.current);
    setRetraining(false);
  }, [agent]);

  // Wipe the table and pretrain again a few episodes per frame, so the curve draws itself.
  const retrain = () => {
    agent.reset();
    setRetraining(true);
    const env = characterEnv(characterIndex);
    const step = () => {
      agent.pretrain(4, env);
      if (agent.trainedEpisodes < PRETRAIN_EPISODES) raf.current = requestAnimationFrame(step);
      else setRetraining(false);
    };
    raf.current = requestAnimationFrame(step);
  };

  const history = agent.history;
  const rows = history.map((e, i) => {
    const win = history.slice(Math.max(0, i - WINDOW + 1), i + 1).filter(w => w.source === e.source);
    const avg = win.reduce((s, w) => s + w.steps, 0) / win.length;
    return { episode: e.episode, [e.source]: Math.round(avg), raw: e.steps };
  });
  const live = history.filter(e => e.source === 'live');
  const recent = live.slice(-20);
  const clearedPct = recent.length ? (100 * recent.filter(e => e.cleared).length) / recent.length : null;
  const m = agent.getPerformanceMetrics();

  return (
    <div className="absolute bottom-4 right-4 z-10 w-[380px] bg-black/70 backdrop-blur-sm rounded-lg p-3 text-white text-xs">
      <div className="flex items-baseline justify-between mb-1">
        <h3 className="text-sm font-bold">Learning curve: {characterList[characterIndex].name} agent</h3>
        <span className="text-gray-400">ε {(agent.epsilon * 100).toFixed(1)}%</span>
      </div>
      <p className="text-gray-400 mb-1">
        Steps per episode ({WINDOW}-episode average, log scale). Fewer is better: ~50 steps clears all 8 pillars.
      </p>
      <div className="h-36">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 4, right: 8, bottom: 0, left: -12 }}>
            <CartesianGrid stroke={INK.grid} strokeDasharray="2 4" vertical={false} />
            <XAxis dataKey="episode" type="number" domain={['dataMin', 'dataMax']} {...axisProps} />
            <YAxis scale="log" domain={[20, 1500]} ticks={[30, 100, 300, 1000]} allowDataOverflow {...axisProps} />
            <Tooltip {...tooltipProps} formatter={(v: number, name: string) => [v, name === 'pretrain' ? 'offline' : 'on screen']} labelFormatter={l => `episode ${l}`} />
            <Legend wrapperStyle={{ fontSize: 11, color: INK.secondary }} formatter={v => (v === 'pretrain' ? 'offline pretraining' : 'played on screen')} />
            <Line dataKey="pretrain" stroke={SERIES[0]} strokeWidth={2} dot={false} isAnimationActive={false} connectNulls={false} />
            <Line dataKey="live" stroke={SERIES[1]} strokeWidth={2} dot={live.length < 30} isAnimationActive={false} connectNulls />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <div className="grid grid-cols-3 gap-2 mt-2 text-gray-300">
        <span>Episodes: {agent.trainedEpisodes}</span>
        <span>Avg steps: {m ? m.averageSteps.toFixed(0) : '–'}</span>
        <span>Live cleared: {clearedPct === null ? '–' : `${clearedPct.toFixed(0)}%`}</span>
      </div>
      <div className="flex items-center gap-2 mt-2">
        <label className="text-gray-300" htmlFor="sim-speed">AI speed</label>
        <select
          id="sim-speed"
          value={simSpeed}
          onChange={e => onSimSpeed(Number(e.target.value))}
          className="bg-gray-800 rounded px-1 py-0.5"
          disabled={!isAI}
        >
          {[1, 4, 16, 64].map(s => <option key={s} value={s}>{s}×</option>)}
        </select>
        <button
          onClick={retrain}
          disabled={retraining}
          className="ml-auto px-2 py-1 rounded bg-white/10 hover:bg-white/20 disabled:opacity-50"
          title="Forget everything and pretrain again, drawing the curve as it goes"
        >
          {retraining ? `Training… ${agent.trainedEpisodes}/${PRETRAIN_EPISODES}` : 'Retrain from scratch'}
        </button>
        <button
          onClick={() => downloadFile(`q-table-${characterList[characterIndex].name}.json`, JSON.stringify(agent.toJSON(), null, 1))}
          className="px-2 py-1 rounded bg-white/10 hover:bg-white/20"
          title="Download Q-table, visit counts and episode history"
        >
          Export
        </button>
      </div>
    </div>
  );
}
