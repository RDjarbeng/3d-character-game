import { useMemo, useRef, type ComponentRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import * as THREE from 'three';
import { CELL, N, toWorld } from '../ai/world';
import { GameSession } from '../game/session';
import { SERIES, valueColor } from './viz';

const CELLS: [number, number][] = [];
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) CELLS.push([i, j]);
// Rotation (about y) that points a cone lying along +z toward each action (up, down, left, right).
const YAW = [Math.PI, 0, -Math.PI / 2, Math.PI / 2];

/**
 * What the network has learned, painted on the floor: each free cell is shaded
 * by V = max Q of the view from that cell, with a cone for the move it would
 * make. It is recomputed as the network learns, so you can watch it form.
 */
export function ValueOverlay({ session }: { session: GameSession }) {
  const tiles = useRef<THREE.InstancedMesh>(null);
  const cones = useRef<THREE.InstancedMesh>(null);
  const frame = useRef(0);
  const trail = useRef<[number, number, number][]>([[0, 0.06, 0], [0, 0.06, 0]]);
  const lineRef = useRef<ComponentRef<typeof Line>>(null);
  const tmp = useMemo(() => new THREE.Object3D(), []);
  const color = useMemo(() => new THREE.Color(), []);

  useFrame(() => {
    if (frame.current++ % 10 !== 0 || !tiles.current || !cones.current) return;
    const w = session.world;
    const free = CELLS.map(([i, j]) => {
      const t = w.tile(i, j);
      return t !== 'pit' && t !== 'wall';
    });
    const qs = CELLS.map(([i, j], k) => (free[k] ? session.qAt(i, j) : null));
    const vals = qs.map(q => (q ? Math.max(...q) : NaN));
    const live = vals.filter(Number.isFinite);
    const lo = Math.min(...live);
    const hi = Math.max(...live);
    CELLS.forEach(([i, j], k) => {
      tmp.position.set(toWorld(i), 0.02, toWorld(j));
      tmp.rotation.set(-Math.PI / 2, 0, 0);
      tmp.scale.setScalar(free[k] ? 1 : 0);
      tmp.updateMatrix();
      tiles.current!.setMatrixAt(k, tmp.matrix);
      color.set(valueColor(hi > lo ? (vals[k] - lo) / (hi - lo) : 0.5));
      tiles.current!.setColorAt(k, color);

      const q = qs[k];
      const a = q ? q.indexOf(Math.max(...q)) : 0;
      tmp.position.set(toWorld(i), 0.08, toWorld(j));
      tmp.rotation.set(Math.PI / 2, YAW[a], 0, 'YXZ');
      tmp.scale.setScalar(q ? 1 : 0);
      tmp.updateMatrix();
      cones.current!.setMatrixAt(k, tmp.matrix);
    });
    tiles.current.instanceMatrix.needsUpdate = true;
    if (tiles.current.instanceColor) tiles.current.instanceColor.needsUpdate = true;
    cones.current.instanceMatrix.needsUpdate = true;

    const pts = session.trail.map(([i, j]) => [toWorld(i), 0.06, toWorld(j)] as [number, number, number]);
    if (pts.length >= 2 && lineRef.current) {
      lineRef.current.geometry.setPositions(pts.flat());
      trail.current = pts;
    }
  });

  const size = CELL * 0.92;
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
