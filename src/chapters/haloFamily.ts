import * as THREE from 'three';
import type { App } from '../app/App';
import type { Chapter, ReadoutRow } from '../app/types';
import { L_STAR_KM, moonDistance, toDays } from '../physics/cr3bp';
import { OrbitTable } from '../physics/orbitTable';
import { FatLine } from '../scene/lines';
import { keepScreenSize, station } from '../scene/markers';
import { S, prefersReducedMotion } from '../scene/Scene';
import { km, num } from '../ui/format';
import { checkbox, slider, snaps, type Binding } from '../ui/widgets';
import { COLORS, mount, nrhoTable, REPO, views } from './common';
import family from '../data/halo_family.json';

const M = family.members;
const N_SAMPLES = 480;
const I92 = M.findIndex((m) => m.is_9_2);

interface Member {
  table: OrbitTable;
  /** Sundman-spaced scene points (one period) */
  pts: Float32Array;
  rp: number;
  ra: number;
}

/** Colour along the family: by stability index, from violent instability (red) to near-neutral (blue). */
function stabilityColor(nu: number): [number, number, number] {
  const a = Math.min(1, Math.log10(Math.max(1, nu)) / Math.log10(600));
  const c1 = new THREE.Color('#8fb4cf');
  const c2 = new THREE.Color('#c8705c'); // red, apart from the station's orange
  const c = c1.lerp(c2, a);
  return [c.r, c.g, c.b];
}

class HaloFamily implements Chapter {
  id = 'halo-family';
  title = 'The halo family';
  body = [
    'Near L2 there are orbits that come back to where they started: periodic orbits of the three-body problem. They come in families. Starting from small planar loops around L2 and following them as they grow, at one size the loops tip out of the plane and become <b>halo orbits</b>, which circle L2 when seen from the Earth.',
    'Follow the halo family further and the orbits lean towards the Moon and stretch until they pass close over its pole. These are the <b>near-rectilinear halo orbits</b> (NRHOs). Every orbit here was found from the Earth-Moon mass ratio alone by pseudo-arclength continuation in <i>orbital-mechanics-jl</i>, with no starting guess from the literature, and each one is re-integrated in your browser.',
    'The colour shows stability. Halos near L2 are violently unstable: their stability index is about 600, so a small error grows more than a thousandfold in one orbit. Near the 9:2 NRHO the index is 1.32 and an error grows only about 2.2 times per orbit. The <b>9:2 NRHO</b>, which NASA’s CAPSTONE spacecraft entered in November 2022, makes nine revolutions in two lunar months and passes about 1,500 km over the Moon’s north pole.',
  ];
  beats = [
    { id: 'start', label: 'Halos near L2' },
    { id: 'play', label: 'Follow the family' },
    { id: 'nrho', label: 'The 9:2 NRHO' },
  ];
  sources = [
    { text: 'orbital-mechanics-jl: the L2 halo family', href: `${REPO.om}#halo-orbits-around-the-moon-from-the-mass-ratio-alone` },
    { text: 'HaloKeeping.jl: the reference orbit', href: `${REPO.hk}#verification` },
  ];
  limits =
    'Circular restricted three-body model. In the real Earth-Moon system, with the Sun and the Moon’s eccentric orbit, an NRHO is only quasi-periodic and has to be recomputed in an ephemeris model. The station is drawn far larger than life so that it can be seen.';

  private members: Member[] = [];
  private f = 0;
  private target = 0;
  private playing = false;
  private beatId: string | null = 'start';
  private showAll = true;
  private unmount: (() => void) | null = null;
  private line: FatLine | null = null;
  private glowLine: FatLine | null = null;
  private ghosts: FatLine[] = [];
  private craft: THREE.Group | null = null;
  private phase = 0; // normalised phase along the current orbit
  private lastT = 0;
  private readonly buf = new Float32Array((N_SAMPLES + 1) * 3);
  private readonly col = new Float32Array((N_SAMPLES + 1) * 3);
  private readonly sA = new Float64Array(6);
  private readonly sB = new Float64Array(6);
  private current = { pos: new THREE.Vector3() };

