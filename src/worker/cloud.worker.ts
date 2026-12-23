/// <reference lib="webworker" />
/**
 * Integrates the scene on uncertainty off the main thread: a particle cloud drawn from the
 * prior, the linearly propagated Gaussian, and (for the s = 1 prior) the 31-component mixture,
 * on a frame grid that is dense near perilune. Optionally refits a Gaussian to the cloud at
 * given epochs and redraws the particles from it. A new request supersedes the old one.
 */
import { cholesky, eigSym3, logdetSpd, positionBlock, sampleMeanCov } from '../physics/linalg';
import { OrbitTable } from '../physics/orbitTable';
import { Rng, sampleGaussian } from '../physics/random';
import { diagCov, LinearGaussian, LinearMixture, logdetSampleBias, ParticleBatch, type MixtureData } from '../physics/uncertainty';

export interface CloudRequest {
  type: 'start';
  run: number;
  x0: number[];
  period: number;
  priorDiag: number[];
  N: number;
  seed: number;
  revolutions: number;
  framesPerRev: number;
  /** epochs (nondimensional) at which a Gaussian is refitted to the cloud and resampled */
  refits: number[];
  mixture: MixtureData | null;
}

/** One frame, packed: see FrameBatch. */
export interface FrameBatch {
  type: 'frames';
  run: number;
  N: number;
  K: number;
  /** per frame: t */
  t: Float64Array;
  /** per frame: cloud mean position (3, nondimensional) of the particles still flying */
  mean: Float64Array;
  /** per frame: particle positions relative to that mean, 3N each */
  rel: Float32Array;
  /** per frame: 1 for particles below the lunar surface, N each */
  impacted: Uint8Array;
  /** per frame: sample negentropy (bias-corrected), largest and smallest 1σ position (nondim) */
  stats: Float64Array;
  /** per frame: moment-matched position covariance (6: xx xy xz yy yz zz) */
  matched: Float64Array;
  /** per frame: linear Gaussian mean (3) and position covariance (6) */
  linear: Float64Array;
  /** per frame: K mixture components × (mean 3 + cov 6) */
  mixture: Float64Array;
  /** epochs at which refits happened so far */
  refitsDone: number[];
  done: boolean;
}

let current = 0;
const STATS = 3;
const BATCH = 12;

function sym6(P: ArrayLike<number>): number[] {
  return [P[0]!, P[1]!, P[2]!, P[4]!, P[5]!, P[8]!];
}

self.onmessage = (e: MessageEvent<CloudRequest>) => {
  const req = e.data;
  if (req.type !== 'start') return;
  current = req.run;
  void run(req);
};

