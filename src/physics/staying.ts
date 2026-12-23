/**
 * What the later steps show: a cloud of possible spacecraft, an error left alone, what the
 * yearly pushes pay for, which antenna hears the spacecraft, and flights of one energy.
 * Lengths are nondimensional unless the name says km; the frame turns with the Moon.
 */
import sk from '../data/stationkeeping.json';
import refOrbit from '../data/reference_orbit.json';
import uncertainty from '../data/uncertainty.json';
import { fromDays, L_STAR_KM, MU, propagateStm, toDays, toKm, pseudoPotential, V_STAR_KMS } from './cr3bp';
import { cholesky, eigSym3 } from './linalg';
import { elevation, stationState } from './navigation';
import { Rng, sampleGaussian } from './random';
import { follow, MOON_X, type Path } from './tour';
import { diagCov, ParticleBatch } from './uncertainty';

export const PERIOD = refOrbit.period;
export const TRIP_DAYS = toDays(PERIOD);
/** hours from the far end, where a trip starts, to the pass over the Moon */
export const HALF_TRIP_H = 12 * TRIP_DAYS;

// --- a cloud of possible spacecraft ------------------------------------------------------

const PRIOR = uncertainty.priors.at(-1)!;
/** How uncertain the cloud's place is at the start, km along each axis, and its speed, m/s. */
export const CLOUD_KM = PRIOR.sigma_r_km;
export const CLOUD_MPS = PRIOR.sigma_v_mps;

/** The places of N possible spacecraft over one trip that starts at the far end of the loop. */
export class CloudFilm {
  /** hours since the start of each frame: closer together near the Moon */
  readonly hours: number[] = [];
  /** frames computed so far */
  ready = 0;
  private readonly frames: Float32Array[] = [];
  private readonly batch: ParticleBatch;

  constructor(readonly N: number) {
    const end = 24 * TRIP_DAYS;
    for (let h = 0; h <= end; ) {
      this.hours.push(h);
      const off = Math.abs(h - HALF_TRIP_H);
      h += off < 3.05 ? 0.1 : off < 10 ? 0.25 : 1;
    }
    this.batch = new ParticleBatch(sampleGaussian(new Rng(1), uncertainty.x0, cholesky(diagCov(PRIOR.diag), 6), N), N, 0, { rtol: 1e-9, atol: 1e-10 });
  }

  get done(): boolean {
    return this.ready === this.hours.length;
  }

  /** Computes more frames for about this many milliseconds. */
  work(ms: number): void {
    const stop = performance.now() + ms;
    do this.next();
    while (performance.now() < stop && !this.done);
  }

  /** Computes everything up to an hour now. */
  upTo(hour: number): void {
    while (!this.done && (this.hours[this.ready - 1] ?? -1) < hour) this.next();
  }

  private next(): void {
    if (!this.done) {
      const h = this.hours[this.ready]!;
      if (h > 0) this.batch.advance(fromDays(h / 24));
      const f = new Float32Array(3 * this.N);
      for (let k = 0; k < this.N; k++) for (let c = 0; c < 3; c++) f[3 * k + c] = this.batch.states[6 * k + c]!;
      this.frames.push(f);
      this.ready++;
    }
  }

  /** Places (x, y, z of each) at an hour, blended between frames. */
  at(hour: number, out: Float32Array): void {
    let i = 0;
    while (i < this.ready - 2 && this.hours[i + 1]! <= hour) i++;
    const [a, b] = [this.frames[i]!, this.frames[Math.min(i + 1, this.ready - 1)]!];
    const span = (this.hours[i + 1] ?? Infinity) - this.hours[i]!;
    const f = Math.max(0, Math.min(1, (hour - this.hours[i]!) / span));
    for (let k = 0; k < out.length; k++) out[k] = a[k]! + f * (b[k]! - a[k]!);
  }
}

export interface CloudShape {
  /** middle of the cloud */
  mean: [number, number, number];
  /** nine of ten dots are within this distance of the middle, km */
  within: number;
  /** length along its longest direction that holds nine of ten dots, km */
  length: number;
}

export function cloudShape(p: ArrayLike<number>, n: number): CloudShape {
  const m: [number, number, number] = [0, 0, 0];
  for (let k = 0; k < n; k++) for (let c = 0; c < 3; c++) m[c] = m[c]! + p[3 * k + c]! / n;
  const cov = new Float64Array(9);
  const dist: number[] = [];
  for (let k = 0; k < n; k++) {
    const d = [p[3 * k]! - m[0], p[3 * k + 1]! - m[1], p[3 * k + 2]! - m[2]];
    dist.push(Math.hypot(...d));
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) cov[3 * i + j]! += (d[i]! * d[j]!) / (n - 1);
  }
  const { vectors } = eigSym3(cov);
  const along: number[] = [];
  for (let k = 0; k < n; k++) along.push(p[3 * k]! * vectors[0]! + p[3 * k + 1]! * vectors[3]! + p[3 * k + 2]! * vectors[6]!);
  const up = (a: number, b: number) => a - b;
  dist.sort(up);
  along.sort(up);
  return { mean: m, within: toKm(dist[Math.floor(0.9 * n)]!), length: toKm(along[Math.floor(0.95 * n)]! - along[Math.floor(0.05 * n)]!) };
}

// --- an error left alone -----------------------------------------------------------------

let grows: { rate: number; dir: number[] } | null = null;

