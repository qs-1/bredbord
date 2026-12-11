// Wires between pins on one sheet: a search over the grid (A*) that runs wires straight, turns as
// little as it can, never lays a wire along another net's, crosses another net only straight across,
// and never stops or turns on one. A net grows as a tree: each pin is joined to the nearest point of
// what's already wired. A pin that can't be reached without a long detour isn't wired at all: the
// sheet labels it with its net's name instead.

import { DX, DY, G, type Dir } from './symbols';

// What a grid point holds: nothing (0), or
/** another net's wire runs straight through, left to right: it can be crossed going up or down. */
const PASS_H = 1;
const PASS_V = 2;
/** A pin end, a bend, an end or a junction: nothing else may touch it. */
const FIXED = 3;
/** Two nets cross here: no third, and neither may join here. */
const CROSS = 4;

const STEP = 1;
const BEND = 3;
const CROSSING = 5;
/** Running right alongside something: allowed, but wires keep a step clear where they can. */
const HUG = 0.6;

export interface PinEnd {
  x: number;
  y: number;
  dir: Dir;
}

/** A wire as the points where it turns, in sheet units. */
export type Polyline = [number, number][];

export class Router {
  readonly cols: number;
  readonly rows: number;
  private readonly blocked: Uint8Array;
  private readonly net: Int32Array;
  private readonly kind: Uint8Array;
  private readonly pinEnd: Uint8Array;
  /** The net whose wiring so far reaches each point: only those points can be joined. */
  private readonly tree: Int32Array;
  private readonly hEdge: Int32Array;
  private readonly vEdge: Int32Array;
  // Search scratch, reused.
  private readonly cost: Float32Array;
  private readonly from: Int32Array;
  private readonly seen: Uint32Array;
  private stamp = 0;

  constructor(width: number, height: number) {
    this.cols = Math.floor(width / G) + 1;
    this.rows = Math.floor(height / G) + 1;
    const n = this.cols * this.rows;
    this.blocked = new Uint8Array(n);
    this.net = new Int32Array(n).fill(-1);
    this.kind = new Uint8Array(n);
    this.pinEnd = new Uint8Array(n);
    this.tree = new Int32Array(n).fill(-1);
    this.hEdge = new Int32Array(n).fill(-1);
    this.vEdge = new Int32Array(n).fill(-1);
    this.cost = new Float32Array(n * 4);
    this.from = new Int32Array(n * 4);
    this.seen = new Uint32Array(n * 4);
  }

  private at(x: number, y: number): number {
    const gx = Math.round(x / G);
    const gy = Math.round(y / G);
    if (gx < 0 || gy < 0 || gx >= this.cols || gy >= this.rows) return -1;
    return gy * this.cols + gx;
  }

  /** Keeps wires off a box (a symbol's body, its words). Grid points on its edge count. */
  block(x0: number, y0: number, x1: number, y1: number): void {
    const gx0 = Math.max(0, Math.ceil(x0 / G - 1e-6));
    const gy0 = Math.max(0, Math.ceil(y0 / G - 1e-6));
    const gx1 = Math.min(this.cols - 1, Math.floor(x1 / G + 1e-6));
    const gy1 = Math.min(this.rows - 1, Math.floor(y1 / G + 1e-6));
    for (let y = gy0; y <= gy1; y++) for (let x = gx0; x <= gx1; x++) this.blocked[y * this.cols + x] = 1;
  }

  /** Whether any grid point in the box is taken. */
  isClear(x0: number, y0: number, x1: number, y1: number): boolean {
    const gx0 = Math.max(0, Math.ceil(x0 / G - 1e-6));
    const gy0 = Math.max(0, Math.ceil(y0 / G - 1e-6));
    const gx1 = Math.min(this.cols - 1, Math.floor(x1 / G + 1e-6));
    const gy1 = Math.min(this.rows - 1, Math.floor(y1 / G + 1e-6));
    if (gx0 > gx1 || gy0 > gy1) return true;
    for (let y = gy0; y <= gy1; y++)
      for (let x = gx0; x <= gx1; x++) {
        const i = y * this.cols + x;
        if (this.blocked[i] || this.net[i] !== -1) return false;
      }
    return true;
  }

