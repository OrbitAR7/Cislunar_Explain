#!/usr/bin/env julia
# Uncertainty on the 9:2 NRHO, for chapter 3, from LiouvilleMixtures.jl.
#
#     julia --project=export/julia -t auto export/julia/export_uncertainty.jl
#
# Writes
#   src/data/uncertainty.json
#     - the NRHO of LiouvilleMixtures' test problem (initial state at apolune, period);
#     - the priors s × (10 km, 10 cm/s) per axis, s = 0.1, 1, 10, as in its
#       reversibility study (scripts/e1_reversibility.jl);
#     - the exact negentropy J(t) over three revolutions from the 5⁶ Gauss-Hermite rule,
#       computed here with the same steps as that script's negentropy_series_gh;
#     - the 31-component Gaussian mixture of its state-space look-ahead policy
#       (HorizonSplit, τ = 0, cap 31), split at release looking ahead to the first
#       perilune, as in scripts/e4_accuracy.jl; the browser propagates each component
#       by its own mean and state transition matrix, as the package does;
#     - numbers quoted from results/rows (E1, E2, E4) with their provenance lines.
#   tests/fixtures/uncertainty_golden.json
#     - 32 particles drawn here and propagated to the first perilune and to apolune;
#     - 2000 particles at the first perilune, with their sample-covariance negentropy;
#     - the mixture propagated to the first perilune by the package's policy code.

include(joinpath(@__DIR__, "common.jl"))
using LiouvilleMixtures
using Random, Statistics, StaticArrays

const LM = LiouvilleMixtures
nrho = t2_nrho()
model = nrho.model
sys = model.system
T = nrho.period
Lstar, Vstar = sys.l_star, sys.l_star / sys.t_star
scaled_prior(s, σr, σv) = Diagonal([fill((s * σr)^2, 3); fill((s * σv)^2, 3)])
prior(s) = scaled_prior(s, 10 / Lstar, 1e-4 / Vstar)
const PRIORS = [0.1, 1.0, 10.0]

# Same function as LiouvilleMixtures/scripts/common.jl (not part of the package API)
function negentropy_series_gh(p, P0, ts; n = 5)
    Ξ, W = gauss_hermite_tensor(6, n)
    S0 = Matrix(cholesky(Symmetric(Matrix(P0))).L)
    clouds = propagate_samples(p.model, p.x0 .+ S0 * Ξ, ts)
    lin = propagate_tensors(p.model, p.x0, last(ts); order = 1, saveat = ts)
    return map(eachindex(ts)) do k
        H = S0 \ (symplectic_inverse(p.model, lin.Φ[k]) * (clouds[k] .- lin.x[k]))
        logdet_quadrature_cov(H, W) / 2
    end
end

# time grid: uniform over three revolutions, refined around each perilune
ts = sort(unique(vcat(collect(range(0, 3T; length = 241)[2:end]),
                      [T / 2 + k * T + d for k in 0:2 for d in range(-0.04T, 0.04T; length = 33)])))
println("Gauss-Hermite negentropy series (", length(ts), " epochs × ", length(PRIORS), " priors) ...")
Jgh = Dict(s => negentropy_series_gh(nrho, prior(s), ts) for s in PRIORS)

# ---------------------------------------------------------------- mixture (P3, cap 31)
println("splitting the prior into the look-ahead mixture ...")
pol = HorizonSplit(0.0; max_components = 31)
prior_gm = GaussianMixture(nrho.x0, prior(1.0))
gm0 = first(LM._decide_splits(pol, model, prior_gm, T / 2))
gm_peri = propagate_policy(pol, model, prior_gm, [T / 2])[1]
println("  ", ncomponents(gm0), " components")
mixture_json(gm) = (w = gm.w, m = [collect(x) for x in gm.m], P = [Matrix(P) for P in gm.P])

# ---------------------------------------------------------------- quoted results
lmdir = pkgdir(LiouvilleMixtures)
rows(f) = joinpath(lmdir, "results", "rows", f)
e1 = md_table(rows("E1.md"), "(a) 9:2 NRHO")
e1_nrho = [(s = parse(Float64, r[1]), J_perilune = parse(Float64, r[2]), reversible_fraction = parse(Float64, r[4]),
            J_1rev = parse(Float64, r[5]), J_2rev = parse(Float64, r[6]), J_3rev = parse(Float64, r[7])) for r in e1]
