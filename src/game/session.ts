// Everything the game itself runs, outside React: the current level and body,
// one DQN agent per body (shared across all levels, so skills carry over), live
// episode statistics, and saving. The 3D scene and panels read from it.
import { DQNAgent, MLP } from '../ai/dqn';
import { newAgent } from '../ai/curriculum';
import { BODIES, BodyKind, Episode, LEVELS2, LevelDef, StepInfo, World, scriptAction } from '../ai/world';

export type Driver = 'dqn' | 'script';

export interface LiveEpisode {
  level: number;
  steps: number;
  cleared: boolean;
  falls: number;
}

export interface TickResult {
  info: StepInfo;
  action: number;
  /** An AI episode ended (cleared or cut off) and the board was reset. */
  ended: boolean;
  cleared: boolean;
}

const SAVE_EVERY_MS = 30000;
const storageKey = (body: BodyKind) => `dqn_v1_${body}`;

/** Exploration for live play: from 100% random down to 5% over this many steps. */
const LIVE_EPS_STEPS = 20000;

export class GameSession {
  body: BodyKind = 'walker';
  level: LevelDef = LEVELS2[0];
  world: World;
  private episode: Episode;
  readonly agents = new Map<BodyKind, DQNAgent>();
  readonly history = new Map<BodyKind, LiveEpisode[]>();
  /** Where the agent's network came from, per body. */
  readonly origin = new Map<BodyKind, 'untrained' | 'saved' | 'offline'>();
  driver: Driver = 'dqn';
  /** Cell before the latest step, for drawing in-between frames. */
  prev: [number, number];
  lastAction = -1;
  lastInfo: StepInfo | null = null;
  falls = 0;
  /** Recent cells visited this episode, for the path line in diagnostics. */
  trail: [number, number][] = [];
  private lastSave = Date.now();

  constructor() {
    this.world = new World(this.level, BODIES[this.body]);
    this.episode = new Episode(this.world);
    this.prev = [this.world.s.i, this.world.s.j];
  }

  agent(body = this.body): DQNAgent {
    let a = this.agents.get(body);
    if (!a) {
      a = newAgent(Date.now() % 100000, { epsSteps: LIVE_EPS_STEPS });
      const saved = loadWeights(body);
      if (saved) {
        a.load(saved.model);
        a.envSteps = saved.envSteps;
        this.origin.set(body, 'saved');
      } else this.origin.set(body, 'untrained');
      this.agents.set(body, a);
      if (!this.history.has(body)) this.history.set(body, []);
    }
    return a;
  }

  /** Same body or level: fresh board, back at the level's spawn. */
  setup(body: BodyKind, levelId: number) {
    this.body = body;
    this.level = LEVELS2.find(l => l.id === levelId) ?? LEVELS2[0];
    this.world = new World(this.level, BODIES[body]);
    this.episode = new Episode(this.world);
    this.prev = [this.world.s.i, this.world.s.j];
    this.falls = 0;
    this.lastInfo = null;
    this.agent(body);
  }

  resetBoard(randomStart = false) {
    this.world.reset(randomStart ? this.world.randomStart() : undefined);
    this.prev = [this.world.s.i, this.world.s.j];
    this.falls = 0;
    this.trail = [];
  }

  /**
   * Q-values the agent would have standing on cell (i, j) right now (at rest,
   * same pillars left). For the value map on the floor.
   */
  qAt(i: number, j: number): Float32Array {
    const saved = { ...this.world.s };
    this.world.s = { i, j, vx: 0, vz: 0, recover: false };
    const q = this.agent().q(this.world.observe());
    this.world.s = saved;
    return q;
  }

  /**
   * One game step. human: the arrow held (0..3), -1 for none, or null when the AI
   * drives. The AI learns from every step it takes.
   */
  tick(human: number | null): TickResult {
    this.prev = [this.world.s.i, this.world.s.j];
    const r = this.step(human);
    if (r.ended) this.trail = [];
    const last = this.trail[this.trail.length - 1];
    if (!last || last[0] !== this.world.s.i || last[1] !== this.world.s.j) {
      this.trail.push([this.world.s.i, this.world.s.j]);
      if (this.trail.length > 240) this.trail.shift();
    }
    return r;
  }

  private step(human: number | null): TickResult {
    if (human !== null) {
      const info = this.world.move(human);
      this.lastInfo = info;
      this.lastAction = human;
      if (info.fell) this.falls++;
      return { info, action: human, ended: false, cleared: this.world.remaining === 0 };
    }
    const agent = this.agent();
    const obs = this.world.observe();
    const action = this.driver === 'dqn' ? agent.chooseAction(obs) : scriptAction(this.world);
    const t = this.episode.step(action);
    if (this.driver === 'dqn') agent.observe(obs, action, t.reward, this.world.observe(), t.terminal);
    this.lastInfo = t.info;
    this.lastAction = action;
    if (t.info.fell) this.falls++;
    if (!t.done) return { info: t.info, action, ended: false, cleared: false };

    const list = this.history.get(this.body)!;
    list.push({ level: this.level.id, steps: this.world.steps, cleared: t.terminal, falls: this.falls });
    if (list.length > 3000) list.shift();
    this.resetBoard(true);
    if (Date.now() - this.lastSave > SAVE_EVERY_MS) this.save();
    return { info: t.info, action, ended: true, cleared: t.terminal };
  }

  /** Recent live success on the current level and body (for auto-advance and the panel). */
  recent(n = 10): { episodes: number; cleared: number } {
    const list = (this.history.get(this.body) ?? []).filter(e => e.level === this.level.id).slice(-n);
    return { episodes: list.length, cleared: list.filter(e => e.cleared).length };
  }

  save() {
    this.lastSave = Date.now();
    for (const [body, a] of this.agents) {
      try {
        localStorage.setItem(storageKey(body), JSON.stringify({ model: a.online.toJSON(), envSteps: a.envSteps }));
      } catch { /* storage full or unavailable */ }
    }
  }

  /** Forget everything this body learned: a new random network. */
  resetAgent(body = this.body) {
    try { localStorage.removeItem(storageKey(body)); } catch { /* no storage */ }
    this.agents.delete(body);
    this.history.set(body, []);
    const a = newAgent(Date.now() % 100000, { epsSteps: LIVE_EPS_STEPS });
    this.agents.set(body, a);
    this.origin.set(body, 'untrained');
  }

  /** Start from the network trained offline by `npm run train-models` (public/models). */
  async loadOffline(body = this.body) {
    const res = await fetch(`${import.meta.env.BASE_URL}models/${body}.json`);
    if (!res.ok) throw new Error(`No offline model for ${BODIES[body].name}`);
    const j = await res.json();
    const a = newAgent(Date.now() % 100000, { epsSteps: LIVE_EPS_STEPS });
    a.load(j.model);
    // A trained net needs little exploration: start at 5%.
    a.restartExploration(0.05, 1);
    this.agents.set(body, a);
    this.history.set(body, []);
    this.origin.set(body, 'offline');
  }
}

function loadWeights(body: BodyKind): { model: ReturnType<MLP['toJSON']>; envSteps: number } | null {
  try {
    const s = localStorage.getItem(storageKey(body));
    return s ? JSON.parse(s) : null;
  } catch {
    return null;
  }
}
