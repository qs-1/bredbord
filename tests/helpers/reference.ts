// A second, plain way of working out the same circuits, to check the stepped solver against: trapezoidal steps of one
// length, far shorter than it needs, every equation solved in full each time. Slow, and nothing in it is shared
// with what it checks.

const VT = 0.02585;

export type Element =
  | { k: 'r'; a: number; b: number; ohms: number }
  | { k: 'v'; a: number; ohms: number; at: (t: number) => number }
  | { k: 'c'; a: number; b: number; farads: number }
  | { k: 'd'; a: number; b: number; is: number; slope: number }
  | { k: 'q'; c: number; b: number; e: number; is: number; bf: number; br: number };

/** Net 0 is 0 V. Voltages of net `out` over `from`..`to`, `h` apart. */
export function reference(nets: number, els: Element[], h: number, from: number, to: number, out: number): number[] {
  const n = nets - 1;
  const x = new Float64Array(nets);
  const mem = els.map(() => ({ v: 0, i: 0, j: 0.5, r: -1 }));
  const A = Array.from({ length: n }, () => new Float64Array(n + 1));
  const seen: number[] = [];
  const steps = Math.round(to / h);
  for (let s = 1; s <= steps; s++) {
    const t = s * h;
    // The first few steps backward Euler: a trapezoidal one would ring for ever on where it starts.
    const two = s > 4 ? 2 : 1;
    for (let pass = 0; ; pass++) {
      if (pass > 300) throw new Error(`no balance at ${t}`);
      for (const row of A) row.fill(0);
      for (let i = 0; i < n; i++) A[i][i] = 1e-12;
      const g = (r: number, a: number, b: number, s: number): void => {
        if (!r) return;
        if (a) A[r - 1][a - 1] += s;
        if (b) A[r - 1][b - 1] -= s;
      };
      const across = (a: number, b: number, s: number, i: number): void => {
        g(a, a, b, s);
        g(b, a, b, -s);
        if (a) A[a - 1][n] -= i;
        if (b) A[b - 1][n] += i;
      };
      let moved = 0;
      els.forEach((e, k) => {
        const m = mem[k];
        if (e.k === 'r') across(e.a, e.b, 1 / e.ohms, 0);
        else if (e.k === 'v') across(e.a, 0, 1 / e.ohms, -e.at(t) / e.ohms);
        else if (e.k === 'c') {
          const s = (two * e.farads) / h;
          across(e.a, e.b, s, -s * m.v - (two === 2 ? m.i : 0));
        } else {
          const curve = (v: number, was: number, slope: number): number => {
            const next = v - was > slope ? was + slope * Math.log(1 + (v - was) / slope) : v;
            moved = Math.max(moved, Math.abs(next - was));
            return next;
          };
          if (e.k === 'd') {
            m.j = curve(x[e.a] - x[e.b], m.j, e.slope);
            const i = e.is * Math.exp(m.j / e.slope);
            across(e.a, e.b, i / e.slope, i - e.is - (i / e.slope) * m.j);
          } else {
            m.j = curve(x[e.b] - x[e.e], m.j, VT);
            m.r = curve(x[e.b] - x[e.c], m.r, VT);
            const [f, r] = [e.is * Math.exp(m.j / VT), e.is * Math.exp(m.r / VT)];
            across(e.b, e.e, f / VT / e.bf, (f - e.is) / e.bf - (f / VT / e.bf) * m.j);
            across(e.b, e.c, r / VT / e.br, (r - e.is) / e.br - (r / VT / e.br) * m.r);
            const i = f - r - (f / VT) * m.j + (r / VT) * m.r;
            for (const [row, sign] of [
              [e.c, 1],
              [e.e, -1],
            ]) {
              g(row, e.b, e.e, (sign * f) / VT);
              g(row, e.b, e.c, (-sign * r) / VT);
              if (row) A[row - 1][n] -= sign * i;
            }
          }
        }
      });
      gauss(A, n);
      for (let i = 0; i < n; i++) {
        moved = Math.max(moved, Math.abs(A[i][n] - x[i + 1]));
        x[i + 1] = A[i][n];
      }
      if (moved < 1e-9) break;
    }
    els.forEach((e, k) => {
      if (e.k !== 'c') return;
      const m = mem[k];
      const v = x[e.a] - x[e.b];
      m.i = ((v - m.v) * two * e.farads) / h - (two === 2 ? m.i : 0);
      m.v = v;
    });
    if (t >= from - h / 2) seen.push(x[out]);
  }
  return seen;
}

function gauss(A: Float64Array[], n: number): void {
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < n; r++) {
      const f = r === c ? 0 : A[r][c] / A[c][c];
      if (f) for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k];
    }
  }
  for (let i = 0; i < n; i++) A[i][n] /= A[i][i];
}

/** The fundamental's height in readings evenly spaced over whole turns, and how much else there is beside it. */
export function tone(v: number[], perTurn: number): { height: number; distortion: number; middle: number } {
  const h: number[] = [];
  for (let k = 1; k <= 9; k++) {
    let [a, b] = [0, 0];
    v.forEach((x, i) => {
      a += x * Math.cos((2 * Math.PI * k * i) / perTurn);
      b += x * Math.sin((2 * Math.PI * k * i) / perTurn);
    });
    h.push((2 / v.length) * Math.hypot(a, b));
  }
  const middle = v.reduce((s, x) => s + x, 0) / v.length;
  return { height: h[0], distortion: Math.hypot(...h.slice(1)) / h[0], middle };
}
