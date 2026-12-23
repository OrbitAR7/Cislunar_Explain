// The numbers and claims in the steps on staying near the Moon and on knowing where you are.
import { describe, expect, it } from 'vitest';
import constellation from '../src/data/constellation.json';
import navigation from '../src/data/navigation.json';
import refOrbit from '../src/data/reference_orbit.json';
import sk from '../src/data/stationkeeping.json';
import { fromDays, jacobi, L_STAR_KM, toDays } from '../src/physics/cr3bp';
import { applyMat3, newSkyFix, skyFix } from '../src/physics/gnss';
import { CovarianceSeries } from '../src/physics/navigation';
import { OrbitTable } from '../src/physics/orbitTable';
import { bestAntenna, BRAKES, CloudFilm, cloudShape, driftFrom, driftSpeed, growth, HALF_TRIP_H, launch, LIGHT_KMS, side, TRIP_DAYS, TRIPS_A_YEAR, YEAR_MPS, yearWithout } from '../src/physics/staying';
import { doublingDays, LP } from '../src/physics/tour';

describe('a cloud of possible spacecraft', () => {
  const film = new CloudFilm(500);
  film.upTo(Infinity);
  const shape = (hour: number) => {
    const p = new Float32Array(1500);
    film.at(hour, p);
    return cloudShape(p, 500);
  };
  it('starts round, with nine of ten dots within 2.5 standard deviations', () => {
    const { within, length } = shape(0);
    expect(within).toBeGreaterThan(225);
    expect(within).toBeLessThan(275);
    expect(length).toBeLessThan(1.6 * within);
  });
  it('is thousands of km long over the north pole and never returns to its first size', () => {
    const over = shape(HALF_TRIP_H).length;
    expect(over).toBeGreaterThan(5000);
    expect(over).toBeLessThan(6500);
    for (const h of [8, 24, 48, 78]) {
      const after = shape(HALF_TRIP_H + h).length;
      expect(after).toBeLessThan(over / 2);
      expect(after).toBeGreaterThan(5 * shape(0).length);
    }
  });
  it('gets longer all the way in and shorter on the way out', () => {
    const at = [-8, -4, -2, -1, 0, 1, 2, 4, 8].map((h) => shape(HALF_TRIP_H + h).length);
    for (let i = 0; i < 4; i++) expect(at[i + 1]!).toBeGreaterThan(at[i]!);
    for (let i = 4; i < 8; i++) expect(at[i + 1]!).toBeLessThan(at[i]!);
  });
});

describe('an error left alone', () => {
  it('grows about 2.2 times per trip, as HaloKeeping’s stability index says', () => {
    const { rate } = growth();
    expect(rate).toBeCloseTo(2.19, 2);
    expect((rate + 1 / rate) / 2).toBeCloseTo(refOrbit.stability_index, 2);
  });
  it('grows more slowly on the loop than at the top of the hill, but grows', () => {
    const doubling = (TRIP_DAYS * Math.log(2)) / Math.log(growth().rate);
    expect(doubling).toBeCloseTo(5.8, 1);
    expect(doubling).toBeGreaterThan(4 * doublingDays(1));
  });
  it('goes 10, 22, 48, 105 km and is gone after about 10 trips', () => {
    const d = driftFrom(10);
    expect(d.off.slice(0, 4).map(Math.round)).toEqual([10, 22, 48, 105]);
    expect(Math.floor(d.gone / 600)).toBe(10);
    expect(driftSpeed(10)).toBeCloseTo(1.2, 1);
  });
  it('lasts about three trips longer from a start ten times closer', () => {
    const [far, mid, near] = [100, 10, 1].map((km) => driftFrom(km).gone / 600) as [number, number, number];
    expect(mid - far).toBeGreaterThan(2.4);
    expect(near - mid).toBeGreaterThan(2.4);
    expect(near - far).toBeLessThan(7);
  });
});

describe('a year of pushes', () => {
  it('is slower than a walk, and one push takes about two hours over a football pitch', () => {
    expect(YEAR_MPS).toBeCloseTo(0.84, 2);
    expect(TRIPS_A_YEAR).toBeCloseTo(55.7, 1);
    const push = YEAR_MPS / TRIPS_A_YEAR;
    expect(100 * push).toBeCloseTo(1.5, 1);
    expect(105 / push / 3600).toBeCloseTo(1.9, 1);
  });
  it('pays mostly for the braking of the wheels', () => {
    expect(yearWithout(null)).toBe(YEAR_MPS);
    expect(yearWithout('wheels')).toBeCloseTo(0.35, 2);
    expect(yearWithout('knowing')).toBeCloseTo(0.76, 2);
    // three brakings near the Moon and one just before the far end, in every simulated year
    expect(BRAKES).toHaveLength(4);
    expect(BRAKES.filter((p) => Math.abs(p - 0.5) < 0.03)).toHaveLength(3);
    for (const t of sk.runs[0]!.trials) expect(t.burn_times).toHaveLength(50);
  });
});

