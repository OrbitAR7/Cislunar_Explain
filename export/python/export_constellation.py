#!/usr/bin/env python3
"""A navigation constellation for the Moon, for chapter 6.

    python3 -m venv export/python/.venv
    export/python/.venv/bin/pip install -r export/python/requirements.txt
    export/python/.venv/bin/python -I export/python/export_constellation.py \
        --gnss-sim ../lunar-gnss-sim --odts ../lunar-odts

Writes src/data/constellation.json:
  - the two example designs of lunar-gnss-sim (package lunarnav, pinned in
    requirements.txt): S-ELFO 55 deg 12/3/1 (24 h) and CLFO 39.2 deg 24/4/1 (12 h),
    propagated by lunarnav (lunar gravity to degree 3, Earth and Sun third bodies)
    for 2 days from 2027-01-01 TT, as scripts/run_demo.py does, sampled every
    10 min and rotated into the Moon-centred Earth-Moon rotating frame (x from the
    Earth to the Moon, z along the Moon's orbital angular momentum, from lunarnav's
    analytic ephemeris), with the Moon's ME orientation in that frame at each sample;
  - coverage statistics over 28 days from lunar-gnss-sim's results/results.json;
  - SISE against age of data per tracking architecture, from lunar-odts's
    results/sise_vs_age/age_bins.csv, and its README findings table.
Writes tests/fixtures/constellation_golden.json: visible satellites and DOP from
lunarnav.gnss.dop_series for five users at every sample, from the unrounded
positions.

The two results folders are read from local clones; the script checks that each
clone is at the commit it quotes.
"""
import argparse
import csv
import json
import subprocess
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

import lunarnav
from lunarnav import constants as C
from lunarnav.constellation import clfo, propagate_constellation, s_elfo
from lunarnav.ephemeris import moon_geocentric
from lunarnav.frames import R_icrf_to_me, latlon_to_unit
from lunarnav.gnss import dop_series
from lunarnav.timeutil import jd_tt_from_utc

APP = Path(__file__).resolve().parents[2]
GNSS_SIM_COMMIT = "9178022d0fe6d18aea12e5822363d7034395b4fc"
ODTS_COMMIT = "87925e47d7027d56f7926088c35e34f2d6a3ca47"
JD0 = jd_tt_from_utc(datetime(2027, 1, 1, tzinfo=timezone.utc))
DAYS = 2.0
STEP_S = 600.0
SITES = {"south pole": (-89.9, 0.0), "Malapert region": (-86.0, 0.1), "80° S": (-80.0, 0.0),
         "near-side equator": (0.0, 0.0), "north pole": (89.9, 0.0)}


def head(repo):
    return subprocess.run(["git", "-C", str(repo), "rev-parse", "HEAD"], capture_output=True, text=True,
                          check=True).stdout.strip()


def check_clone(repo, commit):
    h = head(repo)
    if h != commit:
        raise SystemExit(f"{repo} is at {h}, expected {commit}")
    dirty = subprocess.run(["git", "-C", str(repo), "status", "--porcelain", "results"], capture_output=True,
                           text=True, check=True).stdout.strip()
    if dirty:
        raise SystemExit(f"{repo}/results has uncommitted changes")


def r_icrf_to_rot(jd):
    """ICRF -> Moon-centred Earth-Moon rotating frame at jd (analytic ephemeris)."""
    h = 60.0 / 86400.0
    r = moon_geocentric(jd)
    v = (moon_geocentric(jd + h) - moon_geocentric(jd - h)) / (2 * h)
    x = r / np.linalg.norm(r)
    z = np.cross(r, v)
    z /= np.linalg.norm(z)
    y = np.cross(z, x)
    return np.stack([x, y, z])


def finite(x):
    """NaN and infinities (statistics with no data, e.g. no fix at the north pole) as null."""
    if isinstance(x, float):
        return x if np.isfinite(x) else None
    if isinstance(x, dict):
        return {k: finite(v) for k, v in x.items()}
    if isinstance(x, list):
        return [finite(v) for v in x]
    return x