  /** A pin's end: its net may start or join there; no other net comes near it. */
  addPin(p: PinEnd, net: number): void {
    const i = this.at(p.x, p.y);
    if (i < 0) return;
    this.blocked[i] = 0;
    this.net[i] = net;
    this.kind[i] = FIXED;
    this.pinEnd[i] = 1;
  }

  /** A net's first pin: what the rest of it is wired to. */
  addRoot(p: PinEnd, net: number): void {
    const i = this.at(p.x, p.y);
    if (i >= 0) this.tree[i] = net;
  }

  /** How many wires (and a pin's lead) meet at a point of `net`. */
  private degree(i: number, net: number): number {
    const c = this.cols;
    let d = this.pinEnd[i];
    if (this.hEdge[i] === net) d++;
    if (i % c > 0 && this.hEdge[i - 1] === net) d++;
    if (this.vEdge[i] === net) d++;
    if (i >= c && this.vEdge[i - c] === net) d++;
    return d;
  }

  private edge(i: number, dir: Dir): number {
    switch (dir) {
      case 0:
        return this.hEdge[i];
      case 2:
        return this.hEdge[i - 1];
      case 1:
        return this.vEdge[i];
      case 3:
        return this.vEdge[i - this.cols];
    }
  }

  private setEdge(i: number, dir: Dir, net: number): void {
    if (dir === 0) this.hEdge[i] = net;
    else if (dir === 2) this.hEdge[i - 1] = net;
    else if (dir === 1) this.vEdge[i] = net;
    else this.vEdge[i - this.cols] = net;
  }

  /** Whether a point is close beside something a wire should keep clear of. */
  private crowded(i: number, axisH: boolean, net: number): boolean {
    const c = this.cols;
    const sides = axisH ? [i - c, i + c] : [i - 1, i + 1];
    for (const s of sides) {
      if (s < 0 || s >= this.net.length) continue;
      if (this.blocked[s]) return true;
      const n = this.net[s];
      if (n !== -1 && n !== net) return true;
    }
    return false;
  }

