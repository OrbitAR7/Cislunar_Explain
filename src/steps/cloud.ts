import * as THREE from 'three';
import type { App } from '../app/App';
import type { ReadoutRow } from '../app/types';
import { fromDays, toKm } from '../physics/cr3bp';
import { CLOUD_KM, CLOUD_MPS, CloudFilm, cloudShape, HALF_TRIP_H, type CloudShape } from '../physics/staying';
import { heightKm, MOON_X } from '../physics/tour';
import { Dots } from '../scene/dots';
import { FatLine } from '../scene/lines';
import { prefersReducedMotion } from '../scene/Scene';
import { h, setText } from '../ui/dom';
import { num } from '../ui/format';
import { slider, type Binding } from '../ui/widgets';
import { flat, POINTS } from './family';
import { FLIGHT, OnLoop } from './onLoop';
import { at, CRAFT, DEG, farKm, HK, liveTable, MOON, para, StepBase, table as plain, type Add } from './step';

const LM = { text: 'the cloud: LiouvilleMixtures.jl', href: 'https://github.com/OrbitAR7/LiouvilleMixtures.jl' };
let film: CloudFilm | null = null;
/** The same cloud in both steps. */
const cloudFilm = (few: boolean): CloudFilm => (film ??= new CloudFilm(few ? 300 : 500));

const near = (km: number) => num(km < 1000 ? Math.round(km / 10) * 10 : Math.round(km / 100) * 100);

/** Draws a cloud's dots and keeps its size and middle up to date. */
class CloudDots {
  readonly places: Float32Array;
  readonly middle = new THREE.Vector3();
  /** the dot farthest up */
  readonly top = new THREE.Vector3();
  shape!: CloudShape;
  constructor(
    readonly film: CloudFilm,
    private readonly dots: Dots,
  ) {
    this.places = new Float32Array(3 * film.N);
  }
  show(hour: number, alpha = 0.85): void {
    this.film.at(hour, this.places);
    this.shape = cloudShape(this.places, this.film.N);
    at(this.shape.mean, this.middle);
    this.top.copy(this.middle);
    for (let k = 0; k < this.film.N; k++) {
      at(this.places, tmp, 3 * k);
      if (tmp.y > this.top.y) this.top.copy(tmp);
      this.dots.put(k, tmp.x, tmp.y, tmp.z, ORANGE, alpha);
    }
    this.dots.draw(this.film.N);
  }
}

class Cloud extends OnLoop {
  id = 'cloud';
  title = 'Nobody knows exactly where it is';
  body = [
    'The loop does not hold a spacecraft either. As at the top of the hill, a small error grows, only more slowly. So how far off is it now?',
    'Nobody knows exactly. Its place is measured from far away, and no measurement is perfect. The honest picture is a <b>cloud</b> of dots, each one a place where the spacecraft could be.',
    'This is a poor measurement, so that you can see the cloud. Real ones are far better.',
  ];
  action = '<b>Zoom out</b> and in again. From afar the whole cloud looks like one dot.';
  lead = 'What happens to this cloud when it flies past the Moon?';
  limits = `The errors are drawn at random from a bell curve in each direction: ${num(CLOUD_KM)} km in place and ${num(CLOUD_MPS)} m/s in speed. That is hundreds of times worse than real tracking; it makes the cloud visible at its true size.`;
  sources = [LM, HK];
  protected override pace = 1 / 24;
  protected override readonly fineLoop = true;

  private cloud!: CloudDots;
  private dots!: Dots;
  /** 0 the whole loop, 1 the cloud */
  private zoom = 0;
  private close = false;
  private readonly farEye = new THREE.Vector3();
  private readonly farAim = new THREE.Vector3();
  private readonly was = new THREE.Vector3();

  protected override build(app: App, add: Add): void {
    super.build(app, add);
    this.dots = add(new Dots(500, this.small ? 4 : 5.5));
    this.cloud = new CloudDots(cloudFilm(this.small), this.dots);
    this.cloud.film.work(5);
    this.cloud.show(0);
    this.zoom = 0;
    this.close = false;
    // the picture is still long before the cloud has got to the Moon
    app.tLimit = fromDays(1);
  }

  protected override frameView(duration = 1.8): void {
    // the far end of the way out; the way in goes along the same line of sight
    super.frameView(0);
    const { camera, controls } = this.app.scene;
    this.farEye.copy(camera.position);
    this.farAim.copy(controls.target);
    this.was.copy(this.cloud.middle);
    if (duration > 0) this.close = true;
    this.look();
  }

