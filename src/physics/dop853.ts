/* eslint-disable no-loss-of-precision -- coefficients are quoted to the digits of the published code */
/**
 * DOP853: the explicit Runge-Kutta method of order 8 with embedded error estimators of
 * orders 5 and 3, and dense output of order 7, of Hairer, Nørsett and Wanner, "Solving
 * Ordinary Differential Equations I", 2nd ed. (Springer, 1993), section II.10. Coefficients
 * from Hairer's Fortran code dop853.f (the same values as SciPy's port).
 *
 * The integrator is written for systems of any dimension on Float64Array states, with no
 * allocation inside the step loop.
 */

export type Rhs = (t: number, y: Float64Array, dy: Float64Array) => void;

// --- coefficients ------------------------------------------------------------------------

const C = [
  0, 0.526001519587677318785587544488e-1, 0.789002279381515978178381316732e-1, 0.118350341907227396726757197510,
  0.281649658092772603273242802490, 0.333333333333333333333333333333, 0.25, 0.307692307692307692307692307692,
  0.651282051282051282051282051282, 0.6, 0.857142857142857142857142857142, 1, 1, 0.1, 0.2, 0.777777777777777777777777777778,
];

// A[i] lists a_{i,0..i-1}
const A: number[][] = [
  [],
  [5.26001519587677318785587544488e-2],
  [1.97250569845378994544595329183e-2, 5.91751709536136983633785987549e-2],
  [2.95875854768068491816892993775e-2, 0, 8.87627564304205475450678981324e-2],
  [2.41365134159266685502369798665e-1, 0, -8.84549479328286085344864962717e-1, 9.24834003261792003115737966543e-1],
  [3.7037037037037037037037037037e-2, 0, 0, 1.70828608729473871279604482173e-1, 1.25467687566822425016691814123e-1],
  [3.7109375e-2, 0, 0, 1.70252211019544039314978060272e-1, 6.02165389804559606850219397283e-2, -1.7578125e-2],
  [
    3.70920001185047927108779319836e-2, 0, 0, 1.70383925712239993810214054705e-1, 1.07262030446373284651809199168e-1,
    -1.53194377486244017527936158236e-2, 8.27378916381402288758473766002e-3,
  ],
  [
    6.24110958716075717114429577812e-1, 0, 0, -3.36089262944694129406857109825, -8.68219346841726006818189891453e-1,
    2.75920996994467083049415600797e1, 2.01540675504778934086186788979e1, -4.34898841810699588477366255144e1,
  ],
  [
    4.77662536438264365890433908527e-1, 0, 0, -2.48811461997166764192642586468, -5.90290826836842996371446475743e-1,
    2.12300514481811942347288949897e1, 1.52792336328824235832596922938e1, -3.32882109689848629194453265587e1,
    -2.03312017085086261358222928593e-2,
  ],
  [
    -9.3714243008598732571704021658e-1, 0, 0, 5.18637242884406370830023853209, 1.09143734899672957818500254654,
    -8.14978701074692612513997267357, -1.85200656599969598641566180701e1, 2.27394870993505042818970056734e1,
    2.49360555267965238987089396762, -3.0467644718982195003823669022,
  ],
  [
    2.27331014751653820792359768449, 0, 0, -1.05344954667372501984066689879e1, -2.00087205822486249909675718444,
    -1.79589318631187989172765950534e1, 2.79488845294199600508499808837e1, -2.85899827713502369474065508674,
    -8.87285693353062954433549289258, 1.23605671757943030647266201528e1, 6.43392746015763530355970484046e-1,
  ],
];

const B = [
  5.42937341165687622380535766363e-2, 0, 0, 0, 0, 4.45031289275240888144113950566, 1.89151789931450038304281599044,
  -5.8012039600105847814672114227, 3.1116436695781989440891606237e-1, -1.52160949662516078556178806805e-1,
  2.01365400804030348374776537501e-1, 4.47106157277725905176885569043e-2,
];

