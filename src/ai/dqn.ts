// A small Deep Q-Network written from scratch (no ML library), so it runs in the
// browser and in Node with the same numbers.
//
// - Network: fully connected, ReLU hidden layers, one Q-value per action.
// - Double DQN target: the online net picks the next action, the target net values it.
// - Huber loss (TD error clipped to [-1, 1] in the gradient), Adam optimiser.
// - Experience replay and a target net copied every `targetEvery` updates.
import { Rng, mulberry32 } from './rng';

export class MLP {
  readonly sizes: number[];
  W: Float32Array[]; // W[l][i * out + o] (input-major, so zero inputs can be skipped)
  b: Float32Array[];
  // Scratch for the latest forward pass (reused, so no allocation per call).
  readonly z: Float32Array[];
  readonly a: Float32Array[];

  constructor(sizes: number[], rng: Rng = Math.random) {
    this.sizes = sizes;
    this.W = [];
    this.b = [];
    this.z = sizes.slice(1).map(n => new Float32Array(n));
    this.a = sizes.map(n => new Float32Array(n));
    for (let l = 0; l < sizes.length - 1; l++) {
      const fanIn = sizes[l];
      const w = new Float32Array(sizes[l + 1] * fanIn);
      const lim = Math.sqrt(6 / fanIn); // He uniform
      for (let k = 0; k < w.length; k++) w[k] = (rng() * 2 - 1) * lim;
      // Small last layer so initial Q-values start near zero.
      if (l === sizes.length - 2) for (let k = 0; k < w.length; k++) w[k] *= 0.1;
      this.W.push(w);
      this.b.push(new Float32Array(sizes[l + 1]));
    }
  }

  /**
   * Forward pass into the scratch buffers. Returns the output buffer, which the
   * next call overwrites: copy it if you need to keep it.
   */
  forward(x: Float32Array): Float32Array {
    this.a[0].set(x);
    const L = this.W.length;
    for (let l = 0; l < L; l++) {
      const nin = this.sizes[l];
      const nout = this.sizes[l + 1];
      const w = this.W[l];
      const prev = this.a[l];
      const zl = this.z[l];
      const al = this.a[l + 1];
      zl.set(this.b[l]);
      // Most inputs are 0 (tile flags, ReLU outputs): skip them.
      for (let i = 0; i < nin; i++) {
        const x = prev[i];
        if (x === 0) continue;
        const row = i * nout;
        for (let o = 0; o < nout; o++) zl[o] += w[row + o] * x;
      }
      const relu = l < L - 1;
      for (let o = 0; o < nout; o++) al[o] = relu && zl[o] < 0 ? 0 : zl[o];
    }
    return this.a[L];
  }

  copyFrom(other: MLP) {
    for (let l = 0; l < this.W.length; l++) {
      this.W[l].set(other.W[l]);
      this.b[l].set(other.b[l]);
    }
  }

  toJSON() {
    return { sizes: this.sizes, W: this.W.map(w => Array.from(w)), b: this.b.map(b => Array.from(b)) };
  }

  static fromJSON(j: { sizes: number[]; W: number[][]; b: number[][] }): MLP {
    const m = new MLP(j.sizes);
    m.W = j.W.map(w => Float32Array.from(w));
    m.b = j.b.map(b => Float32Array.from(b));
    return m;
  }
}

/** Accumulates gradients for one minibatch, then applies an Adam step. */
class Adam {
  private mW: Float32Array[];
  private vW: Float32Array[];
  private mb: Float32Array[];
  private vb: Float32Array[];
  gW: Float32Array[];
  gb: Float32Array[];
  private t = 0;

  constructor(private net: MLP, private lr: number, private b1 = 0.9, private b2 = 0.999, private eps = 1e-8) {
    const zW = () => net.W.map(w => new Float32Array(w.length));
    const zb = () => net.b.map(b => new Float32Array(b.length));
    this.mW = zW(); this.vW = zW(); this.gW = zW();
    this.mb = zb(); this.vb = zb(); this.gb = zb();
  }

  zero() {
    this.gW.forEach(g => g.fill(0));
    this.gb.forEach(g => g.fill(0));
  }

