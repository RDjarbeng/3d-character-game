import { saveToLocalStorage, loadFromLocalStorage } from './storage';
import { ACTIONS, Action, PillarEnv } from './env';

interface PerformanceMetrics {
  episodeReward: number;
  episodeSteps: number;
  pillarsDestroyed: number;
  completionTime: number;
}

// Bumped from 'qagent_progress': tables saved by the old agent used a different
// state encoding and a broken reward, so they must not be loaded.
const STORAGE_KEY = 'qagent_progress_v2';

export class QAgent {
  private qTable = new Map<string, number[]>();
  readonly learningRate = 0.1;
  readonly discountFactor: number;
  private readonly epsilonStart = 1.0;
  private readonly epsilonMin = 0.02;
  private readonly epsilonDecayEpisodes = 300;
  private metrics: PerformanceMetrics[] = [];
  private currentEpisode = QAgent.emptyEpisode();
  private episodeCount = 0;
  private stepsSinceSave = 0;

  private persist: boolean;

  constructor(options: { persist?: boolean; discountFactor?: number } = {}) {
    this.persist = options.persist ?? true;
    this.discountFactor = options.discountFactor ?? 0.9;
    if (this.persist) this.loadProgress();
  }

  private static emptyEpisode(): PerformanceMetrics {
    return { episodeReward: 0, episodeSteps: 0, pillarsDestroyed: 0, completionTime: 0 };
  }

  get epsilon(): number {
    const frac = Math.min(1, this.episodeCount / this.epsilonDecayEpisodes);
    return this.epsilonStart + (this.epsilonMin - this.epsilonStart) * frac;
  }

  get trainedEpisodes(): number {
    return this.episodeCount;
  }

  private q(state: string): number[] {
    let row = this.qTable.get(state);
    if (!row) {
      row = ACTIONS.map(() => 0);
      this.qTable.set(state, row);
    }
    return row;
  }

  /** Greedy action with random tie-breaking (old code always picked the first tied action). */
  private greedy(state: string): number {
    const row = this.q(state);
    const best = Math.max(...row);
    const ties = row.flatMap((v, i) => (v === best ? [i] : []));
    return ties[Math.floor(Math.random() * ties.length)];
  }

  chooseAction(state: string, explore = true): Action {
    if (explore && Math.random() < this.epsilon) {
      return ACTIONS[Math.floor(Math.random() * ACTIONS.length)];
    }
    return ACTIONS[this.greedy(state)];
  }

  /**
   * One-step Q-learning on (s, a, r, s').
   * terminal=true means the episode really ended (all pillars gone), so there is
   * no future value to bootstrap from. A step-limit cut-off is NOT terminal.
   */
  learn(state: string, action: Action, reward: number, nextState: string, terminal: boolean) {
    const row = this.q(state);
    const a = ACTIONS.indexOf(action);
    const target = terminal ? reward : reward + this.discountFactor * Math.max(...this.q(nextState));
    row[a] += this.learningRate * (target - row[a]);

    this.currentEpisode.episodeReward += reward;
    this.currentEpisode.episodeSteps += 1;
    if (this.persist && ++this.stepsSinceSave >= 300) this.saveProgress();
  }

  recordPillarDestroyed(count = 1) {
    this.currentEpisode.pillarsDestroyed += count;
  }

  completeEpisode(timeElapsed: number) {
    this.currentEpisode.completionTime = timeElapsed;
    this.metrics.push({ ...this.currentEpisode });
    if (this.metrics.length > 100) this.metrics.shift();
    this.episodeCount++;
    this.currentEpisode = QAgent.emptyEpisode();
    if (this.persist) this.saveProgress();
  }

  /**
   * Train offline on the headless copy of the game. Thousands of episodes run in
   * well under a second, so the on-screen AI starts out competent instead of
   * wandering for minutes at 60 steps per second.
   */
  pretrain(episodes: number, env = new PillarEnv()) {
    const persist = this.persist;
    this.persist = false;
    for (let e = 0; e < episodes; e++) {
      let s = env.reset();
      for (;;) {
        const a = this.chooseAction(s);
        const { state, reward, terminal, done, hits } = env.step(a);
        this.learn(s, a, reward, state, terminal);
        if (hits) this.recordPillarDestroyed(hits);
        s = state;
        if (done) break;
      }
      this.completeEpisode(0);
    }
    this.persist = persist;
    if (persist) this.saveProgress();
  }

  getPerformanceMetrics() {
    if (this.metrics.length === 0) return null;
    const last = this.metrics.slice(-10);
    const avg = (f: (m: PerformanceMetrics) => number) => last.reduce((s, m) => s + f(m), 0) / last.length;
    return {
      episodeCount: this.episodeCount,
      averageReward: avg(m => m.episodeReward),
      averageSteps: avg(m => m.episodeSteps),
      averagePillars: avg(m => m.pillarsDestroyed),
      averageTime: avg(m => m.completionTime),
      epsilon: this.epsilon,
    };
  }

  reset() {
    this.qTable.clear();
    this.metrics = [];
    this.episodeCount = 0;
    this.currentEpisode = QAgent.emptyEpisode();
    try { localStorage.removeItem(STORAGE_KEY); } catch { /* no storage */ }
  }

  private saveProgress() {
    this.stepsSinceSave = 0;
    saveToLocalStorage(STORAGE_KEY, {
      qTable: Array.from(this.qTable.entries()),
      metrics: this.metrics,
      episodeCount: this.episodeCount,
    });
  }

  private loadProgress() {
    const data = loadFromLocalStorage(STORAGE_KEY);
    if (!data) return;
    this.qTable = new Map(data.qTable);
    this.metrics = data.metrics ?? [];
    this.episodeCount = data.episodeCount ?? 0;
  }
}
