import * as THREE from 'three';
import type { App } from '../app/App';
import type { ReadoutRow } from '../app/types';
import { fromDays, L_STAR_KM, toDays } from '../physics/cr3bp';
import { cholesky } from '../physics/linalg';
import { CovarianceSeries, passAt } from '../physics/navigation';
import { Rng, sampleGaussian } from '../physics/random';
import { TRIP_DAYS } from '../physics/staying';
import { Dots } from '../scene/dots';
import { FatLine } from '../scene/lines';
import { marker } from '../scene/markers';
import { S } from '../scene/Scene';
import { LiveGraph, type Curve, type GraphSpec, type Mark, type Span } from '../ui/liveGraph';
import { num } from '../ui/format';
import { segmented, type Binding } from '../ui/widgets';
import { files, navigationReady, type Navigation } from './data';
import { FLIGHT, OnLoop } from './onLoop';
import { CRAFT, HK, liveTable, para, POINT, table as plain, type Add } from './step';

type Trial = Navigation['trials'][number];
const PLACES = ['California', 'Spain', 'Australia'];
const N = 300;
/** how many times too large the cloud is drawn */
const MAG = 4000;
const LISTEN = '#93b59a';
const HOUR = fromDays(1 / 24);

/** "110 m", "1.1 km" */
const metres = (km: number) => (km < 0.995 ? `${num(Math.round(km * 100) * 10)} m` : `${num(km, 1)} km`);

/** The best guess of one simulated flight: a cloud that shrinks and grows, and the graph of its size. */
abstract class Guess extends OnLoop {
  protected nav: Navigation | null = null;
  protected trial: Trial | null = null;
  protected series!: CovarianceSeries;
  protected listening = -1;
  /** the flight's own time at the start of this step's picture */
  protected from = 0;
  private dots!: Dots;
  private beam!: FatLine;
  private readonly cov = new Float64Array(6);
  private readonly draws = sampleGaussian(new Rng(7), [0, 0, 0], [1, 0, 0, 0, 1, 0, 0, 0, 1], N);
  protected override readonly nameGap = 34;
  readonly graph: LiveGraph;

  constructor(spec: GraphSpec) {
    super();
    this.graph = new LiveGraph(spec);
  }

  /** Picks the flight for the visitor's choice and sets the clock's limits and the graph. */
  protected abstract choose(): void;
  /** where the dot is on the graph's time axis */
  protected abstract get place(): number;

  protected override build(app: App, add: Add): void {
    super.build(app, add);
    this.nav = null;
    this.trial = null;
    this.beam = add(new FatLine(2, { color: LISTEN, width: 1.4, opacity: 0.8 }));
    this.dots = add(new Dots(N, this.small ? 2.6 : 3.4));
    app.scene.labels.add('← listening from Earth', () => (this.listening >= 0 && !this.small ? tmp.copy(this.craft.position).multiplyScalar(1 - 5 / this.craft.position.length()) : null), 'small', { place: 'above', gap: 8 });
    void navigationReady.then((d) => {
      if (app.chapter !== this) return;
      this.nav = d;
      this.choose();
      app.notify();
    });
  }

  protected find(schedule: string, cutoff: number, phase: number): Trial {
    return this.nav!.trials.find((t) => t.schedule === schedule && t.cutoff_hours === cutoff && Math.abs(t.phase - phase) < 1e-9)!;
  }

  protected take(t: Trial, from: number, length: number): void {
    this.trial = t;
    this.series = new CovarianceSeries(t.t, t.pos_cov, t.vel_sigma);
    this.from = from;
    this.app.tLimit = length;
  }

  /** The size of the guess over a stretch of a flight, km, against x(time). */
  protected curve(t: Trial, from: number, length: number, x: (tau: number) => number): Curve {
    const s = new CovarianceSeries(t.t, t.pos_cov, t.vel_sigma);
    const at = [0, length];
    for (const q of t.t) if (q > from && q < from + length) at.push(q - from - 1e-9, q - from);
    at.sort((a, b) => a - b);
    return { x: at.map(x), y: at.map((q) => s.positionSigmaAt(from + q)) };
  }

  /** Time since the far end of the loop, in the flight's own trip. */
  private along(t: number): number {
    const c = this.trial!.crossings;
    let k = 0;
    while (k < c.length - 1 && c[k + 1]! <= t) k++;
    return t - c[k]!;
  }

