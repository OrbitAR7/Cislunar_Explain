import * as THREE from 'three';
import type { App } from '../app/App';
import type { Chapter, LegendItem, ReadoutRow } from '../app/types';
import { toDays } from '../physics/cr3bp';
import { TrialPlayback, type Trial } from '../physics/stationkeeping';
import { L_STAR_KM } from '../physics/cr3bp';
import { StatOverlay } from '../ui/stat';
import { FatLine } from '../scene/lines';
import { diamond, marker } from '../scene/markers';
import { prefersReducedMotion, S } from '../scene/Scene';
import { Chart, legendRow, type PointSet, type Series } from '../ui/chart';
import { h, setText } from '../ui/dom';
import { ci, num } from '../ui/format';
import { checkbox, segmented, slider, snaps, type Binding } from '../ui/widgets';
import { COLORS, mount, nrhoTable, REPO, scenePoints, views } from './common';
import sk from '../data/stationkeeping.json';

type Tracks = typeof import('../data/stationkeeping_tracks.json');
// the 6-hourly trajectories (about 0.36 MB) load as their own chunk
const tracksPromise: Promise<Tracks> = import('../data/stationkeeping_tracks.json').then((m) => ((m as unknown as { default?: Tracks }).default ?? m) as Tracks);
const MAGS = [10, 50, 200] as const;

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

function niceKm(target: number): number {
  const p = 10 ** Math.floor(Math.log10(target));
  for (const m of [1, 2, 5, 10]) if (m * p >= target) return m * p;
  return 10 * p;
}

type ErrorSet = 'gateway' | 'davis2017_low';
type Cadence = 1 | 2 | 3;

const T = sk.reference_period;
const LIN = sk.placement.linear;
const PHASES = LIN.gateway.map((r) => r.phase);
const MC = sk.placement.monte_carlo;
const FILTER = sk.placement.filter;
const ATTR = sk.attribution.rows;
const SET_NAME: Record<ErrorSet, string> = { gateway: 'Gateway baseline', davis2017_low: 'Davis 2017 low' };
const CADENCE_COLOR: Record<Cadence, string> = { 1: '#8fb4cf', 2: '#ad9cc2', 3: '#959ba2' };
const EKF_COLOR = '#8bb596';
const SRC = 'HaloKeeping.jl (export/julia/export_stationkeeping.jl)';
const FLASHES = 48;

interface Flash {
  sprite: THREE.Sprite;
  age: number;
  life: number;
  size: number;
}

class Stationkeeping implements Chapter {
  id = 'stationkeeping';
  title = 'Stationkeeping';
  body = [
    'The NRHO is only mildly unstable: an error grows about 2.2 times per revolution. That is slow but not zero, so a spacecraft on it has to keep correcting. <i>HaloKeeping.jl</i> flies the plan published for the Gateway (Davis et al., 2022): one small burn per revolution, chosen by <b>x-axis crossing control</b> so that a perilune several revolutions ahead is crossed with no velocity along the Earth–Moon line. The spacecraft also fires <b>four momentum desaturations</b> per revolution, three around perilune and one just before the burn. Each is a small, imperfect push the controller then has to clean up.',
    'Eight spacecraft, eight seeds of HaloKeeping’s 1,000-trial Monte Carlo, fly a year of 50 revolutions with the Gateway navigation and execution errors. Orange flashes are burns, sized by their Δv, and tan pulses are desaturations. Each spacecraft is drawn at its own deviation from the nearest point of the reference orbit, typically 15 to 60 km, magnified 200 times so the fleet can be seen to spread and be held near the orbit; the scale bar gives true size. On this baseline the <b>desaturations set the cost</b>: alone they cost 0.75 m/s per year of the 0.84 total.',
    'Where should the burn go? With injected navigation error the cheapest place is a day after perilune, at 158° true anomaly, which costs 0.91 times a burn at apolune. Near perilune itself the targeter fails and every trial was lost. Burning only every second or third revolution costs more almost everywhere.',
    'With a <b>navigation filter</b> in the loop and tracking data cut off 24 hours before each burn, 158° becomes one of the most expensive places: 1.66 times apolune. The burn is planned before the filter has seen the perilune desaturations. With a 4 hour cutoff the effect goes away.',
  ];
  beats = [
    { id: 'burns', label: 'Burns and desaturations' },
    { id: 'year', label: 'A year on the orbit' },
    { id: 'placement', label: 'Burn a day after perilune' },
    { id: 'filter', label: 'With a navigation filter' },
  ];
  sources = [
    { text: 'HaloKeeping.jl: placement and cadence', href: `${REPO.hk}#findings` },
    { text: 'the budget by error source', href: `${REPO.hk}#findings` },
  ];
  limits =
    'Circular restricted three-body model with x-axis crossing control only (the Gateway’s own targeter also holds the perilune time), no solar radiation pressure and no minimum burn size in the placement runs. The eight spacecraft are a sample of the 1,000 behind each mean and are played back, not computed here. Their trajectories were sampled every 6 hours by re-running the same seeds with extra stops in the propagation, which moves each one’s annual ΔV by up to 1.1% from HaloKeeping’s own run; between samples the deviation is interpolated. Trials were exported only for a burn every revolution at apolune and at 158°; other settings show the tables alone.';