// error estimators: E3 is B - BHH (third-order), E5 the fifth-order one
const BHH = [0.244094488188976377952755905512, 0.733846688281611857341361741547, 0.220588235294117647058823529412e-1];
const E5 = [
  0.1312004499419488073250102996e-1, 0, 0, 0, 0, -0.1225156446376204440720569753e1, -0.4957589496572501915214079952,
  0.1664377182454986536961530415e1, -0.350328848749973681688648729e0, 0.3341791187130174790297318841, 0.8192320648511571246570742613e-1,
  -0.2235530786388629525884427845e-1,
];

// dense output: stages 14..16 and the d coefficients
const A14 = [
  5.61675022830479523392909219681e-2, 0, 0, 0, 0, 0, 2.53500210216624811088794765333e-1, -2.46239037470802489917441475441e-1,
  -1.24191423263816360469010140626e-1, 1.5329179827876569731206322685e-1, 8.20105229563468988491666602057e-3,
  7.56789766054569976138603589584e-3, -8.298e-3,
];
const A15 = [
  3.18346481635021405060768473261e-2, 0, 0, 0, 0, 2.83009096723667755288322961402e-2, 5.35419883074385676223797384372e-2,
  -5.49237485713909884646569340306e-2, 0, 0, -1.08347328697249322858509316994e-4, 3.82571090835658412954920192323e-4,
  -3.40465008687404560802977114492e-4, 1.41312443674632500278074618366e-1,
];
const A16 = [
  -4.28896301583791923408573538692e-1, 0, 0, 0, 0, -4.69762141536116384314449447206, 7.68342119606259904184240953878,
  4.06898981839711007970213554331, 3.56727187455281109270669543021e-1, 0, 0, 0, -1.39902416515901462129418009734e-3,
  2.9475147891527723389556272149, -9.15095847217987001081870187138,
];
const D4 = [
  -0.84289382761090128651353491142e1, 0, 0, 0, 0, 0.56671495351937776962531783590, -0.30689499459498916912797304727e1,
  0.23846676565120698287728149680e1, 0.21170345824450282767155149946e1, -0.87139158377797299206789907490,
  0.22404374302607882758541771650e1, 0.63157877876946881815570249290, -0.88990336451333310820698117400e-1,
  0.18148505520854727256656404962e2, -0.91946323924783554000451984436e1, -0.44360363875948939664310572000e1,
];
const D5 = [
  0.10427508642579134603413151009e2, 0, 0, 0, 0, 0.24228349177525818288430175319e3, 0.16520045171727028198505394887e3,
  -0.37454675472269020279518312152e3, -0.22113666853125306036270938578e2, 0.77334326684722638389603898808e1,
  -0.30674084731089398182061213626e2, -0.93321305264302278729567221706e1, 0.15697238121770843886131091075e2,
  -0.31139403219565177677282850411e2, -0.93529243588444783865713862664e1, 0.35816841486394083752465898540e2,
];
const D6 = [
  0.19985053242002433820987653617e2, 0, 0, 0, 0, -0.38703730874935176555105901742e3, -0.18917813819516756882830838328e3,
  0.52780815920542364900561016686e3, -0.11573902539959630126141871134e2, 0.68812326946963000169666922661e1,
  -0.10006050966910838403183860980e1, 0.77771377980534432092869265740, -0.27782057523535084065932004339e1,
  -0.60196695231264120758267380846e2, 0.84320405506677161018159903784e2, 0.11992291136182789328035130030e2,
];
const D7 = [
  -0.25693933462703749003312586129e2, 0, 0, 0, 0, -0.15418974869023643374053993627e3, -0.23152937917604549567536039109e3,
  0.35763911791061412378285349910e3, 0.93405324183624310003907691704e2, -0.37458323136451633156875139351e2,
  0.10409964950896230045147246184e3, 0.29840293426660503123344363579e2, -0.43533456590011143754432175058e2,
  0.96324553959188282948394950600e2, -0.39177261675615439165231486172e2, -0.14972683625798562581422125276e3,
];

export interface Dop853Options {
  rtol?: number;
  atol?: number;
  /** initial step; chosen automatically if omitted */
  h0?: number;
  /** largest step allowed */
  hmax?: number;
  maxSteps?: number;
}