  protected update(app: App, dt: number): void {
    if (!this.trial) {
      this.craft.visible = this.beam.visible = false;
      this.dots.draw(0);
      return;
    }
    this.repeat(app.tLimit, dt, 3);
    const t = this.from + Math.min(app.t, app.tLimit);
    this.craft.visible = true;
    this.onPlan(this.along(t), this.craft.position);
    const pass = passAt(this.trial.passes, t, this.trial.tracking.interval);
    this.listening = pass?.station ?? -1;
    this.beam.visible = !!pass;
    const p = this.craft.position;
    // towards the Earth, far off to the left
    if (pass) this.beam.set([p.x, p.y, p.z, 0, 0, 0], 2);
    const c = this.series.positionAt(t, this.cov);
    const l = cholesky([c[0]!, c[1]!, c[2]!, c[1]!, c[3]!, c[4]!, c[2]!, c[4]!, c[5]!], 3);
    const k = (MAG * S) / L_STAR_KM;
    for (let i = 0; i < N; i++) {
      const [a, b, d] = [this.draws[3 * i]!, this.draws[3 * i + 1]!, this.draws[3 * i + 2]!];
      const x = l[0]! * a;
      const y = l[3]! * a + l[4]! * b;
      const z = l[6]! * a + l[7]! * b + l[8]! * d;
      this.dots.put(i, p.x + k * x, p.y + k * z, p.z - k * y, ORANGE, 0.7);
    }
    this.dots.draw(N);
    this.graph.at(this.place);
  }

  /** How far off the guess typically is now, km. */
  protected get sigma(): number {
    return this.trial ? this.series.positionSigmaAt(this.from + Math.min(this.app.t, this.app.tLimit)) : 0;
  }
  /** and its speed, mm/s */
  protected get speedSigma(): number {
    return this.trial ? this.series.velocityAt(this.from + Math.min(this.app.t, this.app.tLimit)) : 0;
  }

  protected get who(): string {
    return this.listening < 0 ? 'nobody' : PLACES[this.listening]!;
  }
}

const TRIP = FLIGHT.table.period;

class Tightens extends Guess {
  id = 'guess';
  title = 'The guess tightens and loosens';
  body = [
    'A computer combines all the measurements with the laws of motion. The result is a best guess, with a small cloud around it.',
    'While an antenna listens, the cloud shrinks. When nobody listens it grows again, and close to the Moon it grows fastest.',
    'The <b>graph</b> tells the same story. When its dot is high, the guess is poor; when it is low, the guess is good.',
  ];
  action = '<b>Listen all the time</b> instead of three times a trip, and compare with the grey curve.';
  lead = 'So a push should use fresh news. What if the news is a day old?';
  limits = `One simulated flight, with the antennas listening for three stretches of 8 hours in each trip, or all the time until a day before the next push. The cloud is drawn ${num(MAG)} times too large.`;
  sources = [HK];
  protected override pace = 0.35;
  private often = false;

  constructor() {
    super({
      title: 'How far off the guess is',
      aria: 'Graph of the typical error of the best guess, in kilometres, over one trip of six and a half days. It falls while an antenna listens and rises in between, highest at the pass over the Moon.',
      xName: 'days since the far end of the loop',
      yName: 'typical error (km)',
      x: [0, TRIP_DAYS],
      y: [0, 1.2],
      xTicks: [0, 1, 2, 3, 4, 5, 6],
      yTicks: [0, 0.2, 0.4, 0.6, 0.8, 1, 1.2],
      tick: (v) => String(v),
      spans: 'an antenna listens',
    });
  }

  protected override build(app: App, add: Add): void {
    super.build(app, add);
    this.often = false;
    this.note(`The Moon and the loop are to scale. The cloud is drawn ${num(MAG)} times too large.`);
  }

  protected choose(): void {
    const [few, all] = [this.find('three', 24, 0), this.find('continuous', 24, 0)];
    const t = this.often ? all : few;
    const start = t.crossings[2]!;
    this.take(t, start, TRIP);
    const day = (tau: number) => toDays(tau);
    const spans: Span[] = t.passes.filter((p) => p.stop > start && p.start < start + TRIP).map((p) => [Math.max(0, day(p.start - start)), Math.min(TRIP_DAYS, day(p.stop - start))]);
    const marks: Mark[] = [{ x: TRIP_DAYS / 2, label: 'closest to the Moon' }];
    this.graph.set(this.curve(t, start, TRIP, day), { before: this.often ? this.curve(few, few.crossings[2]!, TRIP, day) : null, marks, spans });
  }

  protected get place(): number {
    return Math.min(TRIP_DAYS, this.app.days);
  }

