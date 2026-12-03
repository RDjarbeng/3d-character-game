import React, { Suspense, useState, useEffect, useCallback } from 'react';
import { Canvas } from '@react-three/fiber';
import { Character, characterList, Driver } from './components/Character';
import { Environment } from './components/Environment';
import { Controls } from './components/Controls';
import { ChevronLeft, ChevronRight, Trophy, Timer, Crown, Bot, FlaskConical, Activity } from 'lucide-react';
import { QAgent } from './ai/QAgent';
import { LivePanel } from './components/LivePanel';
import { DiagnosticsPanel } from './components/DiagnosticsPanel';
import { ValueOverlay } from './components/ValueOverlay';
import { TrainingLab } from './components/TrainingLab';
import { LEVELS, LevelId, getLevel } from './ai/levels';
import { LEVEL_SETUP, createGameAgent, gameEnv, pretrainInFrames } from './ai/gameAgents';

/**
 * One agent per character and level, created when first needed. Characters
 * train with their own hitbox (a shared Robot-hitbox table left the Alien stuck
 * one step short of pillars), and each level has its own floor to learn.
 */
function useGameAgents() {
  const [cache] = useState(() => {
    try { localStorage.removeItem('qagent_progress_v2'); } catch { /* no storage */ }
    return new Map<string, QAgent>();
  });
  return useCallback((character: number, level: LevelId) => {
    const key = `${character}:${level}`;
    let a = cache.get(key);
    if (!a) {
      a = createGameAgent(character, level);
      cache.set(key, a);
    }
    return { agent: a, all: [...cache.values()] };
  }, [cache]);
}

// v2: the game now runs at 12 steps a second instead of 60, so older times don't compare.
// Keys are "level:character".
const HIGH_SCORES_KEY = 'highScores_v2';

function ErrorFallback() {
  return (
    <div className="absolute inset-0 flex items-center justify-center">
      <div className="bg-red-500/50 backdrop-blur-sm rounded-lg p-4 text-white">
        <p className="text-lg">Something went wrong. Please try again.</p>
      </div>
    </div>
  );
}

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return <ErrorFallback />;
    }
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

const iconButton =
  'absolute top-4 z-20 bg-black/50 backdrop-blur-sm rounded-full p-2 text-white hover:bg-white/10 transition-colors';