describe('listening from Earth', () => {
  const { stations } = navigation.earth;
  const theta = navigation.trials[0]!.theta0;
  const loop = new OrbitTable(refOrbit.x0, refOrbit.period, 2400);
  it('almost always has an antenna in view', () => {
    const s = new Float64Array(6);
    let seen = 0;
    const n = 4000;
    for (let i = 0; i < n; i++) {
      const t = fromDays((40 * i) / n);
      loop.stateAt(t % refOrbit.period, s);
      if (bestAntenna(stations, theta, t, s) >= 0) seen++;
    }
    expect(seen / n).toBeGreaterThan(0.98);
    expect(seen / n).toBeLessThan(1);
  });
  it('waits about 2.6 seconds for a signal to go there and back', () => {
    expect((2 * L_STAR_KM) / LIGHT_KMS).toBeCloseTo(2.6, 1);
  });
  it('measures the distance to within about 10 m', () => {
    // noise and bias of a pass, as the exported runs were made
    const [, noise, bias] = /range \((\d+(?:\.\d+)?) m\).*?(\d+(?:\.\d+)?) m range bias/.exec(navigation.setup)!;
    expect(Math.hypot(Number(noise), Number(bias))).toBeLessThan(10);
    expect(Math.hypot(Number(noise), Number(bias))).toBeGreaterThan(5);
  });
});

describe('the best guess', () => {
  const trial = (schedule: string, cutoff: number, phase: number) => navigation.trials.find((t) => t.schedule === schedule && t.cutoff_hours === cutoff && t.phase === phase)!;
  it('is worst at the pass and best while somebody has just listened', () => {
    const t = trial('three', 24, 0);
    const s = new CovarianceSeries(t.t, t.pos_cov, t.vel_sigma);
    const T = navigation.reference_period;
    const at = Array.from({ length: 1000 }, (_, i) => s.positionSigmaAt(t.crossings[2]! + (i / 1000) * T));
    const [worst, best] = [Math.max(...at), Math.min(...at)];
    expect(Math.abs(at.indexOf(worst) / 1000 - 0.5)).toBeLessThan(0.01);
    expect(worst).toBeGreaterThan(1);
    expect(worst).toBeLessThan(1.2);
    const after = t.passes.some((p) => Math.abs(p.stop - (t.crossings[2]! + (at.indexOf(best) / 1000) * T)) < fromDays(0.3));
    expect(after).toBe(true);
    const all = trial('continuous', 24, 0);
    const c = new CovarianceSeries(all.t, all.pos_cov, all.vel_sigma);
    for (let i = 0; i < 1000; i++) expect(c.positionSigmaAt(all.crossings[2]! + (i / 1000) * T)).toBeLessThan(0.1);
  });
  it('is more than three times worse in speed with day-old news', () => {
    const [old, fresh] = [24, 4].map((c) => trial('continuous', c, 0.65).knowledge_at_burns[2]!) as [{ pos_km: number; vel_mmps: number }, { pos_km: number; vel_mmps: number }];
    expect(old.vel_mmps / fresh.vel_mmps).toBeGreaterThan(3);
    expect(old.vel_mmps / fresh.vel_mmps).toBeLessThan(4);
    expect(old.pos_km / fresh.pos_km).toBeGreaterThan(10);
  });
  it('misses three brakings when the news stops a day before, and one when it stops four hours before', () => {
    const missed = (c: number) => {
      const t = trial('continuous', c, 0.65);
      const b = t.burns[2]!;
      return t.desaturations.filter((d) => d < b && toDays(b - d) * 24 < c).length;
    };
    expect(missed(24)).toBe(3);
    expect(missed(4)).toBe(1);
  });
});

describe('twelve satellites around the Moon', () => {
  const design = constellation.designs.find((d) => d.key === 's_elfo')!;
  const counts = (lat: number) => {
    const fix = newSkyFix(design.n_sat);
    const sats = new Float64Array(3 * design.n_sat);
    return constellation.me_to_rot.map((m, j) => {
      design.positions.forEach((track, k) => applyMat3(m, track[j]!, sats, 3 * k, true));
      return skyFix(lat, 0, sats, design.n_sat, constellation.mask_deg, fix).nVis;
    });
  };
  it('are enough all over the south and too few in the far north', () => {
    for (const lat of [-90, -60, -30, 0]) expect(Math.min(...counts(lat))).toBeGreaterThanOrEqual(4);
    for (const lat of [45, 60, 90]) expect(Math.max(...counts(lat))).toBeLessThan(4);
  });
});

describe('walls of energy', () => {
  const [l1, l2] = [LP[0]!.pos[0], LP[1]!.pos[0]];
  const sides = (C: number) => {
    const out = new Set<number>();
    for (const f of launch(C, 24, 25, 0.05)) for (let i = 0; i < f.n; i++) out.add(side(f.points[3 * i]!, f.points[3 * i + 1]!, l1, l2));
    return out;
  };
  it('lock everything in with little energy', () => {
    expect([...sides(3.21)]).toEqual([0]);
  });
  it('open first at L1 and then at L2', () => {
    const between = sides((LP[0]!.C + LP[1]!.C) / 2);
    expect(between.has(-1)).toBe(true);
    expect(between.has(1)).toBe(false);
    expect(sides(3.1).has(1)).toBe(true);
  });
  it('leave both doors open for the loop of the tour', () => {
    expect(jacobi(refOrbit.x0)).toBeLessThan(LP[1]!.C);
    expect(jacobi(refOrbit.x0)).toBeGreaterThan(LP[2]!.C);
  });
  it('has a trip of six and a half days', () => {
    expect(TRIP_DAYS).toBeCloseTo(6.56, 2);
  });
});
