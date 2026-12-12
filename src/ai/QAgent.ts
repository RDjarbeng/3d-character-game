import { saveToLocalStorage, loadFromLocalStorage } from './storage';
import { ACTIONS, Action, PillarEnv, StateRep } from './env';
import { Rng } from './rng';

/**
 * Tabular TD control. All three share the update Q(s,a) += alpha * (target - Q(s,a))
 * and differ only in how they value the next state:
 * - q-learning:     max_a' Q(s',a')                  (off-policy, learns the greedy policy)
 * - sarsa:          Q(s',a') for the a' actually taken (on-policy, learns the epsilon-greedy policy)
 * - expected-sarsa: sum_a' pi(a'|s') Q(s',a')        (on-policy, lower variance than SARSA)
 */
export type Algorithm = 'q-learning' | 'sarsa' | 'expected-sarsa';

export interface AgentOptions {
  persist?: boolean;
  storageKey?: string;
  algorithm?: Algorithm;
  alpha?: number;
  gamma?: number;
  epsilonStart?: number;
  epsilonMin?: number;
  epsilonDecayEpisodes?: number;
  rng?: Rng;
  /** How the game should describe states to this agent (the table itself works with any keys). */
  stateRep?: StateRep;
}

/** Everything about the last update, for the diagnostics view. */
export interface UpdateInfo {
  state: string;
  action: Action;
  reward: number;
  nextState: string;
  terminal: boolean;
  /** Value of s' used in the target (0 when terminal). */
  nextValue: number;
  target: number;
  tdError: number;
  qBefore: number;
  qAfter: number;
}

export interface EpisodeRecord {
  episode: number;
  steps: number;
  return: number;
  pillars: number;
  cleared: boolean;
  source: 'pretrain' | 'live';
}

const HISTORY_CAP = 3000;
const TD_TRACE_CAP = 400;

export class QAgent {
  private qTable = new Map<string, number[]>();
  private visits = new Map<string, number[]>();
  readonly algorithm: Algorithm;
  readonly learningRate: number;
  readonly discountFactor: number;
  readonly epsilonStart: number;
  readonly epsilonMin: number;
  readonly epsilonDecayEpisodes: number;
  readonly stateRep: StateRep;
  private episodeCount = 0;
  private updates = 0;
  private lastSave = 0;
  private persist: boolean;
  private readonly storageKey: string;
  private rng: Rng;

  /** SARSA picks a' inside the update; the next chooseAction(s') must return that same a'. */
  private pending: { state: string; action: Action; explored: boolean } | null = null;
  private current = { steps: 0, return: 0, pillars: 0 };
  private episodes: EpisodeRecord[] = [];

  lastUpdate: UpdateInfo | null = null;
  lastExplored = false;
  /** |TD error| of recent updates, newest last. */
  readonly tdTrace: number[] = [];

  constructor(options: AgentOptions = {}) {
    this.persist = options.persist ?? true;
    this.storageKey = options.storageKey ?? 'qagent_progress_v3';
    this.algorithm = options.algorithm ?? 'q-learning';
    this.learningRate = options.alpha ?? 0.1;
    this.discountFactor = options.gamma ?? 0.9;
    this.epsilonStart = options.epsilonStart ?? 1.0;
    this.epsilonMin = options.epsilonMin ?? 0.02;
    this.epsilonDecayEpisodes = options.epsilonDecayEpisodes ?? 300;
    this.rng = options.rng ?? Math.random;
    this.stateRep = options.stateRep ?? 'relative';
    if (this.persist) this.loadProgress();
  }

  get epsilon(): number {
    const frac = Math.min(1, this.episodeCount / this.epsilonDecayEpisodes);
    return this.epsilonStart + (this.epsilonMin - this.epsilonStart) * frac;
  }

  get trainedEpisodes(): number {
    return this.episodeCount;
  }

  get totalUpdates(): number {
    return this.updates;
  }

  get tableSize(): number {
    return this.qTable.size;
  }

  get history(): readonly EpisodeRecord[] {
    return this.episodes;
  }

  get currentEpisode() {
    return { ...this.current };
  }

  private q(state: string): number[] {
    let row = this.qTable.get(state);
    if (!row) {
      row = ACTIONS.map(() => 0);
      this.qTable.set(state, row);
    }
    return row;
  }

  /** Q-values without creating a row (for read-only views). */
  peekQ(state: string): number[] {
    return this.qTable.get(state) ?? ACTIONS.map(() => 0);
  }

  peekVisits(state: string): number[] {
    return this.visits.get(state) ?? ACTIONS.map(() => 0);
  }

  hasState(state: string): boolean {
    return this.qTable.has(state);
  }

  /** Greedy action index with random tie-breaking. */
  greedyIndex(state: string): number {
    const row = this.peekQ(state);
    const best = Math.max(...row);
    const ties = row.flatMap((v, i) => (v === best ? [i] : []));
    return ties[Math.floor(this.rng() * ties.length)];
  }

  /** pi(a|s) of the epsilon-greedy policy (ties share the greedy mass). */
  policy(state: string, epsilon = this.epsilon): number[] {
    const row = this.peekQ(state);
    const best = Math.max(...row);
    const ties = row.filter(v => v === best).length;
    return row.map(v => epsilon / ACTIONS.length + (v === best ? (1 - epsilon) / ties : 0));
  }

  private sample(state: string, explore: boolean): { action: Action; explored: boolean } {
    if (explore && this.rng() < this.epsilon) {
      return { action: ACTIONS[Math.floor(this.rng() * ACTIONS.length)], explored: true };
    }
    return { action: ACTIONS[this.greedyIndex(state)], explored: false };
  }

