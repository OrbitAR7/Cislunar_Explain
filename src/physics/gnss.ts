/**
 * Visibility and dilution of precision for a user on the Moon, as lunar-gnss-sim's
 * lunarnav.gnss computes them: a spherical Moon of radius 1737.4 km, the user's local
 * horizon in the mean-Earth (ME) frame, an elevation mask, and DOP from (HᵀH)⁻¹ with rows
 * [−line of sight, 1]. Positions are km.
 */

export const R_MOON_MEAN_KM = 1737.4;

/** Unit vector of selenographic latitude and longitude (degrees) in ME. */
export function latLonToUnit(latDeg: number, lonDeg: number, out = new Float64Array(3)): Float64Array {
  const la = (latDeg * Math.PI) / 180;
  const lo = (lonDeg * Math.PI) / 180;
  out[0] = Math.cos(la) * Math.cos(lo);
  out[1] = Math.cos(la) * Math.sin(lo);
  out[2] = Math.sin(la);
  return out;
}

/** Rows east, north, up (ME) of the local horizon at a latitude and longitude in degrees. */
export function enuBasis(latDeg: number, lonDeg: number): Float64Array {
  const la = (latDeg * Math.PI) / 180;
  const lo = (lonDeg * Math.PI) / 180;
  const sl = Math.sin(la);
  const cl = Math.cos(la);
  const so = Math.sin(lo);
  const co = Math.cos(lo);
  return Float64Array.of(-so, co, 0, -sl * co, -sl * so, cl, cl * co, cl * so, sl);
}

export interface SkyFix {
  /** satellites above the mask */
  nVis: number;
  /** per satellite: visible, azimuth (rad, from north through east) and elevation (rad) */
  visible: Uint8Array;
  az: Float64Array;
  el: Float64Array;
  /** NaN with fewer than four satellites in view */
  pdop: number;
  hdop: number;
  vdop: number;
  tdop: number;
  gdop: number;
}

export function newSkyFix(n: number): SkyFix {
  return { nVis: 0, visible: new Uint8Array(n), az: new Float64Array(n), el: new Float64Array(n), pdop: NaN, hdop: NaN, vdop: NaN, tdop: NaN, gdop: NaN };
}

/** Inverse of a symmetric 4×4 matrix (row-major) by Gauss–Jordan; false if singular. */
function inv4(a: Float64Array, out: Float64Array): boolean {
  const m = new Float64Array(32);
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) m[i * 8 + j] = a[i * 4 + j]!;
    m[i * 8 + 4 + i] = 1;
  }
  for (let c = 0; c < 4; c++) {
    let p = c;
    for (let r = c + 1; r < 4; r++) if (Math.abs(m[r * 8 + c]!) > Math.abs(m[p * 8 + c]!)) p = r;
    if (Math.abs(m[p * 8 + c]!) < 1e-14) return false;
    if (p !== c) for (let j = 0; j < 8; j++) [m[c * 8 + j], m[p * 8 + j]] = [m[p * 8 + j]!, m[c * 8 + j]!];
    const d = m[c * 8 + c]!;
    for (let j = 0; j < 8; j++) m[c * 8 + j]! /= d;
    for (let r = 0; r < 4; r++) {
      if (r === c) continue;
      const f = m[r * 8 + c]!;
      if (f !== 0) for (let j = 0; j < 8; j++) m[r * 8 + j]! -= f * m[c * 8 + j]!;
    }
  }
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) out[i * 4 + j] = m[i * 8 + 4 + j]!;
  return true;
}

const HTH = new Float64Array(16);
const Q = new Float64Array(16);

/**
 * Sky geometry and DOP for a user at (latDeg, lonDeg) on the spherical Moon, with the
 * satellites' ME positions (km) given as xyz triplets in `sats` (n of them).
 */
