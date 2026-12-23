import * as THREE from 'three';
import type { App } from '../app/App';
import type { Chapter, LegendItem, ReadoutRow } from '../app/types';
import { L_STAR_KM, MU } from '../physics/cr3bp';
import { eigSym3 } from '../physics/linalg';
import { OrbitTable } from '../physics/orbitTable';
import { EllipseOverlay } from '../scene/ellipsoid';
import { FatLine } from '../scene/lines';
import { prefersReducedMotion, S } from '../scene/Scene';
import { StatOverlay } from '../ui/stat';
import { Chart, legendRow } from '../ui/chart';
import { h, setText } from '../ui/dom';
import { ci, km, num } from '../ui/format';
import { checkbox, segmented, snaps, type Binding } from '../ui/widgets';
import type { CloudRequest, FrameBatch } from '../worker/cloud.worker';
import { COLORS, mount, REPO, scenePoints, views } from './common';
import data from '../data/uncertainty.json';

type Prior = 0.1 | 1 | 10;
type Mode = 'release' | 'refit';

const T = data.period;
const PRIORS = data.priors;
const GH_T = data.negentropy.times;
const GH: Record<Prior, number[]> = { 0.1: data.negentropy.J['0.1'], 1: data.negentropy.J['1.0'], 10: data.negentropy.J['10.0'] };
const KL = data.quoted.kl.find((k) => k.label === 'first perilune')!;
const IMPACT = data.quoted.perilune_refit_impact;
const FRAMES_PER_REV = 240;
/** scene units the cloud's 3σ extent is magnified to, in the follow view */
const LENS_EXTENT = 0.42;
const LENS_DIST = 1.6;
const K_SIGMA = 2;

const SRC_LM = 'LiouvilleMixtures.jl (export/julia/export_uncertainty.jl)';

/** Everything the worker has sent for the current run, frame by frame. */
class Frames {
  t: number[] = [];
  mean: number[] = [];
  rel: Float32Array[] = [];
  imp: Uint8Array[] = [];
  J: number[] = [];
  smax: number[] = [];
  smin: number[] = [];
  matched: Float64Array[] = [];
  linear: Float64Array[] = [];
  mixture: Float64Array[] = [];
  refit: boolean[] = [];
  done = false;
  K = 0;

  add(b: FrameBatch): void {
    const n = b.t.length;
    this.K = b.K;
    for (let f = 0; f < n; f++) {
      const t = b.t[f]!;
      this.t.push(t);
      this.mean.push(b.mean[3 * f]!, b.mean[3 * f + 1]!, b.mean[3 * f + 2]!);
      this.rel.push(b.rel.subarray(3 * b.N * f, 3 * b.N * (f + 1)));
      this.imp.push(b.impacted.subarray(b.N * f, b.N * (f + 1)));
      this.J.push(b.stats[3 * f]!);
      this.smax.push(b.stats[3 * f + 1]!);
      this.smin.push(b.stats[3 * f + 2]!);
      this.matched.push(b.matched.subarray(6 * f, 6 * f + 6));
      this.linear.push(b.linear.subarray(9 * f, 9 * f + 9));
      this.mixture.push(b.mixture.subarray(9 * b.K * f, 9 * b.K * (f + 1)));
      this.refit.push(b.refitsDone.some((r) => Math.abs(r - t) < 1e-12));
    }
    if (b.done) this.done = true;
  }

  get last(): number {
    return this.t.length ? this.t[this.t.length - 1]! : -Infinity;
  }

  /** The frame at or before t, and the blend towards the next one (0 across a refit). */
  locate(t: number): { i: number; a: number } {
    const ts = this.t;
    if (!ts.length || t < ts[0]!) return { i: -1, a: 0 };
    let lo = 0;
    let hi = ts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (ts[mid]! <= t) lo = mid;
      else hi = mid - 1;
    }
    if (lo + 1 >= ts.length || this.refit[lo + 1]) return { i: lo, a: 0 };
    return { i: lo, a: (t - ts[lo]!) / (ts[lo + 1]! - ts[lo]!) };
  }
}

function lerp(a: number, b: number, s: number): number {
  return a + (b - a) * s;
}

function interp(xs: number[], ys: number[], x: number): number {
  if (x <= xs[0]!) return ys[0]!;
  if (x >= xs[xs.length - 1]!) return ys[ys.length - 1]!;
  let lo = 0;
  let hi = xs.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid]! <= x) lo = mid;
    else hi = mid;
  }
  return lerp(ys[lo]!, ys[hi]!, (x - xs[lo]!) / (xs[hi]! - xs[lo]!));
}

function niceStep(max: number, n = 5): number {
  const raw = max / n;
  const p = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= raw) return m * p;
  return 10 * p;
}

