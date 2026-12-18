# Exports

The browser app reads the JSON files in `src/data/`, and its tests compare against
`tests/fixtures/`. Both are written by the scripts here from the research packages, which
`julia/Project.toml` pins by commit:

| Package | Repository | Commit |
|---|---|---|
| OrbitalMechanics | [orbital-mechanics-jl](https://github.com/OrbitAR7/orbital-mechanics-jl) | 98a43ae |
| HaloKeeping | [HaloKeeping.jl](https://github.com/OrbitAR7/HaloKeeping.jl) | 4d0944f |
| LiouvilleMixtures | [LiouvilleMixtures.jl](https://github.com/OrbitAR7/LiouvilleMixtures.jl) | fdb1b23 |
| EstimationToolkit | [EstimationToolkit.jl](https://github.com/OrbitAR7/EstimationToolkit.jl) | 9337396 |

```bash
julia --project=export/julia -e 'using Pkg; Pkg.instantiate()'
julia --project=export/julia export/julia/export_orbits.jl            # seconds
julia --project=export/julia -t auto export/julia/export_uncertainty.jl     # about a minute
julia --project=export/julia -t auto export/julia/export_stationkeeping.jl  # a few minutes
```

Each JSON file records the script, the Julia version, the date and the commit of every
source package it was made from. Numbers quoted from a package's `results/rows/` files
keep that file's own provenance line. The output is committed, so the site builds and
tests without Julia.

| File | Made by | Contents |
|---|---|---|
| `src/data/system.json` | `export_orbits.jl` | mass ratio, units, Lagrange points |
| `src/data/halo_family.json` | `export_orbits.jl` | southern L2 halo family members (OrbitalMechanics) |
| `src/data/reference_orbit.json` | `export_orbits.jl` | the 9:2 NRHO reference orbit (HaloKeeping) |
| `src/data/uncertainty.json` | `export_uncertainty.jl` | priors, Gauss-Hermite negentropy, the 31-component mixture, quoted results (LiouvilleMixtures) |
| `src/data/stationkeeping.json` | `export_stationkeeping.jl` | eight Monte Carlo trials at two burn phases, placement and attribution tables (HaloKeeping) |
| `tests/fixtures/*.json` | the same scripts | reference trajectories, state transition matrices, particles and mixtures for the tests |
