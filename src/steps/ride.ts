import * as THREE from 'three';
import type { App } from '../app/App';
import { nrhoTable } from '../chapters/common';
import { fromDays, toDays } from '../physics/cr3bp';
import { FatLine } from '../scene/lines';
import { marker } from '../scene/markers';
import { num } from '../ui/format';
import { checkbox, segmented, type Binding } from '../ui/widgets';
import { at, CONSTANTS, CRAFT, DEG, DOT, EARTH, HK, MOON, para, StepBase, type Add } from './step';

/** a trail sample every 45 minutes, for two trips of the Moon */
const EVERY = fromDays(1 / 32);
const KEEP = 1750;
const TURN = 3;
const OLD = 2.5;

interface Sample {
  p: THREE.Vector3;
  /** how far the picture was turned when it was drawn */
  turned: number;
  /** drawn before the last change of view */
  old: boolean;
}

/** The same flight drawn from outside, and by someone who turns with the Moon. */
class Ride extends StepBase {
  id = 'ride';
  title = 'Ride along with the Moon';
  body = [
    'Seen from outside, the Moon circles the Earth in 27 days, and this spacecraft weaves along beside it. Its orange line is hard to make sense of.',
    'Now turn with the Moon, like a passenger on a merry-go-round watching the horse next to them. The Moon stands still, and the same flight turns out to be <b>one small loop</b>.',
    'So there are paths that stay near the Moon. The next steps show where they come from, always in this view.',
  ];
  action = '<b>Press “Ride with the Moon”</b> and watch what becomes of the orange line. The stars turn now, because you do.';
  lead = 'In this view, can a spacecraft simply stand still beside the Moon?';
  limits = 'The Moon’s path is a circle here; the real one is slightly oval. The two views show the same motion at the same moment. Only the camera’s turning differs.';
  sources = [HK, CONSTANTS];
  protected override pace = 2;

  private ride = false;
  private centred = false;
  /** how far the picture is turned from the view that rides along */
  private turned = 0;
  private ease: { from: number; to: number; rate: number; start: number } | null = null;
  private switched = -1e9;
  private last = 0;
  private next = 0;
  private samples: Sample[] = [];
  private readonly craft = marker(CRAFT, 0.03);
  private trail!: FatLine;
  private moonTrail!: FatLine;
  private readonly buf = new Float32Array(3 * KEEP);
  private readonly buf2 = new Float32Array(3 * KEEP);
  private readonly col = new Float32Array(3 * KEEP);
  private readonly col2 = new Float32Array(3 * KEEP);
  private readonly s = new Float64Array(6);

  protected build(app: App, add: Add): void {
    this.ride = this.centred = false;
    this.turned = this.last = this.next = 0;
    this.ease = null;
    this.switched = -1e9;
    this.samples = [];
    app.scene.sunFixed = false;
    this.moonTrail = add(new FatLine(KEEP, { vertexColors: true, width: 1.2 }));
    this.trail = add(new FatLine(KEEP, { vertexColors: true, width: 2 }));
    add(this.sized(this.craft, 42));
    const world = (o: THREE.Object3D) => () => o.getWorldPosition(new THREE.Vector3());
    app.scene.labels.add('Earth', world(app.scene.earth), '', { place: 'below', radius: () => 1.7 });
    app.scene.labels.add('Moon', world(app.scene.moon), '', { radius: () => 0.8 });
    app.scene.labels.add('spacecraft', world(this.craft), 'craft', { place: 'below', ...DOT });
    this.note('True sizes and distances. The spacecraft is a dot, and the stars are made up.');
  }

  protected frameView(duration = 1.8): void {
    if (this.centred) return this.fit(ring(24, -19, 4), 0, 28 * DEG, { duration });
    if (this.ride) return this.fit([EARTH, new THREE.Vector3(112, 6, 0), new THREE.Vector3(100, -20, 0)], -24 * DEG, 10 * DEG, { duration, margin: 1.12 });
    this.fit(ring(106, -14, 0), 0, 30 * DEG, { duration });
  }

  private view(ride: boolean): void {
    if (ride === this.ride) return;
    const app = this.app;
    this.ride = ride;
    this.leaveLine();
    if (ride) {
      this.centred = false;
      // come to rest smoothly with the Moon on the right, turning about as far as it would have
      const rate = app.playing ? fromDays(this.pace) : 0;
      const to = 2 * Math.PI * Math.round((this.turned + (rate * TURN) / 2) / (2 * Math.PI));
      this.ease = { from: this.turned, to, rate, start: performance.now() };
    } else this.ease = null;
    this.frameView(TURN);
  }

  /** Lets the line drawn so far fade away. */
  private leaveLine(): void {
    this.samples = this.samples.filter((q) => !q.old || performance.now() - this.switched < 1000 * OLD);
    for (const q of this.samples) q.old = true;
    this.switched = performance.now();
  }

