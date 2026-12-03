import * as THREE from 'three';

/**
 * The Rolling Alien is a lumpy ball: its eye (radius 0.2, centre 0.57 from the
 * body's centre) sticks out 0.17 past the 0.6 body. This module turns the
 * Alien's path across the floor into a rigid-body roll for drawing:
 *
 * - The floor holds up whichever is lower, body or lump.
 * - Rolling without slipping turns the ball by (distance / height of its centre
 *   above the contact point). On the lump that height is larger, so the ball
 *   turns slower while it vaults over the lump, then catches up.
 * - The lump pushes the centre up as it comes underneath. That upward speed
 *   carries on once the lump passes, so the Alien hops, keeps spinning in the
 *   air, and lands with a small bounce.
 *
 * Rolling forward or back the eye stays on the side and the ride is smooth;
 * rolling sideways it lurches once per turn. Drawing only: the hitbox and the
 * AI's grid are unchanged.
 */
export const BODY_R = 0.6;
const EYE = new THREE.Vector3(0.4, 0.4, 0);
const EYE_R = 0.2;
const GRAVITY = 25;
const MAX_KICK = 3;
const RESTITUTION = 0.3;

const eyeWorld = new THREE.Vector3();
const axis = new THREE.Vector3();
const turn = new THREE.Quaternion();

/** Height of the body's centre when its lowest point (body or lump) rests on the floor. */
export function support(q: THREE.Quaternion): number {
  return Math.max(BODY_R, EYE_R - eyeWorld.copy(EYE).applyQuaternion(q).y);
}

export interface AlienState {
  /** Orientation of the ball. */
  q: THREE.Quaternion;
  /** Height of the body's centre. */
  y: number;
  vy: number;
  /** Spin rate (rad/s) and axis, kept while airborne. */
  omega: number;
  axis: THREE.Vector3;
  last: [number, number] | null;
}

export function newAlienState(): AlienState {
  return { q: new THREE.Quaternion(), y: BODY_R, vy: 0, omega: 0, axis: new THREE.Vector3(1, 0, 0), last: null };
}

/** Advance one rendered frame: (x, z) is where the Alien is drawn this frame. */
export function stepAlien(s: AlienState, x: number, z: number, dt: number) {
  if (dt <= 0) return;
  const last = s.last ?? [x, z];
  s.last = [x, z];
  const dx = x - last[0];
  const dz = z - last[1];
  const dist = Math.hypot(dx, dz);

  // Teleport (new episode): put it down at rest.
  if (dist > 1) {
    s.y = support(s.q);
    s.vy = 0;
    s.omega = 0;
    return;
  }

  const before = support(s.q);
  const grounded = s.y <= before + 1e-6;
  let angle = 0;
  if (grounded && dist > 0) {
    s.axis.set(dz / dist, 0, -dx / dist);
    angle = dist / before;
    s.omega = angle / dt;
  } else if (!grounded) {
    angle = s.omega * dt;
  } else {
    s.omega = 0;
  }
  if (angle) {
    axis.copy(s.axis);
    s.q.premultiply(turn.setFromAxisAngle(axis, angle));
  }

  const after = support(s.q);
  if (after >= s.y) {
    // The lump pushes the body up and gives it upward speed.
    s.vy = Math.min(MAX_KICK, Math.max(s.vy, (after - s.y) / dt));
    s.y = after;
  } else {
    s.vy -= GRAVITY * dt;
    s.y += s.vy * dt;
    if (s.y <= after) {
      s.y = after;
      s.vy = s.vy < -0.5 ? -s.vy * RESTITUTION : 0;
    }
  }
}
