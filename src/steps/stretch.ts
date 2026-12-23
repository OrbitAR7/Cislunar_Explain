import * as THREE from 'three';
import type { App } from '../app/App';
import type { ReadoutRow } from '../app/types';
import { R_MOON_KM } from '../physics/cr3bp';
import { FatLine } from '../scene/lines';
import { diamond, marker } from '../scene/markers';
import { prefersReducedMotion } from '../scene/Scene';
import { num } from '../ui/format';
import { checkbox, slider, snaps, type Binding } from '../ui/widgets';
import { flat, FLOWN, loop, LOOPS, POINTS, WIDE } from './family';
import { at, CRAFT, DEG, DOT, farKm, L2_AT, liveTable, MOON, OM, para, PATH, POINT, StepBase, type Add } from './step';

const LAST = LOOPS.length - 1;
/** the loops drawn faintly */
const SHOWN = LOOPS.map((_, i) => i).filter((i) => i % 6 === 2 || i === LAST);

class Stretch extends StepBase {
  id = 'stretch';
  title = 'Stretch the loop';
  body = [
    'There is not just one halo orbit. Change the start a little, and another loop close by also comes back to its beginning. Together they form a whole family.',
    'Go through it and the loop stands up on end and gets narrower. One end stays far out in the south. The other dips closer and closer to the Moon’s north pole, and in the end almost touches it.',
    'The lower it dips, the shorter the trip.',
  ];
  action = '<b>Drag the slider to the right</b> and watch the two ends of the loop.';
  lead = 'Which of all these loops would you fly?';
  limits = 'The family was computed step by step from the masses of the Earth and the Moon alone; between two computed loops the picture blends them. The Moon here is a smooth ball and the Sun is left out.';
  sources = [OM];
  protected override pace = 1.2;
  protected override sun = -120 * DEG;

  private f = WIDE;
  private target = WIDE;
  private phase = 0;
  private last = 0;
  private stability = false;
  private others = true;
  private readonly craft = marker(CRAFT, 0.034);
  private line!: FatLine;
  private ghosts: FatLine[] = [];
  private readonly buf = new Float32Array(3 * (POINTS + 1));
  private readonly a = new Float64Array(6);
  private readonly b = new Float64Array(6);

  protected build(app: App, add: Add): void {
    this.f = this.target = WIDE;
    this.phase = this.last = 0;
    this.stability = false;
    this.others = true;
    this.ghosts = SHOWN.map((i) => {
      const g = add(new FatLine(POINTS + 1, { color: PATH, width: 1, opacity: 0.22 }));
      g.set(flat(loop(i).points), POINTS + 1);
      return g;
    });
    this.line = add(new FatLine(POINTS + 1, { color: PATH, width: 2.4 }));
    const mark = add(this.sized(diamond(POINT), 24));
    mark.position.copy(L2_AT);
    add(this.sized(this.craft, 42));
    app.scene.labels.add('Moon', () => MOON, '', { place: 'above', radius: () => 0.5 });
    app.scene.labels.add('L2', () => L2_AT, '', DOT);
    app.scene.labels.add('spacecraft', () => this.craft.position, 'craft', { place: 'below', ...DOT });
    this.note('True sizes and distances. North is up. The thin lines are other loops of the same family.');
  }

  protected frameView(duration = 1.8): void {
    const all = [...SHOWN, WIDE, FLOWN].flatMap((i) => loop(i).points);
    this.fit([...all, MOON, new THREE.Vector3(MOON.x, 4, 0)], -38 * DEG, 8 * DEG, { duration, margin: 1.16 });
  }

  private to(i: number, jump = prefersReducedMotion()): void {
    this.touched = true;
    this.target = i;
    if (jump) this.f = i;
    this.app.notify();
  }