  protected override update(app: App, dt: number): void {
    super.update(app, dt);
    this.graph.setCaption(this.listening >= 0 ? `${this.who} listens: the guess ${this.often ? 'stays tight' : 'tightens'}.` : 'Nobody listens: the guess loosens.');
  }

  override controls(_app: App, b: Binding[]): HTMLElement[] {
    return [
      segmented<string>('The antennas listen', [['few', 'three times a trip'], ['all', 'all the time']], () => (this.often ? 'all' : 'few'), (v) => {
        this.often = v === 'all';
        if (this.nav) this.choose();
        this.replay();
      }, b),
    ];
  }

  override readout(): ReadoutRow[] {
    return [
      { label: 'Listening now', value: this.who, color: LISTEN },
      { label: 'Typical error of the guess', value: this.trial ? metres(this.sigma) : '…', color: CRAFT },
    ];
  }

  deeper(_app: App, b: Binding[]): HTMLElement[] {
    return [
      para('The computer runs a <b>Kalman filter</b>. It carries the estimate and its <b>covariance</b> along with the equations of motion, and corrects both with every measurement. The graph shows one standard deviation per axis, averaged over the three axes.'),
      liveTable(() => [
        ['Position error (1σ per axis)', this.trial ? `${num(this.sigma, 3)} km` : '…'],
        ['Velocity error (1σ per axis)', this.trial ? `${num(this.speedSigma, 1)} mm/s` : '…'],
      ], b),
      para('The Moon stretches the cloud at the pass as in the step on the banana, and it does so faster in speed than in place. Each braking of the wheels adds an unmeasured nudge, which shows as a new rise in the curve.'),
      para('Before each push the filter gets no data for 24 hours, because the push has to be planned. That is why the curve rises at the end of the trip.'),
      para('The full scene below shows the same filter for five trips with every schedule, the antennas and the ellipsoid of the covariance.'),
    ];
  }

  describe(): string {
    return `The loop beside the Moon with a cloud around the spacecraft, drawn ${num(MAG)} times too large, and a graph of the error over one trip. ${this.listening >= 0 ? `${this.who} is listening.` : 'Nobody is listening.'} The guess is typically ${metres(this.sigma)} off.`;
  }
}

/** hours shown before and after the push */
const BEFORE = 30;
const AFTER = 6;

class OldNews extends Guess {
  id = 'late';
  title = 'Old news makes a bad push';
  body = [
    'A push is planned ahead, and planning takes time. Often the antennas stop a whole day before it.',
    'Here the push comes a day after the pass over the Moon. The last news is then from the pass itself. Since then the Moon has stretched the error, and the wheels have been braked three times with nobody listening.',
    'The guess of the speed is more than three times worse than with fresh news, and the push is aimed with it.',
  ];
  action = '<b>Listen until four hours before</b> the push instead.';
  lead = 'A few antennas on Earth cannot listen to everybody. Could the Moon have its own system?';
  limits = `One simulated flight for each choice. The antennas listen all the time until the news stops. The cloud is drawn ${num(MAG)} times too large.`;
  sources = [HK];
  protected override pace = 3 / 24;
  private cutoff: 24 | 4 = 24;
  private readonly spot = marker(POINT, 0.02);

  constructor() {
    super({
      title: 'How far off the guess is',
      aria: 'Graph of the typical error of the best guess, in kilometres, from 30 hours before a push to 6 hours after it. After the last news it climbs until the push.',
      xName: 'hours before (−) and after the push',
      yName: 'typical error (km)',
      x: [-BEFORE, AFTER],
      y: [0, 0.8],
      xTicks: [-30, -24, -18, -12, -6, 0, 6],
      yTicks: [0, 0.2, 0.4, 0.6, 0.8],
      spans: 'an antenna listens',
    });
  }

  protected override build(app: App, add: Add): void {
    super.build(app, add);
    this.cutoff = 24;
    add(this.sized(this.spot, 24));
    this.onPlan(0.65 * TRIP, this.spot.position);
    app.scene.labels.add('push', () => this.spot.position, 'small', DOT_LEFT);
    this.note(`The Moon and the loop are to scale. The cloud is drawn ${num(MAG)} times too large.`);
  }

