import * as THREE from 'three';
import type { App } from '../app/App';
import type { ReadoutRow } from '../app/types';
import { moonDistance, R_MOON_KM, toKm, V_STAR_KMS } from '../physics/cr3bp';
import { seesEarth } from '../physics/tour';
import { FatLine } from '../scene/lines';
import { diamond, marker } from '../scene/markers';
import { num } from '../ui/format';
import { segmented, type Binding } from '../ui/widgets';
import { flat, loop, LOOPS, POINTS, WIDE } from './family';
import { at, CRAFT, DEG, DOT, EARTH, farKm, inDays, L2_AT, liveTable, MOON, OM, para, PATH, POINT, StepBase, type Add } from './step';

const { table, points, facts } = loop(WIDE);

/** Seen from here, just above the Earth, the picture is what the Earth sees. */
const EYE = new THREE.Vector3(EARTH.x + 2.4, 0, 0);

class LoopStep extends StepBase {
  id = 'loop';
  title = 'Loop around the point instead';
  body = [
    'Standing still fails, but moving can work. Send it off sideways at just the right speed, and the two pulls bend its path round L2 and back to where it began.',
    'Seen from the Earth, the loop runs round the Moon like the halo round a saint’s head in an old painting. That is why it is called a <b>halo orbit</b>.',
    'And the Moon never gets in the way. A spacecraft here has the Earth in view all the time.',
  ];
  action = '<b>Look from the Earth</b> and follow the spacecraft for one trip. Does the Moon ever cover it?';
  lead = 'Is this the only loop, or are there more?';
  limits = 'The view from the Earth is zoomed in, from a place just above the Earth. In the model the loop closes exactly and needs no engine. The smallest disturbance would still grow, as on the last step, and later steps deal with that.';
  sources = [OM];
  protected override pace = 1.4;
  protected override sun = -120 * DEG;

  private fromEarth = false;
  private readonly craft = marker(CRAFT, 0.034);
  private readonly mark = diamond(POINT);
  private sight!: FatLine;
  private readonly s = new Float64Array(6);

  protected build(app: App, add: Add): void {
    this.fromEarth = false;
    const line = add(new FatLine(POINTS + 1, { color: PATH, width: 2 }));
    line.set(flat(points), POINTS + 1);
    this.sight = add(new FatLine(2, { color: '#8d9298', width: 1, opacity: 0.6 }));
    this.mark.position.copy(L2_AT);
    add(this.sized(this.mark, 24));
    add(this.sized(this.craft, 42));
    app.scene.labels.add('Moon', () => MOON, '', { place: 'above', radius: () => 0.5 });
    app.scene.labels.add('L2', () => (this.fromEarth ? null : L2_AT), '', DOT);
    app.scene.labels.add('spacecraft', () => this.craft.position, 'craft', { place: 'below', ...DOT });
    app.scene.labels.add('its view of the Earth', () => (this.fromEarth ? null : this.half), 'small', { place: 'above' });
    this.note('True sizes and distances. The spacecraft is a dot.');
  }

  private readonly half = new THREE.Vector3();

  protected frameView(duration = 1.8): void {
    if (!this.fromEarth) return this.fit([...points, MOON, new THREE.Vector3(MOON.x - 8, 0, 0)], -38 * DEG, 14 * DEG, { duration, margin: 1.2 });
    const s = this.app.scene;
    const spread = Math.max(...points.map((p) => Math.max(Math.abs(p.y) / s.freeHeight, Math.abs(p.z) / s.freeAspect) / (p.x - EYE.x)));
    s.flyTo(EYE, MOON, duration, { fov: (2 * Math.atan(1.3 * spread)) / DEG, swing: true });
  }

  private look(fromEarth: boolean, duration = 2.6): void {
    this.fromEarth = fromEarth;
    this.frameView(duration);
  }

  protected update(app: App): void {
    // if nobody has pressed the button after one trip, show the view from the Earth anyway
    if (!this.touched && !this.fromEarth && app.t > 0.9 * table.period) this.look(true);
    table.stateAt(app.t, this.s);
    const p = at(this.s, this.craft.position);
    // from the Earth, L2 is hidden behind the Moon
    this.sight.visible = this.mark.visible = !this.fromEarth;
    this.sight.set([p.x, p.y, p.z, EARTH.x, EARTH.y, EARTH.z], 2);
    this.half.lerpVectors(p, EARTH, 0.1);
  }

  override controls(app: App, b: Binding[]): HTMLElement[] {
    return [segmented<string>('Where you watch from', [['side', 'From the side'], ['earth', 'From the Earth']], () => (this.fromEarth ? 'earth' : 'side'), (v) => ((this.touched = true), this.look(v === 'earth'), app.notify()), b)];
  }

  override readout(): ReadoutRow[] {
    return [
      { label: 'One trip round the loop', value: inDays(table.period) },
      { label: 'Distance from the Moon', value: farKm(toKm(moonDistance(this.s))), color: CRAFT },
      { label: 'Earth in view?', value: seesEarth(this.s) ? 'yes' : 'no' },
    ];
  }

  deeper(_app: App, b: Binding[]): HTMLElement[] {
    const m = LOOPS[WIDE]!;
    return [
      para('Linearised about L2, the motion has two oscillations, one in the plane of the Moon’s path and one through it, plus the growing and shrinking pair from the last step. Their periods differ, so small loops do not close (Lissajous paths). At a large enough amplitude the periods become equal, and closed three-dimensional orbits appear: the halo orbits (Farquhar, 1968).'),
      liveTable(() => [
        ['Period', `${num(m.period_days, 2)} days`],
        ['Distance from the Moon', `${farKm(facts.lowest + R_MOON_KM)} to ${farKm(facts.farthest)}`],
        ['Jacobi constant', num(m.C, 4)],
        ['Stability index (1 = neutral)', num(m.stability, 0)],
        ['Speed in this view', `${num(Math.hypot(this.s[3]!, this.s[4]!, this.s[5]!) * V_STAR_KMS * 1000)} m/s`],
      ], b),
      para(`Orbit ${WIDE + 1} of the 54 in the next step. An index of ${num(m.stability, 0)} means that a small error grows about ${num(m.stability + Math.sqrt(m.stability ** 2 - 1), 0)} times in one trip. The mirror image of every halo orbit, north for south, is one too; the southern ones are shown.`),
      para('Period, Jacobi constant and stability index were computed beforehand in orbital-mechanics-jl. The path is integrated here.'),
    ];
  }

  describe(): string {
    return `${this.fromEarth ? 'Seen from the Earth, the loop surrounds the small Moon like a ring and never passes behind it.' : 'Seen from the side, a loop hangs in space beyond the Moon, around the point L2, with a line from the spacecraft to the Earth.'} The spacecraft is ${farKm(toKm(moonDistance(this.s)))} from the Moon.`;
  }
}

export const loopStep = () => new LoopStep();
