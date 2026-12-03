import { useMemo, useRef, type ComponentRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import * as THREE from 'three';
import { QAgent } from '../ai/QAgent';
import { ACTIONS, GRID, SPEED, TileMap, Vec3, encodeState, tileAt } from '../ai/env';
import { telemetry } from '../ai/telemetry';
import { SERIES, valueColor } from './viz';

const CELLS: Vec3[] = GRID.flatMap(x => GRID.map(z => [x, 0, z] as Vec3));
// Rotation (about y) that points a cone lying along +z towards each action.
const YAW: Record<string, number> = { down: 0, up: Math.PI, right: Math.PI / 2, left: -Math.PI / 2 };

/**
 * The learned value function and greedy policy painted onto the arena: for every
 * cell, the state the agent would see there (given the pillars still standing),
 * shaded by V(s) = max_a Q(s,a), with a cone for the greedy action.
 */
export function ValueOverlay({ agent, map }: { agent: QAgent; map?: TileMap }) {
  const tiles = useRef<THREE.InstancedMesh>(null);
  const cones = useRef<THREE.InstancedMesh>(null);
  const frame = useRef(0);
  const trail = useRef<[number, number, number][]>([[0, 0.06, 0], [0, 0.06, 0]]);
  const lineRef = useRef<ComponentRef<typeof Line>>(null);
  const tmp = useMemo(() => new THREE.Object3D(), []);
  const color = useMemo(() => new THREE.Color(), []);

  useFrame(() => {
    if (frame.current++ % 6 !== 0 || !tiles.current || !cones.current) return;
    const remaining = telemetry.remaining.length ? telemetry.remaining : [];
    const states = CELLS.map(c => encodeState(agent.stateRep, c, remaining));
    const pit = CELLS.map(c => tileAt(map, c) === 'pit');
    const vals = states.map(s => Math.max(...agent.peekQ(s)));
    const live = vals.filter((_, i) => !pit[i]);
    const lo = Math.min(...live);
    const hi = Math.max(...live);
    CELLS.forEach((c, i) => {
      tmp.position.set(c[0], 0.02, c[2]);
      tmp.rotation.set(-Math.PI / 2, 0, 0);
      tmp.scale.setScalar(pit[i] ? 0 : 1);
      tmp.updateMatrix();
      tiles.current!.setMatrixAt(i, tmp.matrix);
      color.set(valueColor(hi > lo ? (vals[i] - lo) / (hi - lo) : 0.5));
      tiles.current!.setColorAt(i, color);

      const seen = agent.hasState(states[i]);
      const q = agent.peekQ(states[i]);
      const a = ACTIONS[q.indexOf(Math.max(...q))];
      tmp.position.set(c[0], 0.08, c[2]);
      tmp.rotation.set(Math.PI / 2, YAW[a], 0, 'YXZ');
      tmp.scale.setScalar(seen && !pit[i] && states[i] !== 'done' ? 1 : 0);
      tmp.updateMatrix();
      cones.current!.setMatrixAt(i, tmp.matrix);
    });
    tiles.current.instanceMatrix.needsUpdate = true;
    if (tiles.current.instanceColor) tiles.current.instanceColor.needsUpdate = true;
    cones.current.instanceMatrix.needsUpdate = true;

    const pts = telemetry.trail.map(p => [p[0], 0.06, p[2]] as [number, number, number]);
    if (pts.length >= 2 && lineRef.current) {
      lineRef.current.geometry.setPositions(pts.flat());
      trail.current = pts;
    }
  });

  const size = SPEED * 0.92;
  return (
    <group>
      <instancedMesh ref={tiles} args={[undefined, undefined, CELLS.length]} renderOrder={1}>
        <planeGeometry args={[size, size]} />
        <meshBasicMaterial transparent opacity={0.55} depthWrite={false} toneMapped={false} />
      </instancedMesh>
      <instancedMesh ref={cones} args={[undefined, undefined, CELLS.length]}>
        <coneGeometry args={[0.07, 0.22, 8]} />
        <meshBasicMaterial color="#f0efec" toneMapped={false} />
      </instancedMesh>
      <Line ref={lineRef} points={trail.current} color={SERIES[1]} lineWidth={2} />
    </group>
  );
}
