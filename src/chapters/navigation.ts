import * as THREE from 'three';
import type { App } from '../app/App';
import type { Chapter, LegendItem, ReadoutRow } from '../app/types';
import { L_STAR_KM, V_STAR_KMS, toDays, fromDays } from '../physics/cr3bp';
import { CovarianceSeries, elevation, passAt, rangeAndRate, stationState, type Pass } from '../physics/navigation';
import { lastAtOrBefore, TrialPlayback, type Trial } from '../physics/stationkeeping';
import { EllipseOverlay } from '../scene/ellipsoid';
import { FatLine } from '../scene/lines';
import { diamond, marker } from '../scene/markers';
import { prefersReducedMotion, S } from '../scene/Scene';
import { Chart, legendRow, type PointSet, type Series } from '../ui/chart';
import { h, setText } from '../ui/dom';
import { duration, num, sig } from '../ui/format';
import { segmented, snaps, type Binding } from '../ui/widgets';
import { COLORS, earthPos, mount, nrhoTable, REPO, rgb, views } from './common';

type NavData = typeof import('../data/navigation.json');
type TrialData = NavData['trials'][number];
type Schedule = 'continuous' | 'gap' | 'three';
type Cutoff = 24 | 4;
type Phase = 0 | 0.65;

// the data are about 0.5 MB, so they load as their own chunk, starting with the page
const dataPromise: Promise<NavData> = import('../data/navigation.json').then((m) => ((m as unknown as { default?: NavData }).default ?? m) as NavData);

const SRC = 'HaloKeeping.jl (export/julia/export_navigation.jl)';
const C = {
  tracked: '#8bb596',
  cutoff: '#d0a06a',
  gap: '#c8705c',
  idle: '#6b7177',
  ellipsoid: '#a3c0cf',
  beam: '#dedcd7',
  vel: '#ad9cc2',
};
const STATION_NAME = ['Goldstone', 'Madrid', 'Canberra'];
const SCHEDULE_NAME: Record<Schedule, string> = {
  continuous: 'continuous',
  gap: 'continuous, none within 24 h of perilune',
  three: 'three 8-hour passes per revolution',
};
const SURVEY_NAME: Partial<Record<string, string>> = {
  'continuous|24': 'continuous, 24 h cutoff',
  'continuous|4': 'continuous, 4 h cutoff',
  'gap|24': 'continuous, 24 h cutoff, none within 24 h of perilune',
  'three|24': 'three 8-hour passes, 24 h cutoff',
};
const MAGS = [1000, 5000, 25000] as const;
const K_SIGMA = 3;

function niceKm(target: number): number {
  const p = 10 ** Math.floor(Math.log10(target));
  for (const m of [1, 2, 5, 10]) if (m * p >= target) return m * p;
  return 10 * p;
}

/** Status of tracking for the spacecraft at its own phase in the revolution. */
type Status = { kind: 'pass'; pass: Pass } | { kind: 'cutoff'; hours: number } | { kind: 'gap' } | { kind: 'between' } | { kind: 'none' };