  protected update(app: App): void {
    if (!this.touched && !this.ride && app.days > 36) this.view(true);
    const before = this.turned;
    const passed = app.t - this.last;
    this.last = app.t;
    if (this.ease) {
      const u = Math.min(1, (performance.now() - this.ease.start) / 1000 / TURN);
      const { from, to, rate } = this.ease;
      this.turned = from + (to - from) * u * u * (3 - 2 * u) + rate * TURN * u * (1 - u) ** 2;
      if (u >= 1) {
        this.ease = null;
        // the line drawn while the view was still slowing down is neither one nor the other
        this.leaveLine();
      }
    } else if (!this.ride) this.turned += passed;
    const orbit = nrhoTable();
    for (; this.next <= app.t; this.next += EVERY) {
      orbit.stateAt(this.next, this.s);
      const k = passed > 0 ? 1 - (app.t - this.next) / passed : 1;
      this.samples.push({ p: at(this.s), turned: before + (this.turned - before) * Math.max(0, k), old: false });
      if (this.samples.length > KEEP - 1) this.samples.shift();
    }
    orbit.stateAt(app.t, this.s);
    at(this.s, this.craft.position);
    const scene = app.scene;
    scene.spin = this.turned;
    scene.turnStars(this.turned - app.t);
    if (this.centred) scene.world.position.copy(MOON).applyAxisAngle(UP, this.turned).negate();
    else scene.world.position.set(0, 0, 0);
    // the line keeps the shape it had on the screen, so undo the turning since each sample was drawn
    const fade = Math.max(0, 1 - (performance.now() - this.switched) / 1000 / OLD);
    let n = 0;
    const put = (p: THREE.Vector3, turned: number, light: number) => {
      const pin = this.centred ? MOON : ZERO;
      const c = Math.cos(turned - this.turned);
      const s = Math.sin(turned - this.turned);
      const lay = (buf: Float32Array, q: THREE.Vector3) => buf.set([pin.x + c * (q.x - pin.x) + s * q.z, q.y, c * q.z - s * (q.x - pin.x)], 3 * n);
      lay(this.buf, p);
      lay(this.buf2, MOON);
      this.col.set([ORANGE.r * light, ORANGE.g * light, ORANGE.b * light], 3 * n);
      this.col2.set([PALE.r * light, PALE.g * light, PALE.b * light], 3 * n);
      n++;
    };
    for (let i = 0; i < this.samples.length; i++) {
      const q = this.samples[i]!;
      if (q.old && fade === 0) continue;
      const age = (this.samples.length - 1 - i) / KEEP;
      put(q.p, q.turned, (0.1 + 0.9 * (1 - age) ** 1.4) * (q.old ? fade : 1));
    }
    put(this.craft.position, this.turned, 1);
    this.trail.set(this.buf, n, this.col);
    this.moonTrail.set(this.buf2, n, this.col2);
  }

  override rateScale(): number {
    return this.ride && !this.ease ? 0.6 : 1;
  }

  override controls(app: App, b: Binding[]): HTMLElement[] {
    return [
      segmented<string>('How you watch', [['out', 'From outside'], ['ride', 'Ride with the Moon']], () => (this.ride ? 'ride' : 'out'), (v) => ((this.touched = true), this.view(v === 'ride'), app.notify()), b),
    ];
  }

  deeper(app: App, b: Binding[]): HTMLElement[] {
    const T = nrhoTable().period;
    return [
      para(`The view that rides along is the <b>rotating frame</b> of the Earth and the Moon. It turns once in ${num(toDays(2 * Math.PI), 1)} days about their centre of mass, which lies inside the Earth. From outside you see an inertial frame.`),
      checkbox('Look from outside, but keep the Moon in the middle', () => this.centred, (v) => {
        this.touched = true;
        if (v && this.ride) this.view(false);
        this.centred = v;
        this.samples = [];
        this.next = app.t;
        this.frameView(0);
        app.notify();
      }, b),
      para(`With the Moon in the middle, the loop keeps its direction to the Earth and so turns with it, drawing a rosette. One trip round the loop takes ${num(toDays(T), 2)} days.`),
      para('In the turning frame the equations of motion gain two terms, the Coriolis and centrifugal accelerations:'),
      para('ẍ − 2ẏ = ∂U/∂x &nbsp; ÿ + 2ẋ = ∂U/∂y &nbsp; z̈ = ∂U/∂z', 'formula'),
      para('U = ½(x² + y²) + (1 − μ)/r₁ + μ/r₂, &nbsp; μ = 0.01215', 'formula'),
      para('The full scene behind the <a href="?step=walls&full">last step</a> has the same flight in both frames, with its energy.'),
    ];
  }

  describe(): string {
    return this.ride
      ? 'The view turns with the Moon. The Earth on the left and the Moon on the right stand still, the stars turn, and the spacecraft goes round one closed loop beside the Moon.'
      : `Seen from outside: the Moon circles the ${this.centred ? 'picture’s edge as the Earth does, and the spacecraft draws a rosette round the Moon' : 'Earth, and the spacecraft’s orange line weaves along the Moon’s path'}.`;
  }
}

const UP = new THREE.Vector3(0, 1, 0);
const ZERO = new THREE.Vector3();
const ORANGE = new THREE.Color(CRAFT);
const PALE = new THREE.Color('#6d7276');
/** Points around a circle, with some room below and above, to aim the camera at. */
const ring = (r: number, low: number, high: number) => Array.from({ length: 24 }, (_, i) => new THREE.Vector3(r * Math.cos((i * Math.PI) / 12), i % 2 ? low : high, r * Math.sin((i * Math.PI) / 12)));

export const rideStep = () => new Ride();
