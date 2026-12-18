/**
 * Playback of HaloKeeping.jl Monte Carlo trials (precomputed by run_trial): where each
 * spacecraft is on the orbit, and how much ΔV it has spent by a given time.
 */
import { T_STAR_S } from './cr3bp';

export interface Trial {
  seed: number;
  burn_times: number[];
  dv_mps: number[];
  crossings: number[];
  t_end: number;
  desaturation_times: number[];
  annual_dv_mps: number;
  total_dv_mps: number;
}

const YEAR_S = 365.25 * 86400;

/** Index of the last element of a sorted array that is ≤ t, or -1. */
export function lastAtOrBefore(arr: readonly number[], t: number): number {
  let lo = 0;
  let hi = arr.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid]! <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

export class TrialPlayback {
  readonly trial: Trial;
  private readonly cum: Float64Array;
  constructor(trial: Trial, private readonly period: number) {
    this.trial = trial;
    this.cum = new Float64Array(trial.dv_mps.length);
    let s = 0;
    trial.dv_mps.forEach((v, i) => (this.cum[i] = s += v));
  }

  /**
   * Time along the reference orbit (from apolune) at which the spacecraft is at time t:
   * within each of its own revolutions (apolune crossing to apolune crossing), its time
   * since the crossing, scaled to the reference period. Past the last crossing, the
   * reference's own clock continues.
   */
  referencePhaseTime(t: number): number {
    const c = this.trial.crossings;
    const k = lastAtOrBefore(c, t);
    if (k < 0) return t;
    const next = k + 1 < c.length ? c[k + 1]! : k === c.length - 1 ? this.trial.t_end : c[k]! + this.period;
    const len = next - c[k]!;
    if (t >= next) return t - next;
    return ((t - c[k]!) / len) * this.period;
  }

  /** ΔV spent up to and including time t [m/s]. */
  dvUpTo(t: number): number {
    const i = lastAtOrBefore(this.trial.burn_times, t);
    return i < 0 ? 0 : this.cum[i]!;
  }

  burnsUpTo(t: number): number {
    return lastAtOrBefore(this.trial.burn_times, t) + 1;
  }

  desatsUpTo(t: number): number {
    return lastAtOrBefore(this.trial.desaturation_times, t) + 1;
  }

  /** ΔV per year as run_trial normalises it: total so far over the time flown. */
  annualised(t: number): number {
    if (t <= 0) return 0;
    const years = (Math.min(t, this.trial.t_end) * T_STAR_S) / YEAR_S;
    return this.dvUpTo(t) / years;
  }
}