class Navigation implements Chapter {
  id = 'navigation';
  title = 'Navigation';
  body = [
    'Stationkeeping needs to know where the spacecraft is. On the NRHO that knowledge comes from the ground: the Deep Space Network’s antennas at Goldstone, Madrid and Canberra measure the <b>range</b> and <b>range rate</b> to the spacecraft as the Earth turns. A <b>Kalman filter</b> (an EKF) merges those measurements with the orbit’s dynamics into an estimate and a covariance, how sure it is. <i>HaloKeeping.jl</i> flies its stationkeeping loop with this filter in it, using the tracking model Newman and Davis published for the Gateway: 1 m range and 0.1 mm/s range-rate noise, and a range bias for each pass.',
    'The glass ellipsoid riding the spacecraft is the filter’s 3σ position uncertainty, magnified so it can be seen. It shrinks while a station tracks, grows while nothing does, and swells through perilune, where the dynamics stretch any error. Each desaturation is an unmeasured push, so the filter’s velocity uncertainty jumps.',
    'Operations plan each burn from data that stop some time before it: a <b>24 hour data cutoff</b>. With the burn at apolune that costs little. Move the burn to a day after perilune, the cheapest place when errors are injected in the scene on stationkeeping, and the cutoff falls just after perilune. The filter then has to predict through the perilune desaturations it has not measured: its velocity error at the burn is about 11 mm/s per axis instead of 3.3. That is why the burn there costs 1.66 times one at apolune. With a 4 hour cutoff the penalty goes away.',
  ];
  beats = [
    { id: 'tracking', label: 'Tracking from the ground' },
    { id: 'passes', label: 'Three passes per revolution' },
    { id: 'cutoff', label: 'The data cutoff' },
    { id: 'late', label: 'Burn a day after perilune' },
    { id: 'short', label: 'A 4 hour cutoff' },
  ];
  sources = [
    { text: 'HaloKeeping.jl: the filter in the loop', href: `${REPO.hk}#findings` },
    { text: 'navigation.jl', href: `${REPO.hk}/blob/main/src/navigation.jl` },
  ];
  limits =
    'One Monte Carlo trial (seed 1) for each setting, five revolutions, from HaloKeeping.jl’s EKF in the loop on the circular restricted three-body model. The Earth’s equator is taken as the Earth–Moon plane; measurements are instantaneous and geometric (no light time, troposphere or ionosphere); the filter knows the dynamics apart from white process noise, and knows when desaturations happen but not their size. The spacecraft is drawn on the reference orbit at its own phase, and the ellipsoid is magnified about it.';

  private data: NavData | null = null;
  private schedule: Schedule = 'continuous';
  private cutoff: Cutoff = 24;
  private phase: Phase = 0;
  private mag: number = 5000;
  private beatId: string | null = 'tracking';
  private trial: TrialData | null = null;
  private series: CovarianceSeries | null = null;
  private playback: TrialPlayback | null = null;
  private unmount: (() => void) | null = null;
  private orbitLine: FatLine | null = null;
  private beam: FatLine | null = null;
  private craft: THREE.Sprite | null = null;
  private burnMark: THREE.Sprite | null = null;
  private desatMarks: THREE.Sprite[] = [];
  private stations: THREE.Sprite[] = [];
  private ellipse: EllipseOverlay | null = null;
  private scaleBar: HTMLElement | null = null;
  private scaleText: HTMLElement | null = null;
  private scaleLine: HTMLElement | null = null;
  private following = false;
  private followPending = false;
  private pendingBeat: string | null = null;
  private status: Status = { kind: 'none' };
  private readonly s6 = new Float64Array(6);
  private readonly rS = new Float64Array(3);
  private readonly vS = new Float64Array(3);
  private readonly cov = new Float64Array(6);
  private readonly craftPos = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private readonly beamPts = new Float32Array(6);