/** How much an error grows per trip, and the mix of place and speed that grows by it. */
export function growth(): { rate: number; dir: number[] } {
  if (grows) return grows;
  const { phi } = propagateStm(refOrbit.x0, PERIOD);
  let v = [1, 0, 0, 0, 0, 0];
  let rate = 0;
  for (let k = 0; k < 100; k++) {
    const w = v.map((_, i) => v.reduce((a, x, j) => a + phi[6 * i + j]! * x, 0));
    rate = Math.hypot(...w);
    v = w.map((x) => x / rate);
  }
  // sign: the first component points away from the Moon
  const s = Math.sign(v[0]!) / Math.hypot(v[0]!, v[1]!, v[2]!);
  return (grows = { rate, dir: v.map((x) => x * s) });
}

/** The speed error, cm/s, that goes with a start this many km off the plan. */
export const driftSpeed = (km: number): number => ((Math.hypot(...growth().dir.slice(3)) * km) / L_STAR_KM) * V_STAR_KMS * 1e5;

export interface Drift {
  path: Path;
  /** distance from the plan at the far end, after 0, 1, 2 … trips, km */
  off: number[];
  /** first sample farther from the plan than GONE_KM */
  gone: number;
}

export const GONE_KM = 100000;
const EVERY = TRIP_DAYS / 600;

/** Flies with no pushes at all, from this many km off the plan. */
export function driftFrom(km: number, trips = 18): Drift {
  const x0 = refOrbit.x0;
  const path = follow(x0.map((x, i) => x + (growth().dir[i]! * km) / L_STAR_KM), trips * TRIP_DAYS, EVERY, 1e-12);
  const p = path.points;
  const plan = follow(x0, TRIP_DAYS, EVERY, 1e-12).points;
  const from = (i: number) => {
    const j = i % 600;
    return toKm(Math.hypot(p[3 * i]! - plan[3 * j]!, p[3 * i + 1]! - plan[3 * j + 1]!, p[3 * i + 2]! - plan[3 * j + 2]!));
  };
  const off: number[] = [];
  let gone = path.n - 1;
  for (let i = 0; i < path.n; i++) {
    const d = from(i);
    if (i % 600 === 0) off.push(d);
    if (d > GONE_KM) {
      gone = i;
      break;
    }
  }
  return { path, off, gone };
}

// --- what the pushes pay for ---------------------------------------------------------------

type Row = (typeof sk.attribution.rows)[number];
const rows = sk.attribution.rows;
const row = (s: string): Row => rows.find((r) => r.source === s)!;
/** Trips in a year. */
export const TRIPS_A_YEAR = 365.25 / TRIP_DAYS;

/** The mean speed change of a year of pushes, m/s, with everything on (1,000 simulated spacecraft). */
export const YEAR_MPS = row('all together').mc_mean.value;
export type Cause = 'wheels' | 'knowing';

/** A year of pushes if one cause were gone, m/s. Independent causes add up as squares. */
export function yearWithout(cause: Cause | null): number {
  if (!cause) return YEAR_MPS;
  const gone = cause === 'wheels' ? ['desaturations'] : ['navigation, position', 'navigation, velocity'];
  const left = row('all together').linear_mean ** 2 - gone.reduce((a, s) => a + row(s).linear_mean ** 2, 0);
  return Math.sqrt(left);
}

/** Where on a trip the wheels are braked, as fractions of it after the far end. */
export const BRAKES = sk.runs.find((r) => r.phase === 0)!.desat_phases;

// --- listening from the Earth ----------------------------------------------------------------

export interface Station {
  name: string;
  lat_deg: number;
  lon_deg: number;
}
export const LIGHT_KMS = 299792.458;
/** An antenna works this far above its horizon and higher, degrees. */
export const MASK_DEG = 10;

const rs = new Float64Array(3);
const vs = new Float64Array(3);

/** The antenna that sees the point highest above its horizon, or -1 when none does. */
export function bestAntenna(stations: readonly Station[], theta0: number, t: number, p: ArrayLike<number>): number {
  let best = -1;
  let top = (MASK_DEG * Math.PI) / 180;
  stations.forEach((s, i) => {
    stationState(s.lat_deg, s.lon_deg, theta0, t, rs, vs);
    const e = elevation(rs, p);
    if (e > top) [best, top] = [i, e];
  });
  return best;
}

// --- walls of energy ----------------------------------------------------------------------------

/** Spacecraft started on a ring round the Moon, all with the same energy (Jacobi constant C). */
export function launch(C: number, n: number, days: number, every: number, ring = 0.05): Path[] {
  return Array.from({ length: n }, (_, k) => {
    const a = (2 * Math.PI * (k + 0.5)) / n;
    const [x, y] = [MOON_X + ring * Math.cos(a), ring * Math.sin(a)];
    const v = Math.sqrt(Math.max(0, 2 * pseudoPotential(x, y, 0) - C));
    // roughly along the ring, half of them each way round, and no two alike
    const b = a + (k % 2 ? 1 : -1) * (Math.PI / 2) + 0.5 * Math.sin(2.4 * k);
    return follow([x, y, 0, v * Math.cos(b), v * Math.sin(b), 0], days, every, 1e-9);
  });
}

/** Is a point beyond the gap at L1 (-1, towards the Earth) or at L2 (+1, outside), or still near the Moon (0)? */
export function side(x: number, y: number, l1: number, l2: number): -1 | 0 | 1 {
  if (x < l1 && Math.hypot(x + MU, y) < 1) return -1;
  return x > l2 || Math.hypot(x, y) > l2 ? 1 : 0;
}
