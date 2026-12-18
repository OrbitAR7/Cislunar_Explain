const nf = new Map<string, Intl.NumberFormat>();

export function num(value: number, digits = 0): string {
  if (!Number.isFinite(value)) return '—';
  const key = String(digits);
  let f = nf.get(key);
  if (!f) {
    f = new Intl.NumberFormat('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
    nf.set(key, f);
  }
  return f.format(value);
}

/** Significant figures, plain notation where reasonable. */
export function sig(value: number, digits = 3): string {
  if (!Number.isFinite(value)) return '—';
  if (value === 0) return '0';
  const a = Math.abs(value);
  if (a >= 1e5 || a < 1e-3) {
    const [m, e] = value.toExponential(digits - 1).split('e');
    return `${m}×10${superscript(Number(e))}`;
  }
  return Number(value.toPrecision(digits)).toLocaleString('en-US', { maximumSignificantDigits: digits });
}

export function superscript(n: number): string {
  const map: Record<string, string> = { '-': '⁻', '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹' };
  return String(n)
    .split('')
    .map((c) => map[c] ?? c)
    .join('');
}

export function km(value: number, digits = 0): string {
  return `${num(value, digits)} km`;
}

/** Days and hours: "3 d 04 h", or hours with one decimal below a day. */
export function duration(days: number): string {
  if (!Number.isFinite(days)) return '—';
  if (Math.abs(days) < 1) return `${num(days * 24, 1)} h`;
  const d = Math.floor(days);
  const hh = Math.floor((days - d) * 24);
  return `${d} d ${String(hh).padStart(2, '0')} h`;
}

/** Value with a 95% interval: "0.835 [0.829, 0.841]". */
export function ci(v: { value: number; lo?: number; hi?: number } | null | undefined, digits = 3): string {
  if (!v) return '—';
  return v.lo === undefined ? num(v.value, digits) : `${num(v.value, digits)} [${num(v.lo, digits)}, ${num(v.hi!, digits)}]`;
}