  private set: ErrorSet = 'gateway';
  private cadence: Cadence = 1;
  private phase = 0;
  private showFilter = false;
  private beatId: string | null = 'burns';
  private unmount: (() => void) | null = null;
  private orbitLine: FatLine | null = null;
  private craft: THREE.Sprite[] = [];
  private burnMark: THREE.Sprite | null = null;
  private desatMarks: THREE.Sprite[] = [];
  private flashes: Flash[] = [];
  private playback: TrialPlayback[] = [];
  private meanBurn = 0.015;
  private lastT = 0;
  private readonly s6 = new Float64Array(6);
  private chart: Chart | null = null;
  private bars: HTMLElement[] = [];
  private barNote: HTMLElement | null = null;
  private tracks: Tracks | null = null;
  private mag: number = 200;
  private stat: StatOverlay | null = null;
  private scaleBar: HTMLElement | null = null;
  private scaleText: HTMLElement | null = null;
  private scaleLine: HTMLElement | null = null;
  private readonly fleetCentre = new THREE.Vector3();

  enter(app: App): void {
    const tab = nrhoTable();
    this.orbitLine = new FatLine(tab.n + 1, { color: COLORS.orbit, width: 1.6, opacity: 0.5 });
    this.orbitLine.set(scenePoints(tab.positions(), tab.n + 1), tab.n + 1);
    this.craft = Array.from({ length: 8 }, () => marker(COLORS.craft, 0.02));
    this.burnMark = diamond(COLORS.burn, 0.02);
    this.desatMarks = Array.from({ length: 4 }, () => diamond(COLORS.desat, 0.013));
    this.flashes = Array.from({ length: FLASHES }, () => {
      const sprite = marker('#ffffff', 0.05, 0);
      sprite.visible = false;
      return { sprite, age: 0, life: 1, size: 0.05 };
    });
    this.unmount = mount(app, this.orbitLine.object, ...this.craft, this.burnMark, ...this.desatMarks, ...this.flashes.map((f) => f.sprite));
    app.scene.labels.add('Moon', () => app.scene.moon.position, '', { radius: () => 0.46 });
    app.scene.labels.add('burn', () => this.burnMark!.position, 'small');
    app.scene.labels.add('desaturations', () => this.desatMarks[1]!.position, 'small');
    app.scene.labels.add('8 spacecraft', () => this.craft[0]!.position, 'craft');
    const stage = app.scene.renderer.domElement.parentElement;
    this.stat = new StatOverlay(stage);
    this.scaleText = h('div');
    this.scaleLine = h('div', { class: 'bar' });
    this.scaleBar = h('div', { class: 'overlay scale-bar', 'aria-hidden': 'true' }, this.scaleText, this.scaleLine);
    stage?.append(this.scaleBar);
    void tracksPromise.then((t) => (this.tracks = t));
    this.beat('burns');
  }

  exit(): void {
    this.unmount?.();
    this.orbitLine?.dispose();
    this.stat?.remove();
    this.scaleBar?.remove();
    this.unmount = null;
  }