  protected update(app: App, dt: number): void {
    // until the slider is used, go through the family once
    if (!this.touched && this.seconds > 3 && app.playing) this.target = Math.min(LAST, this.target + dt * 3);
    this.f += (this.target - this.f) * (1 - Math.exp(-6 * dt));
    const i = Math.min(LAST - 1, Math.floor(this.f));
    const k = this.f - i;
    const [A, B] = [loop(i), loop(i + 1)];
    for (let n = 0; n <= POINTS; n++) tmp.lerpVectors(A.points[n]!, B.points[n]!, k).toArray(this.buf, 3 * n);
    this.line.set(this.buf, POINTS + 1);
    const nu = LOOPS[i]!.stability * (1 - k) + LOOPS[i + 1]!.stability * k;
    this.line.material.color.set(PATH);
    if (this.stability) this.line.material.color.lerp(RED, Math.min(1, Math.log10(Math.max(1, nu)) / Math.log10(600)));
    for (const g of this.ghosts) g.visible = this.others;
    // both neighbours at the same share of their trips
    this.phase = (this.phase + (app.t - this.last) / (A.table.period * (1 - k) + B.table.period * k)) % 1;
    this.last = app.t;
    A.table.stateAt(this.phase * A.table.period, this.a);
    B.table.stateAt(this.phase * B.table.period, this.b);
    at(this.a, this.craft.position).lerp(at(this.b, tmp), k);
  }

  private get nearest(): number {
    return Math.round(this.target);
  }

  override controls(_app: App, b: Binding[]): HTMLElement[] {
    return [slider('Which loop', 0, LAST, 1, () => this.nearest, (v) => this.to(v), (v) => `${v + 1} of ${LOOPS.length}`, b, 'left: wide, around L2 · right: tall, close to the Moon').root];
  }

  override readout(): ReadoutRow[] {
    const { days, lowest, farthest } = loop(this.nearest).facts;
    return [
      { label: 'One trip', value: `${num(days, 1)} days` },
      { label: 'Lowest height above the Moon', value: `${num(lowest < 5000 ? Math.round(lowest / 10) * 10 : Math.round(lowest / 100) * 100)} km` },
      { label: 'Farthest from the Moon', value: farKm(farthest) },
    ];
  }

  deeper(app: App, b: Binding[]): HTMLElement[] {
    return [
      para('This is the southern L2 halo family. It branches off from the flat Lyapunov orbits around L2 and was followed by pseudo-arclength continuation. The orbits that pass close over the Moon are the near-rectilinear ones.'),
      snaps(
        [
          ['First halo', () => this.to(0)],
          ['Most stable', () => this.to(LOOPS.reduce((best, m, i) => (Math.abs(m.stability - 1) < Math.abs(LOOPS[best]!.stability - 1) ? i : best), 0))],
          ['9:2 orbit', () => this.to(FLOWN)],
          ['Closest to the Moon', () => this.to(LAST)],
        ],
        'Loops of the family',
      ),
      checkbox('Colour by stability: red grows errors fastest', () => this.stability, (v) => ((this.stability = v), app.notify()), b),
      checkbox('Show the other loops', () => this.others, (v) => ((this.others = v), app.notify()), b),
      liveTable(() => {
        const m = LOOPS[this.nearest]!;
        const { lowest, farthest } = loop(this.nearest).facts;
        return [
          ['Period', `${num(m.period_days, 3)} days`],
          ['Closest to the Moon’s centre', `${num(lowest + R_MOON_KM)} km`],
          ['Farthest from its centre', `${num(farthest)} km`],
          ['Jacobi constant', num(m.C, 5)],
          ['Stability index (1 = neutral)', num(m.stability, m.stability > 10 ? 0 : 3)],
        ];
      }, b),
      para('Near L2 the stability index is about 600, so a small error grows more than a thousandfold in one trip. Towards the Moon it falls to between 1 and 2.'),
      para('Period, Jacobi constant and stability index come from orbital-mechanics-jl. The loops are integrated here. The full scene below flies a small station round the same family.'),
    ];
  }

  describe(): string {
    const { days, lowest, farthest } = loop(this.nearest).facts;
    return `Loop ${this.nearest + 1} of ${LOOPS.length} in the halo family, seen from the side. One trip takes ${num(days, 1)} days, passes ${farKm(lowest, 10)} above the Moon and reaches ${farKm(farthest)} from it. Other loops of the family are drawn faintly.`;
  }
}

const RED = new THREE.Color('#c8705c');
const tmp = new THREE.Vector3();

export const stretchStep = () => new Stretch();