async function run(req: CloudRequest): Promise<void> {
  const { N, x0, period } = req;
  const P0 = diagCov(req.priorDiag);
  const logdetP0 = logdetSpd(P0, 6);
  const bias = 0.5 * logdetSampleBias(N);
  const rng = new Rng(req.seed);
  let batch = new ParticleBatch(sampleGaussian(rng, x0, cholesky(P0, 6), N), N, 0);
  const lin = new LinearGaussian(x0, P0, 0);
  const mix = req.mixture ? new LinearMixture(req.mixture, 0) : null;
  const K = mix ? mix.comps.length : 0;
  // frame times: dense near perilune (equal steps in a Sundman-like time)
  const table = new OrbitTable(x0, period, req.framesPerRev);
  const tEnd = req.revolutions * period;
  let times: number[] = [];
  for (let r = 0; r < req.revolutions; r++) for (let i = 0; i < table.n; i++) times.push(r * period + table.times[i]!);
  times = times.filter((t) => t < tEnd - 1e-12);
  times.push(tEnd);
  for (const tr of req.refits) if (!times.some((t) => Math.abs(t - tr) < 1e-12)) times.push(tr);
  times.sort((a, b) => a - b);
  const refitsLeft = [...req.refits].sort((a, b) => a - b);
  const refitsDone: number[] = [];

  let out = newBatch();
  let n = 0;
  function newBatch() {
    return {
      t: new Float64Array(BATCH),
      mean: new Float64Array(BATCH * 3),
      rel: new Float32Array(BATCH * 3 * N),
      impacted: new Uint8Array(BATCH * N),
      stats: new Float64Array(BATCH * STATS),
      matched: new Float64Array(BATCH * 6),
      linear: new Float64Array(BATCH * 9),
      mixture: new Float64Array(BATCH * K * 9),
    };
  }
  function flush(done: boolean) {
    const msg: FrameBatch = {
      type: 'frames',
      run: req.run,
      N,
      K,
      t: out.t.slice(0, n),
      mean: out.mean.slice(0, 3 * n),
      rel: out.rel.slice(0, 3 * N * n),
      impacted: out.impacted.slice(0, N * n),
      stats: out.stats.slice(0, STATS * n),
      matched: out.matched.slice(0, 6 * n),
      linear: out.linear.slice(0, 9 * n),
      mixture: out.mixture.slice(0, 9 * K * n),
      refitsDone: [...refitsDone],
      done,
    };
    (self as unknown as Worker).postMessage(msg, [msg.t.buffer, msg.mean.buffer, msg.rel.buffer, msg.impacted.buffer, msg.stats.buffer, msg.matched.buffer, msg.linear.buffer, msg.mixture.buffer]);
    out = newBatch();
    n = 0;
  }

  const flying = new Float64Array(6 * N);
  for (let fi = 0; fi < times.length; fi++) {
    if (req.run !== current) return;
    const t = times[fi]!;
    batch.advance(t);
    lin.advance(t);
    mix?.advance(t);
    // statistics over the particles still flying
    let m = 0;
    for (let k = 0; k < N; k++) {
      if (batch.impacted[k]) continue;
      flying.set(batch.states.subarray(6 * k, 6 * k + 6), 6 * m);
      m++;
    }
    const { mean, cov } = sampleMeanCov(flying, 6, Math.max(2, m));
    let J = NaN;
    try {
      J = 0.5 * (logdetSpd(cov, 6) - logdetP0) - bias;
    } catch {
      /* degenerate cloud */
    }
    const ev = eigSym3(positionBlock(cov));
    // refit: replace the cloud by draws from the moment-matched Gaussian
    if (refitsLeft.length && Math.abs(refitsLeft[0]! - t) < 1e-12) {
      refitsLeft.shift();
      refitsDone.push(t);
      batch = new ParticleBatch(sampleGaussian(rng, mean, cholesky(cov, 6), N), N, t);
    }
    out.t[n] = t;
    out.mean.set(mean.subarray(0, 3), 3 * n);
    for (let k = 0; k < N; k++) {
      const o = 3 * (n * N + k);
      out.rel[o] = batch.states[6 * k]! - mean[0]!;
      out.rel[o + 1] = batch.states[6 * k + 1]! - mean[1]!;
      out.rel[o + 2] = batch.states[6 * k + 2]! - mean[2]!;
      out.impacted[n * N + k] = batch.impacted[k]!;
    }
    out.stats.set([J, Math.sqrt(Math.max(0, ev.values[0])), Math.sqrt(Math.max(0, ev.values[2]))], STATS * n);
    out.matched.set(sym6(positionBlock(cov)), 6 * n);
    out.linear.set([lin.mean[0]!, lin.mean[1]!, lin.mean[2]!, ...sym6(positionBlock(lin.cov))], 9 * n);
    if (mix) {
      mix.comps.forEach((c, j) => out.mixture.set([c.mean[0]!, c.mean[1]!, c.mean[2]!, ...sym6(positionBlock(c.cov))], 9 * (n * K + j)));
    }
    n++;
    if (n === BATCH) {
      flush(false);
      await new Promise((r) => setTimeout(r, 0)); // let a superseding request in
    }
  }
  flush(true);
}
