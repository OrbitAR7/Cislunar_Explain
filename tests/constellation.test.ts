// Visibility and DOP against lunar-gnss-sim (export/python/export_constellation.py).
import { describe, expect, it } from 'vitest';
import { applyMat3, catmullRom, matrixAt, newSkyFix, skyFix } from '../src/physics/gnss';
import data from '../src/data/constellation.json';
import golden from './fixtures/constellation_golden.json';

const STEP = data.step_s;

/** ME positions of every satellite of a design at sample k, from the exported rotating-frame data. */
function satsMe(design: (typeof data.designs)[number], k: number): Float64Array {
  const out = new Float64Array(3 * design.n_sat);
  const m = data.me_to_rot[k]!;
  design.positions.forEach((track, s) => applyMat3(m, track[k]!, out, 3 * s, true));
  return out;
}

describe('constellation geometry', () => {
  it('rotates back to lunarnav ME positions within the export rounding', () => {
    for (const d of data.designs) {
      const g = golden[d.key as 's_elfo' | 'clfo'].sats_me;
      g[0]!.forEach((_, j) => {
        const me = satsMe(d, j * golden.every);
        g.forEach((track, s) => {
          for (let c = 0; c < 3; c++) expect(Math.abs(me[3 * s + c]! - track[j]![c]!)).toBeLessThan(0.2);
        });
      });
    }
  });

  it('gives lunarnav.gnss.dop_series visibility and DOP at every sample and site', () => {
    for (const d of data.designs) {
      const g = golden[d.key as 's_elfo' | 'clfo'];
      const fix = newSkyFix(d.n_sat);
      let nvMismatch = 0;
      let compared = 0;
      for (let k = 0; k < data.me_to_rot.length; k++) {
        const sats = satsMe(d, k);
        golden.sites.forEach((site, i) => {
          skyFix(site.lat_deg, site.lon_deg, sats, d.n_sat, golden.mask_deg, fix);
          if (fix.nVis !== g.n_vis[i]![k]) {
            nvMismatch++;
            return;
          }
          const p = g.pdop[i]![k]!;
          if (p < 0) {
            expect(fix.pdop).toBeNaN();
            return;
          }
          compared++;
          expect(Math.abs(fix.pdop / p - 1)).toBeLessThan(2e-3);
          expect(Math.abs(fix.hdop / g.hdop[i]![k]! - 1)).toBeLessThan(2e-3);
          expect(Math.abs(fix.vdop / g.vdop[i]![k]! - 1)).toBeLessThan(2e-3);
        });
      }
      // a satellite exactly at the mask can flip with the 0.1 km rounding of the export
      expect(nvMismatch).toBeLessThanOrEqual(2);
      expect(compared).toBeGreaterThan(800);
    }
  });

  it('interpolates between samples smoothly (Catmull–Rom reproduces the samples)', () => {
    const d = data.designs[0]!;
    const out = new Float64Array(3);
    for (const k of [0, 10, 100, 288]) {
      catmullRom(d.positions[0]!, STEP, k * STEP, out);
      for (let c = 0; c < 3; c++) expect(Math.abs(out[c]! - d.positions[0]![k]![c]!)).toBeLessThan(1e-9);
    }
    // midway, the interpolant stays within a few km of the orbit's radius change
    catmullRom(d.positions[0]!, STEP, 10.5 * STEP, out);
    const a = d.positions[0]![10]!;
    const b = d.positions[0]![11]!;
    expect(Math.hypot(out[0]! - (a[0]! + b[0]!) / 2, out[1]! - (a[1]! + b[1]!) / 2, out[2]! - (a[2]! + b[2]!) / 2)).toBeLessThan(200);
    const m = new Float64Array(9);
    matrixAt(data.me_to_rot, STEP, 0, m);
    expect(Array.from(m)).toEqual(data.me_to_rot[0]);
  });

  it('quotes the south-pole coverage of lunar-gnss-sim', () => {
    const perf = data.coverage.performance as unknown as Record<string, Record<string, { median_pdop: number | null }>>;
    const sp = (name: string) => perf[Object.keys(perf).find((k) => k.startsWith(name))!]!['south pole']!;
    expect(sp('S-ELFO').median_pdop).toBeCloseTo(2.2, 1);
    expect(sp('CLFO').median_pdop).toBeCloseTo(3.8, 1);
  });
});
