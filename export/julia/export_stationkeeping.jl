#!/usr/bin/env julia
# Stationkeeping on the 9:2 NRHO, for chapter 4, from HaloKeeping.jl.
#
#     julia --project=export/julia -t auto export/julia/export_stationkeeping.jl
#
# Writes src/data/stationkeeping.json:
#   - eight Monte Carlo trials (seeds 1-8 of the published 1000) of x-axis crossing
#     control on the Gateway baseline of Davis et al. (2022), with the burn every
#     revolution at apolune (φ = 0) and at φ = 0.65 (158° true anomaly), built
#     exactly as HaloKeeping's scripts/placement.jl builds its setups: 1.5 km and
#     0.8 cm/s injected navigation error (3σ per axis), Gates execution errors,
#     four desaturations per revolution, 50 revolutions, no SRP, no minimum maneuver.
#     For each trial: burn epochs and magnitudes, the apolune crossings they imply,
#     desaturation epochs and the annual ΔV that run_trial reports;
#   - the placement tables, parsed from results/rows/placement_linear.md,
#     placement_monte_carlo.md and placement_filter.md, and the attribution budget
#     from results/rows/attribution_budget.md, each with its provenance line.
# Run time: a few minutes.

include(joinpath(@__DIR__, "common.jl"))
using HaloKeeping
using Printf

ref = reference_orbit()
T = ref.period
desat = davis2022_desaturations()
gw_nav = InjectedNavigation(from_km(1.5 / 3), from_mm_per_s(8.0 / 3), :truth)
gw = (; ref, execution = davis2022_execution_errors(), desaturation = desat, revs = 50, insertion = gw_nav)
setup_gw(φ) = MonteCarloSetup(; gw..., controller = xaxis_for_phase(φ), navigation = gw_nav, phase = φ, cadence = 1)

const SEEDS = 1:8
const PHASES = (0.0, 0.65)
mps(v) = v * velocity_unit() * 1000

runs = map(PHASES) do φ
    s = setup_gw(φ)
    println(@sprintf("running %d trials at φ = %.2f ...", length(SEEDS), φ))
    trials = run_monte_carlo(s, collect(SEEDS))
    dphases = HaloKeeping._desat_phases(s)
    (phase = φ, true_anomaly_deg = true_anomaly(ref, φ * T), desat_phases = dphases,
     trials = map(trials) do r
        r.failed && error("trial $(r.seed) failed: $(r.reason)")
        crossings = r.burn_times .- φ * T                 # the spacecraft's own apolune crossings
        # end of the run: run_trial divides the total by the time to the last crossing
        years = mps(r.total_dv) / r.annual_dv_mps
        t_end = years * 365.25 * 86400 / time_unit()
        desats = sort!(vcat([[ta + p * T for p in dphases] for ta in crossings]...))
        filter!(t -> t < t_end, desats)
        (seed = r.seed, burn_times = r.burn_times, dv_mps = mps.(r.dv), crossings = crossings,
         t_end = t_end, desaturation_times = desats, n_desaturations = r.desaturations,
         annual_dv_mps = r.annual_dv_mps, total_dv_mps = mps(r.total_dv))
     end)
end

# ---------------------------------------------------------------- results tables
hk = pkgdir(HaloKeeping)
rows(f) = joinpath(hk, "results", "rows", f)
num(s) = (v = parse_ci(s); v === nothing ? nothing : v.value)

function linear_table(set)
    t = md_table(rows("placement_linear.md"), "**$set.**")
    return [(phase = parse(Float64, r[1]), ta = parse(Float64, r[2]), hours = parse(Float64, r[3]),
             every1 = num(r[4]), every2 = num(r[5]), every3 = num(r[6]), floquet = num(r[7])) for r in t]
end
mc = md_table(rows("placement_monte_carlo.md"), "| error set | φ")
mc_rows = [(set = r[1], phase = parse(Float64, r[2]), ta = parse(Float64, r[3]),
            cadence = parse(Int, match(r"\d+", r[4]).match), failed = parse(Int, r[5]),
            mean = parse_ci(r[6]), p99 = parse_ci(r[7]), ratio_to_apolune = r[8] == "1" ? (value = 1.0,) : parse_ci(r[8]),
            linear = num(r[9])) for r in mc]
flt = md_table(rows("placement_filter.md"), "| φ | TA (°) | EKF failed")
flt_rows = [(phase = parse(Float64, r[1]), ta = parse(Float64, r[2]), failed = parse(Int, r[3]),
             velocity_sigma_mmps = parse(Float64, r[4]), ekf = parse_ci(r[5]), matched = parse_ci(r[6]),
             constant = parse_ci(r[7]), injected = parse_ci(r[8]),
             ekf_to_apolune = r[11] == "1" ? (value = 1.0,) : parse_ci(r[11])) for r in flt]
bud = md_table(rows("attribution_budget.md"), "| source | linear mean")
bud_rows = [(source = r[1], linear_mean = num(r[2]), mc_mean = parse_ci(r[3]), share = r[7]) for r in bud]

write_json(joinpath(DATA, "stationkeeping.json"), (
    provenance = provenance("export_stationkeeping.jl"),
    reference_period = T,
    setup = "HaloKeeping.run_trial, Gateway baseline of Davis et al. (2022): x-axis crossing control, 1.5 km and 0.8 cm/s injected navigation error (3 sigma per axis), Gates execution errors, four desaturations per revolution (three around perilune, one 0.02 of a period before the maneuver), 50 revolutions, no SRP, no minimum maneuver; seeds 1-8 of the 1000 used in results/rows/placement_monte_carlo.md",
    runs = runs,
    placement = (
        linear = (davis2017_low = linear_table("Davis 2017 low"), gateway = linear_table("Gateway baseline")),
        linear_provenance = row_provenance(rows("placement_linear.md")),
        monte_carlo = mc_rows, monte_carlo_provenance = row_provenance(rows("placement_monte_carlo.md")),
        filter = flt_rows, filter_provenance = row_provenance(rows("placement_filter.md")),
    ),
    attribution = (rows = bud_rows, provenance = row_provenance(rows("attribution_budget.md"))),
))
println("done")
