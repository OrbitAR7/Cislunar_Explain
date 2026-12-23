// The numbers and claims in the guided steps, checked against the three-body model.
import { describe, expect, it } from 'vitest';
import family from '../src/data/halo_family.json';
import refOrbit from '../src/data/reference_orbit.json';
import { GM_EARTH, GM_MOON, SYNODIC_MONTH_DAYS, toDays } from '../src/physics/cr3bp';
import { OrbitTable } from '../src/physics/orbitTable';
import { doublingDays, equalPull, fromL2, inPlace, L2, L2_KM, letGo, loopFacts, LP, nudge, pulls, REST_DAYS, restingGrid, seesEarth } from '../src/physics/tour';

const member = (i: number) => {
  const m = family.members[i]!;
  return loopFacts(new OrbitTable([m.x0, 0, m.z0, 0, m.vy0, 0], m.period, 720), 1500);
};

describe('two bodies pull', () => {
  it('has an Earth 81 times heavier than the Moon', () => {
    expect(Math.round(GM_EARTH / GM_MOON)).toBe(81);
  });
  it('lets the Moon take over inside the slider’s range', () => {
    const km = equalPull();
    expect(km).toBeGreaterThan(42000);
    expect(km).toBeLessThan(44000);
    const { earth, moon } = pulls(km);
    expect(earth / moon).toBeCloseTo(1, 12);
    expect(pulls(70000).earth).toBeGreaterThan(pulls(70000).moon);
    expect(pulls(25000).moon).toBeGreaterThan(pulls(25000).earth);
  });
});

describe('riding along with the Moon', () => {
  it('turns once in 27 days', () => {
    expect(Math.round(toDays(2 * Math.PI))).toBe(27);
  });
});

describe('spacecraft let go from rest', () => {
  const starts = restingGrid();
  it('all leave their places in 20 days, except at the five points', () => {
    const last = Math.round(REST_DAYS / 0.1);
    const flights = letGo(starts);
    expect(flights).toHaveLength(523);
    expect(flights.filter((f) => inPlace(f, last))).toHaveLength(0);
    // the text says the Earth and the Moon both catch some
    const landed = flights.filter((f) => f.n <= last).map((f) => f.points[3 * (f.n - 1)]!);
    expect(landed.some((x) => Math.abs(x) < 0.3)).toBe(true);
    expect(landed.some((x) => Math.abs(x - 0.988) < 0.1)).toBe(true);
    for (const p of letGo(LP.map((q) => [q.pos[0], q.pos[1]]))) expect(inPlace(p, last)).toBe(true);
  });
});

describe('the balance point beyond the Moon', () => {
  it('lies 64,500 km from the Moon and hides behind it', () => {
    expect(Math.round(L2_KM / 100) * 100).toBe(64500);
    expect(seesEarth(L2)).toBe(false);
  });
  it('loses a spacecraft at the rate given in the text', () => {
    expect(doublingDays(1)).toBeCloseTo(1.4, 1);
    // measured on the integrated path, between 1,000 km and 4,000 km from the point
    const path = nudge(1, 100, 14);
    const day = (km: number) => {
      let i = 0;
      while (fromL2(path, i) < km) i++;
      return i * path.every;
    };
    expect((day(4000) - day(1000)) / 2).toBeCloseTo(doublingDays(1), 0);
  });
  it('sends it to the Moon’s side or away, as pushed', () => {
    const x = (side: -1 | 1) => nudge(side, 100, 10).points.at(-3)! - L2[0];
    expect(x(-1)).toBeLessThan(0);
    expect(x(1)).toBeGreaterThan(0);
  });
  it('lets go of it by 60,000 km within the month, on either side', () => {
    for (const side of [-1, 1] as const) {
      const path = nudge(side, 100, 30);
      const far = Math.max(...Array.from({ length: path.n }, (_, i) => fromL2(path, i)));
      expect(far).toBeGreaterThan(60000);
    }
  });
});

describe('the loops', () => {
  it('keep the Earth in view on the loop of step 5', () => {
    expect(member(14).alwaysSeesEarth).toBe(true);
  });
  it('dip lower and take less time towards the Moon', () => {
    const facts = [14, 24, 34, 44, 53].map(member);
    for (let i = 1; i < facts.length; i++) {
      expect(facts[i]!.lowest).toBeLessThan(facts[i - 1]!.lowest);
      expect(facts[i]!.days).toBeLessThan(facts[i - 1]!.days);
    }
    expect(facts.at(-1)!.lowest).toBeGreaterThan(0);
    expect(facts.at(-1)!.lowest).toBeLessThan(50);
  });
  it('match what is said about the one that has been flown', () => {
    const f = loopFacts(new OrbitTable(refOrbit.x0, refOrbit.period, 2400));
    expect(f.days).toBeCloseTo(6.56, 2);
    expect(9 * f.days).toBeCloseTo(2 * SYNODIC_MONTH_DAYS, 2);
    expect(Math.round(f.lowest / 100) * 100).toBe(1500);
    expect(f.fastest / f.slowest).toBeGreaterThan(15);
    expect(f.south).toBeGreaterThan(0.97);
    expect(f.alwaysSeesEarth).toBe(true);
    // the closest point is over the north
    const s = new Float64Array(6);
    new OrbitTable(refOrbit.x0, refOrbit.period).stateAt(refOrbit.period / 2, s);
    expect(s[2]!).toBeGreaterThan(0);
  });
});
