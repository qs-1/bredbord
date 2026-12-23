// The ways a circuit with several capacitors can move by itself. Resistors and capacitors alone only ever settle, and
// a symmetric matrix says how (`jacobi` in electrical.ts); an amplifier among them makes it lopsided, and the voltages
// can ring, or grow. This finds the modes of any small matrix: Hessenberg form, then the shifted QR of EISPACK's hqr2.

export interface Modes {
  /** Each mode's eigenvalue. Two that ring come as a pair, one after the other, `im` positive on the first. */
  re: Float64Array;
  im: Float64Array;
  /** Their vectors as columns, each of length 1: a pair's are the real and imaginary parts of the first one's. */
  V: Float64Array;
}

const EPS = 2 ** -52;

/** The modes of the n × n matrix `A`, row by row, which is left alone. */
export function eigen(A: Float64Array, n: number): Modes {
  const H = A.slice();
  const V = new Float64Array(n * n);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) V[i * n + i] = 1;
  hessenberg(H, V, n);
  schur(H, V, re, im, n);
  backSubstitute(H, V, re, im, n);
  for (let j = 0; j < n; j++) {
    const pair = im[j] > 0 && j + 1 < n;
    let size = 0;
    for (let i = 0; i < n; i++) size = Math.hypot(size, V[i * n + j], pair ? V[i * n + j + 1] : 0);
    if (size) {
      for (let i = 0; i < n; i++) {
        V[i * n + j] /= size;
        if (pair) V[i * n + j + 1] /= size;
      }
    }
    if (pair) j++;
  }
  return { re, im, V };
}

/** Householder reflections until everything below the first subdiagonal is 0; V keeps count of them. */
function hessenberg(H: Float64Array, V: Float64Array, n: number): void {
  const u = new Float64Array(n);
  for (let m = 1; m < n - 1; m++) {
    let norm = 0;
    for (let i = m; i < n; i++) norm = Math.hypot(norm, H[i * n + m - 1]);
    if (norm === 0) continue;
    if (H[m * n + m - 1] > 0) norm = -norm;
    for (let i = m; i < n; i++) u[i] = H[i * n + m - 1];
    u[m] -= norm;
    let uu = 0;
    for (let i = m; i < n; i++) uu += u[i] * u[i];
    if (uu === 0) continue;
    for (let j = 0; j < n; j++) {
      let s = 0;
      for (let i = m; i < n; i++) s += u[i] * H[i * n + j];
      s *= 2 / uu;
      for (let i = m; i < n; i++) H[i * n + j] -= s * u[i];
    }
    for (const M of [H, V]) {
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (let j = m; j < n; j++) s += M[i * n + j] * u[j];
        s *= 2 / uu;
        for (let j = m; j < n; j++) M[i * n + j] -= s * u[j];
      }
    }
    for (let i = m + 1; i < n; i++) H[i * n + m - 1] = 0;
  }
}

/** Double-shifted QR steps until H is made of 1 × 1 blocks (a mode) and 2 × 2 ones (a pair that rings). */
function schur(H: Float64Array, V: Float64Array, re: Float64Array, im: Float64Array, n: number): void {
  let size = 0;
  for (let i = 0; i < n; i++) for (let j = Math.max(i - 1, 0); j < n; j++) size += Math.abs(H[i * n + j]);
  let end = n - 1;
  let shifted = 0;
  let tries = 0;
  while (end >= 0) {
    let l = end;
    for (; l > 0; l--) {
      const s = Math.abs(H[(l - 1) * n + l - 1]) + Math.abs(H[l * n + l]) || size;
      if (Math.abs(H[l * n + l - 1]) < EPS * s) break;
    }
    if (l > 0) H[l * n + l - 1] = 0;
    if (l === end) {
      H[end * n + end] += shifted;
      re[end] = H[end * n + end];
      im[end] = 0;
      end--;
      tries = 0;
      continue;
    }
    let x = H[end * n + end];
    let y = H[(end - 1) * n + end - 1];
    let w = H[end * n + end - 1] * H[(end - 1) * n + end];
    if (l === end - 1) {
      pairOf(H, V, re, im, n, end, shifted);
      end -= 2;
      tries = 0;
      continue;
    }
    if (tries === 10 || tries === 20) {
      // It's going round in circles: shift it by something else.
      shifted += x;
      for (let i = 0; i <= end; i++) H[i * n + i] -= x;
      const s = Math.abs(H[end * n + end - 1]) + Math.abs(H[(end - 1) * n + end - 2]);
      x = y = 0.75 * s;
      w = -0.4375 * s * s;
    }
    if (++tries > 100) break;
    qrStep(H, V, n, l, end, x, y, w);
  }
}

