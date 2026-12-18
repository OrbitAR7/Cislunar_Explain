/**
 * The Earth-Moon circular restricted three-body problem in the rotating frame,
 * nondimensional: the Earth (mass 1 - μ) at (-μ, 0, 0), the Moon (mass μ) at (1 - μ, 0, 0),
 * unit distance between them, unit angular rate. The same model and constants as
 * OrbitalMechanics.jl (src/cr3bp.jl), which HaloKeeping.jl and LiouvilleMixtures.jl use.
 */
import { Dop853, integrate, integrateDense, type Dop853Options, type Rhs } from './dop853';

/** Earth GM [km³/s²], Moon GM [km³/s²], mean Earth-Moon distance [km] (OrbitalMechanics.jl). */
export const GM_EARTH = 398600.4418;
export const GM_MOON = 4902.800066;
export const L_STAR_KM = 384400.0;
export const MU = GM_MOON / (GM_EARTH + GM_MOON);
/** Seconds in one nondimensional time unit. */
export const T_STAR_S = Math.sqrt(L_STAR_KM ** 3 / (GM_EARTH + GM_MOON));
export const V_STAR_KMS = L_STAR_KM / T_STAR_S;
export const R_MOON_KM = 1737.4;
export const R_EARTH_KM = 6378.137;
export const SYNODIC_MONTH_DAYS = 29.530588853;

export const toDays = (t: number): number => (t * T_STAR_S) / 86400;
export const fromDays = (d: number): number => (d * 86400) / T_STAR_S;
export const toKm = (d: number): number => d * L_STAR_KM;

/** Rotating-frame equations of motion, ẏ = f(y). */
export function eom(y: ArrayLike<number>, dy: Float64Array | number[], mu = MU): void {
  const x = y[0]!;
  const yy = y[1]!;
  const z = y[2]!;
  const vx = y[3]!;
  const vy = y[4]!;
  const dx1 = x + mu;
  const dx2 = x - 1 + mu;
  const r1sq = dx1 * dx1 + yy * yy + z * z;
  const r2sq = dx2 * dx2 + yy * yy + z * z;
  const r13 = r1sq * Math.sqrt(r1sq);
  const r23 = r2sq * Math.sqrt(r2sq);
  const a1 = (1 - mu) / r13;
  const a2 = mu / r23;
  dy[0] = vx;
  dy[1] = vy;
  dy[2] = y[5]!;
  dy[3] = 2 * vy + x - a1 * dx1 - a2 * dx2;
  dy[4] = -2 * vx + yy - a1 * yy - a2 * yy;
  dy[5] = -a1 * z - a2 * z;
}

export const rhs: Rhs = (_t, y, dy) => eom(y, dy);

/** Pseudo-potential U = ½(x² + y²) + (1 - μ)/r₁ + μ/r₂. */
export function pseudoPotential(x: number, y: number, z: number, mu = MU): number {
  const r1 = Math.hypot(x + mu, y, z);
  const r2 = Math.hypot(x - 1 + mu, y, z);
  return 0.5 * (x * x + y * y) + (1 - mu) / r1 + mu / r2;
}

/** Jacobi constant C = 2U - v². */
export function jacobi(s: ArrayLike<number>, mu = MU): number {
  return 2 * pseudoPotential(s[0]!, s[1]!, s[2]!, mu) - (s[3]! ** 2 + s[4]! ** 2 + s[5]! ** 2);
}

/** Second derivatives of U (the 3×3 block of the Jacobian), row-major [Uxx, Uxy, Uxz, Uyy, Uyz, Uzz]. */
export function potentialHessian(x: number, y: number, z: number, mu = MU): [number, number, number, number, number, number] {
  const dx1 = x + mu;
  const dx2 = x - 1 + mu;
  const r1sq = dx1 * dx1 + y * y + z * z;
  const r2sq = dx2 * dx2 + y * y + z * z;
  const r1 = Math.sqrt(r1sq);
  const r2 = Math.sqrt(r2sq);
  const r13 = r1sq * r1;
  const r23 = r2sq * r2;
  const r15 = r13 * r1sq;
  const r25 = r23 * r2sq;
  const m1 = 1 - mu;
  const a = m1 / r13 + mu / r23;
  const Uxx = 1 - a + 3 * m1 * dx1 * dx1 / r15 + 3 * mu * dx2 * dx2 / r25;
  const Uyy = 1 - a + 3 * m1 * y * y / r15 + 3 * mu * y * y / r25;
  const Uzz = -a + 3 * m1 * z * z / r15 + 3 * mu * z * z / r25;
  const Uxy = 3 * m1 * dx1 * y / r15 + 3 * mu * dx2 * y / r25;
  const Uxz = 3 * m1 * dx1 * z / r15 + 3 * mu * dx2 * z / r25;
  const Uyz = 3 * m1 * y * z / r15 + 3 * mu * y * z / r25;
  return [Uxx, Uxy, Uxz, Uyy, Uyz, Uzz];
}

/**
 * State and state transition matrix together: 42 components, the state then Φ in
 * row-major order. Φ̇ = A Φ with A = [[0, I], [∇²U, 2Ω]].
 */