  enter(app: App): void {
    const tab = nrhoTable();
    this.orbitLine = new FatLine(tab.n + 1, { width: 2.4, opacity: 0.85, vertexColors: true });
    this.beam = new FatLine(2, { color: C.beam, width: 1.4, opacity: 0.75, additive: true });
    this.craft = marker(COLORS.craft, 0.022);
    this.burnMark = diamond(COLORS.burn, 0.02);
    this.desatMarks = Array.from({ length: 4 }, () => diamond(COLORS.desat, 0.013));
    this.stations = STATION_NAME.map(() => marker('#ffffff', 0.016, 0.9));
    this.ellipse = new EllipseOverlay(C.ellipsoid, 1, 1.6);
    this.unmount = mount(app, this.orbitLine.object, this.beam.object, this.craft, this.burnMark, ...this.desatMarks, ...this.stations, ...this.ellipse.objects);
    app.scene.labels.add('Moon', () => app.scene.moon.position, '', { radius: () => 0.46 });
    app.scene.labels.add('spacecraft', () => (this.trial ? this.craftPos : null), 'craft');
    app.scene.labels.add('burn', () => (this.trial ? this.burnMark!.position : null), 'small');
    // a station's label shows only while the station faces the camera
    const facing = (p: THREE.Vector3) => {
      const e = earthPos(app, this.tmp);
      return p.clone().sub(e).dot(app.scene.camera.position.clone().sub(e)) > 0;
    };
    STATION_NAME.forEach((n, i) => app.scene.labels.add(n, () => (this.trial && facing(this.stations[i]!.position) ? this.stations[i]!.position : null), 'small'));
    this.scaleText = h('div');
    this.scaleLine = h('div', { class: 'bar' });
    this.scaleBar = h('div', { class: 'overlay scale-bar', 'aria-hidden': 'true' }, this.scaleText, this.scaleLine);
    app.scene.renderer.domElement.parentElement?.append(this.scaleBar);
    this.trial = null;
    this.pendingBeat = 'tracking';
    void dataPromise.then((d) => {
      this.data = d;
      if (app.chapter !== (this as Chapter)) return;
      this.beat(this.pendingBeat ?? 'tracking');
      app.notify();
    });
  }

  exit(app: App): void {
    this.unmount?.();
    this.orbitLine?.dispose();
    this.beam?.dispose();
    this.ellipse?.dispose();
    this.scaleBar?.remove();
    this.unmount = null;
    this.trial = null;
    app.scene.earthPhase = 0;
    app.tLimit = Infinity;
  }

  private select(app: App): void {
    if (!this.data) return;
    const tr = this.data.trials.find((t) => t.schedule === this.schedule && t.cutoff_hours === this.cutoff && Math.abs(t.phase - this.phase) < 1e-9)!;
    this.trial = tr;
    this.series = new CovarianceSeries(tr.t, tr.pos_cov, tr.vel_sigma);
    const T = this.data.reference_period;
    const tEnd = Math.min(tr.t[tr.t.length - 1]!, tr.crossings[tr.crossings.length - 1]! + T);
    this.playback = new TrialPlayback(
      { seed: 1, burn_times: tr.burns, dv_mps: tr.dv_mps, crossings: tr.crossings, t_end: tEnd, desaturation_times: tr.desaturations, annual_dv_mps: 0, total_dv_mps: 0 } as Trial,
      T,
    );
    app.scene.earthPhase = tr.theta0;
    app.tLimit = tEnd;
    this.colourOrbit();
    this.placeMarkers();
  }

  /** Where in a revolution (time since the apolune crossing) tracking is scheduled. */
  private scheduledAt(tau: number): 'tracked' | 'cutoff' | 'gap' | 'idle' {
    const tr = this.trial!;
    const T = this.data!.reference_period;
    const k = tr.tracking;
    const tb = this.phase * T;
    // the cutoff before this revolution's burn, or the next revolution's (wrapping)
    for (const b of [tb, tb + T, tb - T]) if (tau >= b - k.cutoff && tau < b) return 'cutoff';
    if (k.perilune_gap > 0 && Math.abs(tau - T / 2) < k.perilune_gap) return 'gap';
    return k.passes.some((p) => tau >= p[0]! && tau < p[1]!) ? 'tracked' : 'idle';
  }

  private colourOrbit(): void {
    const tab = nrhoTable();
    const n = tab.n + 1;
    const pts = new Float32Array(3 * n);
    const col = new Float32Array(3 * n);
    const T = this.data!.reference_period;
    for (let i = 0; i < n; i++) {
      const tau = (i / tab.n) * T;
      tab.stateAt(tau % T, this.s6);
      pts[3 * i] = this.s6[0]! * S;
      pts[3 * i + 1] = this.s6[2]! * S;
      pts[3 * i + 2] = -this.s6[1]! * S;
      const c = rgb(C[this.scheduledAt(tau)]);
      col.set(c, 3 * i);
    }
    this.orbitLine!.set(pts, n, col);
  }

