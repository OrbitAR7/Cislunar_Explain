import * as THREE from 'three';
import type { App } from '../app/App';
import type { ReadoutRow } from '../app/types';
import { fromDays, L_STAR_KM, V_STAR_KMS } from '../physics/cr3bp';
import { rangeAndRate, stationState } from '../physics/navigation';
import { bestAntenna, LIGHT_KMS, MASK_DEG } from '../physics/staying';
import { FatLine } from '../scene/lines';
import { marker } from '../scene/markers';
import { num } from '../ui/format';
import { slider, type Binding } from '../ui/widgets';
import { files, navigationReady } from './data';
import { FLIGHT, OnLoop } from './onLoop';
import { at, CRAFT, DOT, EARTH, HK, liveTable, para, table as plain, type Add } from './step';

/** where the antennas are, in the order of the data */
const PLACES = ['California', 'Spain', 'Australia'];
const IDLE = '#b9b7b0';
const ON = '#93b59a';

class Antennas extends OnLoop {
  id = 'antennas';
  title = 'Listening from Earth';
  body = [
    'To correct a path you first have to know it. Three groups of big antennas, in California, Spain and Australia, listen to the spacecraft. As the Earth turns, one of them can almost always see it.',
    'A radio signal needs about 2.6 seconds to go there and back. That delay gives the <b>distance</b>, to within about 10 metres.',
    'The pitch of the signal shifts too, like a passing siren. That gives the <b>speed</b> towards us or away.',
  ];
  action = '<b>Drag through a day</b> and see how the antennas take turns.';
  lead = 'But an antenna only measures along its own line of sight. What about sideways?';
  limits = `Sizes and distances are true; the marks on the Earth are not. The dot on the line runs at the real speed of light, while everything else is sped up. The Earth’s equator is taken to lie in the plane of the Moon’s orbit, and an antenna is taken to work from ${MASK_DEG}° above its horizon.`;
  sources = [HK, { text: 'Deep Space Network: NASA', href: 'https://www.nasa.gov/communicating-with-missions/dsn/' }];
  protected override pace = 1 / 24;
  protected override earthLight = 0.4;
  protected override sun = -125 * (Math.PI / 180);

  private beam!: FatLine;
  private posts: THREE.Sprite[] = [];
  private readonly pulse = marker('#f3efe6', 0.03);
  private readonly state = new Float64Array(6);
  private readonly r = [0, 1, 2].map(() => new Float64Array(3));
  private readonly v = [0, 1, 2].map(() => new Float64Array(3));
  private who = -1;
  private range = 0;
  private rate = 0;

  protected override build(app: App, add: Add): void {
    super.build(app, add);
    this.who = -1;
    this.beam = add(new FatLine(2, { color: ON, width: 1.4, opacity: 0.8 }));
    this.posts = PLACES.map(() => add(this.sized(marker(IDLE, 0.02), 26)));
    add(this.sized(this.pulse, 30));
    PLACES.forEach((name, i) => app.scene.labels.add(name, () => (files.navigation && (i === this.who || this.faces(i)) ? this.posts[i]!.position : null), 'small', DOT));
    this.note('True sizes and distances: the small ball far behind is the Moon. The dot on the line runs at the speed of light.');
    void navigationReady.then(() => app.notify());
  }

  /** Is this antenna on the side of the Earth that we see? */
  private faces(i: number): boolean {
    const p = this.posts[i]!.position;
    return tmp.copy(p).sub(EARTH).dot(tmp2.copy(this.app.scene.camera.position).sub(p)) > 0;
  }

  protected override frameView(duration = 1.8): void {
    const s = this.app.scene;
    const back = this.small ? 1.5 : 1;
    // behind the Earth, so that the Moon and the loop show far off beside it
    const eye = tmp.copy(EARTH).add(tmp2.set(-7.4 * back, 2.3 * back, 3.6 * back)).clone();
    const aim = tmp2.subVectors(EARTH, eye).normalize().add(tmp.set(100, -8, 0).normalize()).normalize();
    s.flyTo(eye, eye.clone().addScaledVector(aim, 8 * back), duration, { swing: true });
  }