e4 = md_table(rows("E4.md"), "| case | policy")
function e4_value(case, policy, K)
    r = only(filter(r -> startswith(r[1], case) && r[2] == policy, e4))
    for part in split(r[3], ';')
        m = match(r"K = (\d+): (.+)$", strip(part))
        m !== nothing && parse(Int, m[1]) == K && return parse_ci(m[2])
    end
    error("no K = $K for $case / $policy")
end
kl = [(case = c, label = lab,
       linear = e4_value(c, "P0 linear", 1),
       moment_matched = e4_value(c, "moment-matched Gaussian (= J)", 1),
       mixture31 = e4_value(c, "P3 horizon, state", 31))
      for (c, lab) in (("T2 NRHO, first perilune", "first perilune"), ("T2 NRHO, apolune", "apolune, one revolution"))]
e2 = md_table(rows("E2.md"), "| schedule | refit rule")
peri = only(filter(r -> r[1] == "at perilune" && startswith(r[2], "exact"), e2))
impact = match(r"([0-9.]+) \[([0-9.]+), ([0-9.]+)\] \(([0-9.]+) T\)", peri[7])
apo = only(filter(r -> r[1] == "every T" && startswith(r[2], "exact"), e2))

write_json(joinpath(DATA, "uncertainty.json"), (
    provenance = provenance("export_uncertainty.jl"),
    x0 = collect(nrho.x0), period = T,
    priors = [(s = s, sigma_r_km = 10s, sigma_v_mps = 0.1s, diag = diag(prior(s))) for s in PRIORS],
    negentropy = (times = ts, J = Dict(string(s) => Jgh[s] for s in PRIORS),
                  note = "Exact negentropy of the propagated prior from a 5^6 Gauss-Hermite rule, the method of LiouvilleMixtures' reversibility study, recomputed on this time grid."),
    mixture = merge(mixture_json(gm0), (t = 0.0, policy = "HorizonSplit (state-space look-ahead), tau = 0, cap 31, one decision at release looking ahead to the first perilune; prior s = 1")),
    quoted = (
        reversibility = e1_nrho, reversibility_provenance = row_provenance(rows("E1.md")),
        kl = kl, kl_provenance = row_provenance(rows("E4.md")),
        perilune_refit_impact = (value = parse(Float64, impact[1]), lo = parse(Float64, impact[2]),
                                 hi = parse(Float64, impact[3]), refit_epoch_T = parse(Float64, impact[4]),
                                 volume_3T = peri[4]),
        apolune_refit_volume_3T = apo[4],
        refit_provenance = row_provenance(rows("E2.md")),
    ),
))

# ---------------------------------------------------------------- goldens
println("golden particles ...")
P0 = prior(1.0)
X32 = sample_gaussian(Xoshiro(2026), collect(nrho.x0), P0, 32)
X32p = propagate_samples(model, X32, [T / 2, T])
X2k = sample_gaussian(Xoshiro(7), collect(nrho.x0), P0, 2000)
X2kp = propagate_samples(model, X2k, T / 2)
Jsample = 0.5 * (logdet(cov(X2kp'; corrected = true)) - logdet(Matrix(P0)))
lin = propagate_tensors(model, nrho.x0, T / 2; order = 1)

write_json(joinpath(FIXTURES, "uncertainty_golden.json"), (
    provenance = provenance("export_uncertainty.jl"),
    x0 = collect(nrho.x0), period = T, P0_diag = diag(P0),
    particles = (initial = [collect(c) for c in eachcol(X32)],
                 perilune = [collect(c) for c in eachcol(X32p[1])],
                 apolune = [collect(c) for c in eachcol(X32p[2])]),
    cloud_perilune = [collect(c) for c in eachcol(X2kp)],
    cloud_perilune_J = Jsample,
    linear_perilune = (x = collect(lin.x[end]), Phi = Matrix(lin.Φ[end])),
    mixture_perilune = mixture_json(gm_peri),
    J_gh_perilune = Jgh[1.0][argmin(abs.(ts .- T / 2))],
))
println("done")