/** The 2 × 2 block ending at `end`: two modes, turned until it's triangular, or a pair. */
function pairOf(
  H: Float64Array,
  V: Float64Array,
  re: Float64Array,
  im: Float64Array,
  n: number,
  end: number,
  shifted: number,
): void {
  const a = end - 1;
  H[end * n + end] += shifted;
  H[a * n + a] += shifted;
  const p = (H[a * n + a] - H[end * n + end]) / 2;
  const w = H[end * n + a] * H[a * n + end];
  const q = p * p + w;
  if (q < 0) {
    re[a] = re[end] = H[end * n + end] + p;
    im[a] = Math.sqrt(-q);
    im[end] = -im[a];
    return;
  }
  const z = p + (p >= 0 ? 1 : -1) * Math.sqrt(q);
  re[a] = H[end * n + end] + z;
  re[end] = z ? H[end * n + end] - w / z : re[a];
  im[a] = im[end] = 0;
  const r = Math.hypot(H[end * n + a], z);
  if (!r) return;
  const sn = H[end * n + a] / r;
  const cs = z / r;
  for (let j = a; j < n; j++) {
    const t = H[a * n + j];
    H[a * n + j] = cs * t + sn * H[end * n + j];
    H[end * n + j] = cs * H[end * n + j] - sn * t;
  }
  for (const [M, rows] of [
    [H, end + 1],
    [V, n],
  ] as const) {
    for (let i = 0; i < rows; i++) {
      const t = M[i * n + a];
      M[i * n + a] = cs * t + sn * M[i * n + end];
      M[i * n + end] = cs * M[i * n + end] - sn * t;
    }
  }
  H[end * n + a] = 0;
}

function qrStep(
  H: Float64Array,
  V: Float64Array,
  n: number,
  l: number,
  end: number,
  x: number,
  y: number,
  w: number,
): void {
  // Two small subdiagonals one after the other: it can start there.
  let m = end - 2;
  let [p, q, r] = [0, 0, 0];
  for (; m >= l; m--) {
    const z = H[m * n + m];
    const dx = x - z;
    const dy = y - z;
    p = (dx * dy - w) / H[(m + 1) * n + m] + H[m * n + m + 1];
    q = H[(m + 1) * n + m + 1] - z - dx - dy;
    r = H[(m + 2) * n + m + 1];
    const s = Math.abs(p) + Math.abs(q) + Math.abs(r);
    p /= s;
    q /= s;
    r /= s;
    if (m === l) break;
    const left = Math.abs(H[m * n + m - 1]) * (Math.abs(q) + Math.abs(r));
    const right = Math.abs(p) * (Math.abs(H[(m - 1) * n + m - 1]) + Math.abs(z) + Math.abs(H[(m + 1) * n + m + 1]));
    if (left < EPS * right) break;
  }
  for (let i = m + 2; i <= end; i++) {
    H[i * n + i - 2] = 0;
    if (i > m + 2) H[i * n + i - 3] = 0;
  }
  for (let k = m; k < end; k++) {
    const three = k !== end - 1;
    if (k !== m) {
      p = H[k * n + k - 1];
      q = H[(k + 1) * n + k - 1];
      r = three ? H[(k + 2) * n + k - 1] : 0;
      x = Math.abs(p) + Math.abs(q) + Math.abs(r);
      if (x === 0) continue;
      p /= x;
      q /= x;
      r /= x;
    }
    const s = (p < 0 ? -1 : 1) * Math.hypot(p, q, r);
    if (s === 0) continue;
    if (k !== m) H[k * n + k - 1] = -s * x;
    else if (l !== m) H[k * n + k - 1] = -H[k * n + k - 1];
    p += s;
    x = p / s;
    y = q / s;
    const z = r / s;
    q /= p;
    r /= p;
    for (let j = k; j < n; j++) {
      let t = H[k * n + j] + q * H[(k + 1) * n + j];
      if (three) {
        t += r * H[(k + 2) * n + j];
        H[(k + 2) * n + j] -= t * z;
      }
      H[k * n + j] -= t * x;
      H[(k + 1) * n + j] -= t * y;
    }
    for (const [M, rows] of [
      [H, Math.min(end, k + 3) + 1],
      [V, n],
    ] as const) {
      for (let i = 0; i < rows; i++) {
        let t = x * M[i * n + k] + y * M[i * n + k + 1];
        if (three) {
          t += z * M[i * n + k + 2];
          M[i * n + k + 2] -= t * r;
        }
        M[i * n + k] -= t;
        M[i * n + k + 1] -= t * q;
      }
    }
  }
}

