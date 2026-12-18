/**
 * A periodic orbit integrated once (DOP853, in the browser) and tabulated at points equally
 * spaced in a Sundman-like time, so perilune is finely sampled; states in between come from
 * cubic Hermite interpolation of position with velocity. Used to draw orbits and to place
 * spacecraft quickly.
 */
import { moonDistance, propagateDense } from './cr3bp';

export class OrbitTable {
  readonly period: number;
  readonly x0: number[];
  readonly times: Float64Array;
  /** states, 6 per sample; the last sample is one period after the first */
  readonly states: Float64Array;
  readonly n: number;

  constructor(x0: ArrayLike<number>, period: number, n = 1500) {
    this.period = period;
    this.x0 = Array.from(x0);
    // first pass: coarse samples for the spacing function
    const coarseN = 400;
    const coarseT = Array.from({ length: coarseN + 1 }, (_, i) => (i / coarseN) * period);
    const coarse = propagateDense(x0, coarseT);
    // spacing ∝ r^1.5 (time spent per unit "Sundman time")
    const w = coarse.map((s) => Math.pow(moonDistance(s), 1.5));
    const cum = [0];
    for (let i = 1; i <= coarseN; i++) cum.push(cum[i - 1]! + (coarseT[i]! - coarseT[i - 1]!) / (0.5 * (w[i]! + w[i - 1]!)));
    const total = cum[coarseN]!;
    const times = new Float64Array(n + 1);
    let j = 0;
    for (let i = 0; i <= n; i++) {
      const s = (i / n) * total;
      while (j < coarseN - 1 && cum[j + 1]! < s) j++;
      const a = (s - cum[j]!) / (cum[j + 1]! - cum[j]!);
      times[i] = coarseT[j]! + a * (coarseT[j + 1]! - coarseT[j]!);
    }
    times[0] = 0;
    times[n] = period;
    this.times = times;
    this.n = n;
    const st = propagateDense(x0, Array.from(times));
    this.states = new Float64Array((n + 1) * 6);
    st.forEach((s, i) => this.states.set(s, 6 * i));
  }

  /** State at time τ (any real; periodic), by cubic Hermite interpolation. Writes 6 numbers into out. */
  stateAt(tau: number, out: Float64Array | number[]): void {
    const T = this.period;
    let t = tau % T;
    if (t < 0) t += T;
    // binary search
    let lo = 0;
    let hi = this.n;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.times[mid]! <= t) lo = mid;
      else hi = mid;
    }
    const t0 = this.times[lo]!;
    const t1 = this.times[hi]!;
    const h = t1 - t0;
    const s = (t - t0) / h;
    const s2 = s * s;
    const s3 = s2 * s;
    const h00 = 2 * s3 - 3 * s2 + 1;
    const h10 = s3 - 2 * s2 + s;
    const h01 = -2 * s3 + 3 * s2;
    const h11 = s3 - s2;
    const d00 = (6 * s2 - 6 * s) / h;
    const d10 = 3 * s2 - 4 * s + 1;
    const d01 = (-6 * s2 + 6 * s) / h;
    const d11 = 3 * s2 - 2 * s;
    const a = this.states;
    const i0 = 6 * lo;
    const i1 = 6 * hi;
    for (let k = 0; k < 3; k++) {
      const p0 = a[i0 + k]!;
      const p1 = a[i1 + k]!;
      const v0 = a[i0 + 3 + k]!;
      const v1 = a[i1 + 3 + k]!;
      out[k] = h00 * p0 + h10 * h * v0 + h01 * p1 + h11 * h * v1;
      out[k + 3] = d00 * p0 + d10 * v0 + d01 * p1 + d11 * v1;
    }
  }

  /** Positions of all samples as a flat xyz array (for drawing). */
  positions(): Float64Array {
    const out = new Float64Array((this.n + 1) * 3);
    for (let i = 0; i <= this.n; i++) {
      out[3 * i] = this.states[6 * i]!;
      out[3 * i + 1] = this.states[6 * i + 1]!;
      out[3 * i + 2] = this.states[6 * i + 2]!;
    }
    return out;
  }
}
