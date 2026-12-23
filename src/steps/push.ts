import * as THREE from 'three';
import type { App } from '../app/App';
import type { ReadoutRow } from '../app/types';
import sk from '../data/stationkeeping.json';
import type tracksFile from '../data/stationkeeping_tracks.json';
import { L_STAR_KM } from '../physics/cr3bp';
import { BRAKES, TRIP_DAYS, TRIPS_A_YEAR, YEAR_MPS, yearWithout, type Cause } from '../physics/staying';
import { TrialPlayback, type Trial } from '../physics/stationkeeping';
import { FatLine } from '../scene/lines';
import { marker } from '../scene/markers';
import { prefersReducedMotion, S } from '../scene/Scene';
import { num } from '../ui/format';
import { segmented, slider, type Binding } from '../ui/widgets';
import { FLIGHT, OnLoop } from './onLoop';
import { CRAFT, HK, liveTable, para, POINT, table as plain, type Add } from './step';

type Tracks = typeof tracksFile;
/** how many times larger than life the distance from the plan is drawn */
const MAG = 200;
const RUN = sk.runs.find((r) => r.phase === 0)!;
const TRIPS = 50;
/** mean speed change of one push, cm/s */
const PUSH = (100 * YEAR_MPS) / TRIPS_A_YEAR;
/** a football pitch, m */
const PITCH = 105;
const HOURS = PITCH / (PUSH / 100) / 3600;
const FULL = '<a href="?step=push&full">the full scene in the step on pushes</a>';

let tracks: Tracks | null = null;

/** The flight of one simulated spacecraft over a year, with its pushes. */
export class Push extends OnLoop {
  id = 'push';
  title = 'A small push keeps it there';
  body = [
    'So nobody waits. Once per trip, at the far end where the spacecraft is slow, its engine gives one tiny push that steers it back towards the plan.',
    `An average push changes its speed by ${num(PUSH, 1)} centimetres per second. At that speed you would need about ${HOURS < 1.5 || HOURS > 2.5 ? num(HOURS) : 'two'} hours for the length of a football pitch.`,
    `A whole year of pushes adds up to ${num(YEAR_MPS, 2)} metres per second. You walk faster than that.`,
  ];
  action = '<b>Drag through the year.</b> The error keeps coming back, and each push takes it down again.';
  lead = 'If the loop nearly closes by itself, what are the pushes for?';
  limits = `One of 1,000 simulated spacecraft, sampled every six hours, with its distance from the plan drawn ${MAG} times too large. The numbers in the text are means over all 1,000.`;
  sources = [HK, { text: 'how the pushes are planned', href: 'https://github.com/OrbitAR7/HaloKeeping.jl#findings' }];
  protected override pace = 2;

  private readonly play = new TrialPlayback(RUN.trials[0] as Trial, sk.reference_period);
  private trail!: FatLine;
  private readonly plan = marker(POINT, 0.02);
  private readonly flash = marker('#efe3cd', 0.05, 0);
  private count = -1;
  private flashAge = 9;
  private readonly buf = new Float32Array(3 * 40);
  private readonly dev = new THREE.Vector3();

  protected override build(app: App, add: Add): void {
    super.build(app, add);
    if (!tracks) void import('../data/stationkeeping_tracks.json').then((m) => (tracks = (m as unknown as { default: Tracks }).default));
    this.count = -1;
    this.flashAge = 9;
    this.trail = add(new FatLine(2, { color: CRAFT, width: 1.4, opacity: 0.7 }));
    add(this.sized(this.plan, 22));
    add(this.flash);
    app.scene.labels.add('push', () => (this.flashAge < 1.2 ? this.flash.position : null), 'small', { place: 'below', gap: 12 });
    app.tLimit = Math.min(this.play.trial.t_end, TRIPS * FLIGHT.table.period);
    this.note(`The Moon and the loop are to scale. The distance from the plan (pale dot) is drawn ${MAG} times too large.`);
  }