  step(scale: number) {
    this.t++;
    const c1 = 1 - this.b1 ** this.t;
    const c2 = 1 - this.b2 ** this.t;
    const upd = (p: Float32Array, g: Float32Array, m: Float32Array, v: Float32Array) => {
      for (let k = 0; k < p.length; k++) {
        const gk = g[k] * scale;
        m[k] = this.b1 * m[k] + (1 - this.b1) * gk;
        v[k] = this.b2 * v[k] + (1 - this.b2) * gk * gk;
        p[k] -= (this.lr * (m[k] / c1)) / (Math.sqrt(v[k] / c2) + this.eps);
      }
    };
    for (let l = 0; l < this.net.W.length; l++) {
      upd(this.net.W[l], this.gW[l], this.mW[l], this.vW[l]);
      upd(this.net.b[l], this.gb[l], this.mb[l], this.vb[l]);
    }
  }
}

/**
 * Add the gradient of 0.5 * (out[k] - target)^2 (Huber-clipped) w.r.t. the
 * weights into `opt`. Only output k receives error, as in Q-learning.
 */
const deltaCache = new WeakMap<MLP, Float32Array[]>();

function backprop(net: MLP, opt: Adam, x: Float32Array, k: number, grad: number) {
  const out = net.forward(x)[k];
  backpropFromScratch(net, opt, k, grad);
  return out;
}

/** Backprop using the activations left by the latest net.forward(). */
function backpropFromScratch(net: MLP, opt: Adam, k: number, grad: number) {
  const { z, a } = net;
  const L = net.W.length;
  let bufs = deltaCache.get(net);
  if (!bufs) {
    bufs = net.sizes.map(n => new Float32Array(n));
    deltaCache.set(net, bufs);
  }
  let delta = bufs[L];
  delta.fill(0);
  delta[k] = grad;
  for (let l = L - 1; l >= 0; l--) {
    const nin = net.sizes[l];
    const nout = net.sizes[l + 1];
    const w = net.W[l];
    const prev = a[l];
    const gW = opt.gW[l];
    const gb = opt.gb[l];
    const back = l > 0 ? bufs[l] : null;
    for (let o = 0; o < nout; o++) gb[o] += delta[o];
    for (let i = 0; i < nin; i++) {
      const x = prev[i];
      const row = i * nout;
      // For hidden inputs, x > 0 exactly when the ReLU is active; otherwise both the
      // weight gradient and the error passed back are 0.
      if (x === 0) {
        if (back) back[i] = 0;
        continue;
      }
      let s = 0;
      for (let o = 0; o < nout; o++) {
        gW[row + o] += delta[o] * x;
        s += delta[o] * w[row + o];
      }
      if (back) back[i] = z[l - 1][i] > 0 ? s : 0;
    }
    if (back) delta = back;
  }
}

export interface DQNOptions {
  obsSize: number;
  actions: number;
  hidden?: number[];
  lr?: number;
  gamma?: number;
  batch?: number;
  replay?: number;
  /** Env steps before learning starts. */
  warmup?: number;
  /** Env steps between gradient updates. */
  trainEvery?: number;
  /** Gradient updates between target-net copies. */
  targetEvery?: number;
  epsStart?: number;
  epsEnd?: number;
  /** Env steps over which exploration falls from epsStart to epsEnd. */
  epsSteps?: number;
  seed?: number;
}

export class DQNAgent {
  readonly opts: Required<DQNOptions>;
  online: MLP;
  target: MLP;
  private opt: Adam;
  private rng: Rng;
  // Replay ring buffer.
  private obs: Float32Array;
  private next: Float32Array;
  private acts: Int32Array;
  private rew: Float32Array;
  private term: Uint8Array;
  private size = 0;
  private head = 0;
  envSteps = 0;
  updates = 0;
  lastLoss = 0;
  readonly lossTrace: number[] = [];
  lastExplored = false;

  constructor(o: DQNOptions) {
    this.opts = {
      hidden: [64, 64],
      lr: 5e-4,
      gamma: 0.97,
      batch: 32,
      replay: 50000,
      warmup: 1000,
      trainEvery: 2,
      targetEvery: 500,
      epsStart: 1,
      epsEnd: 0.05,
      epsSteps: 30000,
      seed: 1,
      ...o,
    } as Required<DQNOptions>;
    this.rng = mulberry32(this.opts.seed);
    const sizes = [o.obsSize, ...this.opts.hidden, o.actions];
    this.online = new MLP(sizes, this.rng);
    this.target = new MLP(sizes, this.rng);
    this.target.copyFrom(this.online);
    this.opt = new Adam(this.online, this.opts.lr);
    const cap = this.opts.replay;
    this.obs = new Float32Array(cap * o.obsSize);
    this.next = new Float32Array(cap * o.obsSize);
    this.acts = new Int32Array(cap);
    this.rew = new Float32Array(cap);
    this.term = new Uint8Array(cap);
  }

