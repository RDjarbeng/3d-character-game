import { useRef, useEffect } from 'react';
import type React from 'react';
import { useFrame } from '@react-three/fiber';
import { Box, Sphere, Cylinder } from '@react-three/drei';
import * as THREE from 'three';
import { BodyKind, toWorld } from '../ai/world';
import { GameSession } from '../game/session';
import { BODY_R, newAlienState, stepAlien } from './alienMotion';

/**
 * Game steps per second. Each step moves whole cells (0.5 units); frames in
 * between are animated smoothly.
 */
const STEPS_PER_SECOND = 12;
const TICK = 1 / STEPS_PER_SECOND;
const MAX_TICKS_PER_FRAME = 3;

type MeshProps = { rollRef?: React.Ref<THREE.Group>; hopRef?: React.Ref<THREE.Group> };

const Robot = () => (
  <group>
    <Box args={[1, 1.5, 1]} position={[0, 0.75, 0]} castShadow>
      <meshStandardMaterial color="#4a5568" />
    </Box>
    <Sphere args={[0.5, 32, 32]} position={[0, 1.5, 0]} castShadow>
      <meshStandardMaterial color="#4a5568" />
    </Sphere>
    <Box args={[0.4, 0.8, 0.4]} position={[-0.5, 0, 0]} castShadow>
      <meshStandardMaterial color="#4a5568" />
    </Box>
    <Box args={[0.4, 0.8, 0.4]} position={[0.5, 0, 0]} castShadow>
      <meshStandardMaterial color="#4a5568" />
    </Box>
  </group>
);

// Pivot at the sphere's centre (0.6 up); alienMotion.ts makes the eye lump lift and lurch it.
const Alien = ({ rollRef }: MeshProps) => (
  <group position={[0, 0.6, 0]}>
    <group ref={rollRef}>
      <Sphere args={[0.6, 32, 32]} castShadow>
        <meshStandardMaterial color="#68d391" />
      </Sphere>
      <Sphere args={[0.2, 16, 16]} position={[0.4, 0.4, 0]} castShadow>
        <meshStandardMaterial color="#000000" />
      </Sphere>
    </group>
  </group>
);

// A squat body on two spring legs. hopRef is lifted along the jump arc and squashed while winding up.
const Hopper = ({ hopRef }: MeshProps) => (
  <group ref={hopRef}>
    <Cylinder args={[0.42, 0.5, 0.55, 24]} position={[0, 0.55, 0]} castShadow>
      <meshStandardMaterial color="#d69e2e" />
    </Cylinder>
    <Sphere args={[0.12, 12, 12]} position={[-0.18, 0.75, 0.4]} castShadow>
      <meshStandardMaterial color="#1a202c" />
    </Sphere>
    <Sphere args={[0.12, 12, 12]} position={[0.18, 0.75, 0.4]} castShadow>
      <meshStandardMaterial color="#1a202c" />
    </Sphere>
    <Cylinder args={[0.07, 0.07, 0.3, 8]} position={[-0.25, 0.15, 0]} castShadow>
      <meshStandardMaterial color="#744210" />
    </Cylinder>
    <Cylinder args={[0.07, 0.07, 0.3, 8]} position={[0.25, 0.15, 0]} castShadow>
      <meshStandardMaterial color="#744210" />
    </Cylinder>
  </group>
);

const MESHES: Record<BodyKind, (p: MeshProps) => JSX.Element> = { walker: Robot, roller: Alien, hopper: Hopper };

// Facing per action (up, down, left, right), for the Robot and Hopper.
const FACING = [Math.PI, 0, -Math.PI / 2, Math.PI / 2];

interface CharacterProps {
  session: GameSession;
  body: BodyKind;
  /** Pillar index broken this step. */
  onPillarDestroyed: (k: number) => void;
  /** An AI episode ended (cleared or cut off) and the board was reset. */
  onEpisodeEnd: (cleared: boolean) => void;
  /** Changes whenever App starts a fresh board. */
  boardId: number;
  isAI?: boolean;
  /** Game steps per normal step while the AI drives (1 = real time). */
  simSpeed?: number;
}