  private placeMarkers(): void {
    const tab = nrhoTable();
    const T = this.data!.reference_period;
    const at = (ph: number, s: THREE.Sprite) => {
      tab.stateAt((((ph % 1) + 1) % 1) * T, this.s6);
      s.position.set(this.s6[0]! * S, this.s6[2]! * S, -this.s6[1]! * S);
    };
    at(this.phase, this.burnMark!);
    [0.48, 0.5, 0.52, this.phase - 0.02].forEach((p, i) => at(p, this.desatMarks[i]!));
  }

  activeBeat(): string | null {
    return this.beatId;
  }

  beat(id: string): void {
    const app = appRef!;
    this.beatId = id;
    if (!this.data) {
      this.pendingBeat = id;
      return;
    }
    const T = this.data.reference_period;
    const set = (s: Schedule, c: Cutoff, p: Phase) => {
      this.schedule = s;
      this.cutoff = c;
      this.phase = p;
      this.select(app);
    };
    const hr = fromDays(1 / 24);
    if (id === 'tracking') {
      set('continuous', 24, 0);
      app.t = 1.15 * T;
      app.rateDays = 1 / 24;
      this.mag = 5000;
      this.earthView(app);
    } else if (id === 'passes') {
      set('three', 24, 0);
      app.t = 1.0 * T;
      app.rateDays = 6 / 24;
      this.mag = 1000;
      this.follow(app, 9);
    } else if (id === 'cutoff') {
      set('continuous', 24, 0);
      app.t = this.trial!.burns[2]! - 30 * hr;
      app.rateDays = 1 / 24;
      this.mag = 25000;
      this.follow(app, 5);
    } else if (id === 'late') {
      set('continuous', 24, 0.65);
      app.t = this.trial!.burns[2]! - 30 * hr;
      app.rateDays = 1 / 24;
      this.mag = 5000;
      this.follow(app, 7);
    } else if (id === 'short') {
      set('continuous', 4, 0.65);
      app.t = this.trial!.burns[2]! - 30 * hr;
      app.rateDays = 1 / 24;
      this.mag = 5000;
      this.follow(app, 7);
    }
    app.playing = !prefersReducedMotion();
  }

  /** Flies to the spacecraft, then keeps it centred. */
  private follow(app: App, dist: number): void {
    if (!this.trial) return;
    this.craftAt(app.t);
    const off = new THREE.Vector3(0.55, 0.32, 0.77).normalize().multiplyScalar(dist);
    app.scene.flyTo(this.craftPos.clone().add(off), this.craftPos.clone());
    this.following = true;
    this.followPending = true;
  }

  private earthView(app: App): void {
    this.following = false;
    const e = earthPos(app);
    app.scene.flyTo(e.clone().add(new THREE.Vector3(-6.5, 3, 8)), e.clone().add(new THREE.Vector3(1.2, 0, 0)));
  }

  private craftAt(t: number): void {
    const T = this.data!.reference_period;
    const tau = this.playback ? this.playback.referencePhaseTime(t) : t;
    nrhoTable().stateAt(((tau % T) + T) % T, this.s6);
    this.craftPos.set(this.s6[0]! * S, this.s6[2]! * S, -this.s6[1]! * S);
  }

  private updateStatus(t: number): void {
    const tr = this.trial!;
    const T = this.data!.reference_period;
    const pass = passAt(tr.passes, t, tr.tracking.interval);
    if (pass) {
      this.status = { kind: 'pass', pass };
      return;
    }
    const k = lastAtOrBefore(tr.crossings, t);
    const tau = k < 0 ? t : t - tr.crossings[k]!;
    const s = this.scheduledAt(Math.min(tau, T - 1e-9));
    if (s === 'cutoff') {
      const next = tr.burns.find((b) => b > t);
      this.status = { kind: 'cutoff', hours: next === undefined ? 0 : toDays(next - t) * 24 };
    } else if (s === 'gap') this.status = { kind: 'gap' };
    else if (s === 'idle') this.status = { kind: 'between' };
    else this.status = { kind: 'none' };
  }

