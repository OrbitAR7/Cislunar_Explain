import * as THREE from 'three';
import type { App } from '../app/App';
import type { Chapter, LegendItem, ReadoutRow } from '../app/types';
import { fromDays, L_STAR_KM, toDays } from '../physics/cr3bp';
import { applyMat3, catmullRom, latLonToUnit, matrixAt, newSkyFix, R_MOON_MEAN_KM, skyFix, type SkyFix } from '../physics/gnss';
import { FatLine } from '../scene/lines';
import { marker } from '../scene/markers';
import { prefersReducedMotion, S } from '../scene/Scene';
import { Chart, legendRow, type Series } from '../ui/chart';
import { h, setText } from '../ui/dom';
import { num } from '../ui/format';
import { segmented, slider, snaps, type Binding } from '../ui/widgets';
import { moonPos, mount, REPO, views } from './common';

type CData = typeof import('../data/constellation.json');
type Design = 's_elfo' | 'clfo';

const dataPromise: Promise<CData> = import('../data/constellation.json').then((m) => ((m as unknown as { default?: CData }).default ?? m) as CData);

const SRC = 'lunar-gnss-sim (export/python/export_constellation.py)';
const SRC_ODTS = 'lunar-odts (export/python/export_constellation.py)';
const PLANE_COLORS = ['#7cc4ff', '#c79bff', '#ff9f5a', '#34d399'];
const USER_COLOR = '#ffe066';
const BEAM_COLOR = '#e8ecf8';
const DESIGN_NAME: Record<Design, string> = { s_elfo: '12 in elliptical orbits', clfo: '24 in circular orbits' };

/** Tracking architectures of lunar-odts, with plain names. A3 alone is left out: its number is a datum artefact. */
const ARCHS: { key: string; name: string; short: string; color: string; dash?: string }[] = [
  { key: 'A1', name: 'Earth ground stations (DSN)', short: 'Earth', color: '#7cc4ff' },
  { key: 'A2', name: 'GPS received at the Moon', short: 'GPS', color: '#c79bff' },
  { key: 'A2 (10 dB)', name: 'GPS, 10 dB weaker signal', short: 'GPS −10 dB', color: '#c79bff', dash: '4 3' },
  { key: 'A4', name: 'a station near the south pole', short: 'Polar station', color: '#ff9f5a' },
  { key: 'A1+A3', name: 'Earth stations and crosslinks', short: 'Earth + links', color: '#34d399' },
  { key: 'A2+A3', name: 'GPS and crosslinks', short: 'GPS + links', color: '#ffe066' },
  { key: 'A3+A4', name: 'polar station and crosslinks', short: 'Polar + links', color: '#ff6b85' },
  { key: 'A1+A2+A3+A4', name: 'all four together', short: 'All four', color: '#e8ecf8' },
];

const SITE_KEYS: [number, string][] = [
  [-90, 'south pole'],
  [-86, 'Malapert region'],
  [0, 'near-side equator'],
  [90, 'north pole'],
];

