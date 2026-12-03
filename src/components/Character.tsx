import { useRef, useEffect } from 'react';
import type React from 'react';
import { useFrame } from '@react-three/fiber';
import { Box, Sphere } from '@react-three/drei';
import * as THREE from 'three';
import { QAgent } from '../ai/QAgent';
import { PILLARS, TileMap, Vec3, Action, physicsStep, actionToVelocity, encodeState, rewardParts, randomStart, tileAt } from '../ai/env';
import { LevelId } from '../ai/levels';
import { plannerFor, scriptedAction } from '../ai/baselines';

/** Who drives when the AI is on: the learning agent, or one of the two hand-made players. */
export type Driver = 'rl' | 'script' | 'planner';
import { telemetry, recordTick } from '../ai/telemetry';
import { BODY_R, newAlienState, stepAlien } from './alienMotion';

/**
 * Game steps per second. Each step moves 0.5 units (the AI's grid), and frames in
 * between are animated smoothly. At 60 steps a second the characters crossed the
 * arena in a quarter of a second, far too fast to see the Alien roll.
 */
const STEPS_PER_SECOND = 12;
const TICK = 1 / STEPS_PER_SECOND;
const MAX_TICKS_PER_FRAME = 3;
/** Live AI episodes that haven't cleared the board by now (25 s at 1x) are cut off and restarted. */
export const LIVE_MAX_STEPS = 300;

const characters = [
  {
    name: 'Robot',
    Component: ({ position, rotation }: { position: [number, number, number], rotation: number, rollRef?: React.Ref<THREE.Group> }) => (
      <group position={position} rotation={[0, rotation, 0]}>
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
    ),
    radius: 0.75,
    speed: 0.5
  },
  {
    name: 'Rolling Alien',
    // Pivot at the sphere's centre (0.6 up): rolling about the floor point swung it through the platform.
    // The eye is a lump that sticks out past the body; alienMotion.ts makes it lift and lurch the Alien.
    Component: ({ position, rollRef }: { position: [number, number, number], rotation: number, rollRef?: React.Ref<THREE.Group> }) => (
      <group position={[position[0], position[1] + 0.6, position[2]]}>
        <group ref={rollRef}>
          <Sphere args={[0.6, 32, 32]} castShadow>
            <meshStandardMaterial color="#68d391" />
          </Sphere>
          <Sphere args={[0.2, 16, 16]} position={[0.4, 0.4, 0]} castShadow>
            <meshStandardMaterial color="#000000" />
          </Sphere>
        </group>
      </group>
    ),
    radius: 0.6,
    speed: 0.5
  }
];

interface CharacterProps {
  index: number;
  position: Vec3;
  onPillarDestroyed: (position: Vec3) => void;
  /** AI finished an episode (cleared or cut off); the board has been reset. */
  onEpisodeEnd: (cleared: boolean) => void;
  /** Changes whenever App starts a fresh board. */
  boardId: number;
  agent: QAgent;
  isAI?: boolean;
  /** Game steps per normal step while the AI drives (1 = real time). */
  simSpeed?: number;
  levelId: LevelId;
  map?: TileMap;
  driver?: Driver;
}

