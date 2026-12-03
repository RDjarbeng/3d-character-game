// The agents the game itself uses: one per character and level.
import { QAgent } from './QAgent';
import { PillarEnv, StateRep } from './env';
import { LevelId, getLevel } from './levels';

/**
 * Per level, the setup that worked best in the Training Lab's "Why learn?"
 * experiments. No single state works everywhere: the 25-state view can't see the
 * floor; cell + target learns mud routes fast but is unreliable around pits; the
 * full state (cell + pillars left) handles pits but learns mud routes slowly.
 */
export const LEVEL_SETUP: Record<LevelId, { stateRep: StateRep; pretrain: number; epsilonDecay: number }> = {
  open: { stateRep: 'relative', pretrain: 400, epsilonDecay: 300 },
  mud: { stateRep: 'cell-target', pretrain: 1000, epsilonDecay: 1000 },
  moat: { stateRep: 'absolute', pretrain: 1500, epsilonDecay: 1000 },
};

export interface Body {
  radius: number;
  speed: number;
}

export function agentKey(character: number, level: LevelId) {
  // Open-floor tables keep their earlier key so trained agents survive the update.
  return level === 'open' ? `qagent_v3_char${character}` : `qagent_v4_${level}_char${character}`;
}

export function createGameAgent(character: number, level: LevelId): QAgent {
  const setup = LEVEL_SETUP[level];
  return new QAgent({ storageKey: agentKey(character, level), stateRep: setup.stateRep, epsilonDecayEpisodes: setup.epsilonDecay });
}

/** Headless copy of the level for this body, matching what the agent sees in the game. */
export function gameEnv(body: Body, level: LevelId): PillarEnv {
  return new PillarEnv({
    radius: body.radius,
    speed: body.speed,
    randomStart: true,
    stateRep: LEVEL_SETUP[level].stateRep,
    map: getLevel(level).map,
  });
}

/**
 * Pretrain a few episodes per animation frame until the agent has `target`
 * episodes, so the page stays responsive and the learning curve draws itself.
 * Returns a cancel function.
 */
export function pretrainInFrames(agent: QAgent, env: PillarEnv, target: number, onProgress: (done: number) => void, perFrame = 8): () => void {
  let raf = 0;
  const step = () => {
    agent.pretrain(Math.min(perFrame, target - agent.trainedEpisodes), env);
    onProgress(agent.trainedEpisodes);
    if (agent.trainedEpisodes < target) raf = requestAnimationFrame(step);
  };
  if (agent.trainedEpisodes < target) raf = requestAnimationFrame(step);
  return () => cancelAnimationFrame(raf);
}
