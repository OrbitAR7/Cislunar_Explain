#!/usr/bin/env julia
# Navigation on the 9:2 NRHO, for chapter 5, from HaloKeeping.jl.
#
#     julia --project=export/julia -t auto export/julia/export_navigation.jl
#
# Writes src/data/navigation.json:
#   - one Monte Carlo trial (seed 1) of x-axis crossing control on the Gateway
#     baseline with HaloKeeping's EKF in the loop, for each tracking setting the
#     placement study uses (continuous, continuous with no data within 24 h of
#     perilune, three 8-hour passes per revolution; 24 h or 4 h data cutoff) and
#     for burns at apolune (φ = 0) and a day after perilune (φ = 0.65). Setups
#     are built as scripts/placement.jl builds them, with 5 revolutions.
#     run_trial records the filter's covariance only at the maneuvers, so a
#     wrapper Navigation defined here passes every hook through to HaloKeeping's
#     FilterNavigation and also predicts the filter to an hourly grid and logs
#     its covariance there, and just before and after each desaturation and
#     maneuver. Predicting to extra epochs leaves the EKF unchanged up to the
#     integration tolerance (the covariance propagation composes), and draws no
#     random numbers, so the trial is the same trial;
#   - each trial's tracking samples as passes (start, end, station), the Earth
#     angle θ0 of the trial, its burns and desaturations;
#   - the knowledge-by-phase survey and the filter-in-the-loop placement table,
#     parsed from results/rows/placement_navigation.md and placement_filter.md.
# Writes tests/fixtures/navigation_golden.json: station positions and
# velocities, elevations and range and range rate from HaloKeeping's functions.
# Run time: under a minute.

include(joinpath(@__DIR__, "common.jl"))
using HaloKeeping
using StaticArrays
using Printf
import HaloKeeping: Navigation

# the station order of DSN_COMPLEXES, which the filter uses (station index k)
station_names_order() = collect(String.(keys(DSN_COMPLEXES)))

const HK = HaloKeeping
ref = reference_orbit()
T = ref.period
hr = from_days(1 / 24)

desat = davis2022_desaturations()
gw_nav = InjectedNavigation(from_km(1.5 / 3), from_mm_per_s(8.0 / 3), :truth)
gw = (; ref, execution = davis2022_execution_errors(), desaturation = desat, revs = 5, insertion = gw_nav)
setup_gw(φ, nav) = MonteCarloSetup(; gw..., controller = xaxis_for_phase(φ), navigation = nav, phase = φ, cadence = 1)

# ------------------------------------------------------------ recording wrapper

struct Recording <: Navigation
    inner::FilterNavigation
    step::Float64
    last::Base.RefValue{Any}     # the state of the latest trial, for the export
end
Recording(inner, step) = Recording(inner, step, Ref{Any}(nothing))

mutable struct RecState
    tr::Any
    next_grid::Float64
    t::Vector{Float64}
    P::Vector{SMatrix{6,6,Float64,36}}      # km and mm/s
    kind::Vector{Int}                       # 0 grid, 1 measurement, 2 before desaturation, 3 after, 4 before burn, 5 after
    burns::Vector{Float64}
    desats::Vector{Float64}
    passes::Vector{Any}
end

# The filter's state is scaled to km and mm/s (navigation.jl), so the first six
# rows and columns of its covariance are already in km² and (mm/s)².
_p6(tr) = SMatrix{6,6,Float64,36}(tr.filter.P[1:6, 1:6])

function log!(rs::RecState, kind)
    push!(rs.t, rs.tr.t); push!(rs.P, _p6(rs.tr)); push!(rs.kind, kind)
end

# predict through the hourly grid points before t
function advance!(nav::Recording, rs::RecState, t)
    while rs.next_grid < t
        HK._predict!(rs.tr, rs.next_grid)
        log!(rs, 0)
        rs.next_grid += nav.step
    end
end

# one entry per run of samples from one station
function passes_of(tr, trk)
    out = []
    isempty(tr.times) && return out
    s0, st, prev = tr.times[1], tr.station[1], tr.times[1]
    for k in 2:length(tr.times)
        if tr.newpass[k] || tr.times[k] - prev > trk.interval * 1.5
            push!(out, (start = s0, stop = prev, station = st))
            s0, st = tr.times[k], tr.station[k]
        end
        prev = tr.times[k]
    end
    push!(out, (start = s0, stop = prev, station = st))
    return out
end

function HK._nav_start(nav::Recording, s, rng)
    tr = HK._nav_start(nav.inner, s, rng)
    rs = RecState(tr, nav.step, Float64[], SMatrix{6,6,Float64,36}[], Int[], Float64[], Float64[], Any[])
    log!(rs, 0)
    nav.last[] = rs
    return rs