  /** Distance from the plan at a time: scene vector, magnified. */
  private off(t: number, out: THREE.Vector3): THREE.Vector3 {
    const tr = tracks?.runs.find((r) => r.phase === 0)?.trials[0];
    if (!tr) return out.set(0, 0, 0);
    const u = Math.max(0, Math.min(tr.n - 1.001, t / tracks!.step - tr.k0));
    const i = Math.floor(u);
    const c = (k: number) => tr.dev[3 * i + k]! + (u - i) * (tr.dev[3 * i + 3 + k]! - tr.dev[3 * i + k]!);
    return out.set(c(0), c(2), -c(1)).multiplyScalar((tracks!.dev_unit_km / L_STAR_KM) * S * MAG);
  }

  protected update(app: App, dt: number): void {
    this.repeat(app.tLimit, dt, 4);
    this.onPlan(this.play.referencePhaseTime(app.t), this.plan.position);
    this.off(app.t, this.dev);
    this.craft.position.copy(this.plan.position).add(this.dev);
    this.plan.position.toArray(this.buf, 0);
    this.craft.position.toArray(this.buf, 3);
    this.trail.set(this.buf, 2);
    const n = this.play.burnsUpTo(app.t);
    this.flashAge += dt;
    if (n !== this.count) {
      if (n > this.count) this.flashAge = 0;
      this.count = n;
      this.flash.position.copy(this.craft.position);
    }
    const a = Math.min(1, this.flashAge / 1.2);
    (this.flash.material as THREE.SpriteMaterial).opacity = prefersReducedMotion() ? 0 : 0.75 * (1 - a);
    this.flash.scale.setScalar(0.06 + 0.05 * a);
  }

  override controls(app: App, b: Binding[]): HTMLElement[] {
    return [
      slider('Day of the year', 0, Math.floor(TRIPS * TRIP_DAYS), 1, () => app.days, (v) => {
        app.playing = false;
        app.t = (v / TRIP_DAYS) * FLIGHT.table.period;
        app.notify();
      }, (v) => num(Math.round(v)), b).root,
    ];
  }

  override readout(app: App): ReadoutRow[] {
    const n = this.play.burnsUpTo(app.t);
    return [
      { label: 'Pushes so far', value: num(n) },
      { label: 'Distance from the plan', value: `${num((this.dev.length() / S / MAG) * L_STAR_KM)} km`, color: CRAFT },
      { label: 'The latest push', value: n ? `${num(this.play.trial.dv_mps[n - 1]! * 100, 1)} cm/s` : '…' },
      { label: 'All pushes together', value: `${num(this.play.dvUpTo(app.t), 2)} m/s` },
    ];
  }

  override clock(app: App): string {
    return `Day ${num(Math.floor(app.days))}`;
  }

  deeper(app: App, b: Binding[]): HTMLElement[] {
    return [
      para(`Engineers call this <b>stationkeeping</b>, a speed change <b>delta-v</b> (Δv), and the far end of the loop <b>apolune</b>. Each push aims at the next passes rather than at the plan itself: it only has to stop the part of the error that grows.`),
      liveTable(() => [
        ['Δv per year at this rate', app.t > 0 ? `${num(this.play.annualised(app.t), 2)} m/s` : '…'],
        ['Mean of 1,000 spacecraft', `${num(YEAR_MPS, 3)} m/s`],
      ], b),
      para('The full scene below replays eight of these spacecraft with every push, moves the push to other places on the loop, pushes less often, and adds the filter that has to find out where the spacecraft is.'),
    ];
  }

  describe(app: App): string {
    return `The loop beside the Moon with the planned place as a pale dot and the spacecraft as an orange one, its distance from the plan drawn ${MAG} times too large. Day ${num(Math.floor(app.days))}: ${num(this.play.burnsUpTo(app.t))} pushes so far, ${num(this.play.dvUpTo(app.t), 2)} metres per second together.`;
  }
}

