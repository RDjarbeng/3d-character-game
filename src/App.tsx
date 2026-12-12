import React, { Suspense, useState, useEffect, useCallback } from 'react';
import { Canvas } from '@react-three/fiber';
import { Character } from './components/Character';
import { Environment } from './components/Environment';
import { Controls } from './components/Controls';
import { ChevronLeft, ChevronRight, Trophy, Timer, Crown, Bot, FlaskConical, Activity } from 'lucide-react';
import { LivePanel } from './components/LivePanel';
import { DiagnosticsPanel } from './components/DiagnosticsPanel';
import { ValueOverlay } from './components/ValueOverlay';
import { TrainingLab } from './components/TrainingLab';
import { BODIES, BODY_ORDER, BodyKind, LEVELS2 } from './ai/world';
import { Driver, GameSession } from './game/session';

// v3: numbered levels and three bodies. Keys are "level:body".
const HIGH_SCORES_KEY = 'highScores_v3';
const CLEARED_KEY = 'levelsCleared_v1';

function ErrorFallback() {
  return (
    <div className="absolute inset-0 flex items-center justify-center">
      <div className="bg-red-500/50 backdrop-blur-sm rounded-lg p-4 text-white">
        <p className="text-lg">Something went wrong. Please try again.</p>
      </div>
    </div>
  );
}

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { hasError: boolean }> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) return <ErrorFallback />;
    return this.props.children;
  }
}

interface HighScore {
  time: number;
  character: string;
}

