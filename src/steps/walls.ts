import * as THREE from 'three';
import type { App } from '../app/App';
import type { ReadoutRow } from '../app/types';
import refOrbit from '../data/reference_orbit.json';
import { launch } from '../physics/staying';
import { LP, MOON_X, type Path } from '../physics/tour';
import { fromDays } from '../physics/cr3bp';
import { Dots } from '../scene/dots';
import { diamond } from '../scene/markers';
import { S } from '../scene/Scene';
import { ZeroVelocity } from '../scene/zvc';
import { num } from '../ui/format';
import { slider, type Binding } from '../ui/widgets';
import { at, CRAFT, DEG, DOT, liveTable, MOON, OM, para, POINT, StepBase, table as plain, type Add } from './step';

const FLYERS = 24;
const DAYS = 25;
const EVERY = 0.05;
const TRAIL = 12;
/** least energy on the slider and the most, that of our loop, as Jacobi constants */
const LEAST = 3.21;
const MOST = refOrbit.jacobi;
const [C1, C2] = [LP[0]!.C, LP[1]!.C];

class Walls extends StepBase {
  id = 'walls';
  title = 'Walls made of energy';
  body = [
    'While the engine is off, a spacecraft’s energy in the turning view never changes. That energy decides where it can go. The shaded area is out of reach, as if behind a wall.',
    'With little energy, everything near the Moon is locked in. With more, a door opens at L1, towards the Earth, then another at L2.',
    'Our loop has enough energy for both doors to stand open. No wall holds it there, only the pushes.',
  ];
  action = '<b>Give the dots more energy</b> and watch the doors open.';
  lead = '';
  limits = 'The dots start on a ring around the Moon and stay in the plane of its orbit. All have the same energy but fly in different directions. A dot that lands on the Moon disappears. The Sun, which moves the real walls a little, is left out.';
  sources = [OM];
  protected override pace = 1.5;

  private c = LEAST;
  private flights: Path[] = [];
  private wall!: ZeroVelocity;
  private dots!: Dots;

  protected build(app: App, add: Add): void {
    this.c = LEAST;
    this.wall = add(new ZeroVelocity());
    this.dots = add(new Dots(FLYERS * TRAIL, this.small ? 4 : 5.5));
    LP.slice(0, 2).forEach((p, i) => {
      const m = add(this.sized(diamond(POINT), 22));
      at(p.pos, m.position);
      app.scene.labels.add(`L${i + 1}`, () => m.position, '', { place: i ? 'below' : 'above', ...DOT });
    });
    app.scene.labels.add('Moon', () => MOON, '', { place: 'above', radius: () => 0.5 });
    app.scene.labels.add('← to the Earth', () => WEST, 'small');
    app.scene.labels.add('out of reach', () => at([MOON_X, 0.295, 0], tmp), 'small');
    this.note('Seen from above. The Moon and all distances are to scale; the dots are not.');
    this.fly();
  }

  private fly(): void {
    this.wall.C = this.c;
    this.flights = launch(this.c, FLYERS, DAYS, EVERY);
    this.app.tLimit = fromDays(DAYS);
  }

  protected frameView(duration = 1.8): void {
    const r = 0.315 * S;
    this.fit([new THREE.Vector3(MOON.x - 0.8 * r, 0, 0), new THREE.Vector3(MOON.x + 0.8 * r, 0, 0), new THREE.Vector3(MOON.x, 0, r), new THREE.Vector3(MOON.x, 0, -r)], 0, 74 * DEG, { duration, margin: 1.02 });
  }

  protected update(app: App, dt: number): void {
    this.repeat(app.tLimit, dt, 1);
    const k = app.days / EVERY;
    let n = 0;
    for (const f of this.flights)
      for (let j = 0; j < TRAIL; j++) {
        const u = k - 0.6 * j;
        const i = Math.floor(u);
        // a dot that has landed fades out where it came down
        if (u < 0 || i + 1 >= f.n) continue;
        at(f.points, tmp, 3 * i).lerp(at(f.points, tmp2, 3 * i + 3), u - i);
        this.dots.put(n++, tmp.x, tmp.y + 0.02, tmp.z, ORANGE, j ? 0.35 * (1 - j / TRAIL) : 1);
      }
    this.dots.draw(n);
  }

  /** 0 for the least energy on the slider, 100 for the most */
  private get energy(): number {
    return ((LEAST - this.c) / (LEAST - MOST)) * 100;
  }

  override controls(_app: App, b: Binding[]): HTMLElement[] {
    return [
      slider('Energy', 0, 100, 1, () => this.energy, (v) => {
        this.c = LEAST - ((LEAST - MOST) * v) / 100;
        this.fly();
        this.replay();
      }, (v) => (this.c > C1 ? 'locked in' : this.c > C2 ? 'one door open' : v > 99 ? 'as much as our loop' : 'both doors open'), b, 'left: little · right: more').root,
    ];
  }

  override readout(): ReadoutRow[] {
    return [
      { label: 'Door at L1, towards the Earth', value: this.c < C1 ? 'open' : 'closed' },
      { label: 'Door at L2, to the outside', value: this.c < C2 ? 'open' : 'closed' },
    ];
  }

  override clock(app: App): string {
    return `${num(app.days, 1)} days`;
  }

  deeper(_app: App, b: Binding[]): HTMLElement[] {
    return [
      para('The conserved number is the <b>Jacobi constant</b> C. It runs the other way from energy: a larger C means less energy. A place is out of reach where 2U is less than C, because the speed squared would have to be negative.'),
      para('v² = 2U(x, y, z) − C, &nbsp; 2U = x² + y² + 2(1 − μ)/r₁ + 2μ/r₂', 'formula'),
      liveTable(() => [['Jacobi constant of the dots', num(this.c, 4)]], b),
      plain(['A door opens at', 'when C falls below'], [['L1', num(C1, 4)], ['L2', num(C2, 4)], ['L3, behind the Earth', num(LP[2]!.C, 4)], ['Our loop, the 9:2 NRHO', num(refOrbit.jacobi, 4)]]),
      para('The edge of the shaded area is a <b>zero-velocity curve</b>. A dot can touch it only by coming to rest there in the turning view. The walls say where a spacecraft cannot go; they do not say that it will use an open door.'),
      para('The full scene below shows the walls of the whole Earth–Moon system in three dimensions, with the spacecraft on the loop and the same flight in views that do not turn.'),
    ];
  }

  describe(app: App): string {
    return `The Moon from above with L1 and L2 on either side and a shaded region that spacecraft cannot enter. ${this.c > C1 ? 'The region closes all around the Moon and keeps the dots in.' : this.c > C2 ? 'There is a gap at L1, towards the Earth.' : 'There are gaps at L1 and at L2.'} ${FLYERS} dots started near the Moon ${num(app.days)} days ago.`;
  }
}

const WEST = new THREE.Vector3(MOON.x - 0.2 * S, 0, 0.075 * S);
const ORANGE = new THREE.Color(CRAFT);
const tmp = new THREE.Vector3();
const tmp2 = new THREE.Vector3();

export const wallsStep = () => new Walls();