class Constellation implements Chapter {
  id = 'constellation';
  title = 'A navigation constellation for the Moon';
  available = true;
  body = [
    'Missions are heading for the Moon’s south pole, and they will need to know where they are without waiting on Earth. One answer is a small satellite navigation system around the Moon. <i>lunar-gnss-sim</i> builds two example designs from a public trade study (arXiv:2510.16030) and propagates them with the Moon’s gravity field to degree 3 and the pulls of the Earth and the Sun: <b>12 satellites in elliptical frozen orbits</b> (55°, 24 hours) and <b>24 in circular orbits</b> (39.2°, 12 hours).',
    'The elliptical orbits put apolune over the south pole, and a satellite moves slowly there, so each one spends most of its day above the southern hemisphere. Their eccentricity is “frozen”: the Earth’s pull keeps apolune over the south for months without burns, provided the inclination is measured from the Earth–Moon orbit plane, not the lunar equator.',
    'A receiver needs four satellites in view to fix its position and clock. The <b>dilution of precision</b> (DOP) says how much the geometry magnifies ranging errors into position errors; the browser computes it live from the satellites in view of the user, above a 5° mask. At the south pole the elliptical design keeps 9 to 11 satellites in view with a PDOP near 2; at the north pole it gives nothing. The circular design covers the whole Moon, but more thinly at the poles.',
    'The satellites must also know their own orbits and clocks. <i>lunar-odts</i> asks how well, as the <b>signal-in-space error</b> (SISE), for six-satellite versions of the two designs under four ways of tracking them: Earth stations (the same Deep Space Network measurements as the last chapter), GPS received at lunar distance, crosslinks between the satellites, and a station near the south pole. Most combinations stay well under the 40 m that the LunaNet standard proposes.',
  ];
  beats = [
    { id: 'south', label: 'Coverage of the south pole' },
    { id: 'apolune', label: 'Why the orbits are elliptical' },
    { id: 'north', label: 'Nothing at the north pole' },
    { id: 'global', label: 'A circular alternative' },
    { id: 'sise', label: 'How well the satellites know their orbits' },
  ];
  sources = [
    { text: 'lunar-gnss-sim: constellations and DOP', href: REPO.gnss },
    { text: 'lunar-odts: signal-in-space error', href: `${REPO.odts}#readme` },
  ];
  limits =
    'Satellite orbits are lunar-gnss-sim’s propagation over two days from 1 January 2027: lunar gravity to degree 3, Earth and Sun from analytic ephemerides (the Moon’s position good to about 230 km), no station-keeping. Users stand on a spherical Moon with no terrain, and DOP is geometry only. The 28-day coverage figures are lunar-gnss-sim’s own run. The SISE figures are lunar-odts covariance analyses of six-satellite versions of each design, resting on assumed measurement noise, clock drift and frame errors; the 40 m LunaNet figure is marked “to be confirmed” in the standard. Satellites are drawn as dots, not to scale.';

  private data: CData | null = null;
  private design: Design = 's_elfo';
  private lat = -90;
  private arch = 'A1';
  private beatId: string | null = 'south';
  private unmount: (() => void) | null = null;
  private sats: THREE.Sprite[] = [];
  private trails: FatLine[] = [];
  private beams: FatLine[] = [];
  private user: THREE.Sprite | null = null;
  private fix: SkyFix = newSkyFix(24);
  private readonly me = new Float64Array(9);
  private readonly rot = new Float64Array(3 * 24);
  private readonly meSats = new Float64Array(3 * 24);
  private readonly p3 = new Float64Array(3);
  private readonly userPos = new THREE.Vector3();
  private readonly moonC = new THREE.Vector3();
  private trailBuf = new Float32Array(3 * 200);
  private readonly beamBuf = new Float32Array(6);
  private computedKey = '';
  private series: { pdop: number[]; nvis: number[]; key: string } | null = null;
  private sky: SVGSVGElement | null = null;
  private skyDots: SVGCircleElement[] = [];

  enter(app: App): void {
    this.sats = Array.from({ length: 24 }, () => marker('#ffffff', 0.018));
    this.trails = Array.from({ length: 24 }, () => new FatLine(200, { width: 1.2, opacity: 0.4 }));
    this.beams = Array.from({ length: 24 }, () => new FatLine(2, { color: BEAM_COLOR, width: 1, opacity: 0.55, additive: true }));
    this.user = marker(USER_COLOR, 0.022);
    this.unmount = mount(app, ...this.sats, ...this.trails.map((t) => t.object), ...this.beams.map((b) => b.object), this.user);
    app.scene.labels.add('Moon', () => (this.data ? null : app.scene.moon.position));
    app.scene.labels.add('user', () => (this.data ? this.userPos : null), 'craft');
    app.scene.labels.add('to the Earth', () => (this.data ? this.moonC.clone().add(new THREE.Vector3(-4.8, 0, 0)) : null), 'small');
    this.data = null;
    void dataPromise.then((d) => {
      this.data = d;
      if (app.chapter !== (this as Chapter)) return;
      this.beat(this.beatId ?? 'south');
      app.notify();
    });
  }

