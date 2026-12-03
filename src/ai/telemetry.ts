// Live game -> diagnostics views. Written every physics tick by Character, read by
// the panels on a timer, so per-frame data never goes through React state.
import { Action, RewardParts, Vec3 } from './env';

const TRAIL_CAP = 240;

export const telemetry = {
  pos: [0, 0, 0] as Vec3,
  remaining: [] as number[],
  radius: 0.75,
  action: null as Action | null,
  parts: null as RewardParts | null,
  trail: [] as Vec3[],
  episodeSteps: 0,
  tick: 0,
};

export function recordTick(pos: Vec3) {
  telemetry.pos = pos;
  telemetry.tick++;
  const last = telemetry.trail[telemetry.trail.length - 1];
  if (!last || last[0] !== pos[0] || last[2] !== pos[2]) {
    telemetry.trail.push(pos);
    if (telemetry.trail.length > TRAIL_CAP) telemetry.trail.shift();
  }
}
