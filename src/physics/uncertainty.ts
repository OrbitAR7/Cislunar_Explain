/**
 * Particle clouds, Gaussians and mixtures on the CR3BP, for the scene on uncertainty.
 * The quantities follow LiouvilleMixtures.jl: negentropy J = ½ ln det Σ_t − ½ ln det P₀ for a
 * volume-preserving flow, a linear (STM) Gaussian, and mixture components propagated by their
 * own mean and state transition matrix.
 */
import { Dop853 } from './dop853';
import { eom, R_MOON_KM, L_STAR_KM, rhsStm, MU } from './cr3bp';
import { congruence, logdetSpd, sampleMeanCov } from './linalg';

/** Negentropy of a cloud (N points of dimension 6) relative to a prior covariance P0 (6×6). */
export function sampleNegentropy(X: ArrayLike<number>, N: number, logdetP0: number): number {
  const { cov } = sampleMeanCov(X, 6, N);
  return 0.5 * (logdetSpd(cov, 6) - logdetP0);
}

const R_MOON = R_MOON_KM / L_STAR_KM;

/**
 * Propagates a batch of particles together, each with its own adaptive DOP853 stepper,
 * to a sequence of output times. Particles that pass below the lunar surface are frozen
 * there and flagged (the dynamics have a point-mass Moon, as in LiouvilleMixtures).
 */
export class ParticleBatch {
  readonly N: number;
  t: number;
  /** current states, 6 per particle */
  readonly states: Float64Array;
  /** 1 when the particle has passed below the lunar surface */
  readonly impacted: Uint8Array;
  private readonly steppers: Dop853[];
  private readonly tmp = new Float64Array(6);

  constructor(X0: ArrayLike<number>, N: number, t0 = 0, opts = { rtol: 1e-11, atol: 1e-12 }) {
    this.N = N;
    this.t = t0;
    this.states = Float64Array.from(X0);
    this.impacted = new Uint8Array(N);
    const f = (_t: number, y: Float64Array, dy: Float64Array) => eom(y, dy);
    this.steppers = Array.from({ length: N }, (_, k) => new Dop853(f, t0, this.states.subarray(6 * k, 6 * k + 6), opts));
  }

  /** Advances every particle to time t (t ≥ current time), writing states. */
  advance(t: number): void {
    for (let k = 0; k < this.N; k++) {
      if (this.impacted[k]) continue;
      const s = this.steppers[k]!;
      while (s.t < t) {
        s.step(t);
        // surface check at the step end and at the step's closest dense point (coarse)
        if (Math.hypot(s.y[0]! - 1 + MU, s.y[1]!, s.y[2]!) < R_MOON || this.crossedSurface(s)) {
          this.impacted[k] = 1;
          break;
        }
      }
      this.states.set(s.y, 6 * k);
    }
    this.t = t;
  }

  /** Samples the last step's interpolant at 8 points to catch a pass below the surface within it. */
  private crossedSurface(s: Dop853): boolean {
    const d = s.dense;
    for (let i = 1; i < 8; i++) {
      d.evaluate(d.t0 + (i / 8) * d.h, this.tmp);
      if (Math.hypot(this.tmp[0]! - 1 + MU, this.tmp[1]!, this.tmp[2]!) < R_MOON) return true;
    }
    return false;
  }

  impactFraction(): number {
    let n = 0;
    for (let k = 0; k < this.N; k++) n += this.impacted[k]!;
    return n / this.N;
  }
}

/** A Gaussian propagated along its own mean trajectory by its STM. */
export class LinearGaussian {
  t: number;
  readonly mean = new Float64Array(6);
  readonly cov = new Float64Array(36);
  private readonly P0: Float64Array;
  private readonly stepper: Dop853;
  private readonly t0: number;

  constructor(m0: ArrayLike<number>, P0: ArrayLike<number>, t0 = 0, opts = { rtol: 1e-12, atol: 1e-12 }) {
    this.t0 = t0;
    this.t = t0;
    this.P0 = Float64Array.from(P0);
    const y0 = new Float64Array(42);
    y0.set(Array.from(m0).slice(0, 6));
    for (let i = 0; i < 6; i++) y0[6 + 7 * i] = 1;
    this.stepper = new Dop853(rhsStm, t0, y0, opts);
    this.mean.set(y0.subarray(0, 6));
    this.cov.set(this.P0);
  }

  advance(t: number): void {
    while (this.stepper.t < t) this.stepper.step(t);
    this.t = t;
    this.mean.set(this.stepper.y.subarray(0, 6));
    this.cov.set(congruence(this.stepper.y.subarray(6, 42), this.P0, 6));
  }

  get phi(): Float64Array {
    return this.stepper.y.subarray(6, 42);
  }
}

export interface MixtureData {
  w: number[];
  m: number[][];
  P: number[][][];
}

/** A Gaussian mixture whose components are each propagated linearly (LiouvilleMixtures' policies). */
export class LinearMixture {
  readonly w: number[];
  readonly comps: LinearGaussian[];
  constructor(data: MixtureData, t0 = 0) {
    this.w = data.w;
    this.comps = data.m.map((m, i) => new LinearGaussian(m, data.P[i]!.flat(), t0));
  }
  advance(t: number): void {
    for (const c of this.comps) c.advance(t);
  }
}

export function diagCov(diag: readonly number[]): Float64Array {
  const P = new Float64Array(36);
  diag.forEach((v, i) => (P[i * 7] = v));
  return P;
}

/** Digamma function ψ(x) for x > 0 (recurrence, then the asymptotic series). */
export function digamma(x: number): number {
  let r = 0;
  while (x < 6) {
    r -= 1 / x;
    x += 1;
  }
  const f = 1 / (x * x);
  return r + Math.log(x) - 0.5 / x - f * (1 / 12 - f * (1 / 120 - f * (1 / 252 - f * (1 / 240 - f / 132))));
}

/**
 * Expected bias of ln det of a sample covariance (divisor N − 1) of N Gaussian draws in d
 * dimensions: E[ln det Ŝ] − ln det Σ = Σᵢ ψ((N − i)/2) − d ln((N − 1)/2). Subtracting half of
 * it from a sample negentropy removes the small-sample bias for a Gaussian cloud.
 */
export function logdetSampleBias(N: number, d = 6): number {
  let s = 0;
  for (let i = 1; i <= d; i++) s += digamma((N - i) / 2);
  return s - d * Math.log((N - 1) / 2);
}
