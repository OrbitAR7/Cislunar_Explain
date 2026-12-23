import * as THREE from 'three';
import type { App } from '../app/App';
import type { Chapter, ReadoutRow } from '../app/types';
import { Dop853 } from '../physics/dop853';
import { earthDistance, jacobi, lagrangePoints, L_STAR_KM, moonDistance, rhs, V_STAR_KMS, fromDays, type Frame } from '../physics/cr3bp';
import { FatLine } from '../scene/lines';
import { diamond, marker } from '../scene/markers';
import { ZeroVelocity } from '../scene/zvc';
import { km, num, sig } from '../ui/format';
import { checkbox, segmented, slider, snaps, type Binding } from '../ui/widgets';
import { COLORS, mount, nrhoTable, REPO, rgb, scenePoints, views } from './common';
import { prefersReducedMotion } from '../scene/Scene';

const LP = lagrangePoints();
const C_OF = Object.fromEntries(LP.map((p) => [p.name, p.C])) as Record<string, number>;
const TRAIL_DT = fromDays(1 / 12); // a trail sample every 2 hours
const TRAIL_MAX = 1400; // about 116 days

class ThreeBody implements Chapter {
  id = 'three-body';
  title = 'The three-body problem';
  frames = true;
  body = [
    'A spacecraft near the Moon is pulled by both the Earth and the Moon. The <b>circular restricted three-body problem</b> keeps just that: the two bodies circle their common centre of mass once every 27.3 days, and the spacecraft is too small to pull back.',
    'Viewed in a frame that turns with them, the Earth and the Moon stand still, and so do five balance points, <b>L1 to L5</b>, where gravity and the centrifugal pull cancel. In this frame one quantity is conserved: the <b>Jacobi constant C</b>, an energy measured in the turning frame.',
    'For a given C, some places are out of reach, because getting there would need a negative kinetic energy. The shading marks those forbidden regions, and their edges are the <b>zero-velocity curves</b>. Lower C means more energy, and the walls open first at L1, then at L2, L3, and finally L4 and L5.',
    'The orange spacecraft is flying the <b>9:2 near-rectilinear halo orbit</b> (NRHO), integrated live in your browser. Its C, 3.0465, is below the L1 and L2 values, so its region is open towards both. Switch to an inertial frame to see the same orbit as it looks from outside, tracing a rosette around the Moon month after month.',
  ];
  beats = [
    { id: 'hero', label: 'A spacecraft at the Moon' },
    { id: 'walls', label: 'Energy walls' },
    { id: 'open', label: 'Open the necks' },
    { id: 'orbit', label: 'The spacecraft' },
    { id: 'inertial', label: 'Seen from outside' },
  ];
  sources = [{ text: 'orbital-mechanics-jl: halo orbits from the mass ratio alone', href: `${REPO.om}#halo-orbits-around-the-moon-from-the-mass-ratio-alone` }];
  limits =
    'Circular restricted three-body model: the Moon’s real orbit is eccentric (e ≈ 0.055), the Sun pulls on everything, and real NRHOs are only nearly periodic. The Lagrange points and walls here are exact for the model, not for the real Earth-Moon system.';

  private C = 3.0465;
  private zvcOn = true;
  private surfOn = false;
  private beatId: string | null = 'hero';
  private zvc: ZeroVelocity | null = null;
  private unmount: (() => void) | null = null;
  private stepper: Dop853 | null = null;
  private C0 = 0;
  private readonly state = new Float64Array(6);
  private trailT: number[] = [];
  private trailP: number[] = [];
  private nextTrail = 0;
  private orbitLine: FatLine | null = null;
  private trailLine: FatLine | null = null;
  private craft: THREE.Sprite | null = null;
  private lp: THREE.Sprite[] = [];
  private tween: { from: number; to: number; start: number; dur: number } | null = null;
  private readonly tmp = new THREE.Vector3();
  private readonly trailBuf = new Float32Array(TRAIL_MAX * 3);
  private readonly trailCol = new Float32Array(TRAIL_MAX * 3);

  enter(app: App): void {
    const tab = nrhoTable();
    this.zvc = new ZeroVelocity();
    this.zvc.C = this.C;
    this.orbitLine = new FatLine(tab.n + 1, { color: COLORS.orbit, width: 1.6, opacity: 0.55 });
    this.orbitLine.set(scenePoints(tab.positions(), tab.n + 1), tab.n + 1);
    this.trailLine = new FatLine(TRAIL_MAX, { vertexColors: true, width: 1.8, additive: true });
    this.craft = marker(COLORS.craft, 0.035);
    this.lp = LP.map(() => diamond(COLORS.lpoint));
    this.unmount = mount(app, this.zvc.group, this.orbitLine.object, this.trailLine.object, this.craft, ...this.lp);
    LP.forEach((p, i) => app.scene.labels.add(p.name, () => this.lp[i]!.position, 'small'));
    app.scene.labels.add('spacecraft', () => this.craft!.position, 'craft');
    app.scene.labels.add('Moon', () => app.scene.moon.position, '', { radius: () => 0.46 });
    app.scene.labels.add('Earth', () => app.scene.earth.position, '', { radius: () => 1.66 });
    this.reset();
    this.beat('hero');
  }