/** Coefficients of the order-7 interpolant over the last accepted step. */
export class DenseStep {
  t0 = 0;
  h = 0;
  readonly r: Float64Array[]; // r[0..7], each of length n
  constructor(n: number) {
    this.r = Array.from({ length: 8 }, () => new Float64Array(n));
  }
  /** Writes y(t) for t in [t0, t0 + h] into out. */
  evaluate(t: number, out: Float64Array): void {
    const s = (t - this.t0) / this.h;
    const s1 = 1 - s;
    const r = this.r;
    for (let i = 0; i < out.length; i++) {
      out[i] =
        r[0]![i]! + s * (r[1]![i]! + s1 * (r[2]![i]! + s * (r[3]![i]! + s1 * (r[4]![i]! + s * (r[5]![i]! + s1 * (r[6]![i]! + s * r[7]![i]!))))));
    }
  }
}

/**
 * A stepper that can be advanced one accepted step at a time; the state and the dense
 * interpolant of the last step stay available. Used for long or interactive runs.
 */
export class Dop853 {
  readonly n: number;
  t: number;
  readonly y: Float64Array;
  h: number;
  rtol: number;
  atol: number;
  hmax: number;
  nfev = 0;
  naccept = 0;
  nreject = 0;
  readonly dense: DenseStep;
  private readonly k: Float64Array[];
  private readonly ytmp: Float64Array;
  private readonly ynew: Float64Array;
  private facold = 1e-4;
  private readonly f: Rhs;

  constructor(f: Rhs, t0: number, y0: ArrayLike<number>, opts: Dop853Options = {}) {
    this.f = f;
    this.n = y0.length;
    this.t = t0;
    this.y = Float64Array.from(y0);
    this.rtol = opts.rtol ?? 1e-12;
    this.atol = opts.atol ?? 1e-12;
    this.hmax = opts.hmax ?? Infinity;
    this.k = Array.from({ length: 16 }, () => new Float64Array(this.n));
    this.ytmp = new Float64Array(this.n);
    this.ynew = new Float64Array(this.n);
    this.dense = new DenseStep(this.n);
    this.f(this.t, this.y, this.k[0]!);
    this.nfev++;
    this.h = opts.h0 ?? 0;
  }

  /** Hairer's initial step size heuristic (HINIT), for direction sign(dir). */
  private initialStep(dir: number): number {
    const n = this.n;
    const y = this.y;
    const f0 = this.k[0]!;
    let dnf = 0;
    let dny = 0;
    for (let i = 0; i < n; i++) {
      const sk = this.atol + this.rtol * Math.abs(y[i]!);
      dnf += (f0[i]! / sk) ** 2;
      dny += (y[i]! / sk) ** 2;
    }
    let h = dnf <= 1e-10 || dny <= 1e-10 ? 1e-6 : Math.sqrt(dny / dnf) * 0.01;
    h = Math.min(h, this.hmax);
    const y1 = this.ytmp;
    for (let i = 0; i < n; i++) y1[i] = y[i]! + dir * h * f0[i]!;
    const f1 = this.k[1]!;
    this.f(this.t + dir * h, y1, f1);
    this.nfev++;
    let der2 = 0;
    for (let i = 0; i < n; i++) {
      const sk = this.atol + this.rtol * Math.abs(y[i]!);
      der2 += ((f1[i]! - f0[i]!) / sk) ** 2;
    }
    der2 = Math.sqrt(der2) / h;
    const der12 = Math.max(Math.abs(der2), Math.sqrt(dnf));
    const h1 = der12 <= 1e-15 ? Math.max(1e-6, Math.abs(h) * 1e-3) : (0.01 / der12) ** (1 / 8);
    return Math.min(100 * Math.abs(h), h1, this.hmax);
  }

