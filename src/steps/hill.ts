import * as THREE from 'three';
import type { App } from '../app/App';
import type { ReadoutRow } from '../app/types';
import { fromDays } from '../physics/cr3bp';
import { doublingDays, fromL2, L2_KM, nudge, type Path } from '../physics/tour';
import { FatLine } from '../scene/lines';
import { diamond, marker } from '../scene/markers';
import { num, sig } from '../ui/format';
import { segmented, slider, type Binding } from '../ui/widgets';
import { at, CRAFT, DEG, DOT, farKm, L2_AT, MOON, OM, para, POINT, StepBase, table, type Add } from './step';

/** how far off the point the spacecraft starts, km */
const OFF = 100;
/** the picture stops once it is this far away, km */
const GONE = 60000;

class Hill extends StepBase {
  id = 'hill';
  title = 'A balance point is like the top of a hill';
  body = [
    'A ball can rest on the very top of a hill, but the lightest touch sends it rolling down. L2, the balance point beyond the Moon, is like that.',
    `Here the spacecraft starts just ${OFF} km off the point. For days hardly anything happens. Then it slides away faster and faster: its distance from L2 doubles about every ${num(doublingDays(1), 1)} days.`,
    'Parking there has a second problem. Seen from the Earth, L2 is exactly behind the Moon.',
  ];
  action = '<b>Start it on the other side</b> of L2. Which way does it go now?';
  lead = 'If it cannot stand still at L2, could it keep moving around it?';
  limits = `The run ends once the spacecraft is more than ${farKm(GONE)} from L2. It starts at rest in the turning view, and nothing corrects it.`;
  sources = [OM];
  protected override pace = 1;
  protected override wait = 1.5;

  private side: -1 | 1 = -1;
  private off = OFF;
  private path!: Path;
  private end = 0;
  private readonly craft = marker(CRAFT, 0.034);
  private line!: FatLine;
  private readonly buf = new Float32Array(3 * 620);

  protected build(app: App, add: Add): void {
    this.side = -1;
    this.off = OFF;
    this.line = add(new FatLine(620, { color: CRAFT, width: 1.8, opacity: 0.75 }));
    const mark = add(this.sized(diamond(POINT), 24));
    mark.position.copy(L2_AT);
    add(this.sized(this.craft, 42));
    app.scene.labels.add('L2', () => L2_AT, '', { place: 'above', ...DOT });
    app.scene.labels.add('Moon', () => MOON, '', { place: 'above', radius: () => 0.5 });
    // clear of L2 at first, and of the Moon at the end
    const late = () => this.side < 0 && this.craft.position.x < L2_AT.x - 5;
    app.scene.labels.add('spacecraft', () => (late() ? null : this.craft.position), 'craft', { place: 'below', gap: 24 });
    app.scene.labels.add('spacecraft', () => (late() ? this.craft.position : null), 'craft', { place: 'above', ...DOT });
    app.scene.labels.add('← to the Earth', () => EARTHWARD, 'small', { place: 'below' });
    this.note(SCALE);
    this.fly();
  }

  private fly(): void {
    this.path = nudge(this.side, this.off, 30);
    let i = 0;
    while (i < this.path.n - 1 && fromL2(this.path, i) < GONE) i++;
    this.end = i;
    this.app.tLimit = fromDays(i * this.path.every);
  }

  protected frameView(duration = 1.8): void {
    this.fit([EARTHWARD, MOON, new THREE.Vector3(L2_AT.x + 14, 0, 9), new THREE.Vector3(L2_AT.x + 14, 0, -9)], 0, 38 * DEG, { duration, margin: 1.1 });
  }

  /** Index into the path now, with its fraction. */
  private get place(): number {
    return Math.min(this.end, this.app.days / this.path.every);
  }

  /** Has the run come to its end? */
  private get over(): boolean {
    return this.place >= this.end - 1e-6;
  }

  protected update(): void {
    this.note(this.over ? `The run ends here, ${farKm(fromL2(this.path, this.end))} from L2. Choose a side to start again.` : SCALE);
    const k = this.place;
    const i = Math.min(this.path.n - 2, Math.floor(k));
    const p = this.path.points;
    at(p, this.craft.position, 3 * i).lerp(at(p, tmp, 3 * i + 3), k - i);
    let n = 0;
    for (; n <= i && n < 619; n++) at(p, tmp, 3 * n).toArray(this.buf, 3 * n);
    this.craft.position.toArray(this.buf, 3 * n);
    this.line.set(this.buf, n + 1);
  }

  override controls(_app: App, b: Binding[]): HTMLElement[] {
    return [
      segmented<number>(`Start it ${OFF} km off L2`, [[-1, 'Towards the Moon'], [1, 'Away from the Moon']], () => this.side, (v) => {
        this.side = v as -1 | 1;
        this.fly();
        this.replay();
      }, b),
    ];
  }

  override readout(app: App): ReadoutRow[] {
    const d = fromL2(this.path, Math.round(this.place));
    return [
      { label: 'Days since the start', value: num(app.days, 1) },
      { label: 'Distance from L2', value: `${num(d < 1000 ? Math.round(d) : Math.round(d / 100) * 100)} km`, color: CRAFT },
    ];
  }

  deeper(_app: App, b: Binding[]): HTMLElement[] {
    return [
      slider('How far off it starts', 0, 3, 0.25, () => Math.log10(this.off), (v) => {
        this.off = 10 ** v;
        this.fly();
        this.replay();
      }, (v) => `${sig(10 ** v, 2)} km`, b, 'Ten times closer buys only about five more days.').root,
      para('Strictly, L1, L2 and L3 are saddles of the effective potential −U, not hilltops. One mix of forward and sideways displacement grows like e<sup>λt</sup>, its partner shrinks, and the rest oscillates.'),
      table(['', 'A small error doubles in'], ([0, 1, 2] as const).map((i) => [`L${i + 1}`, `${num(doublingDays(i), 1)} days`])),
      para('L4 and L5 are true hilltops of −U, and yet they are stable: the Coriolis force bends whatever slides off into a loop around the point. This works because the Moon has less than about 3.85% of the total mass.'),
      para('With frequent small corrections a spacecraft could be held near L2, but it would be out of sight of the Earth there.'),
    ];
  }

  describe(app: App): string {
    return `The Moon on the left and the balance point L2 on the right. A spacecraft that started ${num(this.off)} km ${this.side < 0 ? 'towards' : 'away from'} the Moon is ${farKm(fromL2(this.path, Math.round(this.place)), 100)} from L2 after ${num(app.days, 1)} days${this.over ? '. The run ends there' : ', and leaving faster all the time'}.`;
  }
}

const SCALE = `True sizes and distances: L2 is ${farKm(L2_KM, 100)} from the Moon. The first ${OFF} km are too small to see here.`;
const EARTHWARD = new THREE.Vector3(MOON.x - 8, 0, 0);
const tmp = new THREE.Vector3();

export const hillStep = () => new Hill();