  /** Puts the camera where the zoom says, always on the line from the cloud to the first view. */
  private look(): void {
    const { camera, controls } = this.app.scene;
    const dir = tmp.subVectors(this.farEye, this.farAim);
    const d0 = dir.length();
    dir.normalize();
    const d1 = ((this.small ? 1500 : 1100) / toKm(1)) * 100 / Math.min(1, this.app.scene.freeAspect);
    const d = d0 * (d1 / d0) ** this.zoom;
    const aim = tmp2.copy(this.cloud.middle).lerp(this.farAim, (d - d1) / (d0 - d1));
    camera.position.copy(aim).addScaledVector(dir, d);
    controls.target.copy(aim);
  }

  protected update(app: App, dt: number): void {
    this.repeat(app.tLimit, dt);
    this.cloud.film.work(5);
    this.cloud.show(app.days * 24);
    // left alone, the picture zooms in by itself once
    if (!this.touched && this.seconds > 2.5) this.close = true;
    const to = this.close ? 1 : 0;
    if (this.zoom !== to) {
      this.zoom = prefersReducedMotion() ? to : Math.max(0, Math.min(1, this.zoom + (Math.sign(to - this.zoom) * dt) / 3));
      this.look();
      this.was.copy(this.cloud.middle);
    } else {
      // stay with the cloud, and leave the view to the visitor
      const step = tmp.subVectors(this.cloud.middle, this.was);
      if (this.close) {
        app.scene.camera.position.add(step);
        app.scene.controls.target.add(step);
      }
      this.was.copy(this.cloud.middle);
    }
    this.craft.position.copy(this.cloud.middle);
    this.craft.visible = this.zoom < 0.55;
    (this.craft.material as THREE.SpriteMaterial).opacity = Math.max(0, 1 - this.zoom / 0.55);
    this.note(this.zoom > 0.6 ? `True size: most of this cloud is ${near(2 * this.cloud.shape.within)} km across.` : 'True sizes and distances. The spacecraft is somewhere in the orange dot.');
  }

  override controls(_app: App, b: Binding[]): HTMLElement[] {
    const go = h('button', { type: 'button', class: 'btn do', onclick: () => ((this.touched = true), (this.close = !this.close), this.app.notify()) });
    b.push(() => setText(go, this.close ? 'Zoom out' : 'Zoom in'));
    return [go];
  }

  override readout(): ReadoutRow[] {
    return [
      { label: 'Nine of ten dots are within', value: `${near(this.cloud.shape.within)} km`, color: CRAFT },
      { label: 'Distance from the Moon', value: farKm(toKm(Math.hypot(this.cloud.shape.mean[0] - MOON_X, this.cloud.shape.mean[1], this.cloud.shape.mean[2]))) },
    ];
  }

  deeper(): HTMLElement[] {
    return [
      para('In the language of the field, the cloud samples a probability distribution over the six numbers that make up the state: three for position and three for velocity. Here it is a Gaussian with a diagonal <b>covariance matrix</b>. Flying many random samples like this is called a <b>Monte Carlo</b> method.'),
      plain(
        ['Error on each axis (1σ)', 'Position', 'Velocity'],
        [
          ['This cloud', `${num(CLOUD_KM)} km`, `${num(CLOUD_MPS)} m/s`],
          ['Filter at the start of its runs', '0.5 km', '2.7 mm/s'],
        ],
      ),
      para('Nine of ten dots lie within 2.5σ of the middle, as they should for three independent directions. The cloud grows even while it drifts slowly here, because a dot with a little more speed gets a little farther every hour.'),
      para(`The dots fly the full three-body equations, each on its own. The next step follows the same cloud past the Moon, and its “Go deeper” has clouds of 1, 10 and 100 km to compare.`),
    ];
  }

  describe(): string {
    return this.zoom > 0.6
      ? `A round cloud of orange dots, each a possible place of the spacecraft. Nine of ten are within ${near(this.cloud.shape.within)} km of the middle.`
      : 'The whole narrow loop beside the Moon, with the spacecraft as one orange dot at its far end.';
  }
}

/** hours before and after the closest point */
const SPAN = 8;

class Banana extends StepBase {
  id = 'banana';
  title = 'The Moon bends the cloud';
  body = [
    'Every dot is a possible spacecraft, and each one flies its own path. The dots that happen to be ahead reach the Moon first. They are pulled harder, speed up and run away from those behind.',
    'So the cloud is drawn out along the path, and the path is curved. Over the north pole the round cloud has become a banana thousands of kilometres long.',
    'It shrinks again on the way out, but never back to what it was.',
  ];
  action = '<b>Drag through the pass</b> and watch the length of the cloud.';
  lead = 'That was one pass. What if it goes round again and again?';
  limits = 'The same cloud as in the last step, at its true size, about half a trip later. The Moon pulls as a single point, and a dot that reached its surface would stop there; on this first pass none does.';
  sources = [LM, HK];
  protected override pace = 2 / 24;
  protected override sun = -120 * DEG;
  protected override wait = 1;

