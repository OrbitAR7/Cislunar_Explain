import * as THREE from 'three';
import { nrhoTable } from '../chapters/common';
import family from '../data/halo_family.json';
import { OrbitTable } from '../physics/orbitTable';
import { loopFacts, type LoopFacts } from '../physics/tour';
import { at } from './step';

/** The 54 computed halo orbits, from the loops around L2 to the one that skims the Moon. */
export const LOOPS = family.members;
/** the wide loop of step 5, where step 6 starts */
export const WIDE = 14;
/** the one of step 7 */
export const FLOWN = LOOPS.findIndex((m) => m.is_9_2);
export const POINTS = 360;

export interface Loop {
  table: OrbitTable;
  /** scene positions, dense near the Moon, the same phase at the same index in every loop */
  points: THREE.Vector3[];
  facts: LoopFacts;
}

const made: Loop[] = [];

/** Loop i, integrated the first time it is asked for. */
export function loop(i: number): Loop {
  return (made[i] ??= make(i));
}

function make(i: number): Loop {
  const m = LOOPS[i]!;
  const table = m.is_9_2 ? nrhoTable() : new OrbitTable([m.x0, 0, m.z0, 0, m.vy0, 0], m.period, 720);
  const points = Array.from({ length: POINTS + 1 }, (_, k) => at(table.states, new THREE.Vector3(), 6 * Math.round((k / POINTS) * table.n)));
  return { table, points, facts: loopFacts(table, 1500) };
}

/** Points as a flat array for a line. */
export const flat = (points: readonly THREE.Vector3[]): Float32Array => {
  const out = new Float32Array(3 * points.length);
  points.forEach((p, i) => p.toArray(out, 3 * i));
  return out;
};
