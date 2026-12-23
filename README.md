# Cislunar Explain

[![CI](https://github.com/OrbitAR7/Cislunar_Explain/actions/workflows/CI.yml/badge.svg)](https://github.com/OrbitAR7/Cislunar_Explain/actions/workflows/CI.yml)

**A guided 3D tour that starts from zero: how do you keep a spacecraft near the Moon?**

**[Open the live app →](https://orbitar7.github.io/Cislunar_Explain/)** (runs in the browser; no install)

[![Cislunar Explain, step 9: a cloud of possible spacecraft bent into a banana over the Moon's north pole, with the step's text and one slider on the left](docs/screenshot.jpg)](https://orbitar7.github.io/Cislunar_Explain/)

The answer comes in two halves. First you find a path that nearly stays by itself. Then you have to know where the spacecraft is, well enough to correct it. The tour gets there in 18 short steps. Each one shows one idea and gives you one thing to try, and none of them assumes you have seen an orbit before.

Every step also has a "Go deeper" section with the terms, equations, limits and sources. Six of those hold a full scene with more views, controls and charts. They are built on my research repositories. Most orbits are integrated live in the browser with the same equations, and the heavier results (Monte Carlo runs, Kalman filter logs, satellite orbits) are exported from the packages themselves. The tests check the browser's numbers against those packages at pinned commits, so a change to the app's physics that breaks the match fails CI.

## The steps

**A path near the Moon**

1. The Earth and the Moon both pull on a spacecraft.
2. Riding along with the Moon makes the picture stand still.
3. There are five places where a spacecraft could rest.
4. The places near the Moon are like the top of a hill.
5. A spacecraft can circle around an empty place.
6. Stretch that loop and it comes close to the Moon.
7. One stretched loop has really been flown, by NASA's CAPSTONE.

**Staying on it**

8. Nobody knows exactly where the spacecraft is.
9. The Moon bends that cloud of possible places into a banana.
10. Left alone, a small error grows about 2.2 times each trip.
11. A small push each trip keeps it there, 0.84 m/s in a whole year.
12. Most of the pushes make up for nudges from the spacecraft's own thrusters.

**Knowing where you are**

13. Three groups of antennas on Earth measure distance and speed.
14. The guess tightens while they listen and loosens when they don't.
15. A push planned on day-old news is a bad push.
16. The Moon could have navigation satellites of its own.

**Looking back**

17. What pulls the spacecraft off, and what brings it back.

**One more thing**

18. Walls made of energy, which a spacecraft cannot cross.

The loop from step 7 on is the 9:2 near-rectilinear halo orbit (NRHO). CAPSTONE entered it in November 2022. It had also been chosen for the Gateway lunar station, which NASA [paused in March 2026](https://www.nasa.gov/news-release/nasa-unveils-initiatives-to-achieve-americas-national-space-policy/).

## The full scenes

| Scene | Behind step | What you see | Built on |
| --- | --- | --- | --- |
| [The halo family](https://orbitar7.github.io/Cislunar_Explain/?step=stretch&full) | 6 | 54 members of the southern L2 halo family, found by continuation from the mass ratio alone, coloured by stability | [orbital-mechanics-jl](https://github.com/OrbitAR7/orbital-mechanics-jl), [HaloKeeping.jl](https://github.com/OrbitAR7/HaloKeeping.jl) |
| [Uncertainty on the NRHO](https://orbitar7.github.io/Cislunar_Explain/?step=banana&full) | 9 | Up to 1,000 sampled spacecraft integrated in a web worker, bending into a banana at perilune, compared with a linearised Gaussian, the best single Gaussian and a 31-component mixture; refits at perilune and the particles that hit the Moon | [LiouvilleMixtures.jl](https://github.com/OrbitAR7/LiouvilleMixtures.jl) |
| [Stationkeeping](https://orbitar7.github.io/Cislunar_Explain/?step=push&full) | 11 | Eight Monte Carlo spacecraft flying a year of x-axis crossing control, with their real deviations magnified, burns, desaturations and a running ΔV counter; where to put the burn | [HaloKeeping.jl](https://github.com/OrbitAR7/HaloKeeping.jl) |
| [Navigation](https://orbitar7.github.io/Cislunar_Explain/?step=guess&full) | 14 | Goldstone, Madrid and Canberra tracking the spacecraft, the EKF's 3σ ellipsoid through each revolution, and why a 24 hour data cutoff makes the burn after perilune expensive | [HaloKeeping.jl](https://github.com/OrbitAR7/HaloKeeping.jl) |
| [A navigation constellation for the Moon](https://orbitar7.github.io/Cislunar_Explain/?step=satnav&full) | 16 | Two designs from a public trade study (12 satellites in elliptical frozen orbits, 24 in circular ones), live visibility and DOP for a user anywhere on the Moon, and signal-in-space error against data age | [lunar-gnss-sim](https://github.com/OrbitAR7/lunar-gnss-sim), [lunar-odts](https://github.com/OrbitAR7/lunar-odts) |
| [The three-body problem](https://orbitar7.github.io/Cislunar_Explain/?step=walls&full) | 18 | The spacecraft at the Moon, the five Lagrange points, the zero-velocity walls as the Jacobi constant drops, and the orbit in rotating and inertial frames | [orbital-mechanics-jl](https://github.com/OrbitAR7/orbital-mechanics-jl) |

Add `&deeper` to a step's address to open its "Go deeper" section, or `&full` to put its full scene on the stage.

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
- **Steps.** The numbers in the simple text are computed from the same physics and data, and the tests check them: the growth of an error per trip, the year of pushes and what it pays for, the length of the cloud, and which satellites are in view.
- **Constellation.** Satellite positions rotate back to lunarnav's frame within the export rounding, and visibility and DOP match `lunarnav.gnss.dop_series` at every sample and site.

CI runs the tests, lint and build on every push, then deploys `main` to GitHub Pages.

## Model limits

- Everything except the navigation satellites uses the circular restricted three-body problem: no Sun, the Moon on a circular orbit, a point-mass Moon. Real NRHOs are only nearly periodic and have to be recomputed in an ephemeris model.
- The pushes and the tracking (steps 11 to 15 and their full scenes) play back exported Monte Carlo trials; they are not computed in the browser. The stationkeeping trajectories were sampled every 6 hours by re-running the same seeds, which moves each trial's annual ΔV by up to 1.1% from HaloKeeping's own run.
- The tracking measurements are geometric (no light time, troposphere or ionosphere), and the scene shows one trial per setting.
- The navigation satellites' orbits are lunar-gnss-sim's propagation over two days, users stand on a smooth spherical Moon, and the signal-in-space error figures are covariance analyses of six-satellite versions of each design.
- The sunlight on the Earth and the Moon is illustrative, and the spacecraft is drawn far larger than life.

"Go deeper" in each step gives the details, and a note on the picture says what is not to scale.

## Project layout

```text
src/
  steps/        the 18 steps of the tour
  physics/      CR3BP, DOP853, orbit tables, the numbers behind the steps, uncertainty, stationkeeping, navigation, lunar GNSS geometry
  scene/        three.js scene, ellipsoids, labels, lines, zero-velocity surfaces
  chapters/     the six full scenes
  ui/           briefing panel, graphs, controls
  worker/       the uncertainty cloud's integrator
  data/         exported JSON from the research packages
export/
  julia/        export scripts for orbits, uncertainty, stationkeeping and navigation
  python/       export script for the navigation satellites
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