/** the four places on a trip where the wheels are braked, and when they last were (0 to 1 of the trip) */
const SPOTS = [...BRAKES].sort((a, b) => a - b);

class Wheels extends OnLoop {
  id = 'wheels';
  title = 'The spacecraft pushes itself off';
  body = [
    'To turn, a spacecraft spins wheels inside it: the wheel goes one way, the spacecraft the other. Over the days the wheels have to spin faster and faster to hold it steady.',
    'Before they reach their limit they are braked, and small thrusters hold the spacecraft meanwhile. Each time, these thrusters also nudge it a little off its path.',
    'Most of the year’s pushes make up for those nudges.',
  ];
  action = '<b>Take one cause away.</b> Which one costs more?';
  lead = 'The rest is the price of not knowing exactly where it is. So how do we find out?';
  limits = 'The close-up of the spacecraft is a sketch, and its wheel speed is not to scale. The brakings are at the four places used in the simulations, four in every trip. What is left without one cause is worked out from the linear theory, in which independent causes add up as squares.';
  sources = [HK];
  protected override pace = 0.6;

  private cause: Cause | null = null;
  private body3!: THREE.Group;
  private wheel!: THREE.Group;
  private puffs: THREE.Sprite[] = [];
  private spots: THREE.Sprite[] = [];
  private turned = 0;
  private readonly home = new THREE.Vector3();

  protected override build(app: App, add: Add): void {
    super.build(app, add);
    this.cause = null;
    this.turned = 0;
    this.spots = SPOTS.map((p) => {
      const m = add(this.sized(marker(SHOVE, 0.02), 26));
      this.onPlan(p * FLIGHT.table.period, m.position);
      return m;
    });
    const sketch = craftSketch();
    this.body3 = add(sketch.body);
    this.wheel = sketch.wheel;
    this.puffs = sketch.puffs;
    app.scene.labels.add('wheels braked', () => this.spots[1]!.position, 'small', { place: 'above', gap: 14 });
    app.scene.labels.add('and once here', () => this.spots[3]!.position, 'small', { place: 'below', gap: 14 });
    app.scene.labels.add('the spacecraft, close up', () => tmp.copy(this.home).setY(this.home.y - (this.small ? 4 : 2.1)), 'small', { place: 'below', gap: 4 });
    this.note('The Moon and the loop are to scale. The close-up is a sketch, and the nudges are too small to see.');
  }

  protected override frameView(duration = 1.8): void {
    super.frameView(duration);
    // beside the loop, in the plane of the picture
    const right = tmp.set(Math.cos(-38 * (Math.PI / 180)), 0, -Math.sin(-38 * (Math.PI / 180)));
    this.home.set(MOON_LOW.x, -9, 0).addScaledVector(right, this.small ? -14 : -8.5);
    this.body3.position.copy(this.home);
    this.body3.scale.setScalar(this.small ? 2.1 : 1);
  }

  protected update(app: App, dt: number): void {
    this.onPlan(app.t, this.craft.position);
    const phase = (app.t / FLIGHT.table.period) % 1;
    // time since the last braking, and until the next, as a share of the trip
    const last = [...SPOTS].reverse().find((p) => p <= phase) ?? SPOTS[3]! - 1;
    const next = SPOTS.find((p) => p > phase) ?? SPOTS[0]! + 1;
    const since = phase - last;
    const active = since < 0.018 && this.cause !== 'wheels';
    const filled = Math.min(1, (phase - last) / (next - last));
    if (app.playing) this.turned += dt * (1.5 + 13 * filled);
    this.wheel.rotation.y = this.turned;
    // the nudge itself, drawn large on the sketch
    const jolt = active ? Math.sin((Math.PI * since) / 0.018) : 0;
    this.body3.position.copy(this.home).addScaledVector(UP, 0.35 * jolt);
    this.puffs.forEach((p) => ((p.material as THREE.SpriteMaterial).opacity = 0.7 * jolt));
    this.spots.forEach((m, i) => {
      m.visible = this.cause !== 'wheels';
      (m.material as THREE.SpriteMaterial).opacity = active && last === SPOTS[i] ? 1 : 0.55;
    });
  }

