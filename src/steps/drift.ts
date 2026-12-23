import * as THREE from 'three';
import type { App } from '../app/App';
import type { ReadoutRow } from '../app/types';
import refOrbit from '../data/reference_orbit.json';
import { fromDays } from '../physics/cr3bp';
import { driftFrom, driftSpeed, GONE_KM, growth, TRIP_DAYS, type Drift } from '../physics/staying';
import { FatLine } from '../scene/lines';
import { diamond } from '../scene/markers';
import { num } from '../ui/format';
import { segmented, type Binding } from '../ui/widgets';
import { FLIGHT, OnLoop } from './onLoop';
import { at, CRAFT, DEG, farKm, HK, liveTable, MOON, OM, para, POINT, type Add } from './step';

const RATE = growth().rate;
const FIRST = driftFrom(10);
/** the last round number of trips that begins before the spacecraft has gone */
const LASTS = Math.floor(FIRST.gone / 600);
const TAIL = 900;

const roundKm = (km: number) => (km < 1000 ? num(Math.round(km)) : num(Math.round(km / 100) * 100));

class LeftAlone extends OnLoop {
  id = 'drift';
  title = 'A small error keeps growing';
  body = [
    `Suppose the spacecraft is just 10 km off the plan, and nobody corrects it. After one trip it is ${roundKm(FIRST.off[1]!)} km off, then ${roundKm(FIRST.off[2]!)}, then ${roundKm(FIRST.off[3]!)}. Each trip makes the error about ${num(RATE, 1)} times bigger.`,
    `For weeks you would see nothing wrong. Then, after about ${num(LASTS)} trips, it leaves the loop and is gone.`,
    'So even the best path only nearly stays by itself.',
  ];
  action = '<b>Start it closer to the plan.</b> How many more trips does a ten times smaller error buy?';
  lead = 'Only three more trips. Is there an easier way than a perfect start?';
  limits = `The picture stops when the spacecraft is ${farKm(GONE_KM)} from the plan. The error is of the kind that grows fastest; any other error soon grows at the same rate. The Sun and the Moon’s slightly oval path are left out.`;
  sources = [HK, OM];
  protected override pace = 4;
  protected override wait = 1;

  private start = 10;
  private flight: Drift = FIRST;
  private readonly plan = diamond(POINT);
  private trail!: FatLine;
  private readonly buf = new Float32Array(3 * TAIL);

  protected override build(app: App, add: Add): void {
    super.build(app, add);
    this.trail = add(new FatLine(TAIL, { color: CRAFT, width: 1.8, opacity: 0.75 }));
    add(this.sized(this.plan, 22));
    app.scene.labels.add('the plan', () => (this.apart > 2.5 && this.plan.position.distanceTo(MOON) > 4 ? this.plan.position : null), 'small', { place: 'above', gap: 12 });
    this.note('True sizes and distances. The first weeks of error are too small to see.');
    this.fly(10);
  }

  private fly(km: number): void {
    this.start = km;
    this.flight = km === 10 ? FIRST : driftFrom(km);
    this.app.tLimit = fromDays(this.flight.gone * this.flight.path.every);
  }

  /** scene units between the spacecraft and the plan */
  private get apart(): number {
    return this.craft.position.distanceTo(this.plan.position);
  }

  protected override frameView(duration = 1.8): void {
    this.fit([...FLIGHT.points, MOON, new THREE.Vector3(MOON.x + 12, 4, 6), new THREE.Vector3(MOON.x - 10, -22, 0)], -38 * DEG, 12 * DEG, { duration, margin: 1.12 });
  }

  protected update(app: App, dt: number): void {
    this.repeat(app.tLimit, dt, 4);
    const { path, gone } = this.flight;
    const k = Math.min(gone, app.days / path.every);
    const i = Math.min(path.n - 2, Math.floor(k));
    at(path.points, this.craft.position, 3 * i).lerp(at(path.points, tmp, 3 * i + 3), k - i);
    this.onPlan(app.t, this.plan.position);
    const from = Math.max(0, i - TAIL + 2);
    let n = 0;
    for (let j = from; j <= i; j++) at(path.points, tmp, 3 * j).toArray(this.buf, 3 * n++);
    this.craft.position.toArray(this.buf, 3 * n);
    this.trail.set(this.buf, n + 1);
  }

  private get trip(): number {
    return Math.min(this.flight.off.length - 1, Math.floor(this.app.days / TRIP_DAYS));
  }

  override controls(_app: App, b: Binding[]): HTMLElement[] {
    return [
      segmented<number>('How far off it starts', [[100, '100 km'], [10, '10 km'], [1, '1 km']], () => this.start, (v) => {
        this.fly(v);
        this.replay();
      }, b),
    ];
  }

  override readout(app: App): ReadoutRow[] {
    return [
      { label: 'Trips finished', value: num(Math.floor(app.days / TRIP_DAYS)) },
      { label: 'Off the plan after that trip', value: `${roundKm(this.flight.off[this.trip]!)} km`, color: CRAFT },
    ];
  }

  override clock(app: App): string {
    return `${num(Math.floor(app.days))} days`;
  }

  deeper(_app: App, b: Binding[]): HTMLElement[] {
    return [
      para(`The growth comes from the eigenvalues of the <b>monodromy matrix</b>, which carries a small error through one whole period. The largest is λ = ${num(RATE, 2)}, so the <b>stability index</b> ½(λ + 1/λ) is ${num((RATE + 1 / RATE) / 2, 2)}; HaloKeeping.jl gives ${num(refOrbit.stability_index, 2)}. For the wide loops near L2 it is several hundred.`),
      liveTable(() => this.flight.off.map((d, i) => [`After ${i} trips`, i <= this.trip ? `${roundKm(d)} km` : '…'] as [string, string]).slice(0, 9), b),
      para(`The start is off along the fastest growing direction: with 10 km in place goes ${num(driftSpeed(10), 1)} cm/s in speed. Because the growth is a fixed factor per trip, a ten times smaller error lasts ln 10 / ln λ = ${num(Math.log(10) / Math.log(RATE), 1)} trips longer.`),
      para('The distance is measured at the far end of each trip, from where the plan has the spacecraft at that moment. Near the Moon it is larger for an hour or two, because a small delay means a lot at high speed.'),
    ];
  }

  describe(app: App): string {
    return `The loop beside the Moon, with the planned place marked by a diamond and the real spacecraft by an orange dot. It started ${num(this.start)} km off. After ${num(Math.floor(app.days / TRIP_DAYS))} trips it is ${roundKm(this.flight.off[this.trip]!)} km off the plan.`;
  }
}

const tmp = new THREE.Vector3();

export const driftStep = () => new LeftAlone();
