import { useRef, useState, useEffect, useMemo } from 'react';
import { Box } from '@react-three/drei';
import { Environment as DreiEnvironment } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { SPEED, TileMap } from '../ai/env';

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
  destroyedPillars: [number, number, number][];
  onPillarDestroyed: (position: [number, number, number]) => void;
  /** Off when the AI runs faster than real time: hundreds of explosions a second would bury the scene. */
  triggerExplosion?: boolean;
  /** Level floor: mud and pits. */
  map?: TileMap;
}

const TILE_LOOK = {
  mud: { color: '#5b4128', y: 0.004 },
  pit: { color: '#05060a', y: 0.006 },
} as const;

/** Mud and pit cells drawn as flat squares on the platform. */
function LevelFloor({ map }: { map: TileMap }) {
  const cells = useMemo(
    () =>
      [...map.tiles.entries()].flatMap(([key, tile]) => {
        if (tile === 'floor') return [];
        const [x, z] = key.split(',').map(Number);
        return [{ key, x, z, tile }];
      }),
    [map]
  );
  return (
    <group>
      {cells.map(c => (
        <mesh key={c.key} position={[c.x, TILE_LOOK[c.tile].y, c.z]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <planeGeometry args={[SPEED, SPEED]} />
          <meshStandardMaterial color={TILE_LOOK[c.tile].color} roughness={1} />
        </mesh>
      ))}
    </group>
  );
}

export function Environment({ destroyedPillars, triggerExplosion = true, map }: EnvironmentProps) {
  const [explosions, setExplosions] = useState<{ id: number; position: [number, number, number] }[]>([]);
  const nextExplosionId = useRef(0);

  // Watch for new destroyed pillars and create explosions
  useEffect(() => {
    const lastDestroyedPillar = destroyedPillars[destroyedPillars.length - 1];
    if (lastDestroyedPillar && triggerExplosion) {
      setExplosions(prev => [...prev.slice(-(MAX_EXPLOSIONS - 1)), {
        id: nextExplosionId.current++,
        position: lastDestroyedPillar
      }]);
    }
  }, [destroyedPillars, triggerExplosion]);

  const removeExplosion = (id: number) => {
    setExplosions(prev => prev.filter(exp => exp.id !== id));
  };

  return (
    <>
      <DreiEnvironment preset="sunset" />
      <ambientLight intensity={0.5} />
      <directionalLight
        position={[10, 10, 5]}
        intensity={1}
        castShadow
        shadow-mapSize={[2048, 2048]}
      />
      
      {/* Platform */}
      <Box 
        args={[10, 0.5, 10]} 
        position={[0, -0.25, 0]} 
        receiveShadow
      >
        <meshStandardMaterial color="#2d3748" />
      </Box>

      {map && <LevelFloor map={map} />}

      {/* Pillars */}
      {[...Array(8)].map((_, i) => {
        const angle = (i / 8) * Math.PI * 2;
        const radius = 4;
        const position: [number, number, number] = [
          Math.cos(angle) * radius,
          0.75,
          Math.sin(angle) * radius
        ];

        // Check if this pillar is destroyed
        if (destroyedPillars.some(p => 
          Math.abs(p[0] - position[0]) < 0.1 && 
          Math.abs(p[2] - position[2]) < 0.1
        )) {
          return null;
        }

        return (
          <Box
            key={i}
            args={[0.4, 1.5, 0.4]}
            position={position}
            castShadow
            receiveShadow
          >
            <meshStandardMaterial color="#4a5568" />
          </Box>
        );
      })}

      {/* Explosions */}
      {explosions.map(({ id, position }) => (
        <Explosion
          key={id}
          position={position}
          onComplete={() => removeExplosion(id)}
        />
      ))}

      {/* Center marker */}
      <Box
        args={[0.5, 0.1, 0.5]}
        position={[0, 0.01, 0]}
        receiveShadow
      >
        <meshStandardMaterial color="#e53e3e" />
      </Box>
    </>
  );
}