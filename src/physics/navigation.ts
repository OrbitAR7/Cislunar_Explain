/**
 * Ground tracking geometry and the filter's covariance over time, for chapter 5.
 *
 * Station geometry follows HaloKeeping.jl's navigation.jl: a spherical Earth whose equator
 * is the rotating frame's xy-plane, turning at ω⊕ t* − 1 relative to that frame, with the
 * prime meridian at angle θ0 from the x-axis at t = 0. Units are nondimensional.
 */
import { lastAtOrBefore } from './stationkeeping';
import { MU, L_STAR_KM, T_STAR_S } from './cr3bp';

/** Earth's rotation rate relative to the stars (rad/s; IERS 2010), as HaloKeeping uses. */
export const EARTH_ROTATION_RATE = 7.292115e-5;
export const EARTH_RADIUS_KM = 6378.137;

/** Earth's rotation relative to the rotating frame (rad per time unit). */
export const EARTH_RATE_ROTATING = EARTH_ROTATION_RATE * T_STAR_S - 1;

/** Position and velocity (rotating frame) of a station at (latitude, east longitude) in degrees. */
export function stationState(latDeg: number, lonDeg: number, theta0: number, t: number, r: Float64Array, v: Float64Array, mu = MU): void {
  const w = EARTH_RATE_ROTATING;
  const R = EARTH_RADIUS_KM / L_STAR_KM;
  const lat = (latDeg * Math.PI) / 180;
  const th = theta0 + (lonDeg * Math.PI) / 180 + w * t;
  const c = Math.cos(lat);
  r[0] = -mu + R * c * Math.cos(th);
  r[1] = R * c * Math.sin(th);
  r[2] = R * Math.sin(lat);
  v[0] = -w * R * c * Math.sin(th);
  v[1] = w * R * c * Math.cos(th);
  v[2] = 0;
}

/** Elevation (rad) of the point p above the horizon of a station at rs (Earth centred at (−μ, 0, 0)). */
export function elevation(rs: ArrayLike<number>, p: ArrayLike<number>, mu = MU): number {
  const ux = rs[0]! + mu;
  const uy = rs[1]!;
  const uz = rs[2]!;
  const dx = p[0]! - rs[0]!;
  const dy = p[1]! - rs[1]!;
  const dz = p[2]! - rs[2]!;
  const s = (dx * ux + dy * uy + dz * uz) / (Math.hypot(dx, dy, dz) * Math.hypot(ux, uy, uz));
  return Math.asin(Math.max(-1, Math.min(1, s)));
}

/** Geometric range and range rate from a station (rs, vs) to the state x = [r; v]. */
export function rangeAndRate(x: ArrayLike<number>, rs: ArrayLike<number>, vs: ArrayLike<number>): [number, number] {
  const dx = x[0]! - rs[0]!;
  const dy = x[1]! - rs[1]!;
  const dz = x[2]! - rs[2]!;
  const rho = Math.hypot(dx, dy, dz);
  return [rho, (dx * (x[3]! - vs[0]!) + dy * (x[4]! - vs[1]!) + dz * (x[5]! - vs[2]!)) / rho];
}

/**
 * The filter's position covariance (km², xx yy zz xy xz yz) and velocity σ (mm/s) logged
 * through a trial. Times are sorted; a jump (a desaturation or a burn) appears as two
 * entries at the same time, before and after. Between entries the covariance is
 * interpolated linearly, which keeps it positive definite.
 */
export class CovarianceSeries {
  constructor(
    readonly t: readonly number[],
    private readonly cov: readonly (readonly number[])[],
    private readonly vel: readonly number[],
  ) {}

  /** Position covariance at t as xx xy xz yy yz zz (the order setEllipsoid takes), km². */
  positionAt(t: number, out: Float64Array): Float64Array {
    const [k, f] = this.locate(t);
    const a = this.cov[k]!;
    const b = this.cov[Math.min(k + 1, this.cov.length - 1)]!;
    const m = (i: number) => a[i]! + f * (b[i]! - a[i]!);
    out[0] = m(0);
    out[1] = m(3);
    out[2] = m(4);
    out[3] = m(1);
    out[4] = m(5);
    out[5] = m(2);
    return out;
  }

  /** Velocity 1σ per axis (RMS over the axes), mm/s. */
  velocityAt(t: number): number {
    const [k, f] = this.locate(t);
    const a = this.vel[k]!;
    const b = this.vel[Math.min(k + 1, this.vel.length - 1)]!;
    return a + f * (b - a);
  }

  /** Position 1σ per axis (RMS over the axes), km. */
  positionSigmaAt(t: number): number {
    const [k, f] = this.locate(t);
    const a = this.cov[k]!;
    const b = this.cov[Math.min(k + 1, this.cov.length - 1)]!;
    const tr = (c: readonly number[]) => c[0]! + c[1]! + c[2]!;
    return Math.sqrt((tr(a) + f * (tr(b) - tr(a))) / 3);
  }

  /** Index of the entry at or before t (the later of two at a jump) and the fraction to the next. */
  private locate(t: number): [number, number] {
    const n = this.t.length;
    if (t <= this.t[0]!) return [0, 0];
    if (t >= this.t[n - 1]!) return [n - 1, 0];
    const k = lastAtOrBefore(this.t, t);
    const t0 = this.t[k]!;
    const t1 = this.t[k + 1]!;
    return [k, t1 > t0 ? (t - t0) / (t1 - t0) : 0];
  }
}

export interface Pass {
  start: number;
  stop: number;
  station: number;
}

/** The tracking pass under way at t (one sample interval of slack after its last sample), or null. */
export function passAt(passes: readonly Pass[], t: number, interval: number): Pass | null {
  const starts = passes.map((p) => p.start);
  const k = lastAtOrBefore(starts, t);
  if (k < 0) return null;
  const p = passes[k]!;
  return t <= p.stop + interval ? p : null;
}