  /**
   * Takes one accepted step towards tEnd (never past it). Returns false if tEnd is
   * already reached. Throws if the step size underflows.
   */
  step(tEnd: number): boolean {
    const dir = Math.sign(tEnd - this.t);
    if (dir === 0) return false;
    const n = this.n;
    const k = this.k;
    const y = this.y;
    const ytmp = this.ytmp;
    const ynew = this.ynew;
    if (this.h === 0) this.h = this.initialStep(dir);
    let h = Math.min(Math.abs(this.h), this.hmax);
    for (;;) {
      if (Math.abs(tEnd - this.t) <= h * (1 + 1e-12)) h = Math.abs(tEnd - this.t);
      const hs = dir * h;
      if (h < 1e-14 * Math.max(1, Math.abs(this.t))) throw new Error(`DOP853: step size underflow at t = ${this.t}`);
      // stages 2..12
      for (let s = 1; s < 12; s++) {
        const a = A[s]!;
        for (let i = 0; i < n; i++) {
          let acc = 0;
          for (let j = 0; j < s; j++) {
            const aj = a[j]!;
            if (aj !== 0) acc += aj * k[j]![i]!;
          }
          ytmp[i] = y[i]! + hs * acc;
        }
        this.f(this.t + C[s]! * hs, ytmp, k[s]!);
      }
      this.nfev += 11;
      // 8th-order solution: k[3] holds the stage at c=1 (12th stage, index 11)
      for (let i = 0; i < n; i++) {
        let acc = 0;
        for (let j = 0; j < 12; j++) {
          const bj = B[j]!;
          if (bj !== 0) acc += bj * k[j]![i]!;
        }
        ynew[i] = y[i]! + hs * acc;
      }
      // error estimate (Hairer's combined 5th/3rd-order norm)
      let err = 0;
      let err2 = 0;
      for (let i = 0; i < n; i++) {
        const sk = this.atol + this.rtol * Math.max(Math.abs(y[i]!), Math.abs(ynew[i]!));
        let e5 = 0;
        for (let j = 0; j < 12; j++) {
          const ej = E5[j]!;
          if (ej !== 0) e5 += ej * k[j]![i]!;
        }
        let bsum = 0;
        for (let j = 0; j < 12; j++) {
          const bj = B[j]!;
          if (bj !== 0) bsum += bj * k[j]![i]!;
        }
        const e3 = bsum - BHH[0]! * k[0]![i]! - BHH[1]! * k[8]![i]! - BHH[2]! * k[11]![i]!;
        err2 += (e3 / sk) ** 2;
        err += (e5 / sk) ** 2;
      }
      let deno = err + 0.01 * err2;
      if (deno <= 0) deno = 1;
      const errNorm = (h * err) / Math.sqrt(n * deno);
      // step size control (Hairer: safety 0.9, beta 0, fac1 0.333, fac2 6)
      const fac11 = errNorm ** (1 / 8);
      let fac = fac11 / this.facold ** 0;
      fac = Math.max(1 / 6, Math.min(1 / 0.333, fac / 0.9));
      if (errNorm <= 1) {
        this.facold = Math.max(errNorm, 1e-4);
        this.naccept++;
        // derivative at the new point (stage 13 of the next step, FSAL-like)
        const f13 = k[12]!;
        this.f(this.t + hs, ynew, f13);
        this.nfev++;
        this.prepareDense(hs, f13);
        this.t = Math.abs(tEnd - (this.t + hs)) <= 1e-15 * Math.max(1, Math.abs(tEnd)) ? tEnd : this.t + hs;
        y.set(ynew);
        k[0]!.set(f13);
        this.h = Math.min(h / fac, this.hmax);
        return true;
      }
      this.nreject++;
      h = h / Math.min(1 / 0.333, fac11 / 0.9);
    }
  }

