// Draws what a probe read, as a line in its lane.

import { LOGIC_HIGH, LOGIC_LOW } from '../engine/sim/chips';

/** Readings in the order they were taken: each holds from its time till the next one's. */
export interface Readings {
  t: ArrayLike<number>;
  v: ArrayLike<number>;
}

/** Where a lane has high, low and in between, on the canvas. */
export interface Levels {
  high: number;
  low: number;
  middle: number;
}

/** How many of the times in `t`, which are in order, have come by `at`. */
export function comeBy(t: ArrayLike<number>, at: number): number {
  let lo = 0;
  let hi = t.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (t[mid] <= at) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * A lane in its probe's colour: high at the top, low at the bottom, in between half way, highs shaded, loose dashed
 * through the middle. Readings closer together than a pixel are drawn as one: a line as tall as they reached, and as
 * much shade as they were high. Zoomed right out there can be tens of thousands of them on the screen.
 */
export function drawTrace(
  g: CanvasRenderingContext2D,
  { t, v }: Readings,
  start: number,
  end: number,
  xOf: (t: number) => number,
  { high, low, middle }: Levels,
  color: string,
): void {
  const yOf = (volts: number): number => (volts >= LOGIC_HIGH ? high : volts <= LOGIC_LOW ? low : middle);
  const right = xOf(end);
  /** Where reading `k` starts and stops. */
  const from = (k: number): number => Math.max(0, xOf(t[k]));
  const to = (k: number): number => Math.min(right, k + 1 < t.length ? xOf(t[k + 1]) : right);
  let k = Math.max(0, comeBy(t, start) - 1);
  if (!(t[k] <= end)) return;
  const loose: [number, number][] = [];
  g.fillStyle = `${color}1f`;
  g.strokeStyle = color;
  g.lineWidth = 1.5;
  g.lineJoin = 'miter';
  g.beginPath();
  let drawing = false;
  let lastX = -Infinity;
  for (; k < t.length && t[k] <= end; k++) {
    const x0 = from(k);
    let x1 = to(k);
    if (x1 < 0) continue;
    if (!Number.isFinite(v[k])) {
      loose.push([x0, x1]);
      drawing = false;
      continue;
    }
    let y = yOf(v[k]);
    if (!drawing) g.moveTo(x0, y);
    else g.lineTo(x0, y);
    drawing = true;
    let shade = v[k] >= LOGIC_HIGH ? x1 - x0 : 0;
    let [top, bottom] = [y, y];
    const first = k;
    while (k + 1 < t.length && t[k + 1] <= end && Number.isFinite(v[k + 1]) && to(k + 1) - x0 < 1) {
      k++;
      const next = to(k);
      y = yOf(v[k]);
      if (v[k] >= LOGIC_HIGH) shade += next - x1;
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      x1 = next;
    }
    if (shade > 0) g.fillRect(x0, high, shade, low - high);
    if (k > first) {
      g.lineTo(x0, top);
      g.lineTo(x0, bottom);
      g.lineTo(x0, y);
    }
    if (x1 - lastX >= 0.5 || k + 1 >= t.length) g.lineTo(x1, y);
    lastX = x1;
  }
  g.stroke();
  if (!loose.length) return;
  g.strokeStyle = '#7b756b';
  g.setLineDash([3, 3]);
  g.beginPath();
  for (const [a, b] of loose) {
    g.moveTo(a, middle);
    g.lineTo(b, middle);
  }
  g.stroke();
  g.setLineDash([]);
}