  /** The sampled trajectory of trial k of the current run, if exported. */
  private track(k: number) {
    if (!this.tracks || !this.run()) return null;
    return this.tracks.runs.find((r) => Math.abs(r.phase - this.phase) < 1e-9)?.trials[k] ?? null;
  }

  /**
   * Scene position of trial k at time t: the reference orbit at the epoch nearest the
   * spacecraft, plus its deviation magnified. False if no samples cover t.
   */
  private sampledPosition(k: number, t: number, out: THREE.Vector3): boolean {
    const tr = this.track(k);
    if (!tr) return false;
    const step = this.tracks!.step;
    const u = t / step - tr.k0;
    if (u < 0 || u > tr.n - 1) return false;
    const i = Math.min(tr.n - 2, Math.floor(u));
    const f = u - i;
    const tu = this.tracks!.tau_unit;
    let a = tr.tau[i]! * tu;
    let b = tr.tau[i + 1]! * tu;
    if (b - a > T / 2) a += T;
    else if (a - b > T / 2) b += T;
    const tau = a + f * (b - a);
    nrhoTable().stateAt(((tau % T) + T) % T, this.s6);
    const du = (this.tracks!.dev_unit_km / L_STAR_KM) * this.mag;
    const d = (c: number) => (tr.dev[3 * i + c]! + f * (tr.dev[3 * (i + 1) + c]! - tr.dev[3 * i + c]!)) * du;
    const x = this.s6[0]! + d(0);
    const y = this.s6[1]! + d(1);
    const z = this.s6[2]! + d(2);
    out.set(x * S, z * S, -y * S);
    return true;
  }

  /** The exported trials for the current settings, if any. */
  private run() {
    if (this.set !== 'gateway' || this.cadence !== 1) return null;
    return sk.runs.find((r) => Math.abs(r.phase - this.phase) < 1e-9) ?? null;
  }

  private load(app: App): void {
    const run = this.run();
    this.playback = run ? (run.trials as Trial[]).map((tr) => new TrialPlayback(tr, T)) : [];
    if (run) {
      const all = run.trials.flatMap((t) => t.dv_mps);
      this.meanBurn = all.reduce((a, b) => a + b, 0) / all.length;
    }
    this.lastT = app.t;
    this.placeMarkers();
  }

  private placeMarkers(): void {
    const tab = nrhoTable();
    const at = (ph: number, s: THREE.Sprite) => {
      tab.stateAt((((ph % 1) + 1) % 1) * T, this.s6);
      s.position.set(this.s6[0]! * S, this.s6[2]! * S, -this.s6[1]! * S);
    };
    at(this.phase, this.burnMark!);
    const run = this.run();
    const desat = run ? run.desat_phases : [0.48, 0.5, 0.52, this.phase - 0.02];
    this.desatMarks.forEach((m, i) => at(desat[i]!, m));
  }

  activeBeat(): string | null {
    return this.beatId;
  }

  beat(id: string): void {
    const app = appRef!;
    this.beatId = id;
    const reduced = prefersReducedMotion();
    this.set = 'gateway';
    this.cadence = 1;
    if (id === 'burns') {
      this.phase = 0;
      this.showFilter = false;
      this.load(app);
      app.t = 0.3 * T;
      app.rateDays = 1;
      views.orbit(app, 1.15, true);
    } else if (id === 'year') {
      this.phase = 0;
      this.showFilter = false;
      this.load(app);
      app.t = 0;
      app.rateDays = 4;
      views.orbit(app, 1.15, true);
    } else if (id === 'placement') {
      this.phase = 0.65;
      this.showFilter = false;
      this.load(app);
      app.t = 0;
      app.rateDays = 4;
      views.orbit(app, 1.15, true);
    } else if (id === 'filter') {
      this.phase = 0.65;
      this.showFilter = true;
      this.load(app);
      app.t = 0;
      app.rateDays = 4;
      views.orbit(app, 1.15, true);
    }
    this.lastT = app.t;
    this.flashes.forEach((f) => (f.sprite.visible = false));
    app.playing = !reduced;
  }

  private tEnd(): number {
    return this.playback.length ? Math.min(...this.playback.map((p) => p.trial.t_end)) : 50 * T;
  }