  chooseAction(state: string, explore = true): Action {
    if (explore && this.pending && this.pending.state === state) {
      const { action, explored } = this.pending;
      this.pending = null;
      this.lastExplored = explored;
      return action;
    }
    this.pending = null;
    const { action, explored } = this.sample(state, explore);
    if (explore) this.lastExplored = explored;
    return action;
  }

  /**
   * One TD update on (s, a, r, s').
   * terminal=true means the episode really ended (all pillars gone), so there is
   * no future value to bootstrap from. A step-limit cut-off is NOT terminal.
   */
  learn(state: string, action: Action, reward: number, nextState: string, terminal: boolean): UpdateInfo {
    const row = this.q(state);
    const a = ACTIONS.indexOf(action);
    let nextValue = 0;
    if (!terminal) {
      const next = this.q(nextState);
      if (this.algorithm === 'q-learning') {
        nextValue = Math.max(...next);
      } else if (this.algorithm === 'expected-sarsa') {
        const pi = this.policy(nextState);
        nextValue = next.reduce((s, v, i) => s + pi[i] * v, 0);
      } else {
        const choice = this.sample(nextState, true);
        this.pending = { state: nextState, ...choice };
        nextValue = next[ACTIONS.indexOf(choice.action)];
      }
    } else {
      this.pending = null;
    }
    const target = reward + this.discountFactor * nextValue;
    const qBefore = row[a];
    const tdError = target - qBefore;
    row[a] += this.learningRate * tdError;

    let v = this.visits.get(state);
    if (!v) { v = ACTIONS.map(() => 0); this.visits.set(state, v); }
    v[a]++;
    this.updates++;

    this.tdTrace.push(Math.abs(tdError));
    if (this.tdTrace.length > TD_TRACE_CAP) this.tdTrace.shift();

    this.current.return += reward;
    this.current.steps += 1;
    this.maybeSave();

    this.lastUpdate = { state, action, reward, nextState, terminal, nextValue, target, tdError, qBefore, qAfter: row[a] };
    return this.lastUpdate;
  }

  recordPillarDestroyed(count = 1) {
    this.current.pillars += count;
  }

  /** Start a fresh episode's bookkeeping (e.g. when AI takes over mid-game). */
  beginEpisode() {
    this.current = { steps: 0, return: 0, pillars: 0 };
    this.pending = null;
  }

  completeEpisode(cleared: boolean, source: EpisodeRecord['source'] = 'live') {
    this.episodes.push({ episode: this.episodeCount, ...this.current, cleared, source });
    if (this.episodes.length > HISTORY_CAP) this.episodes.shift();
    this.episodeCount++;
    this.beginEpisode();
    this.maybeSave();
  }

  /** At 64x speed the AI finishes dozens of episodes a second; writing ~300 KB each time froze the page. */
  private maybeSave() {
    if (this.persist && Date.now() - this.lastSave > 5000) this.saveProgress();
  }

  /** Train for a number of episodes on the headless copy of the game. */
  pretrain(episodes: number, env: PillarEnv) {
    const persist = this.persist;
    this.persist = false;
    for (let e = 0; e < episodes; e++) {
      let s = env.reset();
      this.beginEpisode();
      for (;;) {
        const a = this.chooseAction(s);
        const { state, reward, terminal, done, hits } = env.step(a);
        this.learn(s, a, reward, state, terminal);
        if (hits) this.recordPillarDestroyed(hits);
        s = state;
        if (done) {
          this.completeEpisode(terminal, 'pretrain');
          break;
        }
      }
    }
    this.persist = persist;
    this.maybeSave();
  }

  getPerformanceMetrics() {
    if (this.episodes.length === 0) return null;
    const last = this.episodes.slice(-10);
    const avg = (f: (m: EpisodeRecord) => number) => last.reduce((s, m) => s + f(m), 0) / last.length;
    return {
      episodeCount: this.episodeCount,
      averageReward: avg(m => m.return),
      averageSteps: avg(m => m.steps),
      averagePillars: avg(m => m.pillars),
      epsilon: this.epsilon,
    };
  }

  reset() {
    this.qTable.clear();
    this.visits.clear();
    this.episodes = [];
    this.episodeCount = 0;
    this.updates = 0;
    this.tdTrace.length = 0;
    this.lastUpdate = null;
    this.beginEpisode();
    try { localStorage.removeItem(this.storageKey); } catch { /* no storage */ }
  }

  /** Full table + visit counts as plain JSON, for the export button. */
  toJSON() {
    return {
      algorithm: this.algorithm,
      alpha: this.learningRate,
      gamma: this.discountFactor,
      epsilon: this.epsilon,
      episodes: this.episodeCount,
      updates: this.updates,
      qTable: Object.fromEntries(this.qTable),
      visits: Object.fromEntries(this.visits),
      history: this.episodes,
    };
  }

  saveProgress() {
    this.lastSave = Date.now();
    if (!this.persist) return;
    saveToLocalStorage(this.storageKey, {
      qTable: Array.from(this.qTable.entries()),
      visits: Array.from(this.visits.entries()),
      history: this.episodes,
      episodeCount: this.episodeCount,
      updates: this.updates,
    });
  }

  private loadProgress() {
    const data = loadFromLocalStorage(this.storageKey);
    if (!data) return;
    this.qTable = new Map(data.qTable);
    this.visits = new Map(data.visits ?? []);
    this.episodes = data.history ?? [];
    this.episodeCount = data.episodeCount ?? 0;
    this.updates = data.updates ?? 0;
  }
}