end
function HK._nav_plan!(nav::Recording, rs, s, t, burns)
    HK._nav_plan!(nav.inner, rs.tr, s, t, burns)
    append!(rs.passes, passes_of(rs.tr, nav.inner.tracking))    # the plan is replaced each revolution
end
HK._nav_times(nav::Recording, rs, t1, t2) = HK._nav_times(nav.inner, rs.tr, t1, t2)
function HK._nav_measure!(nav::Recording, rs, x, t, rng)
    advance!(nav, rs, t)
    HK._nav_measure!(nav.inner, rs.tr, x, t, rng)
    log!(rs, 1)
end
function HK._nav_desaturation!(nav::Recording, rs, s, t)
    advance!(nav, rs, t)
    HK._predict!(rs.tr, t)
    log!(rs, 2)
    HK._nav_desaturation!(nav.inner, rs.tr, s, t)
    log!(rs, 3)
    push!(rs.desats, t)
end
function HK._nav_knowledge!(nav::Recording, rs, x, t, rng)
    advance!(nav, rs, t)
    out = HK._nav_knowledge!(nav.inner, rs.tr, x, t, rng)
    log!(rs, 4)
    push!(rs.burns, t)
    return out
end
function HK._nav_burn!(nav::Recording, rs, s, u)
    HK._nav_burn!(nav.inner, rs.tr, s, u)
    log!(rs, 5)
end
HK._nav_record(nav::Recording, rs) = HK._nav_record(nav.inner, rs.tr)

# ------------------------------------------------------------ the trials

const SEED = 1
SCHEDULES = [
    (key = "continuous", name = "continuous",
     make = (φ, c) -> newman_davis_tracking(T; schedule = :continuous, phase = φ, cutoff_hours = c)),
    (key = "gap", name = "continuous, none within 24 h of perilune",
     make = (φ, c) -> newman_davis_tracking(T; schedule = :continuous, phase = φ, cutoff_hours = c, perilune_gap_hours = 24)),
    (key = "three", name = "three 8-hour passes per revolution",
     make = (φ, c) -> newman_davis_tracking(T; phase = φ, cutoff_hours = c)),
]
const CUTOFFS = (24.0, 4.0)
const PHASES = (0.0, 0.65)

# Keep a log point if it is an event or next to one, or if the position or
# velocity σ has changed by more than 8% since the last kept point (but not
# within 30 min of it), and at least every 6 h. The app interpolates linearly
# between points, so steady stretches need few of them.
function thin(rs)
    keep = Int[]
    last = 0
    n = length(rs.t)
    for k in 1:n
        if k == 1 || k == n || rs.kind[k] >= 2 || rs.kind[k+1] >= 2
            push!(keep, k); last = k; continue
        end
        a, b = rs.P[last], rs.P[k]
        ra, rb = sqrt(tr(a[1:3, 1:3])), sqrt(tr(b[1:3, 1:3]))
        va, vb = sqrt(tr(a[4:6, 4:6])), sqrt(tr(b[4:6, 4:6]))
        dt = rs.t[k] - rs.t[last]
        if (dt >= hr / 2 - 1e-9 && (abs(log(rb / ra)) > 0.08 || abs(log(vb / va)) > 0.08)) || dt >= 6hr - 1e-9
            push!(keep, k); last = k
        end
    end
    return keep
end

σ_axis(C, idx) = sqrt(tr(C[idx, idx]) / 3)
trials = []
for sc in SCHEDULES, c in CUTOFFS, φ in PHASES
    trk = sc.make(φ, c)
    nav = Recording(FilterNavigation(trk), hr)
    s = setup_gw(φ, nav)
    t0 = time()
    r = run_trial(s, SEED)
    rs = nav.last[]
    println(@sprintf("trial: %s, %g h cutoff, φ = %.2f: %d log points, %d measurements, %.0f s",
                     sc.name, c, φ, length(rs.t), r.measurements, time() - t0))
    r.failed && error("trial failed: $(r.reason)")
    keep = thin(rs)
    P = rs.P[keep]
    push!(trials, (
        schedule = sc.key, schedule_name = sc.name, cutoff_hours = c, phase = φ,
        true_anomaly_deg = true_anomaly(ref, φ * T),
        theta0 = rs.tr.θ0,
        tracking = (passes = [[p[1], p[2]] for p in trk.passes], interval = trk.interval, mask_deg = rad2deg(trk.mask),
                    perilune_gap = trk.perilune_gap, cutoff = trk.cutoff),
        t = sig.(rs.t[keep], 8),
        kind = rs.kind[keep],
        # position covariance (km²): xx, yy, zz, xy, xz, yz; velocity 1σ per axis, RMS over the axes (mm/s)
        pos_cov = [sig.([p[1, 1], p[2, 2], p[3, 3], p[1, 2], p[1, 3], p[2, 3]], 4) for p in P],
        vel_sigma = [sig(σ_axis(p, 4:6), 4) for p in P],
        passes = [(start = sig(p.start, 12), stop = sig(p.stop, 12), station = p.station - 1) for p in rs.passes],
        burns = rs.burns, desaturations = rs.desats,
        crossings = rs.burns .- φ * T,
        dv_mps = r.dv .* (velocity_unit() * 1000),
        measurements = r.measurements,
        knowledge_at_burns = [(pos_km = to_km(σ_axis(C, 1:3)), vel_mmps = to_mm_per_s(σ_axis(C, 4:6)))
                              for C in r.knowledge_covariances],
    ))
