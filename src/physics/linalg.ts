/** Small dense linear algebra on row-major arrays. */

export type Mat = Float64Array | number[];

/** C = A B for n×n matrices (row-major). */
export function matMul(A: ArrayLike<number>, B: ArrayLike<number>, n: number, out: Mat = new Float64Array(n * n)): Mat {
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      let s = 0;
      for (let k = 0; k < n; k++) s += A[i * n + k]! * B[k * n + j]!;
      out[i * n + j] = s;
    }
  return out;
}

/** Φ P Φᵀ for n×n matrices. */
export function congruence(Phi: ArrayLike<number>, P: ArrayLike<number>, n: number): Float64Array {
  const tmp = new Float64Array(n * n);
  const out = new Float64Array(n * n);
  matMul(Phi, P, n, tmp);
  for (let i = 0; i < n; i++)
    for (let j = 0; j <= i; j++) {
      let s = 0;
      for (let k = 0; k < n; k++) s += tmp[i * n + k]! * Phi[j * n + k]!;
      out[i * n + j] = s;
      out[j * n + i] = s;
    }
  return out;
}

/** Lower Cholesky factor of a symmetric positive-definite n×n matrix; throws if not SPD. */
export function cholesky(P: ArrayLike<number>, n: number): Float64Array {
  const L = new Float64Array(n * n);
  for (let i = 0; i < n; i++)
    for (let j = 0; j <= i; j++) {
      let s = P[i * n + j]!;
      for (let k = 0; k < j; k++) s -= L[i * n + k]! * L[j * n + k]!;
      if (i === j) {
        if (s <= 0) throw new Error('cholesky: matrix is not positive definite');
        L[i * n + i] = Math.sqrt(s);
      } else L[i * n + j] = s / L[j * n + j]!;
    }
  return L;
}

/** log det of a symmetric positive-definite matrix, by Cholesky. */
export function logdetSpd(P: ArrayLike<number>, n: number): number {
  const L = cholesky(P, n);
  let s = 0;
  for (let i = 0; i < n; i++) s += Math.log(L[i * n + i]!);
  return 2 * s;
}

/** Sample mean and covariance (divisor N - 1) of N points of dimension d stored point after point. */
export function sampleMeanCov(X: ArrayLike<number>, d: number, N: number, weights?: ArrayLike<number>): { mean: Float64Array; cov: Float64Array } {
  const mean = new Float64Array(d);
  const cov = new Float64Array(d * d);
  if (weights) {
    let wsum = 0;
    for (let k = 0; k < N; k++) {
      const w = weights[k]!;
      wsum += w;
      for (let i = 0; i < d; i++) mean[i] = mean[i]! + w * X[k * d + i]!;
    }
    for (let i = 0; i < d; i++) mean[i] = mean[i]! / wsum;
    for (let k = 0; k < N; k++) {
      const w = weights[k]! / wsum;
      for (let i = 0; i < d; i++) {
        const di = X[k * d + i]! - mean[i]!;
        for (let j = 0; j <= i; j++) cov[i * d + j] = cov[i * d + j]! + w * di * (X[k * d + j]! - mean[j]!);
      }
    }
  } else {
    // two-pass, shifted by the first point to limit cancellation
    for (let k = 0; k < N; k++) for (let i = 0; i < d; i++) mean[i] = mean[i]! + X[k * d + i]!;
    for (let i = 0; i < d; i++) mean[i] = mean[i]! / N;
    for (let k = 0; k < N; k++)
      for (let i = 0; i < d; i++) {
        const di = X[k * d + i]! - mean[i]!;
        for (let j = 0; j <= i; j++) cov[i * d + j] = cov[i * d + j]! + di * (X[k * d + j]! - mean[j]!);
      }
    for (let i = 0; i < d * d; i++) cov[i] = cov[i]! / (N - 1);
  }
  for (let i = 0; i < d; i++) for (let j = 0; j < i; j++) cov[j * d + i] = cov[i * d + j]!;
  return { mean, cov };
}

/**
 * Eigen-decomposition of a symmetric 3×3 matrix by cyclic Jacobi rotations.
 * Returns eigenvalues (descending) and unit eigenvectors as columns of a row-major matrix.
 */
export function eigSym3(M: ArrayLike<number>): { values: [number, number, number]; vectors: Float64Array } {
  const a = Float64Array.from(M);
  const v = new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  for (let sweep = 0; sweep < 50; sweep++) {
    const off = Math.abs(a[1]!) + Math.abs(a[2]!) + Math.abs(a[5]!);
    const scale = Math.abs(a[0]!) + Math.abs(a[4]!) + Math.abs(a[8]!);
    if (off <= 1e-300 || off < 1e-17 * scale) break;
    for (const [p, q] of [
      [0, 1],
      [0, 2],
      [1, 2],
    ] as const) {
      const apq = a[p * 3 + q]!;
      if (apq === 0) continue;
      const app = a[p * 3 + p]!;
      const aqq = a[q * 3 + q]!;
      const theta = (aqq - app) / (2 * apq);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1);
      const s = t * c;
      for (let k = 0; k < 3; k++) {
        const akp = a[k * 3 + p]!;
        const akq = a[k * 3 + q]!;
        a[k * 3 + p] = c * akp - s * akq;
        a[k * 3 + q] = s * akp + c * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = a[p * 3 + k]!;
        const aqk = a[q * 3 + k]!;
        a[p * 3 + k] = c * apk - s * aqk;
        a[q * 3 + k] = s * apk + c * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = v[k * 3 + p]!;
        const vkq = v[k * 3 + q]!;
        v[k * 3 + p] = c * vkp - s * vkq;
        v[k * 3 + q] = s * vkp + c * vkq;
      }
    }
  }
  const idx = [0, 1, 2].sort((i, j) => a[j * 4]! - a[i * 4]!);
  const vectors = new Float64Array(9);
  idx.forEach((src, dst) => {
    for (let k = 0; k < 3; k++) vectors[k * 3 + dst] = v[k * 3 + src]!;
  });
  return { values: [a[idx[0]! * 4]!, a[idx[1]! * 4]!, a[idx[2]! * 4]!], vectors };
}

/** The 3×3 position block of a 6×6 covariance. */
export function positionBlock(P: ArrayLike<number>): Float64Array {
  const out = new Float64Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) out[i * 3 + j] = P[i * 6 + j]!;
  return out;
}