export function Character({ session, body, onPillarDestroyed, onEpisodeEnd, boardId, isAI = false, simSpeed = 1 }: CharacterProps) {
  const groupRef = useRef<THREE.Group>(null);
  const rollRef = useRef<THREE.Group>(null);
  const hopRef = useRef<THREE.Group>(null);
  const alienRef = useRef(newAlienState());
  const rotationRef = useRef(0);
  const accRef = useRef(0);
  const jumpRef = useRef(false);
  // Keyboard: arrows held (most recent last), plus a tap not yet used.
  const heldRef = useRef<number[]>([]);
  const tapRef = useRef<number | null>(null);

  useEffect(() => {
    alienRef.current = newAlienState();
    rollRef.current?.quaternion.identity();
    accRef.current = 0;
  }, [body, boardId]);

  useEffect(() => {
    heldRef.current = [];
    tapRef.current = null;
    if (isAI) return;
    const KEYS: Record<string, number> = { ArrowUp: 0, ArrowDown: 1, ArrowLeft: 2, ArrowRight: 3 };
    const down = (e: KeyboardEvent) => {
      const a = KEYS[e.key];
      if (a === undefined || e.repeat) return;
      if (!heldRef.current.length) accRef.current = TICK; // respond on the next frame
      heldRef.current = [...heldRef.current.filter(x => x !== a), a];
      tapRef.current = a;
    };
    const up = (e: KeyboardEvent) => {
      const a = KEYS[e.key];
      if (a !== undefined) heldRef.current = heldRef.current.filter(x => x !== a);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [isAI]);

  const humanAction = () => {
    const held = heldRef.current[heldRef.current.length - 1];
    const a = held ?? tapRef.current ?? -1;
    tapRef.current = null;
    return a;
  };

  useFrame((_, delta) => {
    if (!groupRef.current) return;
    const dt = Math.min(delta, 0.1);
    accRef.current = Math.min(accRef.current + dt, TICK * MAX_TICKS_PER_FRAME);
    const perTick = isAI ? simSpeed : 1;
    while (accRef.current >= TICK) {
      accRef.current -= TICK;
      for (let k = 0; k < perTick; k++) {
        const r = session.tick(isAI ? null : humanAction());
        for (const h of r.info.hits) onPillarDestroyed(h);
        if (r.action >= 0) rotationRef.current = FACING[r.action];
        const [pi, pj] = session.prev;
        const moved = Math.abs(session.world.s.i - pi) + Math.abs(session.world.s.j - pj);
        jumpRef.current = body === 'hopper' && !r.info.fell && moved >= 1;
        if (r.ended) onEpisodeEnd(r.cleared);
      }
    }

    // Draw between the last two steps. A fall or a new episode jumps straight there.
    const a = accRef.current / TICK;
    const [pi, pj] = session.prev;
    const { i, j } = session.world.s;
    const jumped = Math.abs(i - pi) + Math.abs(j - pj) > 4 || !!session.lastInfo?.fell;
    const fx = jumped ? toWorld(i) : toWorld(pi) + (toWorld(i) - toWorld(pi)) * a;
    const fz = jumped ? toWorld(j) : toWorld(pj) + (toWorld(j) - toWorld(pj)) * a;
    groupRef.current.position.set(fx, 0, fz);

    if (body === 'roller' && rollRef.current) {
      const s = alienRef.current;
      stepAlien(s, fx, fz, dt);
      rollRef.current.quaternion.copy(s.q);
      rollRef.current.position.y = s.y - BODY_R;
      groupRef.current.rotation.y = 0;
    } else {
      // Turn toward the last move, the short way round.
      const g = groupRef.current;
      const diff = Math.atan2(Math.sin(rotationRef.current - g.rotation.y), Math.cos(rotationRef.current - g.rotation.y));
      g.rotation.y += diff * 0.25;
    }
    if (body === 'hopper' && hopRef.current) {
      const winding = session.world.s.recover && !jumpRef.current;
      hopRef.current.position.y = jumpRef.current ? Math.sin(Math.PI * Math.min(1, a)) * 0.7 : 0;
      hopRef.current.scale.set(1, winding ? 0.8 : 1, 1);
    }
  });

  const Mesh = MESHES[body];
  return (
    <group ref={groupRef}>
      <Mesh rollRef={rollRef} hopRef={hopRef} />
    </group>
  );
}
