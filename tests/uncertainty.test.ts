// The uncertainty chapter's propagation and estimators against LiouvilleMixtures.jl
// (export/julia/export_uncertainty.jl).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cholesky, logdetSpd, sampleMeanCov } from '../src/physics/linalg';
import { Rng, sampleGaussian } from '../src/physics/random';
import { diagCov, LinearGaussian, LinearMixture, ParticleBatch, sampleNegentropy } from '../src/physics/uncertainty';
import data from '../src/data/uncertainty.json';

const g = JSON.parse(readFileSync(new URL('./fixtures/uncertainty_golden.json', import.meta.url), 'utf8')) as {
  x0: number[];
  period: number;
  P0_diag: number[];
  particles: { initial: number[][]; perilune: number[][]; apolune: number[][] };
  cloud_perilune: number[][];
  cloud_perilune_J: number;
  linear_perilune: { x: number[]; Phi: number[][] };
  mixture_perilune: { w: number[]; m: number[][]; P: number[][][] };
  J_gh_perilune: number;
};
const T = g.period;
const P0 = diagCov(g.P0_diag);

describe('particles', () => {
  it('32 Julia-drawn particles match Julia at the first perilune and after one revolution', () => {
    const batch = new ParticleBatch(g.particles.initial.flat(), 32);
    // spread of the cloud in position, for a relative tolerance
    const spread = (pts: number[][]) => {
      const { cov } = sampleMeanCov(pts.flat(), 6, pts.length);
      return Math.sqrt(cov[0]! + cov[7]! + cov[14]!);
    };
    for (const [t, ref] of [
      [T / 2, g.particles.perilune],
      [T, g.particles.apolune],
    ] as const) {
      batch.advance(t);
      const sc = spread(ref);
      let worst = 0;
      ref.forEach((p, k) => {
        for (let i = 0; i < 3; i++) worst = Math.max(worst, Math.abs(batch.states[6 * k + i]! - p[i]!));
      });
      expect(worst / sc).toBeLessThan(1e-7);
      expect(batch.impactFraction()).toBe(0);
    }
  });

  it('sample negentropy of 2000 Julia particles at perilune matches Julia to 1e-8', () => {
    const J = sampleNegentropy(g.cloud_perilune.flat(), 2000, logdetSpd(P0, 6));
    expect(Math.abs(J - g.cloud_perilune_J)).toBeLessThan(1e-8);
  });

  it('a 20 000-particle browser cloud gives J at perilune within 0.1 of the Gauss-Hermite value', () => {
    const rng = new Rng(11);
    const N = 20000;
    const X0 = sampleGaussian(rng, g.x0, cholesky(P0, 6), N);
    const batch = new ParticleBatch(X0, N);
    batch.advance(T / 2);
    const J = sampleNegentropy(batch.states, N, logdetSpd(P0, 6));
    // Gauss-Hermite 7.229 (LiouvilleMixtures reports 7.23); a finite sample of a strongly
    // curved cloud underestimates slightly (Julia's own 2000-sample value is 7.157)
    expect(Math.abs(J - g.J_gh_perilune)).toBeLessThan(0.1);
  });
});