def rnd(a, d):
    return np.round(np.asarray(a, dtype=float), d).tolist()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--gnss-sim", type=Path, required=True)
    ap.add_argument("--odts", type=Path, required=True)
    args = ap.parse_args()
    check_clone(args.gnss_sim, GNSS_SIM_COMMIT)
    check_clone(args.odts, ODTS_COMMIT)

    designs = [("s_elfo", s_elfo(12, 3, 1, 55.0, 24.0)), ("clfo", clfo(24, 4, 1, 39.2, 12.0))]
    t = None
    out_designs, golden = [], {}
    users = latlon_to_unit(np.radians([v[0] for v in SITES.values()]), np.radians([v[1] for v in SITES.values()]))
    for key, const in designs:
        print(f"propagating {const.name} ...", flush=True)
        t, states = propagate_constellation(const, JD0, DAYS, STEP_S)
        jds = JD0 + t / 86400.0
        rot = np.array([r_icrf_to_rot(j) for j in jds])                 # (T,3,3)
        me = np.array([R_icrf_to_me(j) for j in jds])
        sats_rot = np.einsum("tij,stj->sti", rot, states[..., :3])     # (S,T,3) km
        sats_me = np.einsum("tij,stj->sti", me, states[..., :3])
        n_vis, dops = dop_series(users, sats_me, mask_deg=5.0)
        golden[key] = dict(n_vis=n_vis.tolist(), pdop=np.nan_to_num(dops["pdop"], nan=-1).tolist(),
                           hdop=np.nan_to_num(dops["hdop"], nan=-1).tolist(),
                           vdop=np.nan_to_num(dops["vdop"], nan=-1).tolist(),
                           sats_me=sats_me[:, ::24, :].tolist())
        a, e, inc, _, argp, _ = const.elements[0]
        out_designs.append(dict(
            key=key, name=const.name, n_sat=const.n_sat,
            elements=dict(a_km=a, e=e, inc_deg=float(np.degrees(inc)), argp_deg=float(np.degrees(argp)),
                          period_h=float(2 * np.pi * np.sqrt(a**3 / C.GM_MOON) / 3600),
                          perilune_alt_km=a * (1 - e) - C.R_MEAN, apolune_alt_km=a * (1 + e) - C.R_MEAN),
            planes=[[k for k in range(const.n_sat) if abs(const.elements[k][3] - p) < 1e-9]
                    for p in sorted({el[3] for el in const.elements})],
            # positions (km), rotating frame centred on the Moon: [satellite][sample][xyz]
            positions=rnd(sats_rot, 1)))
        golden[key + "_rot"] = sats_rot[:, ::24, :].tolist()
    me_to_rot = np.array([r_icrf_to_rot(j) @ R_icrf_to_me(j).T for j in JD0 + t / 86400.0])

    perf = json.loads((args.gnss_sim / "results" / "results.json").read_text())

    # SISE against age (95th percentile, metres), RAFS clocks, position
    sise = {}
    with open(args.odts / "results" / "sise_vs_age" / "age_bins.csv") as f:
        for row in csv.DictReader(f):
            if row["kind"] != "pos" or row["clock"] != "rafs":
                continue
            sise.setdefault(row["design"], {}).setdefault(row["architecture"], []).append(
                [float(row["age_lo_h"]), float(row["sise_95"])])
    readme = (args.odts / "README.md").read_text().splitlines()
    i0 = readme.index("<!-- findings:start -->")
    i1 = readme.index("<!-- findings:end -->")
    table = []
    for line in readme[i0:i1]:
        if line.startswith("| A"):
            cells = [c.strip() for c in line.strip("|").split("|")]
            def pair(c):
                v, w = c.split(" (")
                return [float(v), float(w.rstrip(")"))]
            table.append(dict(architecture=cells[0], s_elfo=pair(cells[1]), clfo=pair(cells[2])))

    data = dict(
        provenance=dict(script="export/python/export_constellation.py", python=".".join(map(str, __import__("sys").version_info[:3])),
                        generated=datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
                        sources={"lunar-gnss-sim": GNSS_SIM_COMMIT, "lunar-odts": ODTS_COMMIT},
                        lunarnav=lunarnav.__file__.split("site-packages/")[-1]),
        epoch="2027-01-01 00:00 TT", step_s=STEP_S, days=DAYS, mask_deg=5.0, moon_radius_km=C.R_MEAN,
        frame="Moon-centred Earth-Moon rotating frame: x from the Earth to the Moon, z along the Moon's orbital angular momentum (lunarnav's analytic ephemeris)",
        designs=out_designs,
        # ME -> rotating frame at each sample, row-major 3x3
        me_to_rot=rnd(me_to_rot.reshape(len(me_to_rot), 9), 7),
        sites=[dict(name=k, lat_deg=v[0], lon_deg=v[1]) for k, v in SITES.items()],
        coverage=dict(meta=perf["meta"], performance=perf["performance"],
                      source="lunar-gnss-sim results/results.json (scripts/run_demo.py, 28 days, 800 users, 5 degree mask)"),
        sise=dict(age_bins=sise, table=table,
                  source="lunar-odts results/sise_vs_age/age_bins.csv and README findings (scripts/sise_vs_age.py): six satellites in three planes per design, 3 d data arc, RAFS clocks, 95th percentile of the 4-D SISE; table: ages 0-6 h, all consider groups (without the lunar-ephemeris proxy second)",
                  requirement_m=40.0),
    )
    p = APP / "src" / "data" / "constellation.json"
    p.write_text(json.dumps(finite(data), separators=(",", ":"), allow_nan=False) + "\n")
    print(f"wrote {p.relative_to(APP)} ({p.stat().st_size / 1024:.1f} KB)")
    g = dict(provenance=data["provenance"], sites=data["sites"], mask_deg=5.0, every=24, **golden)
    q = APP / "tests" / "fixtures" / "constellation_golden.json"
    q.write_text(json.dumps(finite(g), separators=(",", ":"), allow_nan=False) + "\n")
    print(f"wrote {q.relative_to(APP)} ({q.stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
