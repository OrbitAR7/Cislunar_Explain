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
  orbit: '#8fb4cf',
  craft: '#e6a15c',
  lpoint: '#c9c7c0',
  forbidden: '#c8705c',
  family: '#8492b8',
  cloud: '#a3c0cf',
  linear: '#d0a06a',
  matched: '#8bb596',
  mixture: '#ad9cc2',
  impact: '#cf5f50',
  burn: '#e6a15c',
  desat: '#c9b27c',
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
    const cam = app.scene.camera;
    const tall = cam.aspect < 1;
    // wide screens centre on the Earth-Moon line; narrow ones centre between L3 and L2 so all five points fit
    const target = frame === 'rotating' ? new THREE.Vector3((tall ? 0.08 : 0.45) * S, 0, 0) : new THREE.Vector3(0, 0, 0);
    // far enough that the Earth-Moon line (or the Moon's orbit) fits the view's width
    const halfWidth = frame === 'rotating' ? (tall ? 1.3 : 0.9) * S : 1.25 * S;
    // on narrow screens, back off a little further so the labels stay in view
    const narrow = tall ? 1.1 : 1;
    const d = narrow * Math.max(1.6 * S, halfWidth / (Math.tan((cam.fov * Math.PI) / 360) * Math.min(1.4, cam.aspect)));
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
  /**
   * The textured Moon close up, with the Earth behind it: the camera sits on the far side
   * of the Moon from the Earth, `distance` scene units from its centre.
   */
  moonClose(app: App, distance = 4.2, lift = 0.45): void {
    const m = moonPos(app);
    // looking back towards the Earth, which shows just above the Moon; the NRHO's
    // perilune pass over the north pole is face-on from here
    const dir = new THREE.Vector3(3, 0.6, 0.3).normalize();
    app.scene.flyTo(m.clone().addScaledVector(dir, distance), m.clone().add(new THREE.Vector3(-0.6, lift, 0)));
  },
  /** The whole 9:2 NRHO, fitted to the view (rotating frame). */
  /** Fits the whole NRHO; with `clearLeft`, narrow screens push it right of the top-left overlays. */
  orbit(app: App, margin = 1.15, clearLeft = false): void {
    const tab = nrhoTable();
    const box = new THREE.Box3();
    const p = new THREE.Vector3();
    const pts = tab.positions();
    for (let i = 0; i <= tab.n; i++) box.expandByPoint(p.set(pts[3 * i]! * S, pts[3 * i + 2]! * S, -pts[3 * i + 1]! * S));
    box.expandByPoint(moonPos(app));
    const c = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const cam = app.scene.camera;
    const tan = Math.tan((cam.fov * Math.PI) / 360);
    const r = 0.5 * Math.max(size.y, size.x / Math.max(0.5, cam.aspect), size.z / Math.max(0.5, cam.aspect));
    const d = (margin * r) / tan + 0.5 * size.z;
    const dir = new THREE.Vector3(0.55, 0.12, 0.83).normalize();
    if (clearLeft && cam.aspect < 1) {
      const right = new THREE.Vector3(0, 1, 0).cross(dir).normalize();
      c.addScaledVector(right, -0.3 * d * tan * cam.aspect);
    }
    app.scene.flyTo(c.clone().addScaledVector(dir, d), c);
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