describe('linear Gaussian and mixture', () => {
  it('linear propagation matches Julia at perilune', () => {
    const lg = new LinearGaussian(g.x0, P0);
    lg.advance(T / 2);
    for (let i = 0; i < 6; i++) expect(Math.abs(lg.mean[i]! - g.linear_perilune.x[i]!)).toBeLessThan(1e-9);
    const phi = lg.phi;
    let scale = 0;
    for (const row of g.linear_perilune.Phi) for (const v of row) scale = Math.max(scale, Math.abs(v));
    g.linear_perilune.Phi.forEach((row, i) =>
      row.forEach((v, j) => expect(Math.abs(phi[i * 6 + j]! - v)).toBeLessThan(1e-7 * scale)),
    );
  });

  it("the 31-component mixture propagated in the browser matches the package's policy at perilune", () => {
    const mix = new LinearMixture(data.mixture);
    mix.advance(T / 2);
    const ref = g.mixture_perilune;
    expect(mix.comps.length).toBe(31);
    mix.comps.forEach((c, i) => {
      expect(Math.abs(mix.w[i]! - ref.w[i]!)).toBeLessThan(1e-15);
      for (let k = 0; k < 6; k++) expect(Math.abs(c.mean[k]! - ref.m[i]![k]!)).toBeLessThan(1e-8);
      const P = ref.P[i]!;
      let s = 0;
      for (let k = 0; k < 3; k++) s = Math.max(s, Math.abs(P[k]![k]!));
      for (let a = 0; a < 6; a++)
        for (let b = 0; b < 6; b++) {
          const v = P[a]![b]!;
          const scale = Math.sqrt(Math.abs(P[a]![a]! * P[b]![b]!));
          expect(Math.abs(c.cov[a * 6 + b]! - v)).toBeLessThan(1e-6 * scale);
        }
    });
  });

  it('mixture weights sum to one and the mixture reproduces the prior moments at release', () => {
    const w = data.mixture.w;
    expect(Math.abs(w.reduce((a, b) => a + b, 0) - 1)).toBeLessThan(1e-14);
    const mean = [0, 0, 0, 0, 0, 0];
    w.forEach((wi, i) => data.mixture.m[i]!.forEach((v, k) => (mean[k]! += wi * v)));
    mean.forEach((v, k) => expect(Math.abs(v - g.x0[k]!)).toBeLessThan(1e-12));
  });
});

describe('exported data', () => {
  it('quotes the README values', () => {
    const kl = data.quoted.kl[0]!;
    expect(kl.moment_matched.value).toBe(7.22);
    expect(kl.mixture31.value).toBe(58.5);
    expect(data.quoted.perilune_refit_impact.value).toBe(0.338);
    const s1 = data.quoted.reversibility.find((r) => r.s === 1)!;
    expect(s1.J_perilune).toBe(7.23);
  });
  it('the Gauss-Hermite series reproduces the quoted J at the first perilune', () => {
    const ts = data.negentropy.times;
    const i = ts.reduce((best, t, k) => (Math.abs(t - T / 2) < Math.abs(ts[best]! - T / 2) ? k : best), 0);
    const series = data.negentropy.J as Record<string, number[]>;
    for (const r of data.quoted.reversibility.filter((r) => series[r.s.toFixed(1)])) {
      const J = series[r.s.toFixed(1)]![i]!;
      expect(Math.abs(J - r.J_perilune) / r.J_perilune).toBeLessThan(0.01);
    }
  });
});

describe('sample-size correction', () => {
  it('digamma matches known values', async () => {
    const { digamma } = await import('../src/physics/uncertainty');
    expect(Math.abs(digamma(1) + 0.5772156649015329)).toBeLessThan(1e-10);
    expect(Math.abs(digamma(0.5) + 1.9635100260214235)).toBeLessThan(1e-10);
    expect(Math.abs(digamma(10.3) - 2.2828154464391224)).toBeLessThan(1e-10); // SciPy
  });
  it('removes the bias of the 1000-sample negentropy of a Gaussian cloud', async () => {
    const { logdetSampleBias } = await import('../src/physics/uncertainty');
    const rng = new Rng(5);
    const L = cholesky(P0, 6);
    let sum = 0;
    const reps = 200;
    for (let r = 0; r < reps; r++) sum += sampleNegentropy(sampleGaussian(rng, g.x0, L, 1000), 1000, logdetSpd(P0, 6));
    const mean = sum / reps;
    const corrected = mean - 0.5 * logdetSampleBias(1000);
    expect(Math.abs(mean)).toBeGreaterThan(0.005);
    expect(Math.abs(corrected)).toBeLessThan(0.004);
  });
});