  /**
   * Wires `start` to the net's wiring so far (or to `target` when there is none yet). Returns the
   * wire, or null when no wire within `maxSteps` steps reaches.
   */
  connect(
    start: PinEnd,
    net: number,
    box: { x0: number; y0: number; x1: number; y1: number },
    maxSteps: number,
  ): Polyline | null {
    const c = this.cols;
    const s = this.at(start.x, start.y);
    if (s < 0) return null;
    const stamp = ++this.stamp;
    const heap = new Heap();
    const bx0 = Math.round(box.x0 / G);
    const by0 = Math.round(box.y0 / G);
    const bx1 = Math.round(box.x1 / G);
    const by1 = Math.round(box.y1 / G);
    const h = (i: number): number => {
      const x = i % c;
      const y = (i - x) / c;
      return Math.max(0, bx0 - x, x - bx1) + Math.max(0, by0 - y, y - by1);
    };
    const first = s * 4 + start.dir;
    this.seen[first] = stamp;
    this.cost[first] = 0;
    this.from[first] = -1;
    heap.push(first, h(s));
    let goal = -1;
    let expansions = 0;
    while (heap.size) {
      const state = heap.pop();
      const i = state >> 2;
      const arrived = (state & 3) as Dir;
      const g = this.cost[state];
      if (this.tree[i] === net && i !== s) {
        goal = state;
        break;
      }
      if (g + h(i) > maxSteps) break;
      if (++expansions > 60000) break;
      // On another net's wire: straight across only.
      const crossing = i !== s && this.net[i] !== -1 && this.net[i] !== net;
      for (let d = 0 as Dir; d < 4; d = (d + 1) as Dir) {
        if (d === ((arrived + 2) & 3)) continue;
        if (crossing && d !== arrived) continue;
        const x = (i % c) + DX[d];
        const y = Math.floor(i / c) + DY[d];
        if (x < 0 || y < 0 || x >= c || y >= this.rows) continue;
        const j = y * c + x;
        if (this.blocked[j]) continue;
        if (this.edge(i, d) !== -1) continue;
        const axisH = d === 0 || d === 2;
        const other = this.net[j];
        let step = STEP + (d !== arrived ? BEND : 0);
        if (other === net) {
          // Joining what's wired: not at a point already meeting three ways, and not onto a crossing.
          // Its own pins not wired yet are in the way like anything else.
          if (this.tree[j] !== net || this.kind[j] === CROSS || this.degree(j, net) >= 3) continue;
          const total = g + step + (this.pinEnd[j] && this.degree(j, net) >= 2 ? 4 : 0);
          const st = j * 4 + d;
          if (this.seen[st] !== stamp || total < this.cost[st]) {
            this.seen[st] = stamp;
            this.cost[st] = total;
            this.from[st] = state;
            heap.push(st, total);
          }
          continue;
        }
        if (other !== -1) {
          const k = this.kind[j];
          if (!((k === PASS_H && !axisH) || (k === PASS_V && axisH))) continue;
          step += CROSSING;
        } else if (this.crowded(j, axisH, net)) step += HUG;
        const total = g + step;
        const st = j * 4 + d;
        if (this.seen[st] !== stamp || total < this.cost[st]) {
          this.seen[st] = stamp;
          this.cost[st] = total;
          this.from[st] = state;
          heap.push(st, total + h(j));
        }
      }
    }
    if (goal < 0) return null;
    // Walk back, then mark the wire on the grid.
    const states: number[] = [];
    for (let st = goal; st >= 0; st = this.from[st]) states.push(st);
    states.reverse();
    const points: number[] = states.map((st) => st >> 2);
    const dirs: Dir[] = states.map((st) => (st & 3) as Dir);
    for (let k = 1; k < points.length; k++) this.setEdge(points[k - 1], dirs[k], net);
    const line: Polyline = [];
    for (let k = 0; k < points.length; k++) {
      const i = points[k];
      const last = k === points.length - 1;
      const bend = !last && k > 0 && dirs[k + 1] !== dirs[k];
      const end = k === 0 || last;
      if (this.net[i] === -1) {
        this.net[i] = net;
        this.kind[i] = end || bend ? FIXED : dirs[k] === 0 || dirs[k] === 2 ? PASS_H : PASS_V;
      } else if (this.net[i] !== net) {
        this.kind[i] = CROSS;
      } else {
        this.kind[i] = FIXED;
      }
      if (this.kind[i] !== CROSS) this.tree[i] = net;
      if (end || bend) line.push([(i % c) * G, Math.floor(i / c) * G]);
    }
    return line;
  }

  /** Points of `net` where three or more wires meet: they get a dot. */
  junctions(net: number): [number, number][] {
    const out: [number, number][] = [];
    for (let i = 0; i < this.net.length; i++) {
      if (this.net[i] === net && this.degree(i, net) >= 3)
        out.push([(i % this.cols) * G, Math.floor(i / this.cols) * G]);
    }
    return out;
  }
}

/** A binary heap of states by priority. */
class Heap {
  private readonly items: number[] = [];
  private readonly keys: number[] = [];
  get size(): number {
    return this.items.length;
  }
  push(item: number, key: number): void {
    const a = this.items;
    const k = this.keys;
    let i = a.length;
    a.push(item);
    k.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= key) break;
      a[i] = a[p];
      k[i] = k[p];
      i = p;
    }
    a[i] = item;
    k[i] = key;
  }
  pop(): number {
    const a = this.items;
    const k = this.keys;
    const top = a[0];
    const item = a.pop()!;
    const key = k.pop()!;
    const n = a.length;
    if (n) {
      let i = 0;
      for (;;) {
        let m = 2 * i + 1;
        if (m >= n) break;
        if (m + 1 < n && k[m + 1] < k[m]) m++;
        if (k[m] >= key) break;
        a[i] = a[m];
        k[i] = k[m];
        i = m;
      }
      a[i] = item;
      k[i] = key;
    }
    return top;
  }
}
