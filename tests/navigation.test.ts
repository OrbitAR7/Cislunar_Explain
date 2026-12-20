// Ground-station geometry against HaloKeeping.jl, and the exported filter runs
// (export/julia/export_navigation.jl).
import { describe, expect, it } from 'vitest';
import { MU } from '../src/physics/cr3bp';
import { CovarianceSeries, elevation, passAt, rangeAndRate, stationState } from '../src/physics/navigation';
import { OrbitTable } from '../src/physics/orbitTable';
import nav from '../src/data/navigation.json';
import golden from './fixtures/navigation_golden.json';
import refOrbit from '../src/data/reference_orbit.json';

const T = nav.reference_period;
const ST = nav.earth.stations;

describe('ground stations', () => {
  it('use the same mass ratio as HaloKeeping', () => {
    expect(Math.abs(golden.mu - MU) / MU).toBeLessThan(1e-12);
  });
  it('match HaloKeeping station_state, elevation and range_and_rate', () => {
    const tab = new OrbitTable(refOrbit.x0, refOrbit.period, 2400);
    const r = new Float64Array(3);
    const v = new Float64Array(3);
    const x = new Float64Array(6);
    for (const s of golden.samples) {
      const st = ST[s.station]!;
      stationState(st.lat_deg, st.lon_deg, golden.theta0, s.t, r, v);
      for (let i = 0; i < 3; i++) {
        expect(Math.abs(r[i]! - s.r[i]!)).toBeLessThan(1e-13);
        expect(Math.abs(v[i]! - s.v[i]!)).toBeLessThan(1e-13);
      }
      // the reference orbit here is integrated in the browser, so allow its interpolation error
      tab.stateAt(s.t, x);
      expect(Math.abs(elevation(r, x) - s.elevation)).toBeLessThan(1e-6);
      const [rho, rate] = rangeAndRate(x, r, v);
      expect(Math.abs(rho - s.range_rate[0]!) / s.range_rate[0]!).toBeLessThan(1e-6);
      expect(Math.abs(rate - s.range_rate[1]!)).toBeLessThan(1e-6);
    }
  });
});

describe('exported filter runs', () => {
  it('cover every schedule, cutoff and burn phase, with five burns each', () => {
    expect(nav.trials.length).toBe(12);
    for (const tr of nav.trials) {
      expect(tr.burns.length).toBe(5);
      expect(tr.desaturations.length).toBeGreaterThanOrEqual(16);
      tr.burns.forEach((tb, i) => expect(Math.abs(tb - tr.crossings[i]! - tr.phase * T)).toBeLessThan(1e-12));
    }
  });

  it('log times in order, with a jump at every desaturation and burn', () => {
    for (const tr of nav.trials) {
      for (let i = 1; i < tr.t.length; i++) expect(tr.t[i]!).toBeGreaterThanOrEqual(tr.t[i - 1]!);
      const s = new CovarianceSeries(tr.t, tr.pos_cov, tr.vel_sigma);
      // a desaturation adds velocity uncertainty: after > before
      for (const td of tr.desaturations) {
        const k = tr.t.findIndex((x, i) => Math.abs(x - td) < 1e-6 && tr.kind[i] === 2);
        expect(k).toBeGreaterThanOrEqual(0);
        // (3.3 mm/s per axis: when σ is already hundreds of mm/s, four digits hide it)
        if (tr.vel_sigma[k]! < 30) expect(tr.vel_sigma[k + 1]!).toBeGreaterThan(tr.vel_sigma[k]!);
        else expect(tr.vel_sigma[k + 1]!).toBeGreaterThanOrEqual(tr.vel_sigma[k]!);
        // the series reports the value after the jump at the jump time
        expect(Math.abs(s.velocityAt(tr.t[k]!) - tr.vel_sigma[k + 1]!)).toBeLessThan(1e-9);
      }
    }
  });

  it("agree at the burns with HaloKeeping's survey of the filter's knowledge", () => {
    // HaloKeeping's survey averages 100 trials (burns 3-12); one trial (burns 3-5) should be close
    const name: Record<string, string> = {
      'continuous|24': 'continuous, 24 h cutoff',
      'continuous|4': 'continuous, 4 h cutoff',
      'gap|24': 'continuous, 24 h cutoff, none within 24 h of perilune',
      'three|24': 'three 8-hour passes, 24 h cutoff',
    };
    let checked = 0;
    for (const tr of nav.trials) {
      const label = name[`${tr.schedule}|${tr.cutoff_hours}`];
      if (!label) continue;
      const row = nav.survey.rows.find((r) => r.tracking === label && Math.abs(r.phase - tr.phase) < 1e-9)!;
      const k = tr.knowledge_at_burns.slice(2);
      const vel = Math.sqrt(k.reduce((a, b) => a + b.vel_mmps ** 2, 0) / k.length);
      const pos = Math.sqrt(k.reduce((a, b) => a + b.pos_km ** 2, 0) / k.length);
      expect(Math.abs(vel / row.vel_sigma_mmps - 1)).toBeLessThan(0.06);
      expect(Math.abs(pos / row.pos_sigma_km - 1)).toBeLessThan(0.35);
      checked++;
    }
    expect(checked).toBe(8);
  });

  it('track only above the 10° mask, from the station the filter used', () => {
    const tab = new OrbitTable(refOrbit.x0, refOrbit.period, 2400);
    const r = new Float64Array(3);
    const v = new Float64Array(3);
    const x = new Float64Array(6);
    for (const tr of nav.trials.filter((t) => t.schedule === 'three')) {
      for (const p of tr.passes) {
        const c = tr.crossings.filter((x) => x <= p.start + 1e-9).pop() ?? 0;
        for (const t of [p.start, p.stop]) {
          const st = ST[p.station]!;
          stationState(st.lat_deg, st.lon_deg, tr.theta0, t, r, v);
          // visibility is planned on the reference orbit, at the phase since the crossing
          tab.stateAt(t - c, x);
          expect((elevation(r, x) * 180) / Math.PI).toBeGreaterThan(10 - 1e-3);
        }
        expect(passAt(tr.passes, (p.start + p.stop) / 2, tr.tracking.interval)).toBe(p);
      }
    }
  });
});