  exit(app: App): void {
    this.unmount?.();
    this.trails.forEach((t) => t.dispose());
    this.beams.forEach((b) => b.dispose());
    this.unmount = null;
    app.scene.moonAxes = null;
    app.tLimit = Infinity;
  }

  private get d() {
    return this.data!.designs.find((x) => x.key === this.design)!;
  }

  private get step(): number {
    return this.data!.step_s;
  }

  activeBeat(): string | null {
    return this.beatId;
  }

  beat(id: string): void {
    const app = appRef!;
    this.beatId = id;
    if (!this.data) return;
    app.tLimit = fromDays(this.data.days);
    app.t = 0;
    app.rateDays = 1 / 24;
    if (id === 'south') {
      this.design = 's_elfo';
      this.lat = -90;
      this.fromSouth(app);
    } else if (id === 'apolune') {
      this.design = 's_elfo';
      this.lat = -90;
      this.side(app);
    } else if (id === 'north') {
      this.design = 's_elfo';
      this.lat = 90;
      this.fromNorth(app);
    } else if (id === 'global') {
      this.design = 'clfo';
      this.lat = 0;
      this.side(app);
    } else if (id === 'sise') {
      this.design = 's_elfo';
      this.lat = -90;
      this.arch = 'A1';
      app.rateDays = 6 / 24;
      this.side(app);
    }
    this.series = null;
    app.playing = !prefersReducedMotion();
  }

  private fromSouth(app: App): void {
    const m = moonPos(app);
    app.scene.flyTo(m.clone().add(new THREE.Vector3(4.6, -7.2, 5.6)), m.clone().add(new THREE.Vector3(0, -1.4, 0)));
  }

  private fromNorth(app: App): void {
    const m = moonPos(app);
    app.scene.flyTo(m.clone().add(new THREE.Vector3(4.6, 6.6, 5.6)), m.clone().add(new THREE.Vector3(0, 0.4, 0)));
  }

  private side(app: App): void {
    const m = moonPos(app);
    app.scene.flyTo(m.clone().add(new THREE.Vector3(1.2, -1.8, 11.5)), m.clone().add(new THREE.Vector3(0, -1.2, 0)));
  }

  /** Scene position of a Moon-centred rotating-frame point in km. */
  private toScene(x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    return out.set(this.moonC.x + (x / L_STAR_KM) * S, this.moonC.y + (z / L_STAR_KM) * S, this.moonC.z - (y / L_STAR_KM) * S);
  }

  frame(app: App): void {
    appRef = app;
    if (!this.data) {
      this.sats.forEach((s) => (s.visible = false));
      this.trails.forEach((t) => (t.visible = false));
      this.beams.forEach((b) => (b.visible = false));
      this.user!.visible = false;
      return;
    }
    if (app.t >= app.tLimit - 1e-9 && app.playing) app.playing = false;
    this.compute(app);
    const tSec = toDays(app.t) * 86400;
    const step = this.step;
    const d = this.d;
    const n = d.n_sat;
    app.scene.moonAxes = this.me;
    // the user, just above the surface
    const u = latLonToUnit(this.lat, 0);
    for (let c = 0; c < 3; c++) u[c] = u[c]! * R_MOON_MEAN_KM * 1.004;
    applyMat3(this.me, u, this.p3);
    this.toScene(this.p3[0]!, this.p3[1]!, this.p3[2]!, this.userPos);
    this.user!.visible = true;
    this.user!.position.copy(this.userPos);
    const periodS = d.elements.period_h * 3600;
    const v = new THREE.Vector3();
    for (let k = 0; k < 24; k++) {
      const s = this.sats[k]!;
      const tr = this.trails[k]!;
      const bm = this.beams[k]!;
      if (k >= n) {
        s.visible = tr.visible = bm.visible = false;
        continue;
      }
      const plane = d.planes.findIndex((p) => p.includes(k));
      const col = PLANE_COLORS[plane % PLANE_COLORS.length]!;
      this.toScene(this.rot[3 * k]!, this.rot[3 * k + 1]!, this.rot[3 * k + 2]!, v);
      s.visible = true;
      s.position.copy(v);
      (s.material as THREE.SpriteMaterial).color.set(col);
      // the orbit over one period around now (within the exported window), from the samples
      const track = d.positions[k]!;
      const endS = (track.length - 1) * step;
      const t0 = Math.max(0, Math.min(endS - periodS, tSec - periodS / 2));
      const k0 = Math.ceil(t0 / step);
      const k1 = Math.min(track.length - 1, Math.floor((t0 + periodS) / step));
      let m = 0;
      const buf = this.trailBuf;
      for (let i = k0; i <= k1 && m < 200; i++, m++) {
        const p = track[i]!;
        buf[3 * m] = this.moonC.x + (p[0]! / L_STAR_KM) * S;
        buf[3 * m + 1] = this.moonC.y + (p[2]! / L_STAR_KM) * S;
        buf[3 * m + 2] = this.moonC.z - (p[1]! / L_STAR_KM) * S;
      }
      tr.material.color.set(col);
      tr.set(buf, m);
      tr.visible = m > 1;
      if (this.fix.visible[k]) {
        this.beamBuf.set([this.userPos.x, this.userPos.y, this.userPos.z, v.x, v.y, v.z]);
        bm.set(this.beamBuf, 2);
        bm.visible = true;
      } else bm.visible = false;
    }
  }

