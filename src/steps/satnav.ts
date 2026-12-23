import * as THREE from 'three';
import type { App } from '../app/App';
import type { ReadoutRow } from '../app/types';
import { fromDays, L_STAR_KM } from '../physics/cr3bp';
import { applyMat3, catmullRom, latLonToUnit, matrixAt, newSkyFix, R_MOON_MEAN_KM, skyFix } from '../physics/gnss';
import { FatLine } from '../scene/lines';
import { marker } from '../scene/markers';
import { S } from '../scene/Scene';
import { num } from '../ui/format';
import { slider, type Binding } from '../ui/widgets';
import { constellationReady, type Constellation } from './data';
import { CRAFT, DEG, liveTable, MOON, para, StepBase, table as plain, type Add } from './step';

const GNSS_EXPLAIN = 'https://orbitar7.github.io/GNSS_Explain/';
const SEEN = '#93b59a';
const HIDDEN = '#8c9298';
const N = 12;
const TRACK = 160;
const HOURS = 24;

const latName = (v: number) => (v === 0 ? 'the equator' : v === -90 ? 'the south pole' : v === 90 ? 'the north pole' : `${Math.abs(v)}° ${v < 0 ? 'south' : 'north'}`);

class SatNav extends StepBase {
  id = 'satnav';
  title = 'Navigation satellites for the Moon';
  body = [
    'As more spacecraft go to the Moon, three groups of antennas on Earth will not do for all of them. So the Moon is to get navigation satellites of its own, like GPS.',
    `A receiver needs <b>four satellites in view</b>: three for its place and one more to set its clock. <a href="${GNSS_EXPLAIN}" target="_blank" rel="noopener">GNSS Explain</a> shows why.`,
    'This example has 12 satellites. Their long orbits keep them over the south, where landings are planned.',
  ];
  action = '<b>Move the receiver</b> from the south pole to the north. Where does it lose its fourth satellite?';
  lead = 'That is the last piece. Let us put the answer together.';
  limits = 'One example design from a public study, over two days from 1 January 2027, with the Moon’s uneven gravity and the pulls of the Earth and the Sun. The receiver stands on a smooth Moon, on the side that faces the Earth, and uses satellites at least 5° above the horizon. The satellites are dots, not to scale.';
  sources = [{ text: 'orbits and visibility: lunar-gnss-sim', href: 'https://github.com/OrbitAR7/lunar-gnss-sim' }];
  protected override pace = 1 / 24;
  protected override sun = -120 * DEG;

  private data: Constellation | null = null;
  private lat = -90;
  private sats: THREE.Sprite[] = [];
  private tracks: FatLine[] = [];
  private beams: FatLine[] = [];
  private readonly user = marker(CRAFT, 0.034);
  private readonly fix = newSkyFix(N);
  private readonly me = new Float64Array(9);
  private readonly rot = new Float64Array(3 * N);
  private readonly fixed = new Float64Array(3 * N);
  private readonly p = new Float64Array(3);

  protected build(app: App, add: Add): void {
    this.lat = -90;
    this.data = null;
    this.tracks = Array.from({ length: N }, () => add(new FatLine(TRACK, { color: '#94b3c4', width: 1, opacity: 0.3 })));
    this.beams = Array.from({ length: N }, () => add(new FatLine(2, { color: SEEN, width: 1.2, opacity: 0.7 })));
    this.sats = Array.from({ length: N }, () => add(this.sized(marker(HIDDEN, 0.02), 30)));
    add(this.sized(this.user, 40));
    // on the side away from the Moon
    app.scene.labels.add('receiver', () => (this.data && this.lat < 0 ? this.user.position : null), 'craft', { place: 'below', gap: 13 });
    app.scene.labels.add('receiver', () => (this.data && this.lat >= 0 ? this.user.position : null), 'craft', { place: 'above', gap: 13 });
    app.scene.labels.add('← to the Earth', () => tmp.set(MOON.x - 3.4, 0.4, 0), 'small');
    app.tLimit = fromDays(HOURS / 24);
    this.note('The Moon and the orbits are to scale. Green lines go to the satellites the receiver can use.');
    void constellationReady.then((d) => {
      if (app.chapter !== this) return;
      this.data = d;
      app.notify();
    });
  }

  protected frameView(duration = 1.8): void {
    const m = MOON;
    this.fit([m.clone().add(new THREE.Vector3(-2.4, 1, 0)), m.clone().add(new THREE.Vector3(2.6, 1, 0)), m.clone().add(new THREE.Vector3(0, -4.3, 0)), m.clone().add(new THREE.Vector3(0, 1.1, 0)), m.clone().add(new THREE.Vector3(0, -2, 2.6)), m.clone().add(new THREE.Vector3(0, -2, -2.6))], 14 * DEG, -10 * DEG, { duration, margin: 1.06 });
  }