  protected choose(): void {
    const length = (BEFORE + AFTER) * HOUR;
    const get = (c: 24 | 4) => {
      const t = this.find('continuous', c, 0.65);
      return { t, from: t.burns[2]! - BEFORE * HOUR };
    };
    const x = (tau: number) => tau / HOUR - BEFORE;
    const { t, from } = get(this.cutoff);
    this.take(t, from, length);
    const spans: Span[] = t.passes.filter((p) => p.stop > from && p.start < from + length).map((p) => [Math.max(-BEFORE, x(p.start - from)), Math.min(AFTER, x(p.stop - from))]);
    const other = get(24);
    this.graph.set(this.curve(t, from, length, x), {
      before: this.cutoff === 4 ? this.curve(other.t, other.from, length, x) : null,
      marks: [{ x: -0.15 * TRIP_DAYS * 24, label: 'closest to the Moon' }, { x: 0, label: 'push' }],
      spans,
    });
  }

  protected get place(): number {
    return Math.min(AFTER, this.hours);
  }

  private get hours(): number {
    return Math.min(BEFORE + AFTER, this.app.days * 24) - BEFORE;
  }

  protected override frameView(duration = 1.8): void {
    const pts = FLIGHT.points.filter((p) => p.y > this.spot.position.y - 2.5);
    this.fit([...pts, new THREE.Vector3(MOON_X, 1.6, 0)], -38 * (Math.PI / 180), 8 * (Math.PI / 180), { duration, margin: 1.16 });
  }

  protected override update(app: App, dt: number): void {
    super.update(app, dt);
    const h = this.hours;
    this.graph.setCaption(h >= 0 ? 'The push is done, and the antennas listen again.' : h > -this.cutoff ? 'No more news: the guess gets worse.' : 'The antennas still listen.');
  }

  override controls(_app: App, b: Binding[]): HTMLElement[] {
    return [
      segmented<number>('The last news before the push is', [[24, 'a day old'], [4, 'four hours old']], () => this.cutoff, (v) => {
        this.cutoff = v as 24 | 4;
        if (this.nav) this.choose();
        this.replay();
      }, b),
    ];
  }

  override readout(): ReadoutRow[] {
    return [
      { label: 'Typical error in place', value: this.trial ? metres(this.sigma) : '…', color: CRAFT },
      { label: 'Typical error in speed', value: this.trial ? `${num(this.speedSigma, 1)} mm/s` : '…' },
    ];
  }

  override clock(): string {
    return `${num(Math.abs(this.hours))} h ${this.hours < 0 ? 'before' : 'after'} the push`;
  }

  deeper(): HTMLElement[] {
    const row = this.nav ?? files.navigation;
    const f = row?.filter.rows.find((r) => r.phase === 0.65);
    const know = (c: number) => row?.trials.find((t) => t.schedule === 'continuous' && t.cutoff_hours === c && t.phase === 0.65)?.knowledge_at_burns[2];
    const cell = (c: number): string[] => {
      const k = know(c);
      return k ? [metres(k.pos_km), `${num(k.vel_mmps, 1)} mm/s`] : ['…', '…'];
    };
    return [
      para('The time between the last measurement and the burn is the <b>data cutoff</b>. The numbers are one standard deviation per axis at the moment of the push.'),
      plain(['Data cutoff', 'Position', 'Velocity'], [['24 hours', ...cell(24)], ['4 hours', ...cell(4)]]),
      para(`Why push here at all? With errors of a fixed size, a day after the Moon is the cheapest place on the whole loop. With the filter in the loop and a 24 hour cutoff the picture turns round: over a year a push here costs ${f ? num(f.ekf_to_apolune.value, 2) : '…'} times as much as one at the far end.`),
      para('With a 4 hour cutoff the antennas listen through all three brakings near the Moon, only the one just before the push is missed, and the penalty goes away. A push at the far end avoids the problem, because by then the antennas have listened for days after the pass.'),
      para('<a href="?step=guess&full">The full scene in the last step</a> has both cutoffs and both places for the push, over five trips.'),
    ];
  }

  describe(): string {
    return `The part of the loop near the Moon, with the place of the push marked a day after the pass, and a graph of the error. It is ${this.clock()}. The last news before the push is ${this.cutoff === 24 ? 'a day' : 'four hours'} old, and the guess is typically ${metres(this.sigma)} and ${num(this.speedSigma, 1)} millimetres per second off.`;
  }
}

const DOT_LEFT = { gap: 13 };
const MOON_X = FLIGHT.points.reduce((a, p) => (p.y > a.y ? p : a)).x;
const ORANGE = new THREE.Color(CRAFT);
const tmp = new THREE.Vector3();

export const guessStep = () => new Tightens();
export const lateStep = () => new OldNews();