  private spawn(pos: THREE.Vector3, color: string, size: number, life: number): void {
    const f = this.flashes.find((x) => !x.sprite.visible) ?? this.flashes.reduce((a, b) => (a.age / a.life > b.age / b.life ? a : b));
    f.sprite.position.copy(pos);
    (f.sprite.material as THREE.SpriteMaterial).color.set(color);
    f.sprite.visible = true;
    f.age = 0;
    f.life = life;
    f.size = size;
  }

  frame(app: App, dt: number): void {
    appRef = app;
    const tEnd = this.tEnd();
    app.tLimit = tEnd;
    if (app.t >= tEnd - 1e-9 && app.playing) app.playing = false;
    const tab = nrhoTable();
    const t = app.t;
    const dT = t - this.lastT;
    const spawnOk = dT > 0 && dT < 0.5 * T && !prefersReducedMotion();
    this.craft.forEach((c, k) => {
      const p = this.playback[k];
      c.visible = p !== undefined || k === 0;
      if (!c.visible) return;
      if (!(p && this.sampledPosition(k, t, c.position))) {
        const tau = p ? p.referencePhaseTime(t) : t;
        tab.stateAt(((tau % T) + T) % T, this.s6);
        c.position.set(this.s6[0]! * S, this.s6[2]! * S, -this.s6[1]! * S);
      }
      if (!p || !spawnOk) return;
      const tr = p.trial;
      for (let i = 0; i < tr.burn_times.length; i++) {
        const tb = tr.burn_times[i]!;
        if (tb > this.lastT && tb <= t) this.spawn(c.position, COLORS.burn, 0.02 + 0.035 * Math.sqrt(tr.dv_mps[i]! / this.meanBurn), 0.9);
      }
      for (const td of tr.desaturation_times) if (td > this.lastT && td <= t) this.spawn(c.position, COLORS.desat, 0.022, 0.6);
    });
    this.lastT = t;
    this.updateOverlays(app);
    for (const f of this.flashes) {
      if (!f.sprite.visible) continue;
      f.age += dt;
      const a = f.age / f.life;
      if (a >= 1) {
        f.sprite.visible = false;
        continue;
      }
      (f.sprite.material as THREE.SpriteMaterial).opacity = (1 - a) ** 1.5;
      f.sprite.scale.setScalar(f.size * (0.6 + 0.8 * a));
    }
  }

  private updateOverlays(app: App): void {
    const n = this.playback.length;
    if (n) {
      const t = app.t;
      const mean = this.playback.reduce((a, p) => a + p.annualised(t), 0) / n;
      const mc = MC.find((r) => r.set === SET_NAME[this.set] && r.phase === this.phase && r.cadence === this.cadence);
      this.stat?.set(
        'Annual ΔV so far, mean of the 8',
        t > 0 ? `${num(mean, 3)} m/s` : '—',
        `${plural(this.playback[0]!.burnsUpTo(t), 'burn')}, ${plural(this.playback[0]!.desatsUpTo(t), 'desaturation')} each${mc?.mean ? ` · 1,000 trials: ${num(mc.mean.value, 3)}` : ''}`,
      );
    } else this.stat?.hide();
    // scale bar at the fleet's centre, for the magnified deviations
    const on = n > 0 && this.tracks !== null && this.run() !== null;
    this.scaleBar!.hidden = !on;
    if (!on) return;
    this.fleetCentre.set(0, 0, 0);
    this.craft.forEach((c) => this.fleetCentre.add(c.position));
    this.fleetCentre.multiplyScalar(1 / this.craft.length);
    const cam = app.scene.camera;
    const dist = cam.position.distanceTo(this.fleetCentre);
    const H = app.scene.renderer.domElement.clientHeight || 600;
    const pxPerUnit = H / 2 / (dist * Math.tan((cam.fov * Math.PI) / 360));
    const pxPerKm = (pxPerUnit * this.mag * S) / L_STAR_KM;
    const kmBar = niceKm(70 / pxPerKm);
    this.scaleLine!.style.width = `${(kmBar * pxPerKm).toFixed(0)}px`;
    const label = `${num(kmBar, kmBar < 1 ? 1 : 0)} km of deviation · shown ×${num(this.mag)}`;
    if (this.scaleText!.textContent !== label) setText(this.scaleText!, label);
  }

