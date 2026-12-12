import { useRef, useState, useEffect, useMemo } from 'react';
import { Box } from '@react-three/drei';
import { Environment as DreiEnvironment } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { CELL, LevelDef, N, Tile, toWorld } from '../ai/world';

interface ExplosionParticle {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  scale: number;
  mesh: THREE.Mesh;
}

// Shared by every particle: creating a geometry and material per particle leaked GPU memory.
const PARTICLE_GEOMETRY = new THREE.BoxGeometry(0.1, 0.1, 0.1);
const PARTICLE_MATERIAL = new THREE.MeshStandardMaterial({ color: '#ef4444' });
const MAX_EXPLOSIONS = 6;

function Explosion({ position, onComplete }: { position: [number, number, number], onComplete: () => void }) {
  const particles = useRef<ExplosionParticle[]>([]);
  const groupRef = useRef<THREE.Group>(null);
  const [completed, setCompleted] = useState(false);

  useFrame((_, delta) => {
    if (completed) return;

    if (particles.current.length === 0 && groupRef.current) {
      // Initialize explosion
      for (let i = 0; i < 20; i++) {
        const mesh = new THREE.Mesh(PARTICLE_GEOMETRY, PARTICLE_MATERIAL);
        
        const angle = Math.random() * Math.PI * 2;
        const force = 0.1 + Math.random() * 0.2;
        const particle: ExplosionParticle = {
          position: new THREE.Vector3(...position),
          velocity: new THREE.Vector3(
            Math.cos(angle) * force,
            0.2 + Math.random() * 0.3,
            Math.sin(angle) * force
          ),
          scale: 1.0,
          mesh
        };
        
        groupRef.current.add(mesh);
        particles.current.push(particle);
      }
    }

    // Update particles
    let allComplete = true;
    particles.current.forEach((particle) => {
      particle.velocity.y -= delta * 2; // gravity
      particle.position.add(particle.velocity);
      particle.scale -= delta;
      
      if (particle.scale > 0) {
        allComplete = false;
        particle.mesh.position.copy(particle.position);
        particle.mesh.scale.setScalar(particle.scale);
      } else {
        particle.mesh.visible = false;
      }
    });

    if (allComplete) {
      setCompleted(true);
      onComplete();
    }
  });

  return <group ref={groupRef} />;
}

interface EnvironmentProps {
  level: LevelDef;
  /** Indices of pillars broken so far, in order. */
  destroyed: number[];
  /** Off when the AI runs faster than real time: hundreds of explosions a second would bury the scene. */
  triggerExplosion?: boolean;
}

const TILE_LOOK: Record<Exclude<Tile, 'floor' | 'wall'>, { color: string; y: number; opacity?: number }> = {
  mud: { color: '#5b4128', y: 0.004 },
  pit: { color: '#05060a', y: 0.006 },
  ice: { color: '#a5d8ff', y: 0.005, opacity: 0.75 },
};

/** Mud, pits and ice as flat squares on the platform; walls as low blocks. */
function LevelFloor({ level }: { level: LevelDef }) {
  const cells = useMemo(
    () =>
      level.tiles.flatMap((tile, k) => (tile === 'floor' ? [] : [{ k, x: toWorld(k % N), z: toWorld(Math.floor(k / N)), tile }])),
    [level]
  );
  return (
    <group>
      {cells.map(c =>
        c.tile === 'wall' ? (
          <Box key={c.k} args={[CELL, 0.6, CELL]} position={[c.x, 0.3, c.z]} castShadow receiveShadow>
            <meshStandardMaterial color="#718096" />
          </Box>
        ) : (
          <mesh key={c.k} position={[c.x, TILE_LOOK[c.tile].y, c.z]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <planeGeometry args={[CELL, CELL]} />
            <meshStandardMaterial
              color={TILE_LOOK[c.tile].color}
              roughness={c.tile === 'ice' ? 0.1 : 1}
              transparent={!!TILE_LOOK[c.tile].opacity}
              opacity={TILE_LOOK[c.tile].opacity ?? 1}
            />
          </mesh>
        )
      )}
    </group>
  );
}

export function Environment({ level, destroyed, triggerExplosion = true }: EnvironmentProps) {
  const [explosions, setExplosions] = useState<{ id: number; position: [number, number, number] }[]>([]);
  const nextExplosionId = useRef(0);
  const pillarPos = (k: number): [number, number, number] => [toWorld(level.pillars[k][0]), 0.75, toWorld(level.pillars[k][1])];

  // A new broken pillar: explode where it stood.
  useEffect(() => {
    const last = destroyed[destroyed.length - 1];
    if (last !== undefined && triggerExplosion) {
      setExplosions(prev => [...prev.slice(-(MAX_EXPLOSIONS - 1)), { id: nextExplosionId.current++, position: pillarPos(last) }]);
    }
    // pillarPos depends only on level, which resets `destroyed` when it changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [destroyed, triggerExplosion]);

  const removeExplosion = (id: number) => {
    setExplosions(prev => prev.filter(exp => exp.id !== id));
  };

  return (
    <>
      <DreiEnvironment preset="sunset" />
      <ambientLight intensity={0.5} />
      <directionalLight position={[10, 10, 5]} intensity={1} castShadow shadow-mapSize={[2048, 2048]} />

      {/* Platform */}
      <Box args={[10, 0.5, 10]} position={[0, -0.25, 0]} receiveShadow>
        <meshStandardMaterial color="#2d3748" />
      </Box>

      <LevelFloor level={level} />

      {/* Pillars */}
      {level.pillars.map((_, k) =>
        destroyed.includes(k) ? null : (
          <Box key={k} args={[0.4, 1.5, 0.4]} position={pillarPos(k)} castShadow receiveShadow>
            <meshStandardMaterial color="#4a5568" />
          </Box>
        )
      )}

      {/* Explosions */}
      {explosions.map(({ id, position }) => (
        <Explosion key={id} position={position} onComplete={() => removeExplosion(id)} />
      ))}

      {/* Spawn marker */}
      <Box args={[0.5, 0.1, 0.5]} position={[toWorld(level.spawn[0]), 0.01, toWorld(level.spawn[1])]} receiveShadow>
        <meshStandardMaterial color="#e53e3e" />
      </Box>
    </>
  );
}
