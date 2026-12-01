import { useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import { Box, Sphere } from '@react-three/drei';
import * as THREE from 'three';
import { QAgent } from '../ai/QAgent';
import { PILLARS, Vec3, physicsStep, actionToVelocity, stateKey, transitionReward, pillarIndex } from '../ai/env';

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
    speed: 0.2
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
    speed: 0.25
  }
];

interface CharacterProps {
  index: number;
  position: Vec3;
  onPillarDestroyed: (position: Vec3) => void;
  destroyedPillars: Vec3[];
  agent: QAgent;
  isAI?: boolean;
}

export function Character({ index, position: initialPosition, onPillarDestroyed, destroyedPillars, agent, isAI = false }: CharacterProps) {
  const groupRef = useRef<THREE.Group | THREE.Mesh>();
  const positionRef = useRef<Vec3>([...initialPosition]);
  const velocityRef = useRef<Vec3>([0, 0, 0]);
  const rotationRef = useRef(0);
  const SelectedCharacter = characters[index].Component;
  const characterRadius = characters[index].radius;
  const characterSpeed = characters[index].speed;
  // Pillars still standing, tracked here so a hit counts on the same frame
  // (App's state only catches up on the next render).
  const remainingRef = useRef<number[]>(PILLARS.map((_, i) => i));
  const episodeStartRef = useRef(Date.now());

  useEffect(() => {
    const destroyed = new Set(destroyedPillars.map(pillarIndex));
    remainingRef.current = remainingRef.current.filter(i => !destroyed.has(i));
  }, [destroyedPillars]);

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
    if (isAI) {
      episodeStartRef.current = Date.now();
      return;
    }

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

  useFrame(() => {
    if (!groupRef.current) return;
    const pos = positionRef.current;
    const remaining = remainingRef.current;
    const aiActive = isAI && remaining.length > 0;

    // AI: observe state, act. Learning happens after the move, on the real transition.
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

    if (action) {
      const reward = transitionReward(pos, remaining, next, nextRemaining, hits.length);
      const terminal = nextRemaining.length === 0;
      agent.learn(state, action, reward, stateKey(next, nextRemaining), terminal);
      if (hits.length) agent.recordPillarDestroyed(hits.length);
      if (terminal) {
        agent.completeEpisode(Date.now() - episodeStartRef.current);
        velocityRef.current = [0, 0, 0];
      }
    }

    remainingRef.current = nextRemaining;
    positionRef.current = next;
    groupRef.current.position.set(...next);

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