  enter(app: App): void {
    if (this.members.length === 0) {
      this.members = M.map((m) => {
        const table = m.is_9_2 ? nrhoTable() : new OrbitTable([m.x0, 0, m.z0, 0, m.vy0, 0], m.period, N_SAMPLES);
        const pts = new Float32Array((N_SAMPLES + 1) * 3);
        let rp = Infinity;
        let ra = 0;
        const s = new Float64Array(6);
        for (let i = 0; i <= N_SAMPLES; i++) {
          // sample by normalised Sundman phase so neighbouring members line up
          const idx = Math.round((i / N_SAMPLES) * table.n);
          s.set(table.states.subarray(6 * idx, 6 * idx + 6));
          pts[3 * i] = s[0]! * S;
          pts[3 * i + 1] = s[2]! * S;
          pts[3 * i + 2] = -s[1]! * S;
        }
        for (let i = 0; i <= table.n; i++) {
          const d = moonDistance(table.states.subarray(6 * i, 6 * i + 6));
          rp = Math.min(rp, d);
          ra = Math.max(ra, d);
        }
        return { table, pts, rp: rp * L_STAR_KM, ra: ra * L_STAR_KM };
      });
    }
    this.line = new FatLine(N_SAMPLES + 1, { vertexColors: true, width: 2.6 });
    this.glowLine = new FatLine(N_SAMPLES + 1, { vertexColors: true, width: 8, opacity: 0.09, additive: true });
    this.ghosts = this.members
      .filter((_, i) => i % 3 === 0 || i === I92)
      .map((m) => {
        const g = new FatLine(N_SAMPLES + 1, { color: '#8492b8', width: 1, opacity: 0.16 });
        g.set(m.pts, N_SAMPLES + 1);
        return g;
      });
    this.craft = station();
    this.unmount = mount(app, this.glowLine.object, this.line.object, ...this.ghosts.map((g) => g.object), this.craft);
    app.scene.labels.add('Moon', () => app.scene.moon.position, '', { radius: () => 0.46 });
    app.scene.labels.add('L2', () => new THREE.Vector3(1.155683 * S, 0, 0), 'small');
    app.scene.labels.add('station', () => this.craft!.position, 'craft above');
    this.f = 0;
    this.target = 0;
    this.phase = 0;
    this.lastT = 0;
    this.beat('start');
  }

  exit(): void {
    this.unmount?.();
    this.line?.dispose();
    this.glowLine?.dispose();
    this.ghosts.forEach((g) => g.dispose());
    this.unmount = null;
    this.playing = false;
  }

  activeBeat(): string | null {
    return this.beatId;
  }

  beat(id: string): void {
    const app = appRef!;
    this.beatId = id;
    this.playing = false;
    if (id === 'start') {
      this.setTarget(0, true);
      views.moon(app, 0.95);
    } else if (id === 'play') {
      this.setTarget(0, true);
      this.playing = !prefersReducedMotion();
      if (!this.playing) this.setTarget(M.length - 1, true);
      views.moon(app, 0.95);
    } else if (id === 'nrho') {
      this.setTarget(I92, prefersReducedMotion());
      views.side(app, 0.42);
    }
  }

  private setTarget(i: number, jump = false): void {
    this.target = Math.max(0, Math.min(M.length - 1, i));
    if (jump) this.f = this.target;
  }

  frame(app: App, dt: number): void {
    appRef = app;
    if (this.playing) {
      this.target = Math.min(M.length - 1, this.target + dt * 2.2);
      if (this.target >= M.length - 1) this.playing = false;
    }
    // ease the shown family position towards the target
    const k = 1 - Math.exp(-dt * 4);
    this.f += (this.target - this.f) * k;
    if (Math.abs(this.target - this.f) < 1e-3) this.f = this.target;
    const i0 = Math.min(M.length - 2, Math.floor(this.f));
    const a = this.f - i0;
    const A = this.members[i0]!;
    const B = this.members[i0 + 1]!;
    const nu = M[i0]!.stability * (1 - a) + M[i0 + 1]!.stability * a;
    const [r, g, b] = stabilityColor(nu);
    for (let i = 0; i <= N_SAMPLES; i++) {
      for (let c = 0; c < 3; c++) this.buf[3 * i + c] = A.pts[3 * i + c]! * (1 - a) + B.pts[3 * i + c]! * a;
      const w = 0.55 + 0.45 * Math.cos((2 * Math.PI * i) / N_SAMPLES - 2 * Math.PI * this.phase) ** 8;
      this.col[3 * i] = r * w;
      this.col[3 * i + 1] = g * w;
      this.col[3 * i + 2] = b * w;
    }
    this.line!.set(this.buf, N_SAMPLES + 1, this.col);
    this.glowLine!.set(this.buf, N_SAMPLES + 1, this.col);
    this.ghosts.forEach((gh) => (gh.visible = this.showAll));
    // the station flies the blended orbit: both members at the same normalised time
    const T = A.table.period * (1 - a) + B.table.period * a;
    const dT = app.t - this.lastT;
    this.lastT = app.t;
    if (dT > 0) this.phase = (this.phase + dT / T) % 1;
    A.table.stateAt(this.phase * A.table.period, this.sA);
    B.table.stateAt(this.phase * B.table.period, this.sB);
    const p = this.current.pos.set(
      (this.sA[0]! * (1 - a) + this.sB[0]! * a) * S,
      (this.sA[2]! * (1 - a) + this.sB[2]! * a) * S,
      -(this.sA[1]! * (1 - a) + this.sB[1]! * a) * S,
    );
    this.craft!.position.copy(p);
    const v = new THREE.Vector3(this.sA[3]! * (1 - a) + this.sB[3]! * a, this.sA[5]! * (1 - a) + this.sB[5]! * a, -(this.sA[4]! * (1 - a) + this.sB[4]! * a));
    this.craft!.lookAt(p.clone().add(v));
    this.craft!.rotateY(Math.PI / 2);
    const cam = app.scene.camera;
    keepScreenSize(this.craft!, cam, app.scene.renderer.domElement.clientHeight, 34, 8);
  }

