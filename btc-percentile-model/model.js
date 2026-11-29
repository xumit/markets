/* Bitcoin percentile model engine.
   Anchor: quantile regression of ln(price) on ln(block height) at percentile tau.
   Below anchor: z = r.  Above: z = r / S(h), S(h) = 1 - tanh(h/H)^alpha.
   H chosen to minimise pinball loss of the implied top band (default p99.9). */
(function (root) {
  function quantile(arr, q) {
    const a = Float64Array.from(arr).sort();
    const pos = (a.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
    return a[lo] + (a[hi] - a[lo]) * (pos - lo);
  }
  function golden(f, a, b, iters) {
    const g = (Math.sqrt(5) - 1) / 2;
    let c = b - g * (b - a), d = a + g * (b - a), fc = f(c), fd = f(d);
    for (let i = 0; i < iters; i++) {
      if (fc < fd) { b = d; d = c; fd = fc; c = b - g * (b - a); fc = f(c); }
      else { a = c; c = d; fc = fd; d = a + g * (b - a); fd = f(d); }
    }
    return (a + b) / 2;
  }
  function pinball(e, tau) { return e >= 0 ? tau * e : (tau - 1) * e; }

  // Quantile regression y = a + n x. Profile out the intercept (it is the tau-quantile of y - n x).
  function qr(x, y, tau) {
    const N = x.length, res = new Float64Array(N);
    const loss = n => {
      for (let i = 0; i < N; i++) res[i] = y[i] - n * x[i];
      const a = quantile(res, tau); let s = 0;
      for (let i = 0; i < N; i++) s += pinball(res[i] - a, tau);
      return s;
    };
    const n = golden(loss, 2, 10, 70);
    for (let i = 0; i < N; i++) res[i] = y[i] - n * x[i];
    return { a: quantile(res, tau), n };
  }

  function S(h, H, alpha) { return 1 - Math.pow(Math.tanh(h / H), alpha); }

  // data: {h:[], p:[]} for the fit sample. opts: tau, alpha, top, H (optional fixed)
  function fit(h, p, opts) {
    const tau = opts.tau, alpha = opts.alpha, top = opts.top || 0.999;
    const N = h.length, x = new Float64Array(N), y = new Float64Array(N);
    for (let i = 0; i < N; i++) { x[i] = Math.log(h[i]); y[i] = Math.log(p[i]); }
    const { a, n } = qr(x, y, tau);
    const r = new Float64Array(N);
    for (let i = 0; i < N; i++) r[i] = y[i] - a - n * x[i];
    const zOf = H => { const z = new Float64Array(N);
      for (let i = 0; i < N; i++) z[i] = r[i] > 0 ? r[i] / S(h[i], H, alpha) : r[i]; return z; };
    const lossH = lh => {
      const H = Math.exp(lh), z = zOf(H), q = quantile(z, top); let s = 0;
      for (let i = 0; i < N; i++) { const line = q > 0 ? q * S(h[i], H, alpha) : q; s += pinball(r[i] - line, top); }
      return s / N;
    };
    let H = opts.H;
    if (!H) { // coarse grid then golden refine (robust to flat regions)
      const lo = Math.log(2e5), hi = Math.log(5e7); let best = lo, bv = Infinity;
      for (let k = 0; k <= 48; k++) { const lh = lo + (hi - lo) * k / 48, v = lossH(lh); if (v < bv) { bv = v; best = lh; } }
      const st = (hi - lo) / 48;
      H = Math.exp(golden(lossH, Math.max(lo, best - st), Math.min(hi, best + st), 40));
    }
    const z = zOf(H), zs = Float64Array.from(z).sort();
    return { a, n, H, alpha, tau, zs,
      zq: pct => quantile(zs, pct / 100),
      anchor: hh => Math.exp(a + n * Math.log(hh)),
      zAt: (hh, price) => { const rr = Math.log(price) - a - n * Math.log(hh); return rr > 0 ? rr / S(hh, H, alpha) : rr; },
      band: function (hh, pct) { const q = this.zq(pct), A = this.anchor(hh); return q > 0 ? A * Math.exp(q * S(hh, H, alpha)) : A * Math.exp(q); },
      pctOf: function (hh, price) { const zz = this.zAt(hh, price); let lo = 0, hi = zs.length;
        while (lo < hi) { const m = (lo + hi) >> 1; if (zs[m] < zz) lo = m + 1; else hi = m; } return 100 * lo / zs.length; }
    };
  }
  root.BPM = { fit, quantile, S };
  if (typeof module !== 'undefined') module.exports = root.BPM;
})(typeof window !== 'undefined' ? window : globalThis);
