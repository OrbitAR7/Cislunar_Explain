import * as THREE from 'three';
import type { App } from '../app/App';
import { MU, type Frame } from '../physics/cr3bp';
import { OrbitTable } from '../physics/orbitTable';
import { S } from '../scene/Scene';
import refOrbit from '../data/reference_orbit.json';

let nrho: OrbitTable | null = null;

/** HaloKeeping.jl's 9:2 NRHO reference orbit, integrated in the browser from its exported state. */
export function nrhoTable(): OrbitTable {
  nrho ??= new OrbitTable(refOrbit.x0, refOrbit.period, 2400);
  return nrho;
}

export const REPO = {
  om: 'https://github.com/OrbitAR7/orbital-mechanics-jl',
  hk: 'https://github.com/OrbitAR7/HaloKeeping.jl',
  lm: 'https://github.com/OrbitAR7/LiouvilleMixtures.jl',
  gnss: 'https://github.com/OrbitAR7/lunar-gnss-sim',
  odts: 'https://github.com/OrbitAR7/lunar-odts',
};

export const COLORS = {
  orbit: '#7cc4ff',
  craft: '#ffe066',
  lpoint: '#c3cbe6',
  forbidden: '#ff6b85',
  family: '#7c8cff',
  cloud: '#9ad7ff',
  linear: '#ff9f5a',
  matched: '#34d399',
  mixture: '#c79bff',
  impact: '#ff4d5e',
  burn: '#ffe066',
  desat: '#ffb454',
};

/** The Moon's and Earth's scene positions in the current frame (at the app's time). */
export function moonPos(app: App, out = new THREE.Vector3()): THREE.Vector3 {
  return app.scene.place([1 - MU, 0, 0], app.t, out);
}
export function earthPos(app: App, out = new THREE.Vector3()): THREE.Vector3 {
  return app.scene.place([-MU, 0, 0], app.t, out);
}

/** Standard camera placements. */
export const views = {
  system(app: App, frame: Frame = app.frame): void {
    const target = frame === 'rotating' ? new THREE.Vector3(0.45 * S, 0, 0) : frame === 'moon-inertial' ? new THREE.Vector3(0, 0, 0) : new THREE.Vector3(0, 0, 0);
    // far enough that the Earth-Moon line (or the Moon's orbit) fits the view's width
    const cam = app.scene.camera;
    const halfWidth = frame === 'rotating' ? 0.9 * S : 1.25 * S;
    const d = Math.max(1.6 * S, halfWidth / (Math.tan((cam.fov * Math.PI) / 360) * Math.min(1.4, cam.aspect)));
    const dir = frame === 'earth-inertial' ? new THREE.Vector3(0, 0.85, 0.53) : new THREE.Vector3(0.03, 0.55, 0.83);
    app.scene.flyTo(target.clone().addScaledVector(dir.normalize(), d), target);
  },
  moon(app: App, distance = 0.5): void {
    const m = moonPos(app);
    app.scene.flyTo(m.clone().add(new THREE.Vector3(0.6 * distance * S, 0.25 * distance * S, 0.75 * distance * S)), m.clone().add(new THREE.Vector3(0, -0.06 * S, 0)));
  },
  side(app: App, distance = 0.55): void {
    const m = moonPos(app);
    app.scene.flyTo(m.clone().add(new THREE.Vector3(0.02 * S, -0.05 * S, distance * S)), m.clone().add(new THREE.Vector3(0, -0.07 * S, 0)));
  },
  above(app: App, distance = 0.6): void {
    const m = moonPos(app);
    app.scene.flyTo(m.clone().add(new THREE.Vector3(0.001, distance * S, 0.0001)), m);
  },
};

/** Adds a group to the scene's world and returns a remover. */
export function mount(app: App, ...objs: THREE.Object3D[]): () => void {
  for (const o of objs) app.scene.world.add(o);
  return () => {
    for (const o of objs) {
      app.scene.world.remove(o);
      o.traverse((c) => {
        const m = c as THREE.Mesh;
        m.geometry?.dispose?.();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose?.();
      });
    }
  };
}

/** Scene positions of a table of rotating-frame points (fixed frame: rotating). */
export function scenePoints(pts: ArrayLike<number>, n: number): Float32Array {
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    out[3 * i] = pts[3 * i]! * S;
    out[3 * i + 1] = pts[3 * i + 2]! * S;
    out[3 * i + 2] = -pts[3 * i + 1]! * S;
  }
  return out;
}

/** Linear blend of two colours into an rgb array, t in [0, 1]. */
export function rgb(hex: string): [number, number, number] {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
}