  private nearest(): number {
    return Math.round(this.f);
  }

  controls(app: App, b: Binding[]): HTMLElement[] {
    const s = slider(
      'Position along the family',
      0,
      M.length - 1,
      1,
      () => this.nearest(),
      (v) => {
        this.playing = false;
        this.beatId = null;
        this.setTarget(v);
        app.notify();
      },
      (v) => `${v + 1} of ${M.length}${M[v]!.is_9_2 ? ' (9:2)' : ''}`,
      b,
      'From the first halo near L2 to the orbits that pass closest over the Moon. Arrow keys step one computed orbit.',
    );
    return [
      s.root,
      snaps(
        [
          ['First halo', () => (this.setTarget(0), app.notify())],
          ['Most stable', () => (this.setTarget(M.reduce((bi, m, i) => (Math.abs(m.stability - 1) < Math.abs(M[bi]!.stability - 1) ? i : bi), 0)), app.notify())],
          ['9:2 NRHO', () => (this.setTarget(I92), app.notify())],
          ['Closest to the Moon', () => (this.setTarget(M.length - 1), app.notify())],
        ],
        'Family presets',
      ),
      checkbox('Show the rest of the family', () => this.showAll, (v) => ((this.showAll = v), app.notify()), b, '#8492b8'),
    ];
  }

  readout(): ReadoutRow[] {
    const i = this.nearest();
    const m = M[i]!;
    const mem = this.members[i];
    const src = 'orbital-mechanics-jl, continuation of the southern L2 halo family (export/julia/export_orbits.jl)';
    return [
      { label: `Computed orbit ${i + 1} of ${M.length}${m.is_9_2 ? ', the 9:2 NRHO' : ''}`, value: '' },
      { label: 'Period', value: `${num(toDays(m.period), 3)} d`, tag: 'pre', source: src },
      { label: 'Closest approach to the Moon', value: mem ? km(mem.rp) : '—', tag: 'live' },
      { label: 'Farthest from the Moon', value: mem ? km(mem.ra) : '—', tag: 'live' },
      { label: 'Jacobi constant', value: num(m.C, 5), tag: 'pre', source: src },
      { label: 'Stability index (1 = neutral)', value: m.stability > 10 ? num(m.stability, 0) : num(m.stability, 3), tag: 'pre', source: src },
    ];
  }

  describe(): string {
    const i = this.nearest();
    const m = M[i]!;
    const mem = this.members[i];
    return `Orbit ${i + 1} of ${M.length} in the southern L2 halo family${m.is_9_2 ? ', the 9:2 near-rectilinear halo orbit' : ''}, with a period of ${num(toDays(m.period), 2)} days, passing ${mem ? km(mem.rp) : ''} from the Moon's centre and reaching ${mem ? km(mem.ra) : ''} away. A small station flies it. The other family members are drawn faintly.`;
  }

  legend() {
    return [
      { label: 'Current orbit, blue = near-stable, red = unstable', color: '#8fb4cf', kind: 'line' as const },
      { label: 'Other members of the family', color: '#8492b8', kind: 'line' as const },
      { label: 'Station (not to scale)', color: COLORS.craft, kind: 'dot' as const },
    ];
  }

  cameraViews(app: App) {
    return [
      { label: 'Moon', go: () => views.moonClose(app) },
      { label: 'Side', go: () => views.side(app, 0.6) },
      { label: 'From Earth', go: () => fromEarth(app) },
      { label: 'Earth–Moon', go: () => views.system(app) },
    ];
  }
}

function fromEarth(app: App): void {
  const m = new THREE.Vector3((1 - 0.0121505856) * S, 0, 0);
  app.scene.flyTo(new THREE.Vector3(0.5 * S, -0.02 * S, 0), m.clone().add(new THREE.Vector3(0.1 * S, -0.05 * S, 0)));
}

let appRef: App | null = null;

export function haloFamilyChapter(app: App): Chapter {
  appRef = app;
  return new HaloFamily();
}