  /** Satellite positions, the Moon's orientation and the user's sky at the app's time. */
  private compute(app: App): void {
    const key = `${app.t}|${this.design}|${this.lat}`;
    if (key === this.computedKey || !this.data) return;
    this.computedKey = key;
    const tSec = toDays(app.t) * 86400;
    const d = this.d;
    moonPos(app, this.moonC);
    matrixAt(this.data.me_to_rot, this.step, tSec, this.me);
    // satellites: rotating frame (for drawing) and ME (for the user's sky)
    for (let k = 0; k < d.n_sat; k++) {
      catmullRom(d.positions[k]!, this.step, tSec, this.rot, 3 * k);
      applyMat3(this.me, this.rot, this.meSats, 3 * k, true, 3 * k);
    }
    skyFix(this.lat, 0, this.meSats, d.n_sat, this.data.mask_deg, this.fix);
  }

  /** PDOP and satellites in view for this user at every sample of the window. */
  private ensureSeries(): void {
    if (!this.data) return;
    const key = `${this.design}|${this.lat}`;
    if (this.series?.key === key) return;
    const d = this.d;
    const fix = newSkyFix(d.n_sat);
    const sats = new Float64Array(3 * d.n_sat);
    const pdop: number[] = [];
    const nvis: number[] = [];
    this.data.me_to_rot.forEach((m, j) => {
      d.positions.forEach((track, k) => applyMat3(m, track[j]!, sats, 3 * k, true));
      skyFix(this.lat, 0, sats, d.n_sat, this.data!.mask_deg, fix);
      pdop.push(fix.pdop);
      nvis.push(fix.nVis);
    });
    this.series = { pdop, nvis, key };
  }

  controls(app: App, b: Binding[]): HTMLElement[] {
    const changed = () => {
      this.beatId = null;
      this.series = null;
      app.notify();
    };
    const lat = slider(
      'User latitude',
      -90,
      90,
      1,
      () => this.lat,
      (v) => ((this.lat = v), changed()),
      (v) => (v === 0 ? 'equator' : `${Math.abs(v)}° ${v < 0 ? 'S' : 'N'}`),
      b,
      'On the meridian that faces the Earth. Arrow keys step one degree.',
    );
    return [
      segmented<Design>(
        'Constellation',
        [
          ['s_elfo', '12 elliptical (S-ELFO)'],
          ['clfo', '24 circular (CLFO)'],
        ],
        () => this.design,
        (v) => ((this.design = v), changed()),
        b,
      ),
      lat.root,
      snaps(
        [
          ['South pole', () => ((this.lat = -90), changed())],
          ['86° S', () => ((this.lat = -86), changed())],
          ['Equator', () => ((this.lat = 0), changed())],
          ['North pole', () => ((this.lat = 90), changed())],
        ],
        'User presets',
      ),
      segmented<string>(
        'Tracking of the satellites (SISE card)',
        ARCHS.map((a) => [a.key, a.short] as [string, string]),
        () => this.arch,
        (v) => ((this.arch = v), (this.beatId = null), app.notify()),
        b,
      ),
    ];
  }