export function Character({ index, position: initialPosition, onPillarDestroyed, onEpisodeEnd, boardId, agent, isAI = false, simSpeed = 1, levelId, map, driver = 'rl' }: CharacterProps) {
  const groupRef = useRef<THREE.Group | THREE.Mesh>();
  const positionRef = useRef<Vec3>([...initialPosition]);
  const velocityRef = useRef<Vec3>([0, 0, 0]);
  const rotationRef = useRef(0);
  const accRef = useRef(0);
  const rollRef = useRef<THREE.Group>(null);
  const alienRef = useRef(newAlienState());
  // Position before the latest step: frames are drawn between the two.
  const prevPosRef = useRef<Vec3>([...initialPosition]);
  // A key tapped between two steps still moves one step.
  const stepsRef = useRef(0);
  const keyDownAt = useRef({ x: -1, z: -1 });
  const releasePending = useRef({ x: false, z: false });
  const SelectedCharacter = characters[index].Component;
  const characterRadius = characters[index].radius;
  const characterSpeed = characters[index].speed;
  // Pillars still standing. This ref is the source of truth; App only mirrors it for display.
  const remainingRef = useRef<number[]>(PILLARS.map((_, i) => i));

  // Fresh board: all pillars back, new episode bookkeeping.
  useEffect(() => {
    telemetry.action = null;
    telemetry.parts = null;
    remainingRef.current = PILLARS.map((_, i) => i);
    velocityRef.current = [0, 0, 0];
    telemetry.trail = [];
    telemetry.episodeSteps = 0;
    agent.beginEpisode();
    // A new level may have a pit where the character is standing.
    if (tileAt(map, positionRef.current) === 'pit' && map) {
      positionRef.current = [...map.spawn] as Vec3;
      prevPosRef.current = positionRef.current;
    }
  }, [boardId, agent, map]);

  useEffect(() => {
    if (groupRef.current) {
      groupRef.current.rotation.x = 0;
      groupRef.current.rotation.y = 0;
      groupRef.current.rotation.z = 0;
    }
    rollRef.current?.quaternion.identity();
    rollRef.current?.position.set(0, 0, 0);
    alienRef.current = newAlienState();
  }, [index]);

  useEffect(() => {
    // Stop any leftover motion when switching between AI and keyboard control.
    velocityRef.current = [0, 0, 0];
    if (isAI) return;

    const press = (axis: 'x' | 'z') => {
      const i = axis === 'x' ? 0 : 2;
      // Starting from rest: take the first step on the next frame instead of waiting a full step.
      if (velocityRef.current[i] === 0) accRef.current = TICK;
      keyDownAt.current[axis] = stepsRef.current;
      releasePending.current[axis] = false;
    };
    const release = (axis: 'x' | 'z') => {
      if (keyDownAt.current[axis] === stepsRef.current) releasePending.current[axis] = true;
      else velocityRef.current[axis === 'x' ? 0 : 2] = 0;
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.repeat) return;
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') press('z');
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') press('x');
      switch (event.key) {
        case 'ArrowUp':
          velocityRef.current[2] = -characterSpeed;
          if (index === 0) rotationRef.current = Math.PI;
          break;
        case 'ArrowDown':
          velocityRef.current[2] = characterSpeed;
          if (index === 0) rotationRef.current = 0;
          break;
        case 'ArrowLeft':
          velocityRef.current[0] = -characterSpeed;
          if (index === 0) rotationRef.current = -Math.PI / 2;
          break;
        case 'ArrowRight':
          velocityRef.current[0] = characterSpeed;
          if (index === 0) rotationRef.current = Math.PI / 2;
          break;
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') release('z');
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') release('x');
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [index, characterSpeed, isAI]);

  /** One fixed physics tick. The AI observes, acts and learns from the real transition. */
  const tick = () => {
    const pos = positionRef.current;
    const remaining = remainingRef.current;
    const aiActive = isAI && remaining.length > 0;

    const learning = aiActive && driver === 'rl';
    const state = learning ? encodeState(agent.stateRep, pos, remaining) : '';
    let action: Action | null = null;
    if (learning) action = agent.chooseAction(state);
    else if (aiActive && driver === 'script') action = scriptedAction(pos, remaining);
    else if (aiActive && driver === 'planner') action = plannerFor(characterRadius, levelId, map).action(pos, remaining);
    if (action) {
      velocityRef.current = actionToVelocity(action, characterSpeed);
      if (index === 0) {
        rotationRef.current = { up: Math.PI, down: 0, left: -Math.PI / 2, right: Math.PI / 2 }[action];
      }
    }

    const { next, hits, fell } = physicsStep(pos, velocityRef.current, remaining, characterRadius, map);
    const nextRemaining = remaining.filter(i => !hits.includes(i));
    for (const i of hits) onPillarDestroyed(PILLARS[i]);

    remainingRef.current = nextRemaining;
    positionRef.current = next;
    if (fell) prevPosRef.current = next; // dropped back at the spawn: jump there, don't slide
    if (velocityRef.current[0] !== 0 || velocityRef.current[2] !== 0) stepsRef.current++;
    if (releasePending.current.x) { velocityRef.current[0] = 0; releasePending.current.x = false; }
    if (releasePending.current.z) { velocityRef.current[2] = 0; releasePending.current.z = false; }

    if (action) {
      const terminal = nextRemaining.length === 0;
      if (learning) {
        const parts = rewardParts(pos, remaining, next, nextRemaining, hits.length);
        agent.learn(state, action, parts.total, encodeState(agent.stateRep, next, nextRemaining), terminal);
        if (hits.length) agent.recordPillarDestroyed(hits.length);
        telemetry.parts = parts;
      }
      telemetry.action = action;
      telemetry.episodeSteps++;

      const truncated = !terminal && telemetry.episodeSteps >= LIVE_MAX_STEPS;
      if (terminal || truncated) {
        if (learning) agent.completeEpisode(terminal, 'live');
        // Loop: new episode from a random free cell so the agent keeps learning on screen.
        remainingRef.current = PILLARS.map((_, i) => i);
        positionRef.current = randomStart(Math.random, characterRadius, map);
        prevPosRef.current = positionRef.current; // jump there, don't slide
        velocityRef.current = [0, 0, 0];
        telemetry.trail = [];
        telemetry.episodeSteps = 0;
        onEpisodeEnd(terminal);
      }
    }

    telemetry.remaining = remainingRef.current;
    telemetry.radius = characterRadius;
    recordTick(positionRef.current);
  };

  useFrame((_, delta) => {
    if (!groupRef.current) return;
    const dt = Math.min(delta, 0.1);
    // Fixed steps: same game speed (and fair best times) on 60, 120 and 144 Hz screens.
    accRef.current = Math.min(accRef.current + dt, TICK * MAX_TICKS_PER_FRAME);
    const perTick = isAI ? simSpeed : 1;
    while (accRef.current >= TICK) {
      accRef.current -= TICK;
      for (let k = 0; k < perTick; k++) {
        prevPosRef.current = positionRef.current;
        tick();
      }
    }

    // Draw between the last two steps so motion is smooth at any frame rate.
    const a = accRef.current / TICK;
    const from = prevPosRef.current;
    const to = positionRef.current;
    const x = from[0] + (to[0] - from[0]) * a;
    const z = from[2] + (to[2] - from[2]) * a;
    groupRef.current.position.set(x, 0, z);

    if (index === 1 && rollRef.current) {
      const alien = alienRef.current;
      stepAlien(alien, x, z, dt);
      rollRef.current.quaternion.copy(alien.q);
      rollRef.current.position.y = alien.y - BODY_R;
    }

    if (index === 0) {
      const currentRotation = groupRef.current.rotation.y;
      const targetRotation = rotationRef.current;
      const rotationDiff = targetRotation - currentRotation;

      if (Math.abs(rotationDiff) > 0.01) {
        groupRef.current.rotation.y += rotationDiff * 0.1;
      }
    }
  });

  return (
    <group ref={groupRef as any}>
      <SelectedCharacter position={[0, 0, 0]} rotation={rotationRef.current} rollRef={rollRef} />
    </group>
  );
}

export const characterList = characters;