  private cloud!: CloudDots;
  /** length of the cloud when it was measured, km */
  private began = 0;

  protected build(app: App, add: Add): void {
    const line = add(new FatLine(POINTS + 1, { color: '#94b3c4', width: 1.4, opacity: 0.5 }));
    line.set(flat(FLIGHT.points), POINTS + 1);
    const dots = add(new Dots(500, this.small ? 3.2 : 4.4));
    this.cloud = new CloudDots(cloudFilm(this.small), dots);
    this.cloud.film.upTo(HALF_TRIP_H + SPAN + 1);
    this.cloud.show(0);
    this.began = this.cloud.shape.length;
    this.cloud.show(HALF_TRIP_H - SPAN);
    app.scene.labels.add('Moon', () => MOON, '', { place: 'below', radius: () => 0.5 });
    app.scene.labels.add('all the places it could be', () => this.cloud.top, 'craft', { place: 'above', gap: 12 });
    app.tLimit = fromDays((2 * SPAN) / 24);
    this.note('True sizes and distances, the cloud too. North is up.');
  }

  protected frameView(duration = 1.8): void {
    const pts = [-SPAN, -SPAN / 2, -2, -1, 0, 1, 2, SPAN / 2, SPAN].map((q) => {
      const s = new Float64Array(6);
      FLIGHT.table.stateAt(fromDays((HALF_TRIP_H + q) / 24), s);
      return at(s);
    });
    this.fit([...pts, MOON, new THREE.Vector3(MOON.x, 1.6, 0)], -72 * DEG, 8 * DEG, { duration, margin: 1.12 });
  }

  /** hours before (−) or after the closest point */
  private get hour(): number {
    return Math.min(2 * SPAN, this.app.days * 24) - SPAN;
  }

  protected update(app: App, dt: number): void {
    this.repeat(app.tLimit, dt);
    this.cloud.show(HALF_TRIP_H + this.hour);
  }

  override controls(app: App, b: Binding[]): HTMLElement[] {
    return [
      slider('Hours from the closest point', -SPAN, SPAN, 0.05, () => this.hour, (v) => {
        app.playing = false;
        app.t = fromDays((v + SPAN) / 24);
        app.notify();
      }, (v) => (Math.abs(v) < 0.05 ? 'closest' : `${num(Math.abs(v), 1)} h ${v < 0 ? 'before' : 'after'}`), b).root,
    ];
  }

  override readout(): ReadoutRow[] {
    return [
      { label: 'Length of the cloud', value: `${near(this.cloud.shape.length)} km`, color: CRAFT },
      { label: 'Length at the start', value: `${near(this.began)} km` },
    ];
  }

  override clock(): string {
    return Math.abs(this.hour) < 0.05 ? 'closest point' : `${num(Math.abs(this.hour), 1)} h ${this.hour < 0 ? 'before' : 'after'} the closest point`;
  }

  deeper(_app: App, b: Binding[]): HTMLElement[] {
    return [
      para('A linear prediction stretches a round cloud into an ellipsoid and can never bend it. Close to the Moon the true cloud bends, so its middle leaves the path of the dot that started in the middle, and the usual “plus or minus” in each direction stops describing it.'),
      liveTable(() => [
        ['Length holding nine of ten dots', `${num(this.cloud.shape.length)} km`],
        ['Nine of ten within', `${num(this.cloud.shape.within)} km of the middle`],
        ['Height of the middle of the cloud', `${num(heightKm(this.cloud.shape.mean))} km`],
      ], b),
      para('The flow keeps volume in position and velocity together (Liouville’s theorem), so a cloud that gets longer must get thinner somewhere else.'),
      para('The full scene below flies 1,000 dots for up to three trips from 1, 10 or 100 km, compares them with the linear prediction and a Gaussian fit, and splits the cloud into a mixture of small Gaussians that follows the bend.'),
    ];
  }

  describe(): string {
    return `The Moon from close by, with a cloud of possible spacecraft ${this.clock()}. It is ${near(this.cloud.shape.length)} km long${Math.abs(this.hour) < 2 ? ' and bent around the Moon like a banana' : ''}.`;
  }
}

const ORANGE = new THREE.Color(CRAFT);
const tmp = new THREE.Vector3();
const tmp2 = new THREE.Vector3();

export const cloudStep = () => new Cloud();
export const bananaStep = () => new Banana();