function formatTime(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

const readJSON = <T,>(key: string, fallback: T): T => {
  try {
    const s = localStorage.getItem(key);
    return s ? JSON.parse(s) : fallback;
  } catch {
    return fallback;
  }
};

const iconButton =
  'absolute top-4 z-20 bg-black/50 backdrop-blur-sm rounded-full p-2 text-white hover:bg-white/10 transition-colors';

function App() {
  const [session] = useState(() => new GameSession());
  const [body, setBody] = useState<BodyKind>('walker');
  const [levelId, setLevelId] = useState(1);
  const level = LEVELS2.find(l => l.id === levelId)!;
  const [destroyed, setDestroyed] = useState<number[]>([]);
  const [gameCompleted, setGameCompleted] = useState(false);
  const [startTime, setStartTime] = useState(Date.now());
  const [endTime, setEndTime] = useState<number | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [showCharacterSelect, setShowCharacterSelect] = useState(false);
  const [isAIPlaying, setIsAIPlaying] = useState(false);
  const [driver, setDriver] = useState<Driver>('dqn');
  const [simSpeed, setSimSpeed] = useState(1);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [diagnostics, setDiagnostics] = useState(false);
  const [labOpen, setLabOpen] = useState(false);
  const [boardId, setBoardId] = useState(0);
  const [liveEpisodes, setLiveEpisodes] = useState({ total: 0, cleared: 0 });
  const scoreKey = `${levelId}:${body}`;
  const [highScores, setHighScores] = useState<Record<string, HighScore>>(() => readJSON(HIGH_SCORES_KEY, {}));
  const [cleared, setCleared] = useState<Record<string, boolean>>(() => readJSON(CLEARED_KEY, {}));

  /** A clean run: pillars back, timer restarted, body back at the spawn. */
  const resetBoard = useCallback(() => {
    session.resetBoard();
    setDestroyed([]);
    setStartTime(Date.now());
    setCurrentTime(0);
    setEndTime(null);
    setGameCompleted(false);
    setBoardId(b => b + 1);
  }, [session]);

  // Body or level changed: rebuild the world. The body's network is kept.
  useEffect(() => {
    session.setup(body, levelId);
    resetBoard();
    setLiveEpisodes({ total: 0, cleared: 0 });
  }, [session, body, levelId, resetBoard]);

  const handlePillarDestroyed = useCallback((k: number) => {
    setDestroyed(prev => (prev.includes(k) ? prev : [...prev, k]));
  }, []);

  const handleEpisodeEnd = useCallback(
    (didClear: boolean) => {
      setDestroyed([]);
      setLiveEpisodes(e => ({ total: e.total + 1, cleared: e.cleared + (didClear ? 1 : 0) }));
      // Curriculum: once the AI clears 8 of its last 10 episodes here, move on.
      if (autoAdvance && session.driver === 'dqn') {
        const r = session.recent(10);
        if (r.episodes >= 10 && r.cleared >= 8 && levelId < LEVELS2.length) {
          // Same as the offline curriculum: explore again (from 50%) on a new level.
          session.agent().restartExploration(0.5, 12000);
          setLevelId(levelId + 1);
        }
      }
    },
    [autoAdvance, levelId, session]
  );

  useEffect(() => {
    session.driver = driver;
  }, [session, driver]);

  // Saves are throttled while playing, so write the latest networks when the page closes.
  useEffect(() => {
    const save = () => session.save();
    window.addEventListener('beforeunload', save);
    return () => window.removeEventListener('beforeunload', save);
  }, [session]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === 'd' || e.key === 'D') setDiagnostics(d => !d);
      if (e.key === 'l' || e.key === 'L') setLabOpen(o => !o);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!gameCompleted) {
      const timer = setInterval(() => setCurrentTime(Date.now() - startTime), 100);
      return () => clearInterval(timer);
    }
  }, [startTime, gameCompleted]);

  // A human cleared the level.
  useEffect(() => {
    if (isAIPlaying || endTime || destroyed.length < level.pillars.length) return;
    const finalTime = Date.now() - startTime;
    setEndTime(finalTime);
    setGameCompleted(true);
    const nextCleared = { ...cleared, [scoreKey]: true };
    setCleared(nextCleared);
    localStorage.setItem(CLEARED_KEY, JSON.stringify(nextCleared));
    if (!highScores[scoreKey] || finalTime < highScores[scoreKey].time) {
      const next = { ...highScores, [scoreKey]: { time: finalTime, character: BODIES[body].name } };
      setHighScores(next);
      localStorage.setItem(HIGH_SCORES_KEY, JSON.stringify(next));
    }
  }, [destroyed, endTime, startTime, highScores, isAIPlaying, scoreKey, level, cleared, body]);

  const displayTime = endTime || currentTime;
  const bodyIndex = BODY_ORDER.indexOf(body);

  return (
    <div className="w-full h-screen bg-gradient-to-b from-gray-900 to-gray-800">
      {/* Level picker */}
      <div
        className={`absolute ${showCharacterSelect ? 'top-28' : 'top-4'} left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 bg-black/50 backdrop-blur-sm rounded-full p-1 text-xs text-white`}
        role="radiogroup"
        aria-label="Level"
      >
        {LEVELS2.map(l => (
          <button
            key={l.id}
            role="radio"
            aria-checked={l.id === levelId}
            title={`${l.id}. ${l.name}: ${l.skill}`}
            onClick={() => setLevelId(l.id)}
            className={`w-8 py-1 rounded-full ${l.id === levelId ? 'bg-white text-black' : 'hover:bg-white/10'}`}
          >
            {l.id}
            {cleared[`${l.id}:${body}`] ? '✓' : ''}
          </button>
        ))}
        <span className="px-2 text-gray-200">{level.name}</span>
      </div>

      {/* Character Selection UI */}
      <div className={`absolute top-0 left-0 right-0 z-10 p-4 transition-transform duration-300 ${showCharacterSelect ? 'translate-y-0' : '-translate-y-full'}`}>
        <div className="max-w-md mx-auto bg-black/50 backdrop-blur-sm rounded-lg p-4">
          <div className="flex items-center justify-between">
            <button
              onClick={() => bodyIndex > 0 && setBody(BODY_ORDER[bodyIndex - 1])}
              className="p-2 hover:bg-white/10 rounded-full transition-colors"
              aria-label="Previous character"
            >
              <ChevronLeft className="text-white" size={24} />
            </button>
            <div className="text-center">
              <h2 className="text-xl font-bold text-white">{BODIES[body].name}</h2>
              <p className="text-xs text-gray-300 max-w-xs">{BODIES[body].moves}</p>
            </div>
            <button
              onClick={() => bodyIndex < BODY_ORDER.length - 1 && setBody(BODY_ORDER[bodyIndex + 1])}
              className="p-2 hover:bg-white/10 rounded-full transition-colors"
              aria-label="Next character"
            >
              <ChevronRight className="text-white" size={24} />
            </button>
          </div>
        </div>
      </div>

      <button onClick={() => setShowCharacterSelect(p => !p)} className={`${iconButton} right-4`} aria-label="Toggle character selection">
        {showCharacterSelect ? '↑' : '↓'}
      </button>
      <button
        onClick={() => {
          setIsAIPlaying(p => !p);
          resetBoard();
        }}
        className={`${iconButton} right-16`}
        aria-label="Toggle AI control"
        title="Let the AI play. It starts untrained and learns from every move."
      >
        <Bot className={isAIPlaying ? 'text-green-400' : 'text-white'} size={24} />
      </button>
      <button onClick={() => setDiagnostics(d => !d)} className={`${iconButton} right-28`} aria-label="Toggle diagnostics" title="Diagnostics (D): what the network sees and its Q-values">
        <Activity className={diagnostics ? 'text-sky-400' : 'text-white'} size={24} />
      </button>
      <button onClick={() => setLabOpen(o => !o)} className={`${iconButton} right-40`} aria-label="Open Training Lab" title="Training Lab (L): experiments and results">
        <FlaskConical className={labOpen ? 'text-sky-400' : 'text-white'} size={24} />
      </button>

      {/* Score and Timer Display */}
      <div className="absolute top-4 left-4 z-10">
        <div className="space-y-2">
          <div className="bg-black/50 backdrop-blur-sm rounded-lg p-4 text-white">
            <p className="text-2xl font-bold">Score: {destroyed.length * 100}</p>
            <p className="text-sm">Pillars: {destroyed.length} / {level.pillars.length}</p>
            {isAIPlaying && (
              <p className="text-sm text-gray-300">
                AI episodes here: {liveEpisodes.total} ({liveEpisodes.cleared} cleared)
              </p>
            )}
          </div>
          {!isAIPlaying && (
            <div className="bg-black/50 backdrop-blur-sm rounded-lg p-4 text-white">
              <div className="flex items-center gap-2">
                <Timer className="w-5 h-5" />
                <p className="text-xl font-mono">{formatTime(displayTime)}</p>
              </div>
              {highScores[scoreKey] && (
                <div className="flex items-center gap-2 mt-1 text-yellow-400">
                  <Crown className="w-4 h-4" />
                  <p className="text-sm">Best: {formatTime(highScores[scoreKey].time)}</p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Level complete */}
      {gameCompleted && (
        <div className="absolute inset-0 flex items-center justify-center z-20">
          <div className="bg-black/80 backdrop-blur-md rounded-lg p-8 text-white text-center max-w-md mx-4">
            <Trophy className="w-16 h-16 mx-auto mb-4 text-yellow-400" />
            <h2 className="text-3xl font-bold mb-2">Level {level.id} cleared</h2>
            <p className="text-xl mb-4">Time: {formatTime(endTime!)}</p>
            {highScores[scoreKey] && endTime === highScores[scoreKey].time && <p className="text-yellow-400 mb-4">New record</p>}
            <div className="flex gap-3 justify-center mt-4">
              <button onClick={resetBoard} className="px-5 py-2 bg-white/10 rounded-full font-semibold hover:bg-white/20">
                Play again
              </button>
              {levelId < LEVELS2.length && (
                <button onClick={() => setLevelId(levelId + 1)} className="px-5 py-2 bg-white text-black rounded-full font-semibold hover:bg-gray-200">
                  Level {levelId + 1}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 3D Canvas */}
      <ErrorBoundary>
        <Canvas shadows camera={{ position: [-8, 8, 8], fov: 50 }}>
          <Suspense fallback={null}>
            <Character
              session={session}
              body={body}
              onPillarDestroyed={handlePillarDestroyed}
              onEpisodeEnd={handleEpisodeEnd}
              boardId={boardId}
              isAI={isAIPlaying}
              simSpeed={simSpeed}
            />
            {diagnostics && <ValueOverlay session={session} />}
            <Environment level={level} destroyed={destroyed} triggerExplosion={!(isAIPlaying && simSpeed > 1)} />
            <Controls />
          </Suspense>
        </Canvas>
      </ErrorBoundary>

      {(isAIPlaying || diagnostics) && (
        <LivePanel
          session={session}
          simSpeed={simSpeed}
          onSimSpeed={setSimSpeed}
          isAI={isAIPlaying}
          driver={driver}
          onDriver={d => {
            setDriver(d);
            setLiveEpisodes({ total: 0, cleared: 0 });
          }}
          autoAdvance={autoAdvance}
          onAutoAdvance={setAutoAdvance}
          onAgentChanged={resetBoard}
        />
      )}
      {diagnostics && <DiagnosticsPanel session={session} />}
      {labOpen && <TrainingLab onClose={() => setLabOpen(false)} />}

      {!diagnostics && !isAIPlaying && (
        <div className="absolute bottom-4 left-4 right-4 text-white text-center pointer-events-none">
          <div className="max-w-md mx-auto bg-black/50 backdrop-blur-sm rounded-lg p-4">
            <p className="text-sm">
              Level {level.id}: {level.skill}
              <br />
              Arrow keys to move • Mouse to orbit • Scroll to zoom
              <br />
              <span className="text-gray-300">Bot: watch an untrained AI learn • D: diagnostics • L: Training Lab</span>
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