  override controls(_app: App, b: Binding[]): HTMLElement[] {
    return [
      segmented<string>('Imagine a year without', [['', 'nothing'], ['wheels', 'the nudges'], ['knowing', 'position errors']], () => this.cause ?? '', (v) => {
        this.cause = (v || null) as Cause | null;
        this.app.notify();
      }, b),
    ];
  }

  override readout(): ReadoutRow[] {
    return [
      { label: 'A year of pushes', value: `${num(YEAR_MPS, 2)} m/s` },
      ...(this.cause ? [{ label: this.cause === 'wheels' ? 'Without the nudges' : 'If we knew exactly where it is', value: `${num(yearWithout(this.cause), 2)} m/s`, color: CRAFT }] : []),
    ];
  }

  deeper(): HTMLElement[] {
    return [
      para('Pressure of sunlight and the uneven pull of the Moon twist the spacecraft all the time. The reaction wheels soak up that angular momentum until they saturate, and a <b>desaturation</b> dumps it with thrusters that are never perfectly balanced. What is left over is an unplanned Δv.'),
      plain(
        ['Cause, on its own', 'Δv per year', 'Share'],
        sk.attribution.rows.map((r) => [r.source, `${num(r.mc_mean.value, 3)} m/s`, r.share.replace(/ \(.*/, '')]),
      ),
      para('The costs are means of 1,000 simulated spacecraft each. The shares are of the squares, which is how independent causes add up; the costs themselves do not add up to the total.'),
      para(`Everything about the pushes, with the places of the four desaturations on the loop, is in ${FULL}.`),
    ];
  }

  describe(): string {
    return `The loop beside the Moon with four marked places where the spinning wheels are braked: three close to the Moon and one just before the far end. Next to it a sketch of the spacecraft with a wheel that spins up and is braked. A year of pushes costs ${num(yearWithout(this.cause), 2)} metres per second${this.cause === 'wheels' ? ' without the nudges from braking' : this.cause ? ' if the position were known exactly' : ''}.`;
  }
}

const SHOVE = '#c9b27c';
const UP = new THREE.Vector3(0, 1, 0);
const MOON_LOW = FLIGHT.points[0]!;
const tmp = new THREE.Vector3();

/** A box with two solar panels, an open wheel on top and two thrusters below. */
function craftSketch(): { body: THREE.Group; wheel: THREE.Group; puffs: THREE.Sprite[] } {
  const body = new THREE.Group();
  const grey = new THREE.MeshStandardMaterial({ color: 0xb9b7b0, roughness: 0.8 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x55606b, roughness: 0.7, emissive: 0x20262c });
  const tan = new THREE.MeshStandardMaterial({ color: 0xc9b27c, roughness: 0.7, emissive: 0x2a2415 });
  const box = (w: number, t: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, t, d), m);
    b.position.set(x, y, z);
    return b;
  };
  body.add(box(1.3, 1.3, 1.3, grey), box(2.1, 0.06, 1.1, dark, -1.85), box(2.1, 0.06, 1.1, dark, 1.85));
  const wheel = new THREE.Group();
  wheel.position.y = 0.95;
  wheel.add(new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.1, 12, 40).rotateX(Math.PI / 2), tan), box(1.2, 0.08, 0.1, tan), box(0.1, 0.08, 1.2, tan));
  body.add(wheel);
  const puffs = [-0.45, 0.45].map((x) => {
    const p = marker('#e8e2d4', 0.05, 0);
    p.material.sizeAttenuation = true;
    p.scale.setScalar(1.6);
    p.position.set(x, -1.05, 0);
    body.add(p);
    return p;
  });
  body.rotation.set(0.35, -0.5, 0);
  return { body, wheel, puffs };
}

export const pushStep = () => new Push();
export const wheelsStep = () => new Wheels();