function App() {
  const [selectedCharacter, setSelectedCharacter] = useState(0);
  const [score, setScore] = useState(0);
  const [destroyedPillars, setDestroyedPillars] = useState<[number, number, number][]>([]);
  const [gameCompleted, setGameCompleted] = useState(false);
  const [startTime, setStartTime] = useState(Date.now());
  const [endTime, setEndTime] = useState<number | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [showCharacterSelect, setShowCharacterSelect] = useState(false);
  const [isAIPlaying, setIsAIPlaying] = useState(false);
  const [levelId, setLevelId] = useState<LevelId>('open');
  const level = getLevel(levelId);
  const [driver, setDriver] = useState<Driver>('rl');
  const getAgent = useGameAgents();
  const { agent, all: agents } = getAgent(selectedCharacter, levelId);
  const body = characterList[selectedCharacter];
  const [training, setTraining] = useState<{ done: number; total: number } | null>(null);
  const [trainToken, setTrainToken] = useState(0);
  const [boardId, setBoardId] = useState(0);
  const [simSpeed, setSimSpeed] = useState(1);
  const [diagnostics, setDiagnostics] = useState(false);
  const [labOpen, setLabOpen] = useState(false);
  const [liveEpisodes, setLiveEpisodes] = useState({ total: 0, cleared: 0 });
  const scoreKey = `${levelId}:${selectedCharacter}`;
  const [highScores, setHighScores] = useState<Record<string, HighScore>>(() => {
    const saved = localStorage.getItem(HIGH_SCORES_KEY);
    return saved ? JSON.parse(saved) : {};
  });

  /** Every mode or character switch starts a clean run, so a best time is always one human run. */
  const resetBoard = useCallback(() => {
    setDestroyedPillars([]);
    setStartTime(Date.now());
    setCurrentTime(0);
    setEndTime(null);
    setGameCompleted(false);
    setBoardId(b => b + 1);
  }, []);

  const handleEpisodeEnd = useCallback((cleared: boolean) => {
    setDestroyedPillars([]);
    setLiveEpisodes(e => ({ total: e.total + 1, cleared: e.cleared + (cleared ? 1 : 0) }));
  }, []);

  // An untrained agent practises on a headless copy of its level, a few episodes
  // per frame, before (and while) it plays. trainToken restarts this after "Retrain".
  useEffect(() => {
    const target = LEVEL_SETUP[levelId].pretrain;
    if (agent.trainedEpisodes >= target) {
      setTraining(null);
      return;
    }
    setTraining({ done: agent.trainedEpisodes, total: target });
    const cancel = pretrainInFrames(agent, gameEnv(body, levelId), target, done =>
      setTraining(done >= target ? null : { done, total: target })
    );
    return cancel;
  }, [agent, body, levelId, trainToken]);

  const retrain = useCallback(() => {
    agent.reset();
    setTrainToken(t => t + 1);
  }, [agent]);

  // Saves are throttled while playing, so write the latest tables when the page closes.
  useEffect(() => {
    const save = () => agents.forEach(a => a.saveProgress());
    window.addEventListener('beforeunload', save);
    return () => window.removeEventListener('beforeunload', save);
  }, [agents]);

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
      const timer = setInterval(() => {
        setCurrentTime(Date.now() - startTime);
      }, 100);
      return () => clearInterval(timer);
    }
  }, [startTime, gameCompleted]);

  // Dedup inside the updater: several frames can report the same hit before the
  // next render, and checking the closed-over array let duplicates through.
  const handlePillarDestroyed = useCallback((position: [number, number, number]) => {
    setDestroyedPillars(prev =>
      prev.some(p => Math.abs(p[0] - position[0]) < 0.1 && Math.abs(p[2] - position[2]) < 0.1)
        ? prev
        : [...prev, position]
    );
  }, []);

  useEffect(() => {
    setScore(destroyedPillars.length * 100);
  }, [destroyedPillars]);

  useEffect(() => {
    // AI episodes loop and never count as a run.
    if (destroyedPillars.length === 8 && !endTime && !isAIPlaying) {
      const finalTime = Date.now() - startTime;
      setEndTime(finalTime);
      setGameCompleted(true);

      if (!highScores[scoreKey] || finalTime < highScores[scoreKey].time) {
        const newHighScores = {
          ...highScores,
          [scoreKey]: {
            time: finalTime,
            character: characterList[selectedCharacter].name
          }
        };
        setHighScores(newHighScores);
        localStorage.setItem(HIGH_SCORES_KEY, JSON.stringify(newHighScores));
      }
    }
  }, [destroyedPillars, endTime, startTime, selectedCharacter, highScores, isAIPlaying, scoreKey]);

  const displayTime = endTime || currentTime;

  const switchCharacter = (delta: number) => {
    const next = selectedCharacter + delta;
    if (gameCompleted || next < 0 || next >= characterList.length) return;
    setSelectedCharacter(next);
    resetBoard();
  };

  return (
    <div className="w-full h-screen bg-gradient-to-b from-gray-900 to-gray-800">
      {/* Level picker */}
      <div className={`absolute ${showCharacterSelect ? 'top-28' : 'top-4'} left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 bg-black/50 backdrop-blur-sm rounded-full p-1 text-xs text-white`} role="radiogroup" aria-label="Level">
        {LEVELS.map(l => (
          <button
            key={l.id}
            role="radio"
            aria-checked={l.id === levelId}
            title={l.blurb}
            onClick={() => {
              if (l.id === levelId) return;
              setLevelId(l.id);
              resetBoard();
            }}
            className={`px-3 py-1 rounded-full ${l.id === levelId ? 'bg-white text-black' : 'hover:bg-white/10'}`}
          >
            {l.name}
          </button>
        ))}
      </div>

      {/* Character Selection UI */}
      <div
        className={`absolute top-0 left-0 right-0 z-10 p-4 transition-transform duration-300 ${
          showCharacterSelect ? 'translate-y-0' : '-translate-y-full'
        }`}
      >
        <div className="max-w-md mx-auto bg-black/50 backdrop-blur-sm rounded-lg p-4">
          <div className="flex items-center justify-between">
            <button
              onClick={() => switchCharacter(-1)}
              className="p-2 hover:bg-white/10 rounded-full transition-colors"
              aria-label="Previous character"
              disabled={gameCompleted}
            >
              <ChevronLeft className="text-white" size={24} />
            </button>
            <h2 className="text-xl font-bold text-white">{characterList[selectedCharacter].name}</h2>
            <button
              onClick={() => switchCharacter(1)}
              className="p-2 hover:bg-white/10 rounded-full transition-colors"
              aria-label="Next character"
              disabled={gameCompleted}
            >
              <ChevronRight className="text-white" size={24} />
            </button>
          </div>
        </div>
      </div>

      {/* Toggle Character Selection Button */}
      <button
        onClick={() => setShowCharacterSelect(prev => !prev)}
        className={`${iconButton} right-4`}
        aria-label="Toggle character selection"
      >
        {showCharacterSelect ? '↑' : '↓'}
      </button>

      {/* AI Control Toggle */}
      <button
        onClick={() => {
          setIsAIPlaying(prev => !prev);
          resetBoard();
        }}
        className={`${iconButton} right-16`}
        aria-label="Toggle AI control"
        title="Let the AI play (it keeps learning, episode after episode)"
        disabled={gameCompleted}
      >
        <Bot className={isAIPlaying ? 'text-green-400' : 'text-white'} size={24} />
      </button>

      {/* Diagnostics Toggle */}
      <button
        onClick={() => setDiagnostics(d => !d)}
        className={`${iconButton} right-28`}
        aria-label="Toggle diagnostics"
        title="Diagnostics (D): Q-values, TD error, value map on the floor"
      >
        <Activity className={diagnostics ? 'text-sky-400' : 'text-white'} size={24} />
      </button>

      {/* Training Lab */}
      <button
        onClick={() => setLabOpen(o => !o)}
        className={`${iconButton} right-40`}
        aria-label="Open Training Lab"
        title="Training Lab (L): run seeded experiments and compare learning curves"
      >
        <FlaskConical className={labOpen ? 'text-sky-400' : 'text-white'} size={24} />
      </button>

      {/* Score and Timer Display */}
      <div className="absolute top-4 left-4 z-10">
        <div className="space-y-2">
          <div className="bg-black/50 backdrop-blur-sm rounded-lg p-4 text-white">
            <p className="text-2xl font-bold">Score: {score}</p>
            <p className="text-sm">Pillars: {destroyedPillars.length} / 8</p>
            {isAIPlaying && (
              <p className="text-sm text-gray-300">
                AI episodes this session: {liveEpisodes.total} ({liveEpisodes.cleared} cleared)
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

      {/* Game Complete Modal */}
      {gameCompleted && (
        <div className="absolute inset-0 flex items-center justify-center z-20">
          <div className="bg-black/80 backdrop-blur-md rounded-lg p-8 text-white text-center max-w-md mx-4">
            <Trophy className="w-16 h-16 mx-auto mb-4 text-yellow-400" />
            <h2 className="text-3xl font-bold mb-4">Victory!</h2>
            <p className="text-xl mb-2">Final Score: {score}</p>
            <p className="text-xl mb-4">Time: {formatTime(endTime!)}</p>
            {highScores[scoreKey] && endTime === highScores[scoreKey].time && (
              <p className="text-yellow-400 mb-4">New Record! 🎉</p>
            )}
            <button
              onClick={resetBoard}
              className="mt-6 px-6 py-2 bg-white text-black rounded-full font-semibold hover:bg-gray-200 transition-colors"
            >
              Play Again
            </button>
          </div>
        </div>
      )}

      {/* 3D Canvas */}
      <ErrorBoundary>
        <Canvas shadows camera={{ position: [-8, 8, 8], fov: 50 }}>
          <Suspense fallback={null}>
            <Character
              index={selectedCharacter}
              position={[0, 0, 0]}
              onPillarDestroyed={handlePillarDestroyed}
              onEpisodeEnd={handleEpisodeEnd}
              boardId={boardId}
              agent={agent}
              isAI={isAIPlaying}
              simSpeed={simSpeed}
              levelId={levelId}
              map={level.map}
              driver={driver}
            />
            {diagnostics && <ValueOverlay agent={agent} map={level.map} />}
            <Environment
              map={level.map}
              destroyedPillars={destroyedPillars}
              onPillarDestroyed={handlePillarDestroyed}
              triggerExplosion={!(isAIPlaying && simSpeed > 1)}
            />
            <Controls />
          </Suspense>
        </Canvas>
      </ErrorBoundary>

      {(isAIPlaying || diagnostics) && (
        <LivePanel
          agent={agent}
          characterName={body.name}
          levelName={level.name}
          simSpeed={simSpeed}
          onSimSpeed={setSimSpeed}
          isAI={isAIPlaying}
          driver={driver}
          onDriver={d => {
            setDriver(d);
            setLiveEpisodes({ total: 0, cleared: 0 });
          }}
          training={training}
          onRetrain={retrain}
        />
      )}
      {diagnostics && <DiagnosticsPanel agent={agent} characterName={characterList[selectedCharacter].name} />}
      {labOpen && <TrainingLab onClose={() => setLabOpen(false)} />}

      {/* Instructions */}
      {!diagnostics && !isAIPlaying && (
        <div className="absolute bottom-4 left-4 right-4 text-white text-center pointer-events-none">
          <div className="max-w-md mx-auto bg-black/50 backdrop-blur-sm rounded-lg p-4">
            <p className="text-sm">
              Use arrow keys to move • Mouse to orbit • Scroll to zoom
              <br />
              <span className="text-yellow-400">Destroy all pillars to win!</span>
              <br />
              <span className="text-gray-300">Bot: watch the AI learn • D: diagnostics • L: Training Lab</span>
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
