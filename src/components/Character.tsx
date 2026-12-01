import { useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import { Box, Sphere } from '@react-three/drei';
import * as THREE from 'three';
import { QAgent } from '../ai/QAgent';
import { PillarEnv, PILLARS, Vec3, physicsStep, actionToVelocity, stateKey, rewardParts, randomStart } from '../ai/env';
import { telemetry, recordTick } from '../ai/telemetry';

const TICK = 1 / 60; // physics runs at a fixed 60 Hz whatever the screen refresh rate
const MAX_TICKS_PER_FRAME = 5;
/** Live AI episodes that haven't cleared the board by now are cut off and restarted. */
export const LIVE_MAX_STEPS = 1500;
/** Offline episodes each character's agent gets before it first appears. */
export const PRETRAIN_EPISODES = 400;

const characters = [
  {
    name: 'Robot',
    Component: ({ position, rotation }: { position: [number, number, number], rotation: number }) => (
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
    Component: ({ position }: { position: [number, number, number], rotation: number }) => (
      <Sphere args={[0.6, 32, 32]} position={[position[0], position[1] + 0.6, position[2]]} castShadow>
        <meshStandardMaterial color="#68d391" />
        <Sphere args={[0.2, 16, 16]} position={[0.4, 0.4, 0]} castShadow>
          <meshStandardMaterial color="#000000" />
        </Sphere>
      </Sphere>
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
  /** Physics ticks per 60 Hz tick while the AI drives (1 = real time). */
  simSpeed?: number;
}

export function Character({ index, position: initialPosition, onPillarDestroyed, onEpisodeEnd, boardId, agent, isAI = false, simSpeed = 1 }: CharacterProps) {
  const groupRef = useRef<THREE.Group | THREE.Mesh>();
  const positionRef = useRef<Vec3>([...initialPosition]);
  const velocityRef = useRef<Vec3>([0, 0, 0]);
  const rotationRef = useRef(0);
  const accRef = useRef(0);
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
  }, [boardId, agent]);

  useEffect(() => {
    if (groupRef.current) {
      groupRef.current.rotation.x = 0;
      groupRef.current.rotation.y = 0;
      groupRef.current.rotation.z = 0;
    }
  }, [index]);

  useEffect(() => {
    // Stop any leftover motion when switching between AI and keyboard control.
    velocityRef.current = [0, 0, 0];
    if (isAI) return;

    const handleKeyDown = (event: KeyboardEvent) => {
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
      switch (event.key) {
        case 'ArrowUp':
        case 'ArrowDown':
          velocityRef.current[2] = 0;
          break;
        case 'ArrowLeft':
        case 'ArrowRight':
          velocityRef.current[0] = 0;
          break;
      }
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

    const state = aiActive ? stateKey(pos, remaining) : '';
    const action = aiActive ? agent.chooseAction(state) : null;
    if (action) {
      velocityRef.current = actionToVelocity(action, characterSpeed);
      if (index === 0) {
        rotationRef.current = { up: Math.PI, down: 0, left: -Math.PI / 2, right: Math.PI / 2 }[action];
      }
    }

    const { next, hits } = physicsStep(pos, velocityRef.current, remaining, characterRadius);
    const nextRemaining = remaining.filter(i => !hits.includes(i));
    for (const i of hits) onPillarDestroyed(PILLARS[i]);

    remainingRef.current = nextRemaining;
    positionRef.current = next;

    if (action) {
      const parts = rewardParts(pos, remaining, next, nextRemaining, hits.length);
      const terminal = nextRemaining.length === 0;
      agent.learn(state, action, parts.total, stateKey(next, nextRemaining), terminal);
      if (hits.length) agent.recordPillarDestroyed(hits.length);
      telemetry.action = action;
      telemetry.parts = parts;
      telemetry.episodeSteps++;

      const truncated = !terminal && telemetry.episodeSteps >= LIVE_MAX_STEPS;
      if (terminal || truncated) {
        agent.completeEpisode(terminal, 'live');
        // Loop: new episode from a random free cell so the agent keeps learning on screen.
        remainingRef.current = PILLARS.map((_, i) => i);
        positionRef.current = randomStart(Math.random, characterRadius);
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
    // Fixed timestep: same game speed (and fair best times) on 60, 120 and 144 Hz screens.
    accRef.current = Math.min(accRef.current + delta, TICK * MAX_TICKS_PER_FRAME);
    const perTick = isAI ? simSpeed : 1;
    while (accRef.current >= TICK) {
      accRef.current -= TICK;
      for (let k = 0; k < perTick; k++) tick();
    }

    groupRef.current.position.set(...positionRef.current);

    if (index === 1) {
      const rollSpeed = 2;
      if (velocityRef.current[2] !== 0) {
        groupRef.current.rotation.x -= velocityRef.current[2] * rollSpeed;
      }
      if (velocityRef.current[0] !== 0) {
        groupRef.current.rotation.z -= velocityRef.current[0] * rollSpeed;
      }
    } else {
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
      <SelectedCharacter position={[0, 0, 0]} rotation={rotationRef.current} />
    </group>
  );
}

export const characterList = characters;

/** Environment matching a character's body: training uses the same hitbox it plays with. */
export function characterEnv(index: number) {
  return new PillarEnv({ radius: characters[index].radius, speed: characters[index].speed, randomStart: true });
}