  controls(app: App, b: Binding[]): HTMLElement[] {
    const reload = () => {
      this.beatId = null;
      this.load(app);
      app.notify();
    };
    const phaseLabel = (ph: number) => {
      const row = LIN.gateway.find((r) => r.phase === ph)!;
      const ta = MC.find((r) => r.phase === ph)?.ta ?? FILTER.find((r) => r.phase === ph)?.ta;
      const where = ph === 0 ? 'apolune' : ph === 0.5 ? 'perilune' : `${num(row.hours, 0)} h after apolune`;
      return `φ = ${num(ph, 2)}, ${where}${ta !== undefined && ph !== 0 && ph !== 0.5 ? ` (${num(ta, 0)}°)` : ''}`;
    };
    const s = slider(
      'Burn placement (fraction of the period after apolune)',
      0,
      PHASES.length - 1,
      1,
      () => PHASES.indexOf(this.phase),
      (i) => {
        this.phase = PHASES[i]!;
        reload();
      },
      (i) => phaseLabel(PHASES[i]!),
      b,
      'The phases HaloKeeping mapped. Arrow keys step one phase.',
    );
    return [
      segmented<ErrorSet>(
        'Error set',
        [
          ['gateway', 'Gateway baseline'],
          ['davis2017_low', 'Low, no desaturations'],
        ],
        () => this.set,
        (v) => ((this.set = v), reload()),
        b,
      ),
      segmented<Cadence>(
        'Burn every',
        [
          [1, '1 revolution'],
          [2, '2 revolutions'],
          [3, '3 revolutions'],
        ],
        () => this.cadence,
        (v) => ((this.cadence = v), reload()),
        b,
      ),
      s.root,
      snaps(
        [
          ['Apolune', () => ((this.phase = 0), reload())],
          ['158°, the minimum', () => ((this.phase = 0.65), reload())],
          ['Perilune', () => ((this.phase = 0.5), reload())],
        ],
        'Placement presets',
      ),
      segmented<number>(
        'Deviations from the orbit magnified',
        MAGS.map((m) => [m, `×${num(m)}`] as [number, string]),
        () => this.mag,
        (v) => ((this.mag = v), app.notify()),
        b,
      ),
      checkbox('Show the filter-in-the-loop results (24 h cutoff)', () => this.showFilter, (v) => ((this.showFilter = v), (this.beatId = null), app.notify()), b, EKF_COLOR),
      snaps([['Skip to the end of the year', () => ((app.t = this.tEnd()), (this.lastT = app.t), app.notify())]], 'Playback'),
    ];
  }

