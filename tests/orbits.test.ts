// The browser's CR3BP integration against reference values exported from the Julia
// packages (export/julia/export_orbits.jl). Julia integrates with Vern9 at 1e-13; the
// browser with DOP853 at 1e-12 (the app's default) or tighter where stated.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { integrate, integrateDense } from '../src/physics/dop853';
import {
  jacobi,
  lagrangePoints,
  L_STAR_KM,
  MU,
  propagate,
  propagateDense,
  propagateStm,
  T_STAR_S,
  eom,
  toInertial,
  fromInertial,
  moonDistance,
} from '../src/physics/cr3bp';
import system from '../src/data/system.json';
import family from '../src/data/halo_family.json';
import refOrbit from '../src/data/reference_orbit.json';

interface Member {
  x0: number[];
  period: number;
  C: number;
  times: number[];
  states: number[][];
}
const golden = JSON.parse(readFileSync(new URL('./fixtures/orbits_golden.json', import.meta.url), 'utf8')) as {
  mu: number;
  lagrange: number[][];
  lagrange_C: number[];
  reference: { x0: number[]; period: number; times: number[]; states: number[][]; jacobi: number; apolune_states_10: number[][] };
  stm_half: number[][];
  stm_full: number[][];
  members: Member[];
};

const maxAbsDiff = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let m = 0;
  for (let i = 0; i < b.length; i++) m = Math.max(m, Math.abs(a[i]! - b[i]!));
  return m;
};
const TIGHT = { rtol: 1e-13, atol: 1e-13 };

describe('constants', () => {
  it('match the exported system exactly', () => {
    expect(MU).toBe(system.mu);
    expect(golden.mu).toBe(MU);
    expect(L_STAR_KM).toBe(system.l_star_km);
    expect(Math.abs(T_STAR_S - system.t_star_s) / system.t_star_s).toBeLessThan(1e-15);
  });
});

describe('Lagrange points', () => {
  const L = lagrangePoints();
  it('have zero acceleration', () => {
    const dy = new Float64Array(6);
    for (const p of L) {
      eom([...p.pos, 0, 0, 0], dy);
      expect(Math.hypot(dy[3]!, dy[4]!, dy[5]!)).toBeLessThan(1e-13);
    }
  });
  it('match OrbitalMechanics.jl', () => {
    L.forEach((p, i) => {
      expect(maxAbsDiff(p.pos, golden.lagrange[i]!)).toBeLessThan(1e-12);
      expect(Math.abs(p.C - golden.lagrange_C[i]!)).toBeLessThan(1e-12);
    });
  });
});

describe('DOP853', () => {
  it('integrates a Kepler orbit with e = 0.7 over one period to 1e-10', () => {
    // two-body problem, GM = 1, a = 1: periapsis at (0.3, 0) with speed sqrt(1.7/0.3)
    const f = (_t: number, y: Float64Array, dy: Float64Array) => {
      const r3 = Math.hypot(y[0]!, y[1]!) ** 3;
      dy[0] = y[2]!;
      dy[1] = y[3]!;
      dy[2] = -y[0]! / r3;
      dy[3] = -y[1]! / r3;
    };
    const y0 = [0.3, 0, 0, Math.sqrt(1.7 / 0.3)];
    const y = integrate(f, y0, 0, 2 * Math.PI, { rtol: 1e-13, atol: 1e-13 });
    expect(maxAbsDiff(y, y0)).toBeLessThan(1e-10);
  });
  it('dense output agrees with stepping to each time', () => {
    const f = (_t: number, y: Float64Array, dy: Float64Array) => eom(y, dy);
    const ts = [0.1, 0.37, 0.5, 0.93, 1.2];
    const dense = integrateDense(f, golden.reference.x0, 0, ts, TIGHT);
    ts.forEach((t, i) => {
      const direct = integrate(f, golden.reference.x0, 0, t, TIGHT);
      expect(maxAbsDiff(dense[i]!, direct)).toBeLessThan(1e-10);
    });
  });
});

