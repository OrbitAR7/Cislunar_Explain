// Playback of the precomputed HaloKeeping.jl trials and the placement tables
// (export/julia/export_stationkeeping.jl).
import { describe, expect, it } from 'vitest';
import { TrialPlayback, type Trial } from '../src/physics/stationkeeping';
import sk from '../src/data/stationkeeping.json';

const T = sk.reference_period;

describe('trial playback', () => {
  for (const run of sk.runs) {
    it(`at φ = ${run.phase} the counter ends on each trial's annual ΔV`, () => {
      expect(run.trials.length).toBe(8);
      for (const tr of run.trials as Trial[]) {
        const p = new TrialPlayback(tr, T);
        expect(Math.abs(p.dvUpTo(tr.t_end) - tr.total_dv_mps) / tr.total_dv_mps).toBeLessThan(1e-12);
        expect(Math.abs(p.annualised(tr.t_end) - tr.annual_dv_mps) / tr.annual_dv_mps).toBeLessThan(1e-12);
        expect(p.burnsUpTo(tr.t_end)).toBe(50);
        // one desaturation per scheduled phase per revolution flown
        expect(tr.desaturation_times.length).toBe(4 * 50);
      }
    });
    it(`at φ = ${run.phase} burns fall at the phase after each of the spacecraft's own apolune crossings`, () => {
      for (const tr of run.trials as Trial[]) {
        tr.burn_times.forEach((tb, i) => expect(Math.abs(tb - tr.crossings[i]! - run.phase * T)).toBeLessThan(1e-12));
        // the spacecraft's revolutions stay within a few hours of the reference period
        for (let i = 1; i < tr.crossings.length; i++) expect(Math.abs(tr.crossings[i]! - tr.crossings[i - 1]! - T) / T).toBeLessThan(0.05);
        // the display maps each revolution onto the reference period, so at the burn the
        // drawn phase is within the revolution's length mismatch (minutes) of φT
        const p = new TrialPlayback(tr, T);
        for (let i = 0; i < 49; i++) expect(Math.abs(p.referencePhaseTime(tr.burn_times[i]!) - run.phase * T) / T).toBeLessThan(1e-3);
      }
    });
  }
});

describe('placement tables', () => {
  it('match the HaloKeeping README findings', () => {
    const gw = sk.placement.linear.gateway;
    const at = (φ: number) => gw.find((r) => r.phase === φ)!;
    expect(at(0).every1).toBe(0.832);
    const min = gw.reduce((a, r) => (r.every1! < a.every1! ? r : a));
    expect(min.phase).toBe(0.65);
    expect(Math.round((at(0).every1! / min.every1!) * 1000) / 1000).toBe(1.098);
    const mc158 = sk.placement.monte_carlo.find((r) => r.set === 'Gateway baseline' && r.phase === 0.65 && r.cadence === 1)!;
    expect(mc158.ratio_to_apolune!.value).toBe(0.91);
    const f158 = sk.placement.filter.find((r) => r.phase === 0.65)!;
    expect(f158.ekf_to_apolune.value).toBe(1.663);
    const desat = sk.attribution.rows.find((r) => r.source === 'desaturations')!;
    expect(desat.mc_mean.value).toBe(0.7491);
  });
  it('perilune Monte Carlo runs are marked as failed, not given a value', () => {
    const peri = sk.placement.monte_carlo.filter((r) => r.phase === 0.5);
    expect(peri.length).toBeGreaterThan(0);
    for (const r of peri) {
      expect(r.failed).toBe(1000);
      expect(r.mean).toBeNull();
    }
  });
});

describe('sampled trajectories', () => {
  it('cover each trial every 6 hours, on the reference orbit within tens of kilometres', async () => {
    const tracks = (await import('../src/data/stationkeeping_tracks.json')).default;
    expect(tracks.runs.length).toBe(sk.runs.length);
    tracks.runs.forEach((run, r) => {
      run.trials.forEach((tr, k) => {
        const trial = sk.runs[r]!.trials[k]! as Trial;
        // the samples run from the start to the end of the trial
        expect(tr.k0).toBe(0);
        expect((tr.n - 1) * tracks.step).toBeGreaterThanOrEqual(trial.t_end - tracks.step);
        expect(tr.tau.length).toBe(tr.n);
        expect(tr.dev.length).toBe(3 * tr.n);
        // deviations from the nearest point of the orbit stay bounded under control
        let max = 0;
        for (let i = 0; i < tr.n; i++) max = Math.max(max, Math.hypot(tr.dev[3 * i]!, tr.dev[3 * i + 1]!, tr.dev[3 * i + 2]!) * tracks.dev_unit_km);
        expect(max).toBeGreaterThan(1);
        expect(max).toBeLessThan(500);
        // the nearest reference epoch follows the playback's phase (mod the period)
        const p = new TrialPlayback(trial, T);
        for (let i = 10; i < tr.n - 10; i += 97) {
          const t = i * tracks.step;
          const a = tr.tau[i]! * tracks.tau_unit;
          const b = ((p.referencePhaseTime(t) % T) + T) % T;
          const d = Math.min(Math.abs(a - b), T - Math.abs(a - b));
          expect(d / T).toBeLessThan(0.02);
        }
      });
    });
  });
});