  instrument(app: App, b: Binding[]): HTMLElement {
    const chart = new Chart(
      {
        width: 360,
        height: 180,
        xDomain: [0, 1],
        yDomain: [0, 2.5],
        xTicks: [0, 0.25, 0.5, 0.75, 1],
        xFormat: (v) => (v === 0.5 ? 'perilune' : String(v)),
        yTicks: [0, 0.5, 1, 1.5, 2, 2.5],
        yFormat: (v) => num(v, 1),
        xLabel: 'burn placement φ, fraction of the period (0 and 1: apolune)',
        yLabel: 'annual ΔV, m/s',
      },
      'Annual stationkeeping cost against burn placement, from the linear map and Monte Carlo',
    );
    this.chart = chart;
    const note = h('div', { class: 'instrument-note' });
    let key = '';
    b.push(() => {
      const k = `${this.set}|${this.cadence}|${this.phase}|${this.showFilter}`;
      if (k === key) return;
      key = k;
      const rows = LIN[this.set];
      const series: Series[] = ([1, 2, 3] as Cadence[]).map((c) => ({
        x: rows.map((r) => r.phase),
        y: rows.map((r) => r[`every${c}` as 'every1']),
        color: CADENCE_COLOR[c],
        width: c === this.cadence ? 2 : 1.1,
        dash: c === 1 ? undefined : c === 2 ? '5 3' : '2 3',
        label: `every ${c}`,
      }));
      const pts: PointSet[] = ([1, 2, 3] as Cadence[]).map((c) => ({
        pts: MC.filter((r) => r.set === SET_NAME[this.set] && r.cadence === c && r.mean).map((r) => ({ x: r.phase, y: r.mean!.value, lo: r.mean!.lo, hi: r.mean!.hi })),
        color: CADENCE_COLOR[c],
        label: `Monte Carlo, every ${c}`,
      }));
      if (this.showFilter && this.set === 'gateway')
        pts.push({ pts: FILTER.map((r) => ({ x: r.phase, y: r.ekf.value, lo: r.ekf.lo, hi: r.ekf.hi })), color: EKF_COLOR, label: 'EKF in the loop', shape: 'square' });
      chart.draw(series, pts);
      chart.setCursor(this.phase);
      setText(
        note,
        `Lines: the linear map (precomputed). Dots: 1,000-trial Monte Carlo means with 95% intervals. At perilune the linear map rises to ${num(rows.find((r) => r.phase === 0.5)!.every1, 1)} m/s and every Monte Carlo trial failed.${this.showFilter ? ' Squares: an EKF on simulated tracking with a 24 h data cutoff, every revolution.' : ''}`,
      );
    });
    // the fleet's ΔV so far, one bar per spacecraft
    this.bars = Array.from({ length: 8 }, () => h('i', { class: 'dv-bar' }));
    this.barNote = h('div', { class: 'instrument-note' });
    b.push(() => {
      const total = Math.max(1e-9, ...this.playback.map((p) => p.trial.total_dv_mps));
      this.bars.forEach((bar, k) => {
        const p = this.playback[k];
        bar.style.width = p ? `${(100 * p.dvUpTo(app.t)) / total}%` : '0';
      });
      setText(
        this.barNote!,
        this.playback.length
          ? `ΔV spent so far by each of the 8 spacecraft (full bar ${num(total, 2)} m/s, the largest after 50 revolutions).`
          : 'No trials were exported for this setting; only the tables are shown.',
      );
    });
    return h(
      'div',
      { class: 'instrument-card' },
      h('div', { class: 'instrument-title' }, h('span', {}, 'Where and how often to burn'), h('span', { class: 'tag pre', title: `Precomputed: ${SRC}` }, 'precomputed')),
      chart.svg,
      legendRow([
        { label: 'every revolution', color: CADENCE_COLOR[1] },
        { label: 'every 2', color: CADENCE_COLOR[2], dash: true },
        { label: 'every 3', color: CADENCE_COLOR[3], dash: true },
        { label: 'EKF, 24 h cutoff', color: EKF_COLOR, dot: true },
      ]),
      note,
      h('div', { class: 'dv-bars', 'aria-hidden': 'true' }, ...this.bars),
      this.barNote,
    );
  }