  frame(app: App): void {
    appRef = app;
    if (!this.trial || !this.series) {
      this.craft!.visible = false;
      this.ellipse!.visible = false;
      this.beam!.visible = false;
      this.scaleBar!.hidden = true;
      return;
    }
    if (app.t >= app.tLimit - 1e-9 && app.playing) app.playing = false;
    const t = app.t;
    this.craftAt(t);
    this.craft!.visible = true;
    this.craft!.position.copy(this.craftPos);
    // the filter's 3σ position ellipsoid, km -> scene units, magnified
    this.series.positionAt(t, this.cov);
    const scale = (this.mag * S) / L_STAR_KM;
    this.ellipse!.visible = true;
    this.ellipse!.set(this.craftPos, this.cov, K_SIGMA, scale);
    // ground stations and the beam
    const tr = this.trial;
    STATION_NAME.forEach((_, i) => {
      const st = this.data!.earth.stations[i]!;
      stationState(st.lat_deg, st.lon_deg, tr.theta0, t, this.rS, this.vS);
      this.stations[i]!.position.set(this.rS[0]! * S, this.rS[2]! * S, -this.rS[1]! * S);
    });
    this.updateStatus(t);
    if (this.status.kind === 'pass') {
      const st = this.stations[this.status.pass.station]!;
      this.stations.forEach((s, i) => ((s.material as THREE.SpriteMaterial).color.set(i === (this.status as { pass: Pass }).pass.station ? C.tracked : '#ffffff')));
      this.beamPts.set([st.position.x, st.position.y, st.position.z, this.craftPos.x, this.craftPos.y, this.craftPos.z]);
      this.beam!.set(this.beamPts, 2);
      this.beam!.visible = true;
    } else {
      this.stations.forEach((s) => (s.material as THREE.SpriteMaterial).color.set('#ffffff'));
      this.beam!.visible = false;
    }
    if (this.followPending && !app.scene.flying) {
      this.followPending = false;
      if (this.following) app.scene.setFollow(() => this.craftPos);
    }
    this.updateScaleBar(app);
  }

  private updateScaleBar(app: App): void {
    const cam = app.scene.camera;
    const dist = cam.position.distanceTo(this.craftPos);
    const H = app.scene.renderer.domElement.clientHeight || 600;
    const pxPerUnit = H / 2 / (dist * Math.tan((cam.fov * Math.PI) / 360));
    const pxPerKm = (pxPerUnit * this.mag * S) / L_STAR_KM;
    const kmBar = niceKm(70 / pxPerKm);
    this.scaleLine!.style.width = `${(kmBar * pxPerKm).toFixed(0)}px`;
    const label = `${kmBar >= 1 ? num(kmBar) : num(kmBar, kmBar >= 0.1 ? 1 : 2)} km of uncertainty · shown ×${num(this.mag)}`;
    if (this.scaleText!.textContent !== label) setText(this.scaleText!, label);
    this.scaleBar!.hidden = dist > 40;
  }

