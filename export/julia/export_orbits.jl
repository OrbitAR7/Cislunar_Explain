#!/usr/bin/env julia
# The Earth-Moon system, the southern L2 halo family and the 9:2 NRHO reference
# orbit, for chapters 1 and 2, and reference trajectories to test the browser's
# integrator against.
#
#     julia --project=export/julia export/julia/export_orbits.jl
#
# Writes
#   src/data/system.json          mass ratio, units, Lagrange points and their Jacobi constants
#   src/data/halo_family.json     members of the southern L2 halo family (OrbitalMechanics.jl)
#   src/data/reference_orbit.json HaloKeeping.jl's 9:2 NRHO: initial state, period, Floquet
#                                 multipliers, true anomaly against phase
#   tests/fixtures/orbits_golden.json
#                                 states along the reference orbit and along five family members,
#                                 state transition matrices, Jacobi constants
#
# The family is computed exactly as orbital-mechanics-jl's examples/halo_orbits.jl does
# (continuation from the Lyapunov bifurcation until perilune is 300 km above the surface).
# Deterministic; no external data.

include(joinpath(@__DIR__, "common.jl"))
using OrbitalMechanics
using HaloKeeping
using StaticArrays

const sys = OrbitalMechanics.EARTH_MOON
const μ = sys.μ
const R_MOON = 1737.4
const SYNODIC_MONTH = 29.530588853
km(d) = d * sys.l_star
days(t) = t * sys.t_star / 86400

# ---------------------------------------------------------------- system

L = lagrange_points(sys)
lp = [(name = String(k), x = p[1], y = p[2], z = p[3],
       C = OrbitalMechanics.jacobi_constant(SVector(p[1], p[2], p[3], 0.0, 0.0, 0.0), μ)) for (k, p) in pairs(L)]

write_json(joinpath(DATA, "system.json"), (
    provenance = provenance("export_orbits.jl"),
    name = sys.name, mu = μ, l_star_km = sys.l_star, t_star_s = sys.t_star,
    gm_earth = OrbitalMechanics.GM_EARTH, gm_moon = OrbitalMechanics.GM_MOON,
    r_moon_km = R_MOON, r_earth_km = 6378.137, synodic_month_days = SYNODIC_MONTH,
    lagrange = lp,
))

# ---------------------------------------------------------------- halo family

println("continuing the southern L2 halo family ...")
family = halo_family(sys, :L2; branch = :southern, n = 600, ds = 2e-3, ds_max = 8e-3,
                     stop = o -> km(secondary_distance_range(o)[1]) < R_MOON + 300)
println("  ", length(family), " members")
T92 = (2 / 9) * SYNODIC_MONTH * 86400 / sys.t_star
k92 = findfirst(i -> (family[i].period - T92) * (family[i+1].period - T92) <= 0, 1:length(family)-1)
nrho_om = orbit_with_period(sys, family[k92], family[k92+1], T92)

# about 64 members spaced evenly in arclength of (x0, z0, ydot0), plus the 9:2 member
u(o) = SVector(o.x0[1], o.x0[3], o.x0[5])
s = cumsum(vcat(0.0, [norm(u(family[i+1]) - u(family[i])) for i in 1:length(family)-1]))
picks = unique([argmin(abs.(s .- v)) for v in range(0, s[end]; length = 64)])
# in continuation order, from the bifurcation (z0 ≈ 0) to the smallest perilune, with the
# 9:2 member inserted between the two members that bracket its period
sort!(picks)
filter!(i -> !(i in (k92, k92 + 1)), picks)
members = vcat([family[i] for i in picks if i < k92], [family[k92], nrho_om, family[k92+1]],
               [family[i] for i in picks if i > k92 + 1])

function member_json(o)
    rp, ra = secondary_distance_range(o)
    return (x0 = o.x0[1], z0 = o.x0[3], vy0 = o.x0[5], period = o.period,
            period_days = days(o.period), C = OrbitalMechanics.jacobi_constant(o),
            stability = OrbitalMechanics.stability_index(o),
            perilune_km = km(rp), apolune_km = km(ra), is_9_2 = o === nrho_om)
end
println("tabulating ", length(members), " members ...")
write_json(joinpath(DATA, "halo_family.json"), (
    provenance = provenance("export_orbits.jl"),
    note = "Southern L2 halo family of the Earth-Moon CR3BP from OrbitalMechanics.halo_family (pseudo-arclength continuation from the planar Lyapunov bifurcation), stopped when perilune is 300 km above the lunar surface; members picked evenly in arclength of (x0, z0, ydot0), plus the 9:2 member from orbit_with_period. States are perpendicular xz-plane crossings at apolune.",
    bifurcation_x0 = halo_bifurcation(sys, :L2).x0[1],
    members = member_json.(members),
))

# ---------------------------------------------------------------- reference orbit

println("building HaloKeeping's reference orbit ...")
ref = reference_orbit()
T = ref.period
λ = floquet_multipliers(ref)
phases = collect(0:0.01:0.99)
write_json(joinpath(DATA, "reference_orbit.json"), (
    provenance = provenance("export_orbits.jl"),
    note = "HaloKeeping.reference_orbit(): the 9:2 southern L2 NRHO, multiple shooting (20 patch points) at the exact 9:2 period, Vern9 at 1e-13. The first state is the apolune crossing of the xz-plane.",
    x0 = collect(ref.states[1]), period = T, period_days = days(T),
    patch_times = ref.times, patch_states = [collect(x) for x in ref.states],
    perilune_km = km(perilune_radius(ref)), apolune_km = km(apolune_radius(ref)),
    jacobi = HaloKeeping.jacobi_constant(ref), stability_index = HaloKeeping.stability_index(ref),
    floquet_abs = abs.(λ),
    true_anomaly = (phase = phases, deg = [true_anomaly(ref, p * T) for p in phases]),
    nrho_orbitalmechanics_x0 = collect(nrho_om.x0), nrho_orbitalmechanics_period = nrho_om.period,
))

# ---------------------------------------------------------------- goldens

println("reference trajectories ...")
ts = collect(range(0, T; length = 201))
ref_states = [collect(state_at(ref, t)) for t in ts]
# ten revolutions from apolune (for the long-term Jacobi and closure checks the browser
# integrates the same initial state; this is the Julia trajectory at each apolune)
ten = [collect(propagate(ref.states[1], k * T)) for k in 1:10]
Φhalf = stm_between(ref, 0.0, T / 2)
Φfull = HaloKeeping.monodromy(ref)

gold_members = map(members[round.(Int, range(1, length(members); length = 5))]) do o
    tt = collect(range(0, o.period; length = 17))
    (x0 = collect(o.x0), period = o.period, C = OrbitalMechanics.jacobi_constant(o),
     times = tt, states = [collect(propagate(o.x0, t)) for t in tt])
end

write_json(joinpath(FIXTURES, "orbits_golden.json"), (
    provenance = provenance("export_orbits.jl"),
    mu = μ,
    lagrange = [[p.x, p.y, p.z] for p in lp],
    lagrange_C = [p.C for p in lp],
    reference = (x0 = collect(ref.states[1]), period = T, times = ts, states = ref_states,
                 jacobi = HaloKeeping.jacobi_constant(ref), apolune_states_10 = ten),
    stm_half = Matrix(Φhalf), stm_full = Matrix(Φfull),
    members = gold_members,
))
println("done")