export function skyFix(latDeg: number, lonDeg: number, sats: ArrayLike<number>, n: number, maskDeg: number, out: SkyFix, radius = R_MOON_MEAN_KM): SkyFix {
  const u = latLonToUnit(latDeg, lonDeg);
  const enu = enuBasis(latDeg, lonDeg);
  const px = u[0]! * radius;
  const py = u[1]! * radius;
  const pz = u[2]! * radius;
  const sinMask = Math.sin((maskDeg * Math.PI) / 180);
  HTH.fill(0);
  let nVis = 0;
  for (let k = 0; k < n; k++) {
    const dx = sats[3 * k]! - px;
    const dy = sats[3 * k + 1]! - py;
    const dz = sats[3 * k + 2]! - pz;
    const rho = Math.hypot(dx, dy, dz);
    const lx = dx / rho;
    const ly = dy / rho;
    const lz = dz / rho;
    const sinEl = lx * u[0]! + ly * u[1]! + lz * u[2]!;
    const e = lx * enu[0]! + ly * enu[1]! + lz * enu[2]!;
    const nn = lx * enu[3]! + ly * enu[4]! + lz * enu[5]!;
    out.el[k] = Math.asin(Math.max(-1, Math.min(1, sinEl)));
    out.az[k] = Math.atan2(e, nn);
    const vis = sinEl >= sinMask;
    out.visible[k] = vis ? 1 : 0;
    if (!vis) continue;
    nVis++;
    const h = [-lx, -ly, -lz, 1];
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) HTH[i * 4 + j]! += h[i]! * h[j]!;
  }
  out.nVis = nVis;
  if (nVis < 4 || !inv4(HTH, Q)) {
    out.pdop = out.hdop = out.vdop = out.tdop = out.gdop = NaN;
    return out;
  }
  // position block in east, north, up: q_enu = E Q E^T
  const qe = (a: number, b: number) => {
    let s = 0;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) s += enu[a * 3 + i]! * Q[i * 4 + j]! * enu[b * 3 + j]!;
    return s;
  };
  out.pdop = Math.sqrt(Q[0]! + Q[5]! + Q[10]!);
  out.hdop = Math.sqrt(qe(0, 0) + qe(1, 1));
  out.vdop = Math.sqrt(qe(2, 2));
  out.tdop = Math.sqrt(Q[15]!);
  out.gdop = Math.hypot(out.pdop, out.tdop);
  return out;
}

/**
 * Uniform Catmull–Rom interpolation of one satellite's sampled positions (`track`, one
 * [x, y, z] per sample, `step` apart). Writes the point at time t, clamped to the
 * window, into out at offset o.
 */
export function catmullRom(track: readonly (readonly number[])[], step: number, t: number, out: Float64Array, o = 0): void {
  const n = track.length;
  const u = Math.max(0, Math.min(n - 1, t / step));
  const i = Math.min(n - 2, Math.floor(u));
  const f = u - i;
  const p0 = track[Math.max(0, i - 1)]!;
  const p1 = track[i]!;
  const p2 = track[i + 1]!;
  const p3 = track[Math.min(n - 1, i + 2)]!;
  const f2 = f * f;
  const f3 = f2 * f;
  for (let c = 0; c < 3; c++) {
    const a = p0[c]!;
    const b = p1[c]!;
    const d = p2[c]!;
    const e = p3[c]!;
    out[o + c] = 0.5 * (2 * b + (-a + d) * f + (2 * a - 5 * b + 4 * d - e) * f2 + (-a + 3 * b - 3 * d + e) * f3);
  }
}

/** Linear interpolation of row-major 3×3 matrices sampled `step` apart. */
export function matrixAt(mats: readonly (readonly number[])[], step: number, t: number, out: Float64Array): Float64Array {
  const n = mats.length;
  const u = Math.max(0, Math.min(n - 1, t / step));
  const i = Math.min(n - 2, Math.floor(u));
  const f = u - i;
  const a = mats[i]!;
  const b = mats[i + 1]!;
  for (let c = 0; c < 9; c++) out[c] = a[c]! + f * (b[c]! - a[c]!);
  return out;
}

/** ME → rotating-frame matrix M applied to v (out = M v), or its transpose (out = Mᵀ v). */
export function applyMat3(m: ArrayLike<number>, v: ArrayLike<number>, out: Float64Array, o = 0, transpose = false, vo = 0): void {
  const x = v[vo]!;
  const y = v[vo + 1]!;
  const z = v[vo + 2]!;
  if (transpose) {
    out[o] = m[0]! * x + m[3]! * y + m[6]! * z;
    out[o + 1] = m[1]! * x + m[4]! * y + m[7]! * z;
    out[o + 2] = m[2]! * x + m[5]! * y + m[8]! * z;
  } else {
    out[o] = m[0]! * x + m[1]! * y + m[2]! * z;
    out[o + 1] = m[3]! * x + m[4]! * y + m[5]! * z;
    out[o + 2] = m[6]! * x + m[7]! * y + m[8]! * z;
  }
}