/** The vectors of the triangle H has become, and by V those of the matrix it came from. */
function backSubstitute(H: Float64Array, V: Float64Array, re: Float64Array, im: Float64Array, n: number): void {
  let size = 0;
  for (const h of H) size = Math.max(size, Math.abs(h));
  const tiny = EPS * (size || 1);
  const X = new Float64Array(n * n);
  /** Row i of (H − λ)·x = 0 for the block's column(s), from the bottom up; complex throughout. */
  for (let j = n - 1; j >= 0; j--) {
    const pair = im[j] < 0;
    const [lr, li] = pair ? [re[j - 1], im[j - 1]] : [re[j], 0];
    const xr = new Float64Array(n);
    const xi = new Float64Array(n);
    let top = j;
    if (pair) {
      // The 2 × 2 block at the bottom, by its larger corner.
      const [a, b] = [j - 1, j];
      if (Math.abs(H[b * n + a]) >= Math.abs(H[a * n + b])) {
        [xr[b], xi[b]] = [1, 0];
        [xr[a], xi[a]] = [(lr - H[b * n + b]) / H[b * n + a], li / H[b * n + a]];
      } else {
        [xr[a], xi[a]] = [1, 0];
        [xr[b], xi[b]] = [(lr - H[a * n + a]) / H[a * n + b], li / H[a * n + b]];
      }
      top = a;
    } else xr[j] = 1;
    for (let i = top - 1; i >= 0; i--) {
      const lower = im[i] < 0;
      const rows = lower ? [i - 1, i] : [i];
      const sum = rows.map((row) => {
        let [sr, si] = [0, 0];
        for (let k = i + 1; k <= j; k++) {
          sr -= H[row * n + k] * xr[k];
          si -= H[row * n + k] * xi[k];
        }
        return [sr, si];
      });
      if (!lower) {
        [xr[i], xi[i]] = divide(sum[0][0], sum[0][1], H[i * n + i] - lr, -li, tiny);
      } else {
        // Two equations for a pair higher up, by Cramer's rule.
        const [a, b] = rows;
        const [aa, ab, ba, bb] = [H[a * n + a] - lr, H[a * n + b], H[b * n + a], H[b * n + b] - lr];
        const dr = aa * bb - li * li - ab * ba;
        const di = -li * (aa + bb);
        const [[ar, ai], [br, bi]] = sum;
        const floor = tiny * tiny;
        [xr[a], xi[a]] = divide(ar * bb + ai * li - ab * br, ai * bb - ar * li - ab * bi, dr, di, floor);
        [xr[b], xi[b]] = divide(aa * br + li * bi - ba * ar, aa * bi - li * br - ba * ai, dr, di, floor);
        i--;
      }
      let big = 0;
      for (let k = Math.max(0, i); k <= j; k++) big = Math.max(big, Math.abs(xr[k]), Math.abs(xi[k]));
      if (big > 1e100) for (let k = 0; k <= j; k++) [xr[k], xi[k]] = [xr[k] / big, xi[k] / big];
    }
    for (let i = 0; i < n; i++) {
      X[i * n + (pair ? j - 1 : j)] = xr[i];
      if (pair) X[i * n + j] = xi[i];
    }
    if (pair) j--;
  }
  const turned = V.slice();
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      let v = 0;
      for (let k = 0; k < n; k++) v += turned[i * n + k] * X[k * n + j];
      V[i * n + j] = v;
    }
  }
}

/** (a + bi) / (c + di), with the bottom kept off 0: two modes that are the same get vectors a hair apart. */
function divide(a: number, b: number, c: number, d: number, tiny: number): [number, number] {
  if (Math.hypot(c, d) < tiny) [c, d] = [tiny, 0];
  const s = c * c + d * d;
  return [(a * c + b * d) / s, (b * c - a * d) / s];
}