  controls(app: App, b: Binding[]): HTMLElement[] {
    const reload = () => {
      this.beatId = null;
      const t = app.t;
      this.select(app);
      app.t = Math.min(t, app.tLimit);
      app.notify();
    };
    return [
      segmented<Schedule>(
        'Tracking',
        [
          ['continuous', 'Continuous'],
          ['three', 'Three passes'],
          ['gap', 'Gap at perilune'],
        ],
        () => this.schedule,
        (v) => ((this.schedule = v), reload()),
        b,
      ),
      segmented<Cutoff>(
        'Data cutoff before each burn',
        [
          [24, '24 hours'],
          [4, '4 hours'],
        ],
        () => this.cutoff,
        (v) => ((this.cutoff = v), reload()),
        b,
      ),
      segmented<Phase>(
        'Burn',
        [
          [0, 'At apolune'],
          [0.65, 'A day after perilune (158°)'],
        ],
        () => this.phase,
        (v) => ((this.phase = v), reload()),
        b,
      ),
      segmented<number>(
        'Ellipsoid magnified',
        MAGS.map((m) => [m, `×${num(m)}`] as [number, string]),
        () => this.mag,
        (v) => ((this.mag = v), app.notify()),
        b,
      ),
      snaps(
        [
          ['Next burn', () => this.jumpTo(app, 'burn')],
          ['Next perilune', () => this.jumpTo(app, 'perilune')],
        ],
        'Jump ahead',
      ),
    ];
  }

  private jumpTo(app: App, what: 'burn' | 'perilune'): void {
    if (!this.trial || !this.data) return;
    const T = this.data.reference_period;
    const hr = fromDays(1 / 24);
    const targets = what === 'burn' ? this.trial.burns : this.trial.crossings.map((c) => c + T / 2);
    // land a little before it, so the approach plays
    const next = targets.find((x) => x - 6 * hr > app.t + 1e-9);
    if (next !== undefined) app.t = Math.min(app.tLimit, next - 6 * hr);
    this.beatId = null;
    app.notify();
  }

  instrument(app: App, b: Binding[]): HTMLElement {
    const mk = (yDomain: [number, number], yTicks: number[], yLabel: string, aria: string) =>
      new Chart(
        {
          width: 360,
          height: 136,
          xDomain: [0, 33],
          yDomain,
          yLog: true,
          xTicks: [0, 5, 10, 15, 20, 25, 30],
          xFormat: (v) => String(v),
          yTicks,
          yFormat: (v) => (v >= 1 ? num(v) : String(v)),
          xLabel: 'days',
          yLabel,
          marginTop: 18,
        },
        aria,
      );
    const posChart = mk([0.005, 5], [0.01, 0.1, 1], 'position 1σ per axis, km', 'The filter position uncertainty over the trial');
    const velChart = mk([1, 2000], [1, 10, 100, 1000], 'velocity 1σ per axis, mm/s', 'The filter velocity uncertainty over the trial');
    const note = h('div', { class: 'instrument-note' });
    let key = '';
    b.push(() => {
      if (!this.trial || !this.data) {
        setText(note, 'Loading the filter runs…');
        return;
      }
      const tr = this.trial;
      const d = (t: number) => toDays(t);
      posChart.setCursor(d(app.t));
      velChart.setCursor(d(app.t));
      const k = `${tr.schedule}|${tr.cutoff_hours}|${tr.phase}`;
      if (k === key) return;
      key = k;
      const x = tr.t.map(d);
      const pos = tr.pos_cov.map((c) => Math.sqrt((c[0]! + c[1]! + c[2]!) / 3));
      // tracking strip at the foot of each chart, cutoff windows above it
      const strip = (y: number): Series[] => {
        const px: number[] = [];
        const py: number[] = [];
        for (const p of tr.passes) {
          px.push(d(p.start), d(p.stop), NaN);
          py.push(y, y, NaN);
        }
        const cx: number[] = [];
        const cy: number[] = [];
        for (const tb of tr.burns) {
          cx.push(d(tb - tr.tracking.cutoff), d(tb), NaN);
          cy.push(y, y, NaN);
        }
        return [
          { x: px, y: py, color: C.tracked, width: 5, label: 'tracked', gaps: true, opacity: 0.75, linecap: 'butt' },
          { x: cx, y: cy, color: C.cutoff, width: 5, label: 'cutoff', gaps: true, opacity: 0.9, linecap: 'butt' },
        ];
      };
      const burns = (y: number): PointSet => ({ pts: tr.burns.map((tb) => ({ x: d(tb), y })), color: COLORS.burn, label: 'burns', shape: 'square' });
      posChart.draw([...strip(0.0065), { x, y: pos, color: C.ellipsoid, width: 1.6, label: 'position' }], [burns(0.0065)]);
      velChart.draw([...strip(1.3), { x, y: tr.vel_sigma, color: C.vel, width: 1.6, label: 'velocity' }], [burns(1.3)]);
      setText(
        note,
        `One trial (seed 1), ${SCHEDULE_NAME[this.schedule]}, ${this.cutoff} h cutoff. The first revolution starts from the insertion error, 0.5 km and 2.7 mm/s per axis. Velocity peaks are perilune passes; steps are desaturations.`,
      );
    });
    return h(
      'div',
      { class: 'instrument-card' },
      h('div', { class: 'instrument-title' }, h('span', {}, 'What the filter knows'), h('span', { class: 'tag pre', title: `Precomputed: ${SRC}` }, 'precomputed')),
      posChart.svg,
      velChart.svg,
      legendRow([
        { label: 'tracked', color: C.tracked },
        { label: 'data cutoff', color: C.cutoff },
        { label: 'burn', color: COLORS.burn, dot: true },
      ]),
      note,
    );
  }

