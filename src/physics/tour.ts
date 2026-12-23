/**
 * What the guided steps show, computed from the same three-body model as everything else.
 * Lengths are nondimensional unless the name says km; the frame turns with the Moon.
 */
import {
  earthDistance,
  fromDays,
  GM_EARTH,
  GM_MOON,
  lagrangePoints,
  L_STAR_KM,
  moonDistance,
  MU,
  newStepper,
  potentialHessian,
  R_EARTH_KM,
  R_MOON_KM,
  toDays,
  toKm,
  V_STAR_KMS,
} from './cr3bp';
import type { OrbitTable } from './orbitTable';

export const MOON_X = 1 - MU;
export const LP = lagrangePoints();
export const L2 = LP[1]!.pos;
/** How far L2 is beyond the Moon, km. */
export const L2_KM = toKm(L2[0] - MOON_X);

// --- two pulls -------------------------------------------------------------------------

/** Pull of the Earth and of the Moon, mm/s², on a spacecraft this far (km) south of the Moon. */
export function pulls(km: number): { earth: number; moon: number } {
  return { earth: (1e6 * GM_EARTH) / (L_STAR_KM ** 2 + km ** 2), moon: (1e6 * GM_MOON) / km ** 2 };
}

/** The distance south of the Moon at which both pull equally hard, km. */
export function equalPull(): number {
  return L_STAR_KM * Math.sqrt(GM_MOON / (GM_EARTH - GM_MOON));
}

// --- balance points --------------------------------------------------------------------

/** How fast a small error grows at L1, L2 or L3: the time in which it doubles, days. */
export function doublingDays(i: 0 | 1 | 2): number {
  const [xx, , , yy] = potentialHessian(...LP[i]!.pos);
  const b = xx + yy - 4;
  const rate = Math.sqrt((b + Math.sqrt(b * b - 4 * xx * yy)) / 2);
  return toDays(Math.LN2 / rate);
}

export interface Path {
  /** days between samples */
  every: number;
  /** x, y, z of each sample */
  points: Float64Array;
  n: number;
}

/** Follows a spacecraft from a state, sampled at equal times, until it lands on a body or the days are over. */
export function follow(s0: ArrayLike<number>, days: number, every: number, tol = 1e-10): Path {
  const total = Math.round(days / every);
  const points = new Float64Array(3 * (total + 1));
  const s = newStepper(s0, { rtol: tol, atol: tol });
  const y = new Float64Array(6);
  points.set([s0[0]!, s0[1]!, s0[2]!]);
  let n = 1;
  while (n <= total) {
    const t = fromDays(n * every);
    while (s.t < t) {
      s.step(fromDays(days));
      if (toKm(earthDistance(s.y)) < R_EARTH_KM || toKm(moonDistance(s.y)) < R_MOON_KM) return { every, points, n };
    }
    s.dense.evaluate(t, y);
    points.set([y[0]!, y[1]!, y[2]!], 3 * n++);
  }
  return { every, points, n };
}

/** A spacecraft at rest, moved off L2 by some km: towards the Moon (-1) or away from it (+1). */
export function nudge(side: -1 | 1, km: number, days = 18, every = 0.05): Path {
  return follow([L2[0] + (side * km) / L_STAR_KM, 0, 0, 0, 0, 0], days, every);
}

/** Distance of a sample from L2, km. */
export function fromL2(p: Path, i: number): number {
  return toKm(Math.hypot(p.points[3 * i]! - L2[0], p.points[3 * i + 1]! - L2[1], p.points[3 * i + 2]! - L2[2]));
}

/** Starting places for spacecraft at rest: a square grid, without the Earth and the Moon. */
export function restingGrid(step = 0.1): [number, number][] {
  const out: [number, number][] = [];
  const m = Math.round(1.3 / step);
  for (let i = -m; i <= m; i++)
    for (let j = -m; j <= m; j++) {
      const x = i * step;
      const y = j * step;
      if (Math.hypot(x, y) > 1.301 || Math.hypot(x + MU, y) < 0.12 || Math.hypot(x - MOON_X, y) < 0.03) continue;
      out.push([x, y]);
    }
  return out;
}

export const REST_DAYS = 20;
/** Within this distance of its start, km, a spacecraft counts as still in its place. */
export const IN_PLACE_KM = 10000;

/** Lets spacecraft go from rest, each from its place on the grid. */
export function letGo(starts: readonly [number, number][], days = REST_DAYS, every = 0.1): Path[] {
  return starts.map(([x, y]) => follow([x, y, 0, 0, 0, 0], days, every, 1e-7));
}

/** Is it still in its place at sample i? One that has landed is not. */
export function inPlace(p: Path, i: number): boolean {
  if (i >= p.n) return false;
  const q = p.points;
  return toKm(Math.hypot(q[3 * i]! - q[0]!, q[3 * i + 1]! - q[1]!, q[3 * i + 2]! - q[2]!)) < IN_PLACE_KM;
}

// --- loops ------------------------------------------------------------------------------

/** Can the middle of the Earth be seen from here, or is the Moon in the way? */
export function seesEarth(s: ArrayLike<number>): boolean {
  const d = [s[0]! + MU, s[1]!, s[2]!] as const;
  const far = Math.hypot(...d);
  // along the line from the Earth to the spacecraft, the point nearest the Moon's centre
  const k = Math.min(1, Math.max(0, d[0] / far / far));
  return Math.hypot(k * d[0] - 1, k * d[1], k * d[2]) * L_STAR_KM > R_MOON_KM;
}

/** Speed in the turning view, km/h. */
export const speedKmh = (s: ArrayLike<number>): number => Math.hypot(s[3]!, s[4]!, s[5]!) * V_STAR_KMS * 3600;
/** Height above the Moon's surface, km. */
export const heightKm = (s: ArrayLike<number>): number => toKm(moonDistance(s)) - R_MOON_KM;

export interface LoopFacts {
  days: number;
  lowest: number;
  farthest: number;
  slowest: number;
  fastest: number;
  /** share of the trip spent south of the Moon's centre */
  south: number;
  /** is the Earth in view all the way round? */
  alwaysSeesEarth: boolean;
}

export function loopFacts(o: OrbitTable, samples = 4000): LoopFacts {
  const s = new Float64Array(6);
  const f: LoopFacts = { days: toDays(o.period), lowest: Infinity, farthest: 0, slowest: Infinity, fastest: 0, south: 0, alwaysSeesEarth: true };
  for (let i = 0; i < samples; i++) {
    o.stateAt((i / samples) * o.period, s);
    f.lowest = Math.min(f.lowest, heightKm(s));
    f.farthest = Math.max(f.farthest, toKm(moonDistance(s)));
    f.slowest = Math.min(f.slowest, speedKmh(s));
    f.fastest = Math.max(f.fastest, speedKmh(s));
    f.south += s[2]! < 0 ? 1 / samples : 0;
    f.alwaysSeesEarth &&= seesEarth(s);
  }
  return f;
}