  private reset(): void {
    const tab = nrhoTable();
    this.stepper = new Dop853(rhs, 0, tab.x0, { rtol: 1e-12, atol: 1e-12 });
    this.C0 = jacobi(tab.x0);
    this.state.set(tab.x0);
    this.trailT = [];
    this.trailP = [];
    this.nextTrail = 0;
  }

  exit(): void {
    this.unmount?.();
    this.orbitLine?.dispose();
    this.trailLine?.dispose();
    this.zvc?.dispose();
    this.unmount = null;
    this.tween = null;
  }

  activeBeat(): string | null {
    return this.beatId;
  }

  beat(id: string): void {
    const app = appRef!;
    this.beatId = id;
    this.tween = null;
    if (id === 'hero') {
      // the opening shot: the textured Moon close up, the spacecraft coming through
      // perilune over the north pole, and the Earth behind
      app.setFrame('rotating');
      this.zvcOn = false;
      this.setC(this.C0);
      app.t = nrhoTable().period / 2 - fromDays(0.9 / 24);
      app.rateDays = 1 / 24;
      app.playing = !prefersReducedMotion();
      views.moonClose(app);
    } else if (id === 'walls') {
      app.setFrame('rotating');
      this.zvcOn = true;
      this.setC(3.2);
      app.rateDays = 1;
      views.system(app, 'rotating');
    } else if (id === 'open') {
      app.setFrame('rotating');
      app.rateDays = 1;
      this.zvcOn = true;
      if (prefersReducedMotion()) this.setC(this.C0);
      else this.tween = { from: Math.max(this.C, 3.2), to: 2.975, start: performance.now(), dur: 9000 };
      views.system(app, 'rotating');
    } else if (id === 'orbit') {
      app.setFrame('rotating');
      this.zvcOn = true;
      this.setC(this.C0);
      app.rateDays = 1;
      views.orbit(app);
    } else if (id === 'inertial') {
      app.setFrame('moon-inertial');
      app.rateDays = 4;
      app.playing = !prefersReducedMotion();
      views.above(app, 0.32);
    }
  }

  /** slow motion for the opening perilune pass */
  rateScale(): number {
    return this.beatId === 'hero' ? 0.25 : 1;
  }

  private setC(c: number): void {
    this.C = c;
    if (this.zvc) this.zvc.C = c;
  }

  frame(app: App): void {
    appRef = app;
    if (this.tween) {
      const a = Math.min(1, (performance.now() - this.tween.start) / this.tween.dur);
      this.setC(this.tween.from + (this.tween.to - this.tween.from) * a);
      if (a >= 1) this.tween = null;
    }
    // integrate the spacecraft to the app's time, recording trail samples
    const s = this.stepper!;
    if (app.t < s.t) this.reset();
    const tmp = this.state;
    while (s.t < app.t) {
      s.step(app.t);
      while (this.nextTrail <= s.t) {
        s.dense.evaluate(this.nextTrail, tmp);
        this.trailT.push(this.nextTrail);
        this.trailP.push(tmp[0]!, tmp[1]!, tmp[2]!);
        if (this.trailT.length > TRAIL_MAX) {
          this.trailT.shift();
          this.trailP.splice(0, 3);
        }
        this.nextTrail += TRAIL_DT;
      }
    }
    this.state.set(s.y);
    const scene = app.scene;
    const rotating = app.frame === 'rotating';
    scene.place(this.state, app.t, this.craft!.position);
    LP.forEach((p, i) => scene.place(p.pos, app.t, this.lp[i]!.position));
    this.zvc!.group.visible = rotating && this.zvcOn;
    this.zvc!.surface.visible = rotating && this.zvcOn && this.surfOn;
    this.orbitLine!.visible = rotating;
    this.trailLine!.visible = !rotating;
    if (!rotating) {
      const n = this.trailT.length;
      const [r, g, b] = rgb(COLORS.orbit);
      for (let i = 0; i < n; i++) {
        scene.place([this.trailP[3 * i]!, this.trailP[3 * i + 1]!, this.trailP[3 * i + 2]!], this.trailT[i]!, this.tmp);
        this.trailBuf[3 * i] = this.tmp.x;
        this.trailBuf[3 * i + 1] = this.tmp.y;
        this.trailBuf[3 * i + 2] = this.tmp.z;
        const f = 0.12 + 0.88 * (i / Math.max(1, n - 1)) ** 1.5;
        this.trailCol[3 * i] = r * f;
        this.trailCol[3 * i + 1] = g * f;
        this.trailCol[3 * i + 2] = b * f;
      }
      this.trailLine!.set(this.trailBuf, n, this.trailCol);
    }
  }