  private prepareDense(hs: number, f13: Float64Array): void {
    const n = this.n;
    const k = this.k;
    const y = this.y;
    const ynew = this.ynew;
    const r = this.dense.r;
    const ytmp = this.ytmp;
    this.dense.t0 = this.t;
    this.dense.h = hs;
    for (let i = 0; i < n; i++) {
      r[0]![i] = y[i]!;
      const ydiff = ynew[i]! - y[i]!;
      r[1]![i] = ydiff;
      const bspl = hs * k[0]![i]! - ydiff;
      r[2]![i] = bspl;
      r[3]![i] = ydiff - hs * f13[i]! - bspl;
    }
    for (let i = 0; i < n; i++) {
      let d4 = 0;
      let d5 = 0;
      let d6 = 0;
      let d7 = 0;
      for (const j of [0, 5, 6, 7, 8, 9, 10, 11]) {
        const kj = k[j]![i]!;
        d4 += D4[j]! * kj;
        d5 += D5[j]! * kj;
        d6 += D6[j]! * kj;
        d7 += D7[j]! * kj;
      }
      // the stage at c = 1 enters through f13 (index 12)
      d4 += D4[12]! * f13[i]!;
      d5 += D5[12]! * f13[i]!;
      d6 += D6[12]! * f13[i]!;
      d7 += D7[12]! * f13[i]!;
      r[4]![i] = d4;
      r[5]![i] = d5;
      r[6]![i] = d6;
      r[7]![i] = d7;
    }
    // three extra stages for the dense output
    const extra = [A14, A15, A16];
    const cs = [C[13]!, C[14]!, C[15]!];
    for (let e = 0; e < 3; e++) {
      const a = extra[e]!;
      for (let i = 0; i < n; i++) {
        let acc = 0;
        for (let j = 0; j < a.length; j++) {
          const aj = a[j]!;
          if (aj === 0) continue;
          acc += aj * (j === 12 ? f13[i]! : k[j]![i]!);
        }
        ytmp[i] = y[i]! + hs * acc;
      }
      this.f(this.t + cs[e]! * hs, ytmp, k[13 + e]!);
    }
    this.nfev += 3;
    for (let i = 0; i < n; i++) {
      const k14 = k[13]![i]!;
      const k15 = k[14]![i]!;
      const k16 = k[15]![i]!;
      r[4]![i] = hs * (r[4]![i]! + D4[13]! * k14 + D4[14]! * k15 + D4[15]! * k16);
      r[5]![i] = hs * (r[5]![i]! + D5[13]! * k14 + D5[14]! * k15 + D5[15]! * k16);
      r[6]![i] = hs * (r[6]![i]! + D6[13]! * k14 + D6[14]! * k15 + D6[15]! * k16);
      r[7]![i] = hs * (r[7]![i]! + D7[13]! * k14 + D7[14]! * k15 + D7[15]! * k16);
    }
  }

  /** Integrates to tEnd (the state is then exactly at tEnd). */
  integrateTo(tEnd: number, maxSteps = 1_000_000): void {
    let steps = 0;
    while (this.t !== tEnd) {
      this.step(tEnd);
      if (++steps > maxSteps) throw new Error('DOP853: too many steps');
    }
  }
}

/** Integrates y' = f(t, y) from t0 to t1 and returns y(t1). */
export function integrate(f: Rhs, y0: ArrayLike<number>, t0: number, t1: number, opts: Dop853Options = {}): Float64Array {
  const s = new Dop853(f, t0, y0, opts);
  s.integrateTo(t1, opts.maxSteps);
  return Float64Array.from(s.y);
}

/**
 * Integrates and samples the solution at the (sorted) times `ts` from the dense output.
 * Returns one Float64Array per time.
 */
export function integrateDense(f: Rhs, y0: ArrayLike<number>, t0: number, ts: readonly number[], opts: Dop853Options = {}): Float64Array[] {
  const s = new Dop853(f, t0, y0, opts);
  const out: Float64Array[] = [];
  let i = 0;
  while (i < ts.length && ts[i] === t0) out[i++] = Float64Array.from(y0);
  const tEnd = ts[ts.length - 1] ?? t0;
  while (i < ts.length) {
    s.step(tEnd);
    while (i < ts.length && (ts[i]! - s.t) * Math.sign(tEnd - t0) <= 0) {
      const o = new Float64Array(s.n);
      if (ts[i] === s.t) o.set(s.y);
      else s.dense.evaluate(ts[i]!, o);
      out[i++] = o;
    }
  }
  return out;
}
