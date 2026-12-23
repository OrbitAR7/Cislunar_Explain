import * as THREE from 'three';
import type { App } from '../app/App';
import type { ReadoutRow } from '../app/types';
import refOrbit from '../data/reference_orbit.json';
import { fromDays, R_MOON_KM, SYNODIC_MONTH_DAYS, toDays } from '../physics/cr3bp';
import { heightKm, speedKmh } from '../physics/tour';
import { Dots } from '../scene/dots';
import { FatLine } from '../scene/lines';
import { marker } from '../scene/markers';
import { num } from '../ui/format';
import { slider, type Binding } from '../ui/widgets';
import { flat, FLOWN, loop, POINTS } from './family';
import { at, CRAFT, DEG, DOT, farKm, HK, MOON, para, PATH, StepBase, table as plain, type Add } from './step';

const { table, points, facts } = loop(FLOWN);
const PERIOD = toDays(table.period);
/** hours between two dots */
const GAP = 6;
const DOTS = 2 * Math.floor((PERIOD * 12) / GAP) + 1;

const round = (v: number, to: number) => num(Math.round(v / to) * to);

class Flown extends StepBase {
  id = 'flown';
  title = 'The loop a spacecraft has flown';
  body = [
    `This is loop ${FLOWN + 1} of the family. It races over the Moon’s north pole, ${round(facts.lowest, 100)} km up, and then spends days far out over the south. One trip takes ${num(PERIOD, 1)} days.`,
    'It is so long and narrow that most of it looks almost straight. That gives it its name, <b>near-rectilinear halo orbit</b>, or NRHO.',
    'In November 2022 a small spacecraft flown for NASA, CAPSTONE, became the first to enter an orbit like this one.',
  ];
  action = `<b>Drag through one trip.</b> The dots are ${GAP} hours apart. Where is the spacecraft fast, and where does it linger?`;
  lead = 'The path is found. But will a real spacecraft stay on it?';
  limits = 'In the model this orbit repeats exactly. In reality the Sun and the Moon’s slightly oval path disturb it, so a flown NRHO is only almost periodic. Speeds are those in the view that rides along with the Moon.';
  sources = [HK, { text: 'CAPSTONE: NASA', href: 'https://www.nasa.gov/smallspacecraft/capstone/' }, { text: 'Gateway paused: NASA, March 2026', href: 'https://www.nasa.gov/news-release/nasa-unveils-initiatives-to-achieve-americas-national-space-policy/' }];
  protected override pace = 0.6;
  protected override sun = -120 * DEG;

  private readonly craft = marker(CRAFT, 0.034);
  private readonly s = new Float64Array(6);
  private readonly low = points.reduce((a, p) => (p.distanceTo(MOON) < a.distanceTo(MOON) ? p : a));
  private readonly far = points.reduce((a, p) => (p.distanceTo(MOON) > a.distanceTo(MOON) ? p : a));

  protected build(app: App, add: Add): void {
    const line = add(new FatLine(POINTS + 1, { color: PATH, width: 1.8, opacity: 0.8 }));
    line.set(flat(points), POINTS + 1);
    const dots = add(new Dots(DOTS, this.small ? 4 : 6));
    const s = new Float64Array(6);
    for (let i = 0; i < DOTS; i++) {
      table.stateAt(table.period / 2 + fromDays(((i - (DOTS - 1) / 2) * GAP) / 24), s);
      const p = at(s, tmp);
      dots.put(i, p.x, p.y, p.z, tint.set('#dfe3e4'), 0.9);
    }
    dots.draw(DOTS);
    add(this.sized(this.craft, 42));
    app.scene.labels.add('Moon', () => MOON, '', { radius: () => 0.5 });
    app.scene.labels.add('fast, over the north pole', () => this.low, 'small', { place: 'above' });
    app.scene.labels.add('slow, far to the south', () => this.far, 'small', { place: 'below' });
    app.scene.labels.add('spacecraft', () => this.craft.position, 'craft', DOT);
    this.note('True sizes and distances. North is up. The spacecraft is a dot.');
  }

  protected frameView(duration = 1.8): void {
    this.fit([...points, MOON, new THREE.Vector3(MOON.x, this.small ? 9 : 2.4, 0), new THREE.Vector3(MOON.x, -20, 0)], -38 * DEG, 8 * DEG, { duration });
  }

  protected update(app: App): void {
    table.stateAt(app.t, this.s);
    at(this.s, this.craft.position);
  }

  override controls(app: App, b: Binding[]): HTMLElement[] {
    return [
      slider('Day of the trip', 0, Math.floor(PERIOD * 100) / 100, 0.01, () => app.days % PERIOD, (v) => {
        app.playing = false;
        app.t = fromDays(v);
        app.notify();
      }, (v) => num(v, 1), b).root,
    ];
  }

  override readout(): ReadoutRow[] {
    const v = speedKmh(this.s);
    return [
      { label: 'Speed', value: `${round(v, v < 1000 ? 10 : 100)} km/h`, color: CRAFT },
      { label: 'Height above the Moon', value: farKm(heightKm(this.s), 100) },
    ];
  }

  deeper(): HTMLElement[] {
    return [
      para(`Its full name is the <b>9:2 southern L2 NRHO</b>: nine trips take as long as two lunar months of ${num(SYNODIC_MONTH_DAYS, 2)} days, which keeps the spacecraft out of the Earth’s shadow if it is timed well.`),
      plain(
        ['', ''],
        [
          ['Period', `${num(PERIOD, 3)} days`],
          ['Perilune (from the centre)', `${num(refOrbit.perilune_km)} km`],
          ['Apolune (from the centre)', `${num(refOrbit.apolune_km)} km`],
          ['Speed at the two ends', `${round(facts.fastest, 10)} and ${round(facts.slowest, 1)} km/h`],
          ['Time south of the Moon’s centre', `${num(100 * facts.south, 0)}%`],
          ['Earth hidden by the Moon', facts.alwaysSeesEarth ? 'never' : 'at times'],
          ['Jacobi constant', num(refOrbit.jacobi, 4)],
          ['Stability index', num(refOrbit.stability_index, 2)],
        ],
      ),
      para('Missions like it because it needs little fuel to hold, keeps the Earth in view, and hangs for days over the south pole, where landings are planned.'),
      para('NASA had chosen this orbit for its lunar station, the Gateway, and sent CAPSTONE ahead to test it. CAPSTONE entered it on 13 November 2022, and NASA’s part of that mission ended in June 2026. In March 2026 NASA paused the Gateway in its current form.'),
      para(`The orbit comes from HaloKeeping.jl and is integrated here. The Moon’s radius is ${num(R_MOON_KM, 1)} km. The <a href="?step=walls">last step</a> has its energy walls.`),
    ];
  }

  describe(): string {
    return `A tall narrow loop from just over the Moon’s north pole to ${farKm(facts.farthest)} away in the south, with a dot every ${GAP} hours: far apart near the Moon, crowded at the far end. The spacecraft is ${farKm(heightKm(this.s), 100)} above the Moon, moving at ${round(speedKmh(this.s), 10)} kilometres per hour.`;
  }
}

const tmp = new THREE.Vector3();
const tint = new THREE.Color();

export const flownStep = () => new Flown();