  instrument(app: App, b: Binding[]): HTMLElement {
    // sky plot: zenith at the centre, horizon at the rim, north up
    const NS = 'http://www.w3.org/2000/svg';
    const svgEl = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>) => {
      const e = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
      return e;
    };
    const R = 70;
    const sky = svgEl('svg', { viewBox: '-90 -86 180 172', width: '100%', style: 'max-width: 220px; display: block; margin: 0 auto', class: 'chart sky-plot', role: 'img', 'aria-label': 'Sky plot of the satellites seen by the user' });
    for (const el of [0, 30, 60]) sky.append(svgEl('circle', { cx: 0, cy: 0, r: (R * (90 - el)) / 90, fill: 'none', stroke: '#2b3550', 'stroke-width': 1 }));
    sky.append(svgEl('circle', { cx: 0, cy: 0, r: (R * 85) / 90, fill: 'none', stroke: '#56617f', 'stroke-width': 1, 'stroke-dasharray': '3 3' }));
    for (const [t, x, y] of [
      ['N', 0, -R - 6],
      ['E', R + 8, 3],
      ['S', 0, R + 12],
      ['W', -R - 8, 3],
    ] as [string, number, number][]) {
      const tx = svgEl('text', { x, y, 'text-anchor': 'middle', fill: '#8f9bc0', 'font-size': 9 });
      tx.textContent = t;
      sky.append(tx);
    }
    this.skyDots = Array.from({ length: 24 }, () => {
      const c = svgEl('circle', { r: 3.6, cx: 0, cy: 0 });
      sky.append(c);
      return c;
    });
    this.sky = sky;
    const skyNote = h('div', { class: 'instrument-note' });
    const pdopChart = new Chart(
      {
        width: 360,
        height: 120,
        xDomain: [0, 48],
        yDomain: [0, 12],
        xTicks: [0, 12, 24, 36, 48],
        xFormat: (v) => String(v),
        yTicks: [0, 3, 6, 9, 12],
        yFormat: (v) => String(v),
        xLabel: 'hours from 1 January 2027',
        yLabel: 'PDOP and satellites in view',
        marginTop: 18,
      },
      'PDOP and number of satellites in view over two days',
    );
    const siseChart = new Chart(
      {
        width: 360,
        height: 150,
        xDomain: [0, 24],
        yDomain: [0.5, 200],
        yLog: true,
        xTicks: [0, 6, 12, 18, 24],
        xFormat: (v) => String(v),
        yTicks: [1, 10, 100],
        yFormat: (v) => `${v} m`,
        xLabel: 'age of the broadcast orbit and clock, hours',
        yLabel: 'SISE, 95th percentile',
        marginTop: 18,
      },
      'Signal-in-space error against age of data for each tracking architecture',
    );
    const siseNote = h('div', { class: 'instrument-note' });
    let skyKey = '';
    let siseKey = '';
    b.push(() => {
      if (!this.data) {
        setText(skyNote, 'Loading the constellation…');
        return;
      }
      this.compute(app);
      // sky plot dots
      const d = this.d;
      let vis = 0;
      this.skyDots.forEach((c, k) => {
        if (k >= d.n_sat || this.fix.el[k]! < 0) {
          c.setAttribute('visibility', 'hidden');
          return;
        }
        const plane = d.planes.findIndex((p) => p.includes(k));
        const col = PLANE_COLORS[plane % PLANE_COLORS.length]!;
        const r = (R * (90 - (this.fix.el[k]! * 180) / Math.PI)) / 90;
        const az = this.fix.az[k]!;
        c.setAttribute('visibility', 'visible');
        c.setAttribute('cx', (r * Math.sin(az)).toFixed(1));
        c.setAttribute('cy', (-r * Math.cos(az)).toFixed(1));
        const up = this.fix.visible[k] === 1;
        if (up) vis++;
        c.setAttribute('fill', up ? col : 'none');
        c.setAttribute('stroke', col);
        c.setAttribute('stroke-width', '1.2');
      });
      setText(skyNote, `${vis} satellites above the 5° mask (filled), seen from ${this.latText()}. Rings: 0°, 30° and 60° elevation; dashed: the mask.`);
      // PDOP and visibility over the window
      this.ensureSeries();
      const s = this.series!;
      const hrs = s.pdop.map((_, j) => (j * this.step) / 3600);
      pdopChart.setCursor((toDays(app.t) * 86400) / 3600);
      const k1 = `${s.key}`;
      if (k1 !== skyKey) {
        skyKey = k1;
        const series: Series[] = [
          { x: [0, 48], y: [6, 6], color: '#56617f', width: 1, dash: '3 3', label: 'PDOP 6' },
          { x: hrs, y: s.nvis, color: '#8f9bc0', width: 1.1, label: 'in view' },
          { x: hrs, y: s.pdop.map((p) => (Number.isFinite(p) ? Math.min(p, 12) : NaN)), color: USER_COLOR, width: 1.6, label: 'PDOP', gaps: true },
        ];
        pdopChart.draw(series);
      }
      // SISE against age
      const sk = `${this.design}|${this.arch}`;
      if (sk !== siseKey) {
        siseKey = sk;
        const bins = this.data.sise.age_bins[this.design] as Record<string, number[][]>;
        const series: Series[] = [{ x: [0, 24], y: [40, 40], color: '#ff6b85', width: 1, dash: '4 3', label: '40 m' }];
        for (const a of ARCHS) {
          const rows = bins[a.key];
          if (!rows) continue;
          series.push({ x: rows.map((r) => r[0]! + 0.5), y: rows.map((r) => r[1]!), color: a.color, width: a.key === this.arch ? 2.4 : 1, dash: a.dash, opacity: a.key === this.arch ? 1 : 0.45, label: a.key });
        }
        siseChart.draw(series);
        const row = this.data.sise.table.find((r) => r.architecture === this.arch);
        const a = ARCHS.find((x) => x.key === this.arch)!;
        setText(
          siseNote,
          row
            ? `${a.name[0]!.toUpperCase()}${a.name.slice(1)}: ${num(row[this.design][0]!, row[this.design][0]! < 10 ? 2 : 1)} m over ages 0–6 h (${num(row[this.design][1]!, row[this.design][1]! < 10 ? 2 : 1)} m without the lunar-ephemeris term, which overstates the error seen from Earth). Six satellites of this design, rubidium clocks. Dashed red: the LunaNet 40 m (to be confirmed).`
            : '',
        );
      }
    });
    return h(
      'div',
      {},
      h(
        'div',
        { class: 'instrument-card' },
        h('div', { class: 'instrument-title' }, h('span', {}, 'The user’s sky'), h('span', { class: 'tag live', title: `Live: computed in the browser from ${SRC}` }, 'live')),
        sky,
        skyNote,
        pdopChart.svg,
        legendRow([
          { label: 'PDOP (capped at 12)', color: USER_COLOR },
          { label: 'satellites in view', color: '#8f9bc0' },
        ]),
      ),
      h(
        'div',
        { class: 'instrument-card' },
        h('div', { class: 'instrument-title' }, h('span', {}, 'Signal-in-space error'), h('span', { class: 'tag pre', title: `Precomputed: ${SRC_ODTS}` }, 'precomputed')),
        siseChart.svg,
        legendRow(ARCHS.filter((a) => !a.dash).map((a) => ({ label: a.short, color: a.color }))),
        siseNote,
      ),
    );
  }

  private latText(): string {
    return this.lat === -90 ? 'the south pole' : this.lat === 90 ? 'the north pole' : this.lat === 0 ? 'the equator' : `${Math.abs(this.lat)}° ${this.lat < 0 ? 'S' : 'N'}`;
  }

  readout(app: App): ReadoutRow[] {
    if (!this.data) return [{ label: 'Constellation', value: 'loading…' }];
    this.compute(app);
    const d = this.d;
    const e = d.elements;
    const date = new Date(Date.UTC(2027, 0, 1) + toDays(app.t) * 86400e3);
    const rows: ReadoutRow[] = [
      { label: 'Time (TT)', value: date.toISOString().slice(0, 16).replace('T', ' '), tag: 'live' },
      { label: 'Satellites in view', value: `${this.fix.nVis} of ${d.n_sat}`, tag: 'live', color: USER_COLOR },
      { label: 'PDOP, HDOP, VDOP', value: Number.isFinite(this.fix.pdop) ? `${num(this.fix.pdop, 2)}, ${num(this.fix.hdop, 2)}, ${num(this.fix.vdop, 2)}` : 'no fix', tag: 'live' },
    ];
    const perf = this.data.coverage.performance as unknown as Record<string, Record<string, { median_pdop: number | null; pdop_le_6_pct: number; avail_4_sats_pct: number }>>;
    const design = perf[Object.keys(perf).find((k) => k.startsWith(this.design === 's_elfo' ? 'S-ELFO' : 'CLFO'))!]!;
    const site = SITE_KEYS.find(([l]) => Math.abs(l - this.lat) < 0.5)?.[1];
    const st = design[site ?? 'global']!;
    const where = site ?? 'the whole Moon';
    rows.push(
      { label: `28 days, ${where}: 4+ in view`, value: `${num(st.avail_4_sats_pct, 1)}%`, tag: 'pre', source: this.data.coverage.source },
      { label: `28 days, ${where}: PDOP ≤ 6`, value: `${num(st.pdop_le_6_pct, 1)}%`, tag: 'pre', source: this.data.coverage.source },
    );
    if (st.median_pdop !== null) rows.push({ label: `28 days, ${where}: median PDOP`, value: num(st.median_pdop, 1), tag: 'pre', source: this.data.coverage.source });
    rows.push(
      { label: 'Orbit: a, e, inclination', value: `${num(e.a_km)} km, ${num(e.e, 3)}, ${num(e.inc_deg, 1)}°`, tag: 'pre', source: SRC },
      { label: 'Height above the surface', value: e.e > 0 ? `${num(e.perilune_alt_km)}–${num(e.apolune_alt_km)} km` : `${num(e.perilune_alt_km)} km`, tag: 'pre', source: SRC },
    );
    const row = this.data.sise.table.find((r) => r.architecture === this.arch);
    if (row) {
      const a = ARCHS.find((x) => x.key === this.arch)!;
      rows.push({ label: `SISE 95%, tracked by: ${a.short}`, value: `${num(row[this.design][0]!, 2)} m`, tag: 'pre', source: `${this.data.sise.source}; ${a.name}, ages 0–6 h`, color: a.color });
    }
    return rows;
  }

  describe(): string {
    if (!this.data) return 'The constellation is loading.';
    const vis = this.fix.nVis;
    return `${DESIGN_NAME[this.design][0]!.toUpperCase()}${DESIGN_NAME[this.design].slice(1)} circle the Moon. A user at ${this.latText()} sees ${vis} of them above the 5° mask${Number.isFinite(this.fix.pdop) ? `, a PDOP of ${num(this.fix.pdop, 1)}` : ', too few for a fix'}.`;
  }

  legend(): LegendItem[] {
    if (!this.data) return [];
    return [
      ...this.d.planes.map((_, i) => ({ label: `Orbit plane ${i + 1}`, color: PLANE_COLORS[i % PLANE_COLORS.length]!, kind: 'line' as const })),
      { label: 'User on the surface', color: USER_COLOR, kind: 'dot' },
      { label: 'Satellite in view (above 5°)', color: BEAM_COLOR, kind: 'line' },
    ];
  }

  cameraViews(app: App) {
    return [
      { label: 'From the south', go: () => this.fromSouth(app) },
      { label: 'Side', go: () => this.side(app) },
      { label: 'From the north', go: () => this.fromNorth(app) },
      { label: 'Earth–Moon', go: () => views.system(app) },
    ];
  }
}

let appRef: App | null = null;

export function constellationChapter(app: App): Chapter {
  appRef = app;
  return new Constellation();
}