  protected update(app: App): void {
    const nav = files.navigation;
    const t = app.t + 0.35 * FLIGHT.table.period;
    this.onPlan(t, this.craft.position);
    FLIGHT.table.stateAt(t % FLIGHT.table.period, this.state);
    if (!nav) {
      this.posts.forEach((p) => (p.visible = false));
      this.beam.visible = this.pulse.visible = false;
      return;
    }
    const theta = nav.trials[0]!.theta0;
    app.scene.earthPhase = theta;
    nav.earth.stations.forEach((s, i) => {
      stationState(s.lat_deg, s.lon_deg, theta, app.t, this.r[i]!, this.v[i]!);
      at(this.r[i]!, this.posts[i]!.position);
      this.posts[i]!.visible = true;
    });
    this.who = bestAntenna(nav.earth.stations, theta, app.t, this.state);
    this.posts.forEach((p, i) => (p.material as THREE.SpriteMaterial).color.set(i === this.who ? ON : IDLE));
    this.beam.visible = this.pulse.visible = this.who >= 0;
    if (this.who < 0) return;
    const from = this.posts[this.who]!.position;
    [this.range, this.rate] = rangeAndRate(this.state, this.r[this.who]!, this.v[this.who]!);
    const to = this.craft.position;
    this.beam.set([from.x, from.y, from.z, to.x, to.y, to.z], 2);
    const trip = this.echo;
    const f = (this.seconds % trip) / trip;
    this.pulse.position.lerpVectors(from, to, f < 0.5 ? 2 * f : 2 - 2 * f);
  }

  /** Seconds for a signal to go there and back. */
  private get echo(): number {
    return Math.max(0.1, (2 * this.range * L_STAR_KM) / LIGHT_KMS);
  }

  override controls(app: App, b: Binding[]): HTMLElement[] {
    return [
      slider('Hour of the day', 0, 24, 0.1, () => (app.days * 24) % 24, (v) => {
        app.playing = false;
        app.t = fromDays(v / 24);
        app.notify();
      }, (v) => num(v, 1), b).root,
    ];
  }

  override readout(): ReadoutRow[] {
    const on = this.who >= 0;
    const kms = this.rate * V_STAR_KMS;
    return [
      { label: 'Listening now', value: on ? PLACES[this.who]! : 'nobody', color: ON },
      { label: 'There and back', value: on ? `${num(this.echo, 2)} s` : '…' },
      { label: 'Distance', value: on ? `${num(this.range * L_STAR_KM)} km` : '…', color: CRAFT },
      { label: kms < 0 ? 'Coming closer at' : 'Moving away at', value: on ? `${num(Math.abs(kms) * 3600)} km/h` : '…' },
    ];
  }

  deeper(_app: App, b: Binding[]): HTMLElement[] {
    return [
      para('The three sites are NASA’s <b>Deep Space Network</b> at Goldstone, Madrid and Canberra. They are about 120° of longitude apart, so that one can take over from the next.'),
      plain(['Measurement', 'Error (1σ) in the simulations'], [['Range (distance)', '1 m, and an unknown offset for each pass'], ['Range rate (speed along the line)', '0.1 mm/s']]),
      liveTable(() => [
        ['Range', this.who < 0 ? '…' : `${num(this.range * L_STAR_KM, 3)} km`],
        ['Range rate', this.who < 0 ? '…' : `${num(this.rate * V_STAR_KMS * 1000, 1)} m/s`],
      ], b),
      para('Much of the range rate is the Earth’s own turning, which carries an antenna along at up to 0.4 km/s. Its daily rise and fall also tells in which direction the spacecraft lies.'),
      para('The simulations use instantaneous geometric measurements, without the light time shown here and without the delay in the air. The seconds are the distance divided by the speed of light.'),
    ];
  }

  describe(): string {
    return `The Earth close by and the Moon far behind it, with three antenna sites on the turning Earth. ${this.who < 0 ? 'None of them sees the spacecraft now.' : `A line runs from ${PLACES[this.who]} to the spacecraft, ${num(this.range * L_STAR_KM)} kilometres away; a signal takes ${num(this.echo, 2)} seconds there and back.`}`;
  }
}

const tmp = new THREE.Vector3();
const tmp2 = new THREE.Vector3();

export const antennasStep = () => new Antennas();