export const rhsStm: Rhs = (_t, y, dy) => {
  eom(y, dy);
  const [Uxx, Uxy, Uxz, Uyy, Uyz, Uzz] = potentialHessian(y[0]!, y[1]!, y[2]!);
  // Φ rows 0..5, columns 0..5 at y[6 + 6 r + c]
  for (let c = 0; c < 6; c++) {
    const p0 = y[6 + c]!;
    const p1 = y[12 + c]!;
    const p2 = y[18 + c]!;
    const p3 = y[24 + c]!;
    const p4 = y[30 + c]!;
    const p5 = y[36 + c]!;
    dy[6 + c] = p3;
    dy[12 + c] = p4;
    dy[18 + c] = p5;
    dy[24 + c] = Uxx * p0 + Uxy * p1 + Uxz * p2 + 2 * p4;
    dy[30 + c] = Uxy * p0 + Uyy * p1 + Uyz * p2 - 2 * p3;
    dy[36 + c] = Uxz * p0 + Uyz * p1 + Uzz * p2;
  }
};

export const DEFAULT_TOL: Dop853Options = { rtol: 1e-12, atol: 1e-12 };

export function propagate(s0: ArrayLike<number>, t: number, opts: Dop853Options = DEFAULT_TOL): Float64Array {
  return integrate(rhs, s0, 0, t, opts);
}

export function propagateDense(s0: ArrayLike<number>, ts: readonly number[], opts: Dop853Options = DEFAULT_TOL): Float64Array[] {
  return integrateDense(rhs, s0, 0, ts, opts);
}

/** State and STM after time t. Φ is returned row-major as a length-36 array. */
export function propagateStm(s0: ArrayLike<number>, t: number, opts: Dop853Options = DEFAULT_TOL): { x: Float64Array; phi: Float64Array } {
  const y0 = new Float64Array(42);
  y0.set(Array.from(s0).slice(0, 6));
  for (let i = 0; i < 6; i++) y0[6 + 7 * i] = 1;
  const y = integrate(rhsStm, y0, 0, t, opts);
  return { x: y.slice(0, 6), phi: y.slice(6) };
}

export function newStepper(s0: ArrayLike<number>, opts: Dop853Options = DEFAULT_TOL): Dop853 {
  return new Dop853(rhs, 0, s0, opts);
}

// --- Lagrange points ------------------------------------------------------------------

export interface LagrangePoint {
  name: string;
  pos: [number, number, number];
  C: number;
}

/** The five equilibria, by Newton's method on ∂U/∂x for the collinear points. */
export function lagrangePoints(mu = MU): LagrangePoint[] {
  const dUdx = (x: number) => x - ((1 - mu) * (x + mu)) / Math.abs(x + mu) ** 3 - (mu * (x - 1 + mu)) / Math.abs(x - 1 + mu) ** 3;
  const d2 = (x: number) => 1 + (2 * (1 - mu)) / Math.abs(x + mu) ** 3 + (2 * mu) / Math.abs(x - 1 + mu) ** 3;
  const solve = (x: number) => {
    for (let i = 0; i < 100; i++) {
      const dx = -dUdx(x) / d2(x);
      x += dx;
      if (Math.abs(dx) < 1e-15) break;
    }
    return x;
  };
  const hill = Math.cbrt(mu / 3);
  const pts: [string, [number, number, number]][] = [
    ['L1', [solve(1 - mu - hill), 0, 0]],
    ['L2', [solve(1 - mu + hill), 0, 0]],
    ['L3', [solve(-1 - (5 * mu) / 12), 0, 0]],
    ['L4', [0.5 - mu, Math.sqrt(3) / 2, 0]],
    ['L5', [0.5 - mu, -Math.sqrt(3) / 2, 0]],
  ];
  return pts.map(([name, pos]) => ({ name, pos, C: 2 * pseudoPotential(pos[0], pos[1], pos[2], mu) }));
}

// --- frames ---------------------------------------------------------------------------

export type Frame = 'rotating' | 'moon-inertial' | 'earth-inertial';

/**
 * Position in an inertial frame that coincides with the rotating one at t = 0, centred on
 * the Moon or the Earth. The rotating frame turns at unit rate about +z.
 */
export function toInertial(p: ArrayLike<number>, t: number, frame: Frame, out: number[] | Float64Array, mu = MU): void {
  if (frame === 'rotating') {
    out[0] = p[0]!;
    out[1] = p[1]!;
    out[2] = p[2]!;
    return;
  }
  const cx = frame === 'moon-inertial' ? 1 - mu : -mu;
  const x = p[0]! - cx;
  const y = p[1]!;
  const c = Math.cos(t);
  const s = Math.sin(t);
  out[0] = c * x - s * y;
  out[1] = s * x + c * y;
  out[2] = p[2]!;
}

/** Inverse of toInertial. */
export function fromInertial(q: ArrayLike<number>, t: number, frame: Frame, out: number[] | Float64Array, mu = MU): void {
  if (frame === 'rotating') {
    out[0] = q[0]!;
    out[1] = q[1]!;
    out[2] = q[2]!;
    return;
  }
  const cx = frame === 'moon-inertial' ? 1 - mu : -mu;
  const c = Math.cos(t);
  const s = Math.sin(t);
  out[0] = c * q[0]! + s * q[1]! + cx;
  out[1] = -s * q[0]! + c * q[1]!;
  out[2] = q[2]!;
}

/** Distance from the Moon's centre, nondimensional. */
export const moonDistance = (s: ArrayLike<number>, mu = MU): number => Math.hypot(s[0]! - 1 + mu, s[1]!, s[2]!);
export const earthDistance = (s: ArrayLike<number>, mu = MU): number => Math.hypot(s[0]! + mu, s[1]!, s[2]!);