function niceKm(target: number): number {
  const p = 10 ** Math.floor(Math.log10(target));
  for (const m of [1, 2, 5, 10]) if (m * p >= target) return m * p;
  return 10 * p;
}

/** Round, soft points of fixed screen size with per-point colour. */
function cloudPoints(capacity: number): THREE.Points {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3 * capacity), 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('pcolor', new THREE.BufferAttribute(new Float32Array(3 * capacity), 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('psize', new THREE.BufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage));
  const mat = new THREE.ShaderMaterial({
    uniforms: { pr: { value: Math.min(window.devicePixelRatio, 2) } },
    vertexShader: /* glsl */ `
      attribute vec3 pcolor; attribute float psize; uniform float pr; varying vec3 vC;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vC = pcolor;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = psize * pr;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vC;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        float d = length(gl_PointCoord - 0.5);
        if (d > 0.5) discard;
        float a = smoothstep(0.5, 0.15, d);
        gl_FragColor = vec4(vC * a, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const p = new THREE.Points(g, mat);
  p.frustumCulled = false;
  p.renderOrder = 4;
  return p;
}

class Uncertainty implements Chapter {
  id = 'uncertainty';
  title = 'Uncertainty on the NRHO';
  body = [
    'No spacecraft knows exactly where it is. Here navigation leaves an error of <b>10 km in position and 10 cm/s in velocity</b> on each axis, at apolune, the far end of the 9:2 NRHO. The cloud is 1,000 possible spacecraft (300 on small screens) drawn from that Gaussian error. Each one is integrated in your browser, in a background thread, with the full nonlinear three-body equations.',
    'Near apolune the flow is gentle and the cloud stays a compact ellipsoid. Through perilune, the fast pass over the Moon, the dynamics stretch and bend it into a banana, which no Gaussian can describe. The scene opens there, paused at the first perilune, with a larger error, 100 km and 1 m/s, where the bend is plain to see; the 10 km cloud bends the same way, but at this scale it looks like a thin sliver. The <b>negentropy J</b> measures how far the cloud is from the Gaussian with the same mean and covariance: zero for a Gaussian, about 7.2 at the first perilune for this error. The flow preserves phase-space volume, so J is also half the log-growth of the covariance determinant, which is what the chart plots. Time slows near perilune, and the cloud is magnified to stay visible; the scale bar gives its true size.',
    'The overlays compare three descriptions of the same cloud. Orange is the Gaussian carried by the linearised dynamics (the state transition matrix), as an extended Kalman filter would carry it. Green is the best single Gaussian: the cloud’s own mean and covariance. Purple is a <b>31-component Gaussian mixture</b>, split at release and each component carried linearly. Against the true density at the first perilune, <i>LiouvilleMixtures.jl</i> measured the information lost (KL divergence) as 2.2×10<sup>5</sup> for the linear Gaussian, 7.22 for the best single Gaussian and 58.5 for the mixture: eight times worse than one well-fitted Gaussian, because each component is still carried linearly.',
    'Then the cloud comes back together. By the next apolune J is almost zero again: the non-Gaussianity is reversible. A filter that refits a Gaussian at perilune throws that away and locks the inflated covariance in. The last scene refits at each perilune. After the second refit, a quarter to a third of the refitted cloud passes below the lunar surface within one revolution, though the true cloud never does.',
  ];
  beats = [
    { id: 'release', label: 'Release' },
    { id: 'perilune', label: 'Through perilune' },
    { id: 'mixture', label: 'Three Gaussians' },
    { id: 'refit', label: 'Refit at perilune' },
  ];
  sources = [
    { text: 'LiouvilleMixtures.jl: reversibility, refits and mixtures on the NRHO', href: `${REPO.lm}#the-refit-ratchet-e2` },
    { text: 'accuracy against component count', href: `${REPO.lm}#prediction-only-accuracy-against-component-count-e4` },
  ];
  limits =
    'Circular restricted three-body model with a point-mass Moon; a particle that passes below 1,737 km is counted as an impact and frozen. The cloud is a Monte Carlo sample, so its J carries sampling noise (about ±0.1 here); the exact values come from 5⁶-point Gauss–Hermite quadrature. Refits here use the cloud’s own sample mean and covariance, where LiouvilleMixtures refits by quadrature. That changes the result: over six draws of 1,000 the fraction below the surface after the second refit was 23% to 29% (25% to 26% with 4,000), against 33.8% in LiouvilleMixtures, whose README gives 17% to 34% across perilune refit schedules. Only the 10 km error has a mixture.';

  private prior: Prior = 1;
  private mode: Mode = 'release';
  private seed = 1;
  private showLinear = false;
  private showMatched = true;
  private showMixture = false;
  private beatId: string | null = 'perilune';
  private worker: Worker | null = null;
  private run = 0;
  private store = new Frames();
  private tEnd = 3 * T;
  private seekT = 0;
  private N = 1000;
  private mag = 1;
  private lensPending = false;
  private autoZoom = false;
  private magRaw = 1;
  private following = true;
  private magInit = false;
  private center = new THREE.Vector3();
  private cNd = new Float64Array(3);
  private rMoonKm = 70000;
  private unmount: (() => void) | null = null;
  private points: THREE.Points | null = null;
  private orbitLine: FatLine | null = null;
  private linMesh: EllipseOverlay | null = null;
  private matMesh: EllipseOverlay | null = null;
  private mixMeshes: EllipseOverlay[] = [];
  private scaleBar: HTMLElement | null = null;
  private scaleText: HTMLElement | null = null;
  private scaleLine: HTMLElement | null = null;
  private chart: Chart | null = null;
  private cur = { i: -1, a: 0 };
  private impacted = 0;
  private readonly cov = new Float64Array(6);
  private readonly tmp = new THREE.Vector3();
  private readonly labelPos = new THREE.Vector3();
  private refTab: OrbitTable | null = null;
  private readonly s6 = new Float64Array(6);
  /** the cloud's drawn 3σ half-height, scene units */
  private extent = LENS_EXTENT;
  private stat: StatOverlay | null = null;

  enter(app: App): void {
    this.N = app.scene.lowPower ? 300 : 1000;
    const tab = new OrbitTable(data.x0, T, 1200);
    this.refTab = tab;
    this.orbitLine = new FatLine(tab.n + 1, { color: COLORS.orbit, width: 1.4, opacity: 0.4 });
    this.orbitLine.set(scenePoints(tab.positions(), tab.n + 1), tab.n + 1);
    this.points = cloudPoints(this.N);
    this.linMesh = new EllipseOverlay(COLORS.linear, 1, 2, 0.15);
    this.matMesh = new EllipseOverlay(COLORS.matched, 1, 2, 0.15);
    const wmax = Math.max(...data.mixture.w);
    this.mixMeshes = data.mixture.w.map((w) => {
      const m = new EllipseOverlay(COLORS.mixture, 0.3 + 0.6 * Math.sqrt(w / wmax), 1.2, 0.15);
      m.visible = false;
      return m;
    });
    this.unmount = mount(app, this.orbitLine.object, this.points, ...this.linMesh.objects, ...this.matMesh.objects, ...this.mixMeshes.flatMap((m) => m.objects));
    app.scene.labels.add('Moon', () => app.scene.moon.position, '', { radius: () => 0.46 });
    app.scene.labels.add(`${num(this.N)} possible spacecraft`, () => this.labelPos.copy(this.center).add(new THREE.Vector3(0, 1.3 * this.extent, 0)), 'craft');
    // scale bar on the stage
    this.scaleText = h('div');
    this.scaleLine = h('div', { class: 'bar' });
    this.scaleBar = h('div', { class: 'overlay scale-bar', 'aria-hidden': 'true' }, this.scaleText, this.scaleLine);
    // the live figure goes before the scale bar, which moves below it on small screens
    this.stat = new StatOverlay(app.scene.renderer.domElement.parentElement);
    app.scene.renderer.domElement.parentElement?.append(this.scaleBar);
    this.worker = new Worker(new URL('../worker/cloud.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<FrameBatch>) => {
      if (e.data.run !== this.run) return;
      this.store.add(e.data);
    };
    this.beat('perilune');
  }

  exit(app: App): void {
    this.worker?.terminate();
    this.worker = null;
    this.unmount?.();
    this.orbitLine?.dispose();
    [this.linMesh, this.matMesh, ...this.mixMeshes].forEach((m) => m?.dispose());
    this.scaleBar?.remove();
    this.stat?.remove();
    this.unmount = null;
    app.tLimit = Infinity;
  }

  /** Starts a new run in the worker; the clock jumps to `t0` once frames reach it. */
  private start(app: App, t0: number): void {
    this.run++;
    this.store = new Frames();
    this.tEnd = this.mode === 'refit' ? 2.5 * T : 3 * T;
    const p = PRIORS.find((q) => q.s === this.prior)!;
    const req: CloudRequest = {
      type: 'start',
      run: this.run,
      x0: data.x0,
      period: T,
      priorDiag: p.diag,
      N: this.N,
      seed: this.seed,
      revolutions: this.tEnd / T,
      framesPerRev: FRAMES_PER_REV,
      refits: this.mode === 'refit' ? [0.5 * T, 1.5 * T] : [],
      mixture: this.prior === 1 && this.mode === 'release' ? data.mixture : null,
    };
    this.worker?.postMessage(req);
    this.seekT = t0;
    app.t = t0;
    app.tLimit = t0;
    this.magInit = false;
    this.cur = { i: -1, a: 0 };
  }

  activeBeat(): string | null {
    return this.beatId;
  }

  beat(id: string): void {
    const app = appRef!;
    this.beatId = id;
    const reduced = prefersReducedMotion();
    app.rateDays = 1;
    if (id === 'release') {
      this.set(app, 1, 'release', 0);
      this.showLinear = false;
      this.showMatched = true;
      this.showMixture = false;
      app.playing = !reduced;
    } else if (id === 'perilune') {
      // a 100 km error, where the bend is plain to see, arriving at the first perilune
      this.set(app, 10, 'release', 0.5 * T);
      this.showLinear = false;
      this.showMatched = true;
      this.showMixture = false;
      // paused on the banana; play carries it on, unbending towards apolune
      app.playing = false;
    } else if (id === 'mixture') {
      this.set(app, 1, 'release', 0.5 * T);
      this.showLinear = true;
      this.showMatched = true;
      this.showMixture = true;
      app.playing = false;
    } else if (id === 'refit') {
      this.set(app, 1, 'refit', 0.4 * T);
      this.showLinear = false;
      this.showMatched = true;
      this.showMixture = false;
      app.playing = !reduced;
    }
    this.following = true;
    this.lens(app);
  }

  /** Restarts the cloud if the error or the refit mode changed (or always, with force). */
  private set(app: App, prior: Prior, mode: Mode, t0: number, force = false): void {
    const changed = prior !== this.prior || mode !== this.mode || this.store.t.length === 0;
    this.prior = prior;
    this.mode = mode;
    if (changed || force || !this.store.done) this.start(app, t0);
    else {
      this.seekT = t0;
      app.t = t0;
      this.magInit = false;
    }
  }

  /** Follows the cloud, looking along its thinnest axis so that its bend shows (once frames exist). */
  private lens(app: App): void {
    this.updateCloud(app, 0, true);
    const ready = this.cur.i >= 0 && this.store.last >= app.t;
    const off = new THREE.Vector3(0.32, 0.26, 1).normalize();
    if (ready) {
      const m = this.store.matched[this.cur.i]!;
      const { values, vectors } = eigSym3([m[0]!, m[1]!, m[2]!, m[1]!, m[3]!, m[4]!, m[2]!, m[4]!, m[5]!]);
      if (values[0] > 4 * values[2]) {
        // CR3BP (x, y, z) -> three.js (x, z, -y); keep the side nearer the default view
        const n = new THREE.Vector3(vectors[2]!, vectors[8]!, -vectors[5]!).normalize();
        if (n.dot(off) < 0) n.negate();
        off.lerp(n, 0.85).normalize();
      }
    }
    this.lensPending = !ready;
    const d = this.lensDistance();
    this.autoZoom = d > LENS_DIST * 1.02;
    app.scene.flyTo(this.center.clone().addScaledVector(off, d), this.center.clone(), 1.2);
    app.scene.setFollow(() => this.center);
  }

  /** Camera distance that fits the cloud once it is too big to magnify (magnification 1). */
  private lensDistance(): number {
    return LENS_DIST * Math.max(1, 1 / this.magRaw);
  }

  /** Backs the camera off while the cloud outgrows the view, and returns when it shrinks again. */
  private zoomToFit(app: App, dt: number): void {
    const want = this.lensDistance();
    if (want > LENS_DIST * 1.02) this.autoZoom = true;
    if (!this.autoZoom) return;
    const cam = app.scene.camera;
    const tgt = app.scene.controls.target;
    const dir = cam.position.clone().sub(tgt);
    const cur = dir.length();
    const next = prefersReducedMotion() ? want : Math.exp(lerp(Math.log(cur), Math.log(want), 1 - Math.exp(-dt * 2.5)));
    cam.position.copy(tgt).addScaledVector(dir.normalize(), next);
    if (want <= LENS_DIST * 1.02 && Math.abs(next - LENS_DIST) < 0.01 * LENS_DIST) this.autoZoom = false;
  }

  rateScale(): number {
    // slow motion through perilune
    return Math.min(1, Math.max(0.07, (this.rMoonKm / 40000) ** 1.2));
  }

  frame(app: App, dt: number): void {
    appRef = app;
    const F = this.store;
    app.tLimit = F.done ? this.tEnd : Math.max(F.last, this.seekT);
    if (app.t >= this.tEnd - 1e-9 && app.playing) app.playing = false;
    this.updateCloud(app, dt, false);
    if (this.mode === 'refit' && this.cur.i >= 0)
      this.stat?.set('Below the lunar surface', `${this.impacted} of ${num(this.N)}`, `${num((100 * this.impacted) / this.N, 1)}% of the refitted cloud, drawn red where it hit`);
    else if (this.cur.i < 0) this.stat?.set('Integrating the cloud', `${num(this.N)} spacecraft`, 'in a background thread; the scene appears in a few seconds');
    else this.stat?.hide();
    if (this.lensPending && this.following && this.cur.i >= 0 && F.last >= app.t) this.lens(app);
    else if (this.following && !app.scene.flying) this.zoomToFit(app, dt);
    this.updateScaleBar(app);
  }

  private updateCloud(app: App, dt: number, snap: boolean): void {
    const F = this.store;
    const { i, a } = F.locate(app.t);
    this.cur = { i, a };
    const pts = this.points!;
    if (i < 0) {
      pts.visible = false;
      this.linMesh!.visible = false;
      this.matMesh!.visible = false;
      this.mixMeshes.forEach((m) => (m.visible = false));
      // before the first frame, sit at the reference state at the start time
      const x = this.s6;
      if (this.refTab) this.refTab.stateAt(((this.seekT % T) + T) % T, x);
      else x.set(data.x0);
      this.cNd.set([x[0]!, x[1]!, x[2]!]);
      this.center.set(x[0]! * S, x[2]! * S, -x[1]! * S);
      return;
    }
    pts.visible = true;
    const j = a > 0 ? i + 1 : i;
    const c = this.cNd;
    for (let k = 0; k < 3; k++) c[k] = lerp(F.mean[3 * i + k]!, F.mean[3 * j + k]!, a);
    this.center.set(c[0]! * S, c[2]! * S, -c[1]! * S);
    this.rMoonKm = Math.hypot(c[0]! - 1 + MU, c[1]!, c[2]!) * L_STAR_KM;
    // magnification: keep the 3σ extent near LENS_EXTENT, never below true size
    const smax = lerp(F.smax[i]!, F.smax[j]!, a);
    this.magRaw = LENS_EXTENT / (3 * smax * S);
    const target = Math.max(1, this.magRaw);
    if (snap || !this.magInit || prefersReducedMotion()) {
      this.mag = target;
      this.magInit = true;
    } else this.mag = Math.exp(lerp(Math.log(this.mag), Math.log(target), 1 - Math.exp(-dt * 3)));
    const m = this.mag;
    // the label sits above the cloud: its 3σ half-height (CR3BP z is up), magnified
    const zz = lerp(F.matched[i]![5]!, F.matched[j]![5]!, a);
    this.extent = Math.max(0.04 * LENS_EXTENT, 3 * Math.sqrt(Math.max(0, zz)) * S * m);
    // particles
    const pos = pts.geometry.getAttribute('position') as THREE.BufferAttribute;
    const col = pts.geometry.getAttribute('pcolor') as THREE.BufferAttribute;
    const size = pts.geometry.getAttribute('psize') as THREE.BufferAttribute;
    const P = pos.array as Float32Array;
    const C = col.array as Float32Array;
    const Z = size.array as Float32Array;
    const r0 = F.rel[i]!;
    const r1 = F.rel[j]!;
    const imp = F.imp[i]!;
    const cc = new THREE.Color(COLORS.cloud);
    const ci_ = new THREE.Color(COLORS.impact);
    let nImp = 0;
    for (let k = 0; k < this.N; k++) {
      const dx = lerp(r0[3 * k]!, r1[3 * k]!, a);
      const dy = lerp(r0[3 * k + 1]!, r1[3 * k + 1]!, a);
      const dz = lerp(r0[3 * k + 2]!, r1[3 * k + 2]!, a);
      // impacted particles stay where they hit, at true scale; the rest are magnified
      const f = imp[k] ? 1 : m;
      P[3 * k] = (c[0]! + f * dx) * S;
      P[3 * k + 1] = (c[2]! + f * dz) * S;
      P[3 * k + 2] = -(c[1]! + f * dy) * S;
      const shade = 0.4 + 0.4 * (((k * 2654435761) >>> 0) / 4294967296);
      if (imp[k]) {
        nImp++;
        C[3 * k] = ci_.r;
        C[3 * k + 1] = ci_.g;
        C[3 * k + 2] = ci_.b;
        Z[k] = 6;
      } else {
        C[3 * k] = cc.r * shade;
        C[3 * k + 1] = cc.g * shade;
        C[3 * k + 2] = cc.b * shade;
        Z[k] = this.N > 500 ? 2.2 : 3;
      }
    }
    this.impacted = nImp;
    pos.needsUpdate = col.needsUpdate = size.needsUpdate = true;
    // ellipsoids, about the cloud mean, with the same magnification
    const place = (o: EllipseOverlay, mean: ArrayLike<number>, cov6: ArrayLike<number>) => {
      this.tmp.set((c[0]! + m * (mean[0]! - c[0]!)) * S, (c[2]! + m * (mean[2]! - c[2]!)) * S, -(c[1]! + m * (mean[1]! - c[1]!)) * S);
      o.set(this.tmp, cov6, K_SIGMA, S * m);
    };
    const L0 = F.linear[i]!;
    const L1 = F.linear[j]!;
    const lin = Array.from({ length: 9 }, (_, q) => lerp(L0[q]!, L1[q]!, a));
    this.linMesh!.visible = this.showLinear;
    if (this.showLinear) place(this.linMesh!, lin, lin.slice(3));
    this.matMesh!.visible = this.showMatched;
    if (this.showMatched) {
      for (let q = 0; q < 6; q++) this.cov[q] = lerp(F.matched[i]![q]!, F.matched[j]![q]!, a);
      place(this.matMesh!, c, this.cov);
    }
    const K = F.K;
    const mixOn = this.showMixture && K > 0;
    this.mixMeshes.forEach((mesh, q) => {
      const on = mixOn && q < K;
      mesh.visible = on;
      if (!on) return;
      const A0 = F.mixture[i]!.subarray(9 * q, 9 * q + 9);
      const A1 = F.mixture[j]!.subarray(9 * q, 9 * q + 9);
      const v = Array.from({ length: 9 }, (_, r) => lerp(A0[r]!, A1[r]!, a));
      place(mesh, v, v.slice(3));
    });
  }

  private updateScaleBar(app: App): void {
    if (!this.scaleBar) return;
    const cam = app.scene.camera;
    const dist = cam.position.distanceTo(this.center);
    const H = app.scene.renderer.domElement.clientHeight || 600;
    const pxPerUnit = H / 2 / (dist * Math.tan((cam.fov * Math.PI) / 360));
    const pxPerKm = (pxPerUnit * this.mag * S) / L_STAR_KM;
    const kmBar = niceKm(70 / pxPerKm);
    const px = kmBar * pxPerKm;
    this.scaleLine!.style.width = `${px.toFixed(0)}px`;
    const label = `${kmBar >= 1 ? num(kmBar) : num(kmBar, 1)} km in the cloud · ${this.mag > 1.05 ? `shown ×${num(this.mag, 0)}` : 'true size'}`;
    if (this.scaleText!.textContent !== label) setText(this.scaleText!, label);
    this.scaleBar.hidden = this.cur.i < 0 || dist > 30;
  }

  controls(app: App, b: Binding[]): HTMLElement[] {
    const mixBox = checkbox('31-component mixture (10 km error, no refits)', () => this.showMixture, (v) => ((this.showMixture = v), (this.beatId = null), app.notify()), b, COLORS.mixture);
    const mixInput = mixBox.querySelector('input');
    b.push(() => {
      const ok = this.prior === 1 && this.mode === 'release';
      if (mixInput) mixInput.disabled = !ok;
      mixBox.style.opacity = ok ? '1' : '0.5';
    });
    return [
      segmented<Prior>(
        'Navigation error at release (1σ per axis)',
        [
          [0.1, '1 km, 1 cm/s'],
          [1, '10 km, 10 cm/s'],
          [10, '100 km, 1 m/s'],
        ],
        () => this.prior,
        (v) => {
          this.beatId = null;
          this.prior = v;
          this.start(app, 0);
          app.notify();
        },
        b,
      ),
      segmented<Mode>(
        'Refit a Gaussian',
        [
          ['release', 'Never'],
          ['refit', 'At each perilune'],
        ],
        () => this.mode,
        (v) => {
          this.beatId = null;
          this.mode = v;
          this.start(app, 0);
          app.notify();
        },
        b,
      ),
      checkbox('Linear (state transition matrix) Gaussian', () => this.showLinear, (v) => ((this.showLinear = v), (this.beatId = null), app.notify()), b, COLORS.linear),
      checkbox('Best single Gaussian (the cloud’s own covariance)', () => this.showMatched, (v) => ((this.showMatched = v), (this.beatId = null), app.notify()), b, COLORS.matched),
      mixBox,
      snaps(
        [
          [
            'Release again (new draw)',
            () => {
              this.seed++;
              this.beatId = null;
              this.start(app, 0);
              app.playing = !prefersReducedMotion();
              app.notify();
            },
          ],
          ['First perilune', () => (this.seekTo(app, 0.5 * T), app.notify())],
          ['Next apolune', () => (this.seekTo(app, T), app.notify())],
        ],
        'Cloud actions',
      ),
    ];
  }

  private seekTo(app: App, t: number): void {
    this.seekT = t;
    app.t = t;
    app.playing = false;
    this.magInit = false;
  }

  instrument(app: App, b: Binding[]): HTMLElement {
    const chart = new Chart(
      {
        width: 360,
        height: 170,
        xDomain: [0, 3],
        yDomain: [0, 20],
        xTicks: [0, 0.5, 1, 1.5, 2, 2.5, 3],
        xFormat: (v) => (v === 0 ? '0' : Number.isInteger(v) ? `${v} T` : ''),
        yTicks: [0, 5, 10, 15, 20],
        yFormat: (v) => num(v),
        xLabel: 'revolutions since release (perilune at ½, 1½, 2½)',
        yLabel: '½ ln det Σ / P₀',
      },
      'Covariance growth of the cloud against time, with the exact value for comparison',
    );
    this.chart = chart;
    const title = h('div', { class: 'instrument-title' }, h('span', {}, 'How non-Gaussian the cloud is'), h('span', { class: 'tag live', title: 'Dots: computed from the cloud in your browser' }, 'live'));
    const note = h('div', { class: 'instrument-note' });
    let key = '';
    b.push(() => {
      const F = this.store;
      const refit = this.mode === 'refit';
      const xmax = this.tEnd / T;
      const gh = GH[this.prior];
      const ghMax = Math.max(...gh.filter((_, k) => GH_T[k]! <= this.tEnd + 1e-9));
      const liveMax = F.J.length ? Math.max(...F.J.filter(Number.isFinite)) : 0;
      const ymax = Math.max(ghMax, liveMax) * 1.08;
      const step = niceStep(ymax);
      const top = Math.ceil(ymax / step) * step;
      const k2 = `${this.prior}|${this.mode}|${top}`;
      if (k2 !== key) {
        key = k2;
        chart.setDomain([0, top], Array.from({ length: Math.round(top / step) + 1 }, (_, q) => q * step), [0, xmax]);
      }
      const series = [{ x: GH_T.map((t) => t / T), y: gh, color: '#c9c7c0', width: 1.4, dash: '4 3', label: 'exact' }];
      if (refit) for (const r of [0.5, 1.5]) series.push({ x: [r, r], y: [0, top], color: COLORS.desat, width: 1, dash: '2 3', label: 'refit' });
      const n = this.cur.i + 1;
      const stride = Math.max(1, Math.ceil(n / 160));
      const pts = [];
      for (let q = 0; q < n; q += stride) if (Number.isFinite(F.J[q])) pts.push({ x: F.t[q]! / T, y: F.J[q]! });
      chart.draw(series, [{ pts, color: COLORS.cloud, label: 'cloud' }]);
      chart.setCursor(app.t / T);
      setText(
        note,
        refit
          ? 'Dots: the refitted cloud. Dashed: the exact cloud with no refits, which comes back together at every apolune. Each refit keeps the inflated covariance.'
          : 'Dots: the cloud in your browser, corrected for sample size. Dashed: the exact value from 5⁶-point Gauss–Hermite quadrature (precomputed). The peaks are the perilunes.',
      );
    });
    return h(
      'div',
      { class: 'instrument-card' },
      title,
      chart.svg,
      legendRow([
        { label: 'cloud (live)', color: COLORS.cloud, dot: true },
        { label: 'exact (precomputed)', color: '#c9c7c0', dash: true },
        ...(this.mode === 'refit' ? [{ label: 'refit', color: COLORS.desat, dash: true }] : []),
      ]),
      note,
    );
  }

  readout(app: App): ReadoutRow[] {
    const F = this.store;
    const { i } = this.cur;
    const rev = app.t / T;
    const rows: ReadoutRow[] = [{ label: 'Revolutions since release', value: num(rev, 2), tag: 'live' }];
    if (i < 0) return [...rows, { label: 'Integrating the cloud', value: '…' }];
    const kmOf = (v: number) => v * L_STAR_KM;
    const refit = this.mode === 'refit';
    const nRefits = F.t.slice(0, i + 1).filter((_, q) => F.refit[q]).length;
    rows.push(
      { label: 'Distance from the Moon’s centre', value: km(this.rMoonKm), tag: 'live' },
      { label: 'Largest 1σ spread in position', value: km(kmOf(F.smax[i]!), kmOf(F.smax[i]!) < 10 ? 1 : 0), tag: 'live' },
      { label: 'Smallest 1σ spread in position', value: km(kmOf(F.smin[i]!), kmOf(F.smin[i]!) < 10 ? 1 : 0), tag: 'live' },
      {
        label: refit && nRefits > 0 ? 'Covariance growth of the refitted cloud, ½ ln det Σ/P₀' : 'Negentropy J of the cloud',
        value: num(F.J[i]!, 2),
        tag: 'live',
        color: COLORS.cloud,
      },
      { label: refit ? 'Exact J with no refits (Gauss–Hermite)' : 'Exact J (Gauss–Hermite)', value: num(interp(GH_T, GH[this.prior], app.t), 2), tag: 'pre', source: `${SRC_LM}, 5⁶-point Gauss–Hermite quadrature` },
    );
    if (refit) {
      rows.push(
        { label: 'Refits so far', value: String(nRefits), tag: 'live' },
        { label: 'Below the lunar surface since the last refit', value: `${num((100 * this.impacted) / this.N, 1)}% of ${num(this.N)}`, tag: 'live', color: COLORS.impact },
        {
          label: 'LiouvilleMixtures, quadrature refits (4,000 draws)',
          value: `${num(100 * IMPACT.value, 1)}% [${num(100 * IMPACT.lo, 1)}, ${num(100 * IMPACT.hi, 1)}]`,
          tag: 'pre',
          source: data.quoted.refit_provenance,
        },
      );
    } else {
      if (this.impacted) rows.push({ label: 'Below the lunar surface', value: `${this.impacted} of ${num(this.N)}`, tag: 'live', color: COLORS.impact });
      if (this.prior === 1)
        rows.push(
          { label: 'Information lost at first perilune (KL), linear Gaussian', value: num(KL.linear.value, 0), tag: 'pre', source: data.quoted.kl_provenance },
          { label: 'Best single Gaussian', value: num(KL.moment_matched.value, 2), tag: 'pre', source: data.quoted.kl_provenance },
          { label: '31-component mixture', value: ci(KL.mixture31, 1), tag: 'pre', source: data.quoted.kl_provenance },
        );
    }
    return rows;
  }

  describe(app: App): string {
    const F = this.store;
    const { i } = this.cur;
    if (i < 0) return 'The particle cloud is being integrated.';
    const kmOf = (v: number) => v * L_STAR_KM;
    const shape = F.smax[i]! / Math.max(1e-30, F.smin[i]!);
    const parts = [
      `${num(this.N)} possible spacecraft, ${num(app.t / T, 2)} revolutions after release, ${km(this.rMoonKm)} from the Moon's centre.`,
      `The cloud spans ${km(kmOf(F.smax[i]!))} (1σ) along its longest axis and ${km(kmOf(F.smin[i]!), 1)} across, an elongation of ${num(shape, 0)} to 1, with negentropy ${num(F.J[i]!, 2)}.`,
    ];
    if (this.mag > 1.05) parts.push(`It is drawn magnified ${num(this.mag, 0)} times about its mean.`);
    if (this.impacted) parts.push(`${this.impacted} particles have passed below the lunar surface and are shown in red.`);
    const on = [this.showLinear && 'the linear Gaussian (orange)', this.showMatched && 'the best single Gaussian (green)', this.showMixture && F.K > 0 && 'the 31-component mixture (purple)'].filter(Boolean);
    if (on.length) parts.push(`Overlaid as ${K_SIGMA}-sigma ellipsoids: ${on.join(', ')}.`);
    return parts.join(' ');
  }

  legend(): LegendItem[] {
    const items: LegendItem[] = [{ label: 'Possible spacecraft (magnified about the mean)', color: COLORS.cloud, kind: 'dot' }];
    if (this.impacted) items.push({ label: 'Passed below the lunar surface', color: COLORS.impact, kind: 'dot' });
    if (this.showLinear) items.push({ label: `Linear Gaussian, ${K_SIGMA}σ`, color: COLORS.linear, kind: 'ring' });
    if (this.showMatched) items.push({ label: `Best single Gaussian, ${K_SIGMA}σ`, color: COLORS.matched, kind: 'ring' });
    if (this.showMixture && this.store.K > 0) items.push({ label: `31-component mixture, ${K_SIGMA}σ`, color: COLORS.mixture, kind: 'ring' });
    items.push({ label: '9:2 NRHO', color: COLORS.orbit, kind: 'line' });
    return items;
  }

  cameraViews(app: App) {
    return [
      { label: 'Follow the cloud', go: () => ((this.following = true), this.lens(app)) },
      { label: 'Moon', go: () => ((this.following = false), (this.lensPending = false), views.moon(app, 0.95)) },
      { label: 'Side', go: () => ((this.following = false), (this.lensPending = false), views.side(app, 0.6)) },
    ];
  }
}

let appRef: App | null = null;

export function uncertaintyChapter(app: App): Chapter {
  appRef = app;
  return new Uncertainty();
}
