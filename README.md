# Cislunar Explain

[![CI](https://github.com/OrbitAR7/Cislunar_Explain/actions/workflows/CI.yml/badge.svg)](https://github.com/OrbitAR7/Cislunar_Explain/actions/workflows/CI.yml)

**An interactive 3D explanation of how spacecraft move, lose track of themselves and get corrected near the Moon.**

**[Open the live app →](https://orbitar7.github.io/Cislunar_Explain/)** (runs in the browser; no install)

[![Cislunar Explain, chapter 1: a spacecraft on the 9:2 near-rectilinear halo orbit coming over the textured Moon, with the Earth behind and the briefing panel on the left](docs/screenshot.jpg)](https://orbitar7.github.io/Cislunar_Explain/)

Cislunar Explain is six short chapters on the 9:2 near-rectilinear halo orbit (NRHO), the orbit planned for the lunar Gateway. It starts with the three-body problem and the energy walls around the Earth and Moon. From there it covers the halo family, then how a navigation error turns into a banana-shaped cloud through perilune, and what it costs to keep a spacecraft on the orbit for a year. The last two chapters are about tracking from the Deep Space Network and a proposed satellite navigation system for the Moon.

Each chapter is built on one of my research repositories. Orbits are integrated live in the browser with the same equations, and the heavier results (Monte Carlo runs, Kalman filter logs, constellation coverage) are exported from the packages themselves. The tests check the browser's numbers against those packages at pinned commits, so a change to the app's physics that breaks the match fails CI.

## Chapters

| # | Chapter | What you see | Built on |
| --- | --- | --- | --- |
| 1 | The three-body problem | The spacecraft at the Moon, the five Lagrange points, the zero-velocity walls as the Jacobi constant drops, and the orbit in rotating and inertial frames | [orbital-mechanics-jl](https://github.com/OrbitAR7/orbital-mechanics-jl) |
| 2 | The halo family | 54 members of the southern L2 halo family, found by continuation from the mass ratio alone, coloured by stability | [orbital-mechanics-jl](https://github.com/OrbitAR7/orbital-mechanics-jl), [HaloKeeping.jl](https://github.com/OrbitAR7/HaloKeeping.jl) |
| 3 | Uncertainty on the NRHO | Up to 1,000 sampled spacecraft integrated in a web worker, bending into a banana at perilune, compared with a linearised Gaussian, the best single Gaussian and a 31-component mixture; refits at perilune and the particles that hit the Moon | [LiouvilleMixtures.jl](https://github.com/OrbitAR7/LiouvilleMixtures.jl) |
| 4 | Stationkeeping | Eight Monte Carlo spacecraft flying a year of x-axis crossing control, with their real deviations magnified, burns, desaturations and a running ΔV counter; where to put the burn | [HaloKeeping.jl](https://github.com/OrbitAR7/HaloKeeping.jl) |
| 5 | Navigation | Goldstone, Madrid and Canberra tracking the spacecraft, the EKF's 3σ ellipsoid through each revolution, and why a 24 hour data cutoff makes the burn after perilune expensive | [HaloKeeping.jl](https://github.com/OrbitAR7/HaloKeeping.jl) |
| 6 | A navigation constellation for the Moon | Two designs from a public trade study (12 satellites in elliptical frozen orbits, 24 in circular ones), live visibility and DOP for a user anywhere on the Moon, and signal-in-space error against data age | [lunar-gnss-sim](https://github.com/OrbitAR7/lunar-gnss-sim), [lunar-odts](https://github.com/OrbitAR7/lunar-odts) |

Every chapter has a few guided scenes, controls to change the setup, live values, links to the source and a short list of what the model leaves out.

## Running

Requires **Node.js 18 or newer**.

```bash
npm install
npm run dev          # open http://localhost:5173
```

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the local development server. |
| `npm run build` | Type-check and build a static site in `dist/`. |
| `npm test` | Run the tests against the research packages' outputs. |
| `npm run lint` | Run ESLint. |

The data in `src/data/` is committed, so none of this needs Julia or Python. To regenerate it from the pinned research packages, see [export/README.md](export/README.md).

## Tested against the research code

The export scripts write golden files into `tests/fixtures/` from the Julia and Python packages, pinned by commit. The tests then check the TypeScript physics against them:

- **Orbits.** The browser's DOP853 matches the Julia trajectory of the 9:2 NRHO at 201 epochs to 1e-9, closes after a period to 1e-10 and holds the Jacobi constant to 1e-12 per period. Its state transition matrices, the halo family members and the Lagrange points match as well.
- **Uncertainty.** Particles drawn in Julia land in the same place at perilune. The linear Gaussian and the 31-component mixture match the package's propagation, and a 20,000-particle browser cloud gives the negentropy within 0.1 of the Gauss–Hermite value.
- **Stationkeeping.** Each trial's ΔV counter ends on that trial's annual ΔV, burns fall at the right phase and the placement tables match the HaloKeeping README.
- **Navigation.** Station positions, elevations, range and range rate match HaloKeeping's, and the filter's knowledge at each burn agrees with HaloKeeping's own survey.
- **Constellation.** Satellite positions rotate back to lunarnav's frame within the export rounding, and visibility and DOP match `lunarnav.gnss.dop_series` at every sample and site.

CI runs the tests, lint and build on every push, then deploys `main` to GitHub Pages.

## Model limits

- Chapters 1 to 5 use the circular restricted three-body problem: no Sun, the Moon on a circular orbit, a point-mass Moon. Real NRHOs are only nearly periodic and have to be recomputed in an ephemeris model.
- Chapters 4 and 5 play back exported Monte Carlo trials; they are not computed in the browser. Chapter 4's trajectories were sampled every 6 hours by re-running the same seeds, which moves each trial's annual ΔV by up to 1.1% from HaloKeeping's own run.
- Chapter 5's measurements are geometric (no light time, troposphere or ionosphere), and it shows one trial per setting.
- Chapter 6's orbits are lunar-gnss-sim's propagation over two days, users stand on a smooth spherical Moon, and the signal-in-space error figures are covariance analyses of six-satellite versions of each design.
- The sunlight on the Earth and the Moon is illustrative, and the station in chapter 2 is drawn far larger than life.

Each chapter's own "Model limits" note in the app gives the details.

## Project layout

```text
src/
  physics/      CR3BP, DOP853, orbit tables, uncertainty, stationkeeping, navigation, lunar GNSS geometry
  scene/        three.js scene, ellipsoids, labels, lines, zero-velocity surfaces
  chapters/     one file per chapter
  ui/           briefing panel, charts, controls
  worker/       the uncertainty cloud's integrator
  data/         exported JSON from the research packages
export/
  julia/        export scripts for chapters 1 to 5
  python/       export script for chapter 6
tests/          Vitest tests and golden fixtures
public/textures NASA Moon and Earth maps
docs/           README screenshot
```

## Credits

- **Moon textures:** NASA's Scientific Visualization Studio, [CGI Moon Kit](https://science.nasa.gov/svs/cgi-moon-kit) (LROC colour, LOLA elevation).
- **Earth textures:** NASA Earth Observatory, Blue Marble: Next Generation and Earth at Night.
- **3D rendering:** [three.js](https://threejs.org) (MIT).
- **Typeface:** IBM Plex (SIL Open Font License).
- **Icons:** Lucide (ISC).

Sources, licences, changes and checksums for every texture are in [ATTRIBUTION.md](ATTRIBUTION.md).

## License

MIT, see [LICENSE](LICENSE). This covers the Cislunar Explain source code; the textures, fonts and libraries credited above keep their own licences.

## Author

**Hamoud Alshammari**  
Aerospace Engineer