  controls(app: App, b: Binding[]): HTMLElement[] {
    const frames: [Frame, string][] = [
      ['rotating', 'Rotating'],
      ['moon-inertial', 'Inertial, Moon'],
      ['earth-inertial', 'Inertial, Earth'],
    ];
    const c = slider(
      'Jacobi constant C of the walls',
      2.95,
      3.22,
      0.0005,
      () => this.C,
      (v) => {
        this.tween = null;
        this.setC(v);
        app.notify();
      },
      (v) => num(v, 4),
      b,
      'Lower C = more energy = more of space within reach.',
    );
    return [
      segmented<Frame>('Frame', frames, () => app.frame, (f) => {
        app.setFrame(f);
        views.system(app, f);
      }, b),
      c.root,
      snaps(
        [
          ['All closed', () => this.snap(3.2)],
          ['L1 neck opens', () => this.snap(C_OF.L1! - 0.002)],
          ['L2 opens', () => this.snap(C_OF.L2! - 0.002)],
          ['L3 opens', () => this.snap(C_OF.L3! - 0.002)],
          ['L4/L5 vanish', () => this.snap(C_OF.L4! - 0.003)],
          ['Spacecraft’s C', () => this.snap(this.C0)],
        ],
        'Jacobi constant presets',
      ),
      checkbox('Show the walls', () => this.zvcOn, (v) => ((this.zvcOn = v), app.notify()), b, COLORS.forbidden),
      checkbox('Show the zero-velocity surface in 3D', () => this.surfOn, (v) => ((this.surfOn = v), app.notify()), b),
    ];
  }

  private snap(c: number): void {
    this.tween = null;
    this.setC(c);
    appRef?.notify();
  }

  readout(app: App): ReadoutRow[] {
    const s = this.state;
    const C = jacobi(s);
    const v = Math.hypot(s[3]!, s[4]!, s[5]!) * V_STAR_KMS;
    const open = LP.filter((p) => p.name !== 'L5' && this.C < p.C).map((p) => (p.name === 'L4' ? 'L4/L5' : p.name));
    const rows: ReadoutRow[] = [
      { label: 'Spacecraft Jacobi constant', value: num(C, 6), tag: 'live', color: COLORS.craft },
      { label: 'Change since release', value: sig(Math.abs(C - this.C0), 2), tag: 'live' },
      { label: 'Distance from the Moon', value: km(moonDistance(s) * L_STAR_KM), tag: 'live' },
      { label: 'Distance from the Earth', value: km(earthDistance(s) * L_STAR_KM), tag: 'live' },
      { label: 'Speed in the rotating frame', value: `${num(v, 3)} km/s`, tag: 'live' },
      {
        label: `Walls at C = ${num(this.C, 4)} are open at`,
        value: open.length ? open.join(', ') : 'none',
        tag: 'live',
        color: COLORS.forbidden,
      },
      { label: 'C at L1 / L2 / L3 / L4,5', value: `${num(C_OF.L1!, 4)} / ${num(C_OF.L2!, 4)} / ${num(C_OF.L3!, 4)} / ${num(C_OF.L4!, 4)}`, tag: 'live' },
    ];
    if (app.frame !== 'rotating') rows.push({ label: 'Walls', value: 'rotating frame only' });
    return rows;
  }

  describe(app: App): string {
    const s = this.state;
    const where =
      app.frame === 'rotating'
        ? 'In the rotating frame the Earth is on the left and the Moon 384,400 km to its right; the five equilibrium points L1 to L5 are marked with diamonds.'
        : app.frame === 'moon-inertial'
          ? 'In the Moon-centred inertial frame the Earth circles the Moon once a month, and the spacecraft’s trail builds a rosette of narrow loops around the Moon.'
          : 'In the Earth-centred inertial frame the Moon circles the Earth, and the spacecraft’s trail rides along with it in small loops.';
    const walls =
      app.frame === 'rotating' && this.zvcOn
        ? ` Forbidden regions for Jacobi constant ${num(this.C, 4)} are shaded${this.C > C_OF.L1! ? ', closing off separate regions around the Earth and the Moon' : ''}.`
        : '';
    return `${where}${walls} The spacecraft is ${km(moonDistance(s) * L_STAR_KM)} from the Moon on the 9:2 near-rectilinear halo orbit.`;
  }

  legend(app: App) {
    const items = [
      { label: 'Spacecraft (live integration)', color: COLORS.craft, kind: 'dot' as const },
      { label: app.frame === 'rotating' ? '9:2 NRHO' : 'Trail (last 116 days)', color: COLORS.orbit, kind: 'line' as const },
      { label: 'Lagrange points', color: COLORS.lpoint, kind: 'diamond' as const },
    ];
    if (app.frame === 'rotating' && this.zvcOn) items.push({ label: 'Forbidden region and its wall', color: COLORS.forbidden, kind: 'line' as const });
    return items;
  }

  cameraViews(app: App) {
    return [
      { label: 'Earth–Moon', go: () => views.system(app) },
      { label: 'Moon', go: () => views.moonClose(app) },
      { label: 'Orbit', go: () => views.orbit(app) },
      { label: 'Side', go: () => views.side(app, 0.7) },
      { label: 'Above', go: () => views.above(app, 0.32) },
    ];
  }
}

let appRef: App | null = null;

export function threeBodyChapter(app: App): Chapter {
  appRef = app;
  return new ThreeBody();
}