  readout(app: App): ReadoutRow[] {
    if (!this.trial || !this.data || !this.series) return [{ label: 'Filter runs', value: 'loading…' }];
    const tr = this.trial;
    const t = app.t;
    const T = this.data.reference_period;
    const rows: ReadoutRow[] = [
      { label: 'Time since insertion', value: duration(toDays(t)), tag: 'live' },
      { label: 'Revolution', value: `${Math.min(5, Math.floor(t / T) + 1)} of 5`, tag: 'live' },
    ];
    this.updateStatus(t);
    const st = this.status;
    if (st.kind === 'pass') {
      const s = this.data.earth.stations[st.pass.station]!;
      stationState(s.lat_deg, s.lon_deg, tr.theta0, t, this.rS, this.vS);
      const tau = this.playback!.referencePhaseTime(t);
      nrhoTable().stateAt(((tau % T) + T) % T, this.s6);
      const [rho, rate] = rangeAndRate(this.s6, this.rS, this.vS);
      rows.push(
        { label: 'Tracking (range, range rate)', value: STATION_NAME[st.pass.station]!, tag: 'pre', source: `${SRC}: the trial's pass schedule`, color: C.tracked },
        { label: 'Elevation at the station', value: `${num((elevation(this.rS, this.s6) * 180) / Math.PI, 1)}°`, tag: 'live' },
        { label: 'Range', value: `${num(rho * L_STAR_KM)} km`, tag: 'live' },
        { label: 'Range rate', value: `${num(rate * V_STAR_KMS * 1000, 1)} m/s`, tag: 'live' },
      );
    } else {
      const text =
        st.kind === 'cutoff'
          ? `cutoff, burn in ${num(st.hours, 0)} h`
          : st.kind === 'gap'
            ? 'perilune gap'
            : st.kind === 'between'
              ? 'between passes'
              : 'no station above 10°';
      rows.push({ label: 'Tracking', value: text, tag: 'pre', source: `${SRC}: the trial's pass schedule`, color: st.kind === 'cutoff' ? C.cutoff : st.kind === 'gap' ? C.gap : undefined });
    }
    this.series.positionAt(t, this.cov);
    rows.push(
      { label: 'Position 1σ per axis', value: `${sig(this.series.positionSigmaAt(t), 2)} km`, tag: 'pre', source: SRC, color: C.ellipsoid },
      { label: 'Velocity 1σ per axis', value: `${sig(this.series.velocityAt(t), 3)} mm/s`, tag: 'pre', source: SRC, color: C.vel },
    );
    const kb = tr.knowledge_at_burns.slice(2);
    if (kb.length) {
      const v = Math.sqrt(kb.reduce((a, x) => a + x.vel_mmps ** 2, 0) / kb.length);
      rows.push({ label: 'Velocity 1σ at burns 3–5, this trial', value: `${num(v, 2)} mm/s`, tag: 'pre', source: SRC });
    }
    const label = SURVEY_NAME[`${this.schedule}|${this.cutoff}`];
    const sv = label ? this.data.survey.rows.find((r) => r.tracking === label && Math.abs(r.phase - this.phase) < 1e-9) : undefined;
    if (sv) rows.push({ label: 'Velocity 1σ at the burn, 100 trials', value: `${num(sv.vel_sigma_mmps, 2)} mm/s`, tag: 'pre', source: this.data.survey.provenance });
    if (this.schedule === 'continuous' && this.cutoff === 24) {
      const f = this.data.filter.rows.find((r) => Math.abs(r.phase - this.phase) < 1e-9);
      if (f) {
        rows.push({ label: 'Annual ΔV with this filter, 1,000 trials', value: `${num(f.ekf.value, 3)} m/s [${num(f.ekf.lo!, 3)}, ${num(f.ekf.hi!, 3)}]`, tag: 'pre', source: this.data.filter.provenance });
        if (this.phase !== 0 && f.ekf_to_apolune.lo !== undefined)
          rows.push({ label: 'Over a burn at apolune', value: `${num(f.ekf_to_apolune.value, 3)} [${num(f.ekf_to_apolune.lo, 3)}, ${num(f.ekf_to_apolune.hi!, 3)}]`, tag: 'pre', source: this.data.filter.provenance });
      }
    }
    return rows;
  }