describe('9:2 NRHO reference orbit (HaloKeeping.jl)', () => {
  const r = golden.reference;
  it('matches the Julia trajectory at 201 epochs over one period to 1e-9', () => {
    const states = propagateDense(r.x0, r.times, TIGHT);
    let worst = 0;
    states.forEach((s, i) => (worst = Math.max(worst, maxAbsDiff(s, r.states[i]!))));
    expect(worst).toBeLessThan(1e-9);
  });
  it('closes after one period to 1e-10 at the default tolerance', () => {
    const s = propagate(r.x0, r.period);
    expect(maxAbsDiff(s, r.x0)).toBeLessThan(1e-10);
  });
  it('conserves the Jacobi constant: 1e-12 per period at rtol 1e-13, 5e-12 at the default 1e-12, 1e-10 over ten periods', () => {
    const C0 = jacobi(r.x0);
    expect(Math.abs(C0 - r.jacobi)).toBeLessThan(1e-14);
    expect(Math.abs(jacobi(propagate(r.x0, r.period, TIGHT)) - C0)).toBeLessThan(1e-12);
    const one = propagate(r.x0, r.period);
    expect(Math.abs(jacobi(one) - C0)).toBeLessThan(5e-12);
    const ten = propagate(r.x0, 10 * r.period);
    expect(Math.abs(jacobi(ten) - C0)).toBeLessThan(1e-10);
  });
  it('matches the exported data file', () => {
    expect(refOrbit.x0).toEqual(r.x0);
    expect(refOrbit.period).toBe(r.period);
  });
  it('state transition matrices match Julia (apolune to perilune, and the monodromy matrix)', () => {
    for (const [t, ref] of [
      [r.period / 2, golden.stm_half],
      [r.period, golden.stm_full],
    ] as const) {
      const { phi } = propagateStm(r.x0, t, TIGHT);
      let scale = 0;
      for (const row of ref) for (const v of row) scale = Math.max(scale, Math.abs(v));
      for (let i = 0; i < 6; i++)
        for (let j = 0; j < 6; j++) {
          const v = ref[i]![j]!;
          if (Math.abs(v) > 1e-3 * scale) expect(Math.abs(phi[i * 6 + j]! - v) / Math.abs(v)).toBeLessThan(1e-7);
          else expect(Math.abs(phi[i * 6 + j]! - v)).toBeLessThan(1e-7 * scale);
        }
    }
  });
});

describe('halo family (OrbitalMechanics.jl)', () => {
  it('each golden member matches Julia along its orbit and closes', () => {
    for (const m of golden.members) {
      const states = propagateDense(m.x0, m.times, TIGHT);
      states.forEach((s, i) => expect(maxAbsDiff(s, m.states[i]!)).toBeLessThan(1e-9));
      expect(maxAbsDiff(propagate(m.x0, m.period), m.x0)).toBeLessThan(1e-9);
      expect(Math.abs(jacobi(m.x0) - m.C)).toBeLessThan(1e-11);
    }
  });
  it('every exported member closes after one period, and its live perilune and apolune match the table', () => {
    for (const m of family.members) {
      const x0 = [m.x0, 0, m.z0, 0, m.vy0, 0];
      const ts = Array.from({ length: 2001 }, (_, i) => (i / 2000) * m.period);
      const states = propagateDense(x0, ts);
      expect(maxAbsDiff(states[2000]!, x0)).toBeLessThan(1e-9);
      expect(Math.abs(jacobi(x0) - m.C)).toBeLessThan(1e-11);
      // extremes of the Moon distance are at the two xz-plane crossings (t = 0 and T/2)
      const half = propagate(x0, m.period / 2);
      const rp = Math.min(moonDistance(x0), moonDistance(half)) * L_STAR_KM;
      const ra = Math.max(moonDistance(x0), moonDistance(half)) * L_STAR_KM;
      expect(Math.abs(rp - m.perilune_km) / m.perilune_km).toBeLessThan(1e-6);
      expect(Math.abs(ra - m.apolune_km) / m.apolune_km).toBeLessThan(1e-6);
    }
  });
});

describe('frames', () => {
  it('rotating ↔ inertial round trip', () => {
    const p = [1.02, -0.03, -0.18];
    const q = [0, 0, 0];
    const back = [0, 0, 0];
    for (const frame of ['moon-inertial', 'earth-inertial'] as const) {
      toInertial(p, 2.7, frame, q);
      fromInertial(q, 2.7, frame, back);
      expect(maxAbsDiff(back, p)).toBeLessThan(1e-15);
    }
  });
});