  protected update(app: App, dt: number): void {
    const d = this.data;
    const on = d !== null;
    for (const o of [...this.sats, this.user]) o.visible = on;
    if (!d) return;
    this.repeat(app.tLimit, dt, 1);
    const design = d.designs.find((x) => x.key === 's_elfo')!;
    const sec = app.days * 86400;
    matrixAt(d.me_to_rot, d.step_s, sec, this.me);
    app.scene.moonAxes = this.me;
    for (let k = 0; k < N; k++) {
      catmullRom(design.positions[k]!, d.step_s, sec, this.rot, 3 * k);
      applyMat3(this.me, this.rot, this.fixed, 3 * k, true, 3 * k);
    }
    skyFix(this.lat, 0, this.fixed, N, d.mask_deg, this.fix);
    const u = latLonToUnit(this.lat, 0);
    applyMat3(this.me, u.map((v) => v * R_MOON_MEAN_KM * 1.004), this.p);
    place(this.p, 0, this.user.position);
    const from = this.user.position;
    for (let k = 0; k < N; k++) {
      const sat = this.sats[k]!;
      const seen = this.fix.visible[k] === 1;
      place(this.rot, 3 * k, sat.position);
      sat.material.color.set(seen ? SEEN : HIDDEN);
      this.beams[k]!.visible = seen;
      if (seen) this.beams[k]!.set([from.x, from.y, from.z, sat.position.x, sat.position.y, sat.position.z], 2);
    }
    if (!this.drawn) {
      this.drawn = true;
      const n = Math.min(TRACK, Math.round((HOURS * 3600) / d.step_s) + 1);
      this.tracks.forEach((line, k) => {
        const buf = new Float32Array(3 * n);
        for (let i = 0; i < n; i++) place(design.positions[k]![i]!, 0, tmp).toArray(buf, 3 * i);
        line.set(buf, n);
      });
    }
  }
  private drawn = false;

  override exit(app: App): void {
    super.exit(app);
    this.drawn = false;
  }

  override controls(app: App, b: Binding[]): HTMLElement[] {
    return [slider('Where the receiver stands', -90, 90, 2, () => this.lat, (v) => ((this.lat = v), app.notify()), latName, b, 'left: south pole · right: north pole').root];
  }

  override readout(): ReadoutRow[] {
    const n = this.fix.nVis;
    return [
      { label: 'Satellites in view', value: this.data ? num(n) : '…', color: SEEN },
      { label: 'Can it find its place?', value: this.data ? (n >= 4 ? 'yes' : 'no, it needs four') : '…', color: CRAFT },
    ];
  }

  override clock(app: App): string {
    return `${num(app.days * 24, 1)} h`;
  }

  deeper(_app: App, b: Binding[]): HTMLElement[] {
    return [
      para('Four unknowns need four measurements: three coordinates and the offset of the receiver’s clock. How well they are then known depends on how the satellites are spread over the sky. This factor is the <b>dilution of precision</b> (DOP): small is good.'),
      liveTable(() => [
        ['Satellites in view', this.data ? num(this.fix.nVis) : '…'],
        ['PDOP (for position)', Number.isFinite(this.fix.pdop) ? num(this.fix.pdop, 1) : 'no fix'],
        ['HDOP (along the ground)', Number.isFinite(this.fix.hdop) ? num(this.fix.hdop, 1) : 'no fix'],
      ], b),
      plain(['The orbits of this design', ''], [['Period', '24 hours'], ['Heights over the Moon', '1,460 to 14,570 km'], ['Tilt to the Earth–Moon plane', '55°'], ['Planes and satellites', '3 planes of 4']]),
      para('A satellite is slow at the far end of its orbit, and here the far ends are over the south. The orbits are “frozen”: the pull of the Earth keeps the far ends there for months without burns.'),
      para('NASA and ESA are both planning services of this kind. The full scene below adds a second design with 24 satellites in circular orbits, the DOP over two days, and how well such satellites can know their own orbits and clocks.'),
    ];
  }

  describe(): string {
    return `The Moon with 12 satellites on long orbits that reach far out over the south. A receiver stands at ${latName(this.lat)} and has ${num(this.fix.nVis)} satellites in view, ${this.fix.nVis >= 4 ? 'enough' : 'too few'} to find its place.`;
  }
}

/** Scene position of a point given in km from the Moon's centre in the turning view. */
const place = (q: ArrayLike<number>, i: number, out: THREE.Vector3): THREE.Vector3 => out.set(MOON.x + (q[i]! / L_STAR_KM) * S, (q[i + 2]! / L_STAR_KM) * S, (-q[i + 1]! / L_STAR_KM) * S);
const tmp = new THREE.Vector3();

export const satnavStep = () => new SatNav();