  describe(app: App): string {
    if (!this.trial || !this.data || !this.series) return 'The filter runs are loading.';
    const st = this.status;
    const where =
      st.kind === 'pass'
        ? `${STATION_NAME[st.pass.station]} is tracking it`
        : st.kind === 'cutoff'
          ? 'tracking has stopped for the data cutoff before the next burn'
          : st.kind === 'gap'
            ? 'it is within a day of perilune, where this schedule has no tracking'
            : 'no station is tracking it';
    return `The spacecraft is ${duration(toDays(app.t))} into the trial and ${where}. The filter's 3σ position ellipsoid, shown magnified ${num(this.mag)} times, corresponds to ${sig(this.series.positionSigmaAt(app.t), 2)} km per axis (1σ); its velocity uncertainty is ${sig(this.series.velocityAt(app.t), 3)} mm/s per axis.`;
  }

  legend(): LegendItem[] {
    return [
      { label: 'Tracked part of each revolution', color: C.tracked, kind: 'line' },
      { label: 'Data cutoff before the burn', color: C.cutoff, kind: 'line' },
      ...(this.schedule === 'gap' ? [{ label: 'No tracking near perilune', color: C.gap, kind: 'line' as const }] : []),
      ...(this.schedule === 'three' ? [{ label: 'Between passes', color: C.idle, kind: 'line' as const }] : []),
      { label: '3σ position uncertainty (magnified)', color: C.ellipsoid, kind: 'ring' },
      { label: 'Burn', color: COLORS.burn, kind: 'diamond' },
      { label: 'Desaturation', color: COLORS.desat, kind: 'diamond' },
      { label: 'Station tracking now', color: C.tracked, kind: 'dot' },
    ];
  }

  cameraViews(app: App) {
    return [
      { label: 'Follow the spacecraft', go: () => this.follow(app, 7) },
      { label: 'Whole orbit', go: () => ((this.following = false), views.moon(app, 0.3)) },
      { label: 'Earth', go: () => this.earthView(app) },
      { label: 'Earth–Moon', go: () => ((this.following = false), views.system(app)) },
    ];
  }
}

let appRef: App | null = null;

export function navigationChapter(app: App): Chapter {
  appRef = app;
  return new Navigation();
}