  readout(app: App): ReadoutRow[] {
    const t = app.t;
    const run = this.run();
    const lin = LIN[this.set].find((r) => r.phase === this.phase)!;
    const mc = MC.find((r) => r.set === SET_NAME[this.set] && r.phase === this.phase && r.cadence === this.cadence);
    const rows: ReadoutRow[] = [{ label: 'Revolutions flown', value: num(t / T, 1), tag: 'live' }];
    if (run && this.playback.length) {
      const n = this.playback.length;
      const mean = (f: (p: TrialPlayback) => number) => this.playback.reduce((a, p) => a + f(p), 0) / n;
      const p0 = this.playback[0]!;
      rows.push(
        { label: 'Burns so far (each spacecraft)', value: String(p0.burnsUpTo(t)), tag: 'pre', source: SRC },
        { label: 'Desaturations so far', value: String(p0.desatsUpTo(t)), tag: 'pre', source: SRC },
        { label: 'ΔV so far, mean of the 8', value: `${num(100 * mean((p) => p.dvUpTo(t)), 1)} cm/s`, tag: 'pre', source: SRC, color: COLORS.burn },
        { label: 'Annual ΔV so far, mean of these 8', value: t > 0 ? `${num(mean((p) => p.annualised(t)), 3)} m/s` : '—', tag: 'pre', source: `${SRC}; total so far over the time flown` },
      );
    }
    rows.push(
      { label: `Annual ΔV, all 1,000 trials (${SET_NAME[this.set]})`, value: mc ? (mc.mean ? `${ci(mc.mean)} m/s` : `all ${mc.failed} failed`) : 'not run here', tag: 'pre', source: sk.placement.monte_carlo_provenance },
      { label: 'Linear map at this placement', value: `${num(lin[`every${this.cadence}` as 'every1'], 3)} m/s`, tag: 'pre', source: sk.placement.linear_provenance },
    );
    if (mc?.ratio_to_apolune && this.phase !== 0) rows.push({ label: 'Over a burn at apolune (Monte Carlo)', value: ci(mc.ratio_to_apolune), tag: 'pre', source: sk.placement.monte_carlo_provenance });
    if (this.showFilter && this.set === 'gateway' && this.cadence === 1) {
      const f = FILTER.find((r) => r.phase === this.phase);
      rows.push(
        f
          ? { label: 'With the EKF in the loop, 24 h cutoff', value: `${ci(f.ekf)} m/s`, tag: 'pre', source: sk.placement.filter_provenance, color: EKF_COLOR }
          : { label: 'With the EKF in the loop', value: 'not run at this phase', tag: 'pre' },
      );
      if (f && this.phase !== 0) rows.push({ label: 'EKF, over a burn at apolune', value: ci(f.ekf_to_apolune), tag: 'pre', source: sk.placement.filter_provenance, color: EKF_COLOR });
      if (f) rows.push({ label: 'Filter velocity error at the burn', value: `${num(f.velocity_sigma_mmps, 1)} mm/s per axis`, tag: 'pre', source: sk.placement.filter_provenance });
    }
    if (this.set === 'gateway') {
      const desat = ATTR.find((r) => r.source === 'desaturations')!;
      const all = ATTR.find((r) => r.source === 'all together')!;
      rows.push({ label: 'Desaturations alone, of the total (apolune)', value: `${num(desat.mc_mean.value, 2)} of ${num(all.mc_mean.value, 2)} m/s`, tag: 'pre', source: sk.attribution.provenance, color: COLORS.desat });
    }
    return rows;
  }

  describe(app: App): string {
    const run = this.run();
    const where = this.phase === 0 ? 'at apolune' : this.phase === 0.5 ? 'at perilune' : `${num(this.phase, 2)} of a period after apolune`;
    const base = `The 9:2 NRHO, ${num(app.t / T, 1)} revolutions (${num(toDays(app.t), 0)} days) into a year of stationkeeping, with a burn every ${this.cadence === 1 ? 'revolution' : `${this.cadence} revolutions`} ${where}.`;
    if (!run || !this.playback.length) return `${base} No Monte Carlo trials are shown for this setting.`;
    const mean = this.playback.reduce((a, p) => a + p.dvUpTo(app.t), 0) / this.playback.length;
    return `${base} Eight spacecraft from the Monte Carlo fly together; each has made ${this.playback[0]!.burnsUpTo(app.t)} burns and ${this.playback[0]!.desatsUpTo(app.t)} desaturations, and they have spent ${num(100 * mean, 1)} cm/s on average.`;
  }

  legend(): LegendItem[] {
    return [
      { label: `Monte Carlo spacecraft, deviations ×${num(this.mag)}`, color: COLORS.craft, kind: 'dot' },
      { label: 'Burn, sized by its Δv', color: COLORS.burn, kind: 'diamond' },
      { label: 'Momentum desaturation', color: COLORS.desat, kind: 'diamond' },
      { label: '9:2 NRHO', color: COLORS.orbit, kind: 'line' },
    ];
  }

  /** Close to the Moon, looking at the perilune pass. */
  private perilune(app: App): void {
    views.moonClose(app);
  }

  cameraViews(app: App) {
    return [
      { label: 'Whole orbit', go: () => views.orbit(app, 1.15, true) },
      { label: 'Perilune', go: () => this.perilune(app) },
      { label: 'Earth–Moon', go: () => views.system(app) },
    ];
  }
}

let appRef: App | null = null;

export function stationkeepingChapter(app: App): Chapter {
  appRef = app;
  return new Stationkeeping();
}