  private epsOrigin = 0;
  private epsFrom = -1;

  get epsilon(): number {
    const start = this.epsFrom >= 0 ? this.epsFrom : this.opts.epsStart;
    const f = Math.min(1, (this.envSteps - this.epsOrigin) / this.opts.epsSteps);
    return start + (this.opts.epsEnd - start) * f;
  }

  /** Start a new exploration schedule (e.g. on reaching a new level): from `from` down to epsEnd. */
  restartExploration(from: number, steps = this.opts.epsSteps) {
    this.epsOrigin = this.envSteps;
    this.epsFrom = from;
    this.opts.epsSteps = steps;
  }

  get replaySize() {
    return this.size;
  }

  /** Q-values for an observation (a copy, safe to keep). */
  q(obs: Float32Array): Float32Array {
    return Float32Array.from(this.online.forward(obs));
  }

  chooseAction(obs: Float32Array, explore = true): number {
    if (explore && this.rng() < this.epsilon) {
      this.lastExplored = true;
      return Math.floor(this.rng() * this.opts.actions);
    }
    if (explore) this.lastExplored = false;
    const q = this.q(obs);
    let best = 0;
    for (let k = 1; k < q.length; k++) if (q[k] > q[best]) best = k;
    return best;
  }

  /** Store a transition and learn from replay. */
  observe(obs: Float32Array, action: number, reward: number, next: Float32Array, terminal: boolean) {
    const n = this.opts.obsSize;
    this.obs.set(obs, this.head * n);
    this.next.set(next, this.head * n);
    this.acts[this.head] = action;
    this.rew[this.head] = reward;
    this.term[this.head] = terminal ? 1 : 0;
    this.head = (this.head + 1) % this.opts.replay;
    this.size = Math.min(this.size + 1, this.opts.replay);
    this.envSteps++;
    if (this.envSteps >= this.opts.warmup && this.envSteps % this.opts.trainEvery === 0) this.train();
  }

  private train() {
    const { batch, gamma, obsSize: n, actions } = this.opts;
    this.opt.zero();
    let loss = 0;
    for (let b = 0; b < batch; b++) {
      const idx = Math.floor(this.rng() * this.size);
      const s = this.obs.subarray(idx * n, (idx + 1) * n);
      const s2 = this.next.subarray(idx * n, (idx + 1) * n);
      let y = this.rew[idx];
      if (!this.term[idx]) {
        const qOn = this.online.forward(s2);
        let a2 = 0;
        for (let k = 1; k < actions; k++) if (qOn[k] > qOn[a2]) a2 = k;
        y += gamma * this.target.forward(s2)[a2];
      }
      // Forward s once; the error needs Q(s,a) before the gradient can be set.
      const qs = this.online.forward(s)[this.acts[idx]];
      const err = qs - y;
      loss += Math.abs(err) <= 1 ? 0.5 * err * err : Math.abs(err) - 0.5;
      backpropFromScratch(this.online, this.opt, this.acts[idx], Math.max(-1, Math.min(1, err)));
    }
    this.opt.step(1 / batch);
    this.updates++;
    this.lastLoss = loss / batch;
    this.lossTrace.push(this.lastLoss);
    if (this.lossTrace.length > 400) this.lossTrace.shift();
    if (this.updates % this.opts.targetEvery === 0) this.target.copyFrom(this.online);
  }

  /** Copy weights from a saved model (an offline-trained start). */
  load(model: ReturnType<MLP['toJSON']>) {
    const m = MLP.fromJSON(model);
    this.online.copyFrom(m);
    this.target.copyFrom(m);
  }
}

/** Check backprop against finite differences (used by the test script). */
export function gradCheck(seed = 3): number {
  const rng = mulberry32(seed);
  const net = new MLP([6, 5, 4, 3], rng);
  const opt = new Adam(net, 0);
  const x = Float32Array.from({ length: 6 }, () => rng() * 2 - 1);
  const k = 1;
  opt.zero();
  backprop(net, opt, x, k, 1); // gradient of out[k]
  let worst = 0;
  for (let l = 0; l < net.W.length; l++) {
    for (let p = 0; p < net.W[l].length; p++) {
      const old = net.W[l][p];
      const h = 1e-3;
      net.W[l][p] = old + h;
      const up = net.forward(x)[k];
      net.W[l][p] = old - h;
      const dn = net.forward(x)[k];
      net.W[l][p] = old;
      const num = (up - dn) / (2 * h);
      worst = Math.max(worst, Math.abs(num - opt.gW[l][p]));
    }
  }
  return worst;
}
