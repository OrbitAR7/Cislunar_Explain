# Shared helpers for the export scripts: a small JSON writer, provenance, paths.

using LinearAlgebra, Dates
import Pkg

const APP = normpath(joinpath(@__DIR__, "..", ".."))
const DATA = joinpath(APP, "src", "data")
const FIXTURES = joinpath(APP, "tests", "fixtures")
mkpath(DATA); mkpath(FIXTURES)

# ---------------------------------------------------------------- tiny JSON writer
# (the pattern of ConjunctionLab.jl's exporter: no JSON dependency)

json(x::Nothing) = "null"
json(x::Bool) = x ? "true" : "false"
json(x::Integer) = string(x)
json(x::AbstractFloat) = isfinite(x) ? repr(Float64(x)) : "null"
json(x::AbstractString) = "\"" * escape_string(x) * "\""
json(x::Symbol) = json(String(x))
json(x::AbstractVector) = "[" * join(json.(x), ",") * "]"
json(x::Tuple) = json(collect(x))
json(x::AbstractMatrix) = json([collect(r) for r in eachrow(x)])
json(x::NamedTuple) = "{" * join(["$(json(String(k))):$(json(v))" for (k, v) in pairs(x)], ",") * "}"
json(x::AbstractDict) = "{" * join(["$(json(string(k))):$(json(v))" for (k, v) in x], ",") * "}"

"Round to `d` significant digits (for display data only; goldens keep full precision)."
sig(x::Real, d = 10) = x == 0 || !isfinite(x) ? Float64(x) : round(Float64(x); sigdigits = d)

function write_json(path, data)
    open(path, "w") do io
        write(io, json(data))
        write(io, "\n")
    end
    println("wrote ", relpath(path, APP), " (", round(filesize(path) / 1024; digits = 1), " KB)")
end

# ---------------------------------------------------------------- provenance

"The git revision each source package was loaded from (from the Manifest)."
function source_revisions()
    out = Dict{String,String}()
    for d in values(Pkg.dependencies())
        if d.name in ("OrbitalMechanics", "HaloKeeping", "LiouvilleMixtures", "EstimationToolkit")
            out[d.name] = d.git_revision === nothing ? "unknown" : string(d.git_revision)
        end
    end
    return out
end

provenance(script) = (script = "export/julia/" * script, julia = string(VERSION),
                      generated = Dates.format(now(UTC), "yyyy-mm-dd HH:MM") * " UTC",
                      sources = source_revisions())

# ---------------------------------------------------------------- results rows

"""
    md_table(path, after) -> Vector{Vector{String}}

The rows of the first markdown table in `path` that follows a line containing
`after` (header and separator removed), cells stripped.
"""
function md_table(path, after)
    lines = readlines(path)
    i = findfirst(l -> occursin(after, l), lines)
    i === nothing && error("'$after' not found in $path")
    j = findnext(l -> startswith(l, "|"), lines, i)
    rows = Vector{Vector{String}}()
    k = j + 2
    while k <= length(lines) && startswith(lines[k], "|")
        push!(rows, strip.(split(strip(lines[k], '|'), '|')))
        k += 1
    end
    return rows
end

"Provenance line (the last italic line beginning with *commit) of a results row file."
function row_provenance(path)
    l = findlast(l -> startswith(l, "*commit") || startswith(l, "*Commit"), readlines(path))
    return l === nothing ? "" : strip(readlines(path)[l], '*')
end

"Value and optional 95% interval from a cell like `0.835 [0.829, 0.841]` or `—`."
function parse_ci(s)
    s = strip(s)
    (s == "—" || s == "-" || isempty(s)) && return nothing
    m = match(r"^([-+0-9.eE]+)(?:\s*\[([-+0-9.eE]+),\s*([-+0-9.eE]+)\])?", s)
    m === nothing && error("cannot parse '$s'")
    v = parse(Float64, m[1])
    return m[2] === nothing ? (value = v,) : (value = v, lo = parse(Float64, m[2]), hi = parse(Float64, m[3]))
end