end

# ---------------------------------------------------------------- results tables
hk = pkgdir(HaloKeeping)
rows(f) = joinpath(hk, "results", "rows", f)
num(s) = (v = parse_ci(s); v === nothing ? nothing : v.value)

survey = md_table(rows("placement_navigation.md"), "| tracking | φ")
survey_rows = [(tracking = r[1], phase = parse(Float64, r[2]), ta = parse(Float64, r[3]), failed = parse(Int, r[4]),
                pos_sigma_km = parse(Float64, r[5]), vel_sigma_mmps = parse(Float64, r[6]),
                vel_rms_mmps = parse(Float64, r[7])) for r in survey]
flt = md_table(rows("placement_filter.md"), "| φ | TA (°) | EKF failed")
flt_rows = [(phase = parse(Float64, r[1]), ta = parse(Float64, r[2]), failed = parse(Int, r[3]),
             velocity_sigma_mmps = parse(Float64, r[4]), ekf = parse_ci(r[5]), matched = parse_ci(r[6]),
             constant = parse_ci(r[7]), injected = parse_ci(r[8]),
             ekf_to_apolune = r[11] == "1" ? (value = 1.0,) : parse_ci(r[11])) for r in flt]

write_json(joinpath(DATA, "navigation.json"), (
    provenance = provenance("export_navigation.jl"),
    reference_period = T,
    earth = (rotation_rate_rad_s = EARTH_ROTATION_RATE, radius_km = EARTH_RADIUS_KM, time_unit_s = time_unit(),
             stations = [(name = n, lat_deg = DSN_COMPLEXES[Symbol(n)][1], lon_deg = DSN_COMPLEXES[Symbol(n)][2]) for n in station_names_order()]),
    setup = "HaloKeeping.run_trial with seed 1, Gateway baseline of Davis et al. (2022): x-axis crossing control, Gates execution errors, four desaturations per revolution (1 cm/s 3 sigma; phases 0.48, 0.50, 0.52 and 0.02 of a period before the burn), insertion error 1.5 km and 0.8 cm/s (3 sigma per axis), no SRP, no minimum maneuver, 5 revolutions; EKF on DSN range (1 m) and range rate (0.1 mm/s) with a 7.5 m range bias per pass, 10 min samples, 10 degree mask (Newman and Davis, AAS 23-114), as in scripts/placement.jl",
    trials = trials,
    survey = (rows = survey_rows, provenance = row_provenance(rows("placement_navigation.md"))),
    filter = (rows = flt_rows, provenance = row_provenance(rows("placement_filter.md"))),
))

# ---------------------------------------------------------------- goldens
θ0 = 1.234
golden_t = collect(range(0, T; length = 9))
stations = [SVector{2,Float64}(deg2rad(DSN_COMPLEXES[Symbol(n)][1]), deg2rad(DSN_COMPLEXES[Symbol(n)][2])) for n in station_names_order()]
g = [(station = k - 1, t = t,
      r = collect(station_state(stations[k], θ0, t)[1]), v = collect(station_state(stations[k], θ0, t)[2]),
      elevation = elevation(station_state(stations[k], θ0, t)[1], state_at(ref, t)),
      range_rate = collect(range_and_rate(state_at(ref, t), station_state(stations[k], θ0, t)...)))
     for k in eachindex(stations) for t in golden_t]
write_json(joinpath(FIXTURES, "navigation_golden.json"), (provenance = provenance("export_navigation.jl"), theta0 = θ0,
                                                          mu = ref.system.μ, samples = g))
println("done")
