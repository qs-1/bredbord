// Wires drawn along the same way lie side by side, touching, the way real jumpers pressed down on
// a board do, rather than piled on top of each other. Each wire is moved sideways, bit by bit along
// its length, as little as it takes to keep clear of the wires beside it; its ends stay in their
// holes, so a wire fans into its place in a bundle and out again at a slant. A bundle turning a
// corner turns together, each wire round the one inside it.
//
// This is the ordered-bundle idea used for metro maps and edge bundling: first settle, for each
// pair of wires that share a stretch, which side of the other each lies on (from the way they come
// in and go out of it, so they don't cross inside it), then push them apart to a wire's width.

/** A wire seen from above: evenly spaced points along it, in chunks with their bounds. */
export interface Samples {
  readonly x: Float64Array;
  readonly z: Float64Array;
  readonly step: number;
  readonly length: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly chunks: readonly { from: number; to: number; minX: number; maxX: number; minZ: number; maxZ: number }[];
}

/** Wires whose centres come closer than this, running alongside, are kept apart: a hole's pitch and a little. */
const NEAR = 2.8;
/** Closer than this to parallel counts as running alongside (cos 40°): wires fanning into a bundle are kept apart as they come in. */
const PARALLEL = Math.cos((40 * Math.PI) / 180);
/** How far sideways a wire moves per mm along it, at most, fanning in or out of a bundle. */
const FAN = 0.6;
/** The furthest a wire is moved sideways, mm. */
const MOST = 6;
/** How far past a shared stretch to look, mm, to see which way two wires go their own ways. */
const LOOK = 5;
/** Wires sharing less than this, mm, of one line are taken as crossing there, not lying together. */
const SHARED = 3;
/** Rounds of pushing wires apart, then more after their fans are rounded off. */
const ROUNDS = 60;
const MORE = 12;

/** Where one wire runs alongside a later one: its points `k`, the nearest place `s` (in points) on the other, and which side of it (along its left normal) the other lies on. */
interface PairContacts {
  k: Int32Array;
  s: Float64Array;
  /** The side voted for: wires already side by side keep theirs, wires on one line part the way they leave it. */
  side: Int8Array;
  /** Which stretch of the pair each point is on. */
  stretch: Int32Array;
  /** They lie closer than a wire's width somewhere, so they have to be moved apart. */
  tight: boolean;
}

/** Something standing up out of a hole that wires on the board go round, like a part's leg. */
export interface Post {
  readonly x: number;
  readonly z: number;
  readonly r: number;
}

/** Where a wire passes a post: its points `k`, the post, and which side of the wire (along its left normal) the post is on. */
interface PostContacts {
  k: Int32Array;
  post: Int32Array;
  side: Int8Array;
}

/** Each point's left normal, seen from above, going along the wire. */
interface Normals {
  x: Float64Array;
  z: Float64Array;
}

function normalsOf(w: Samples): Normals {
  const m = w.x.length;
  const x = new Float64Array(m);
  const z = new Float64Array(m);
  for (let k = 0; k < m; k++) {
    const a = Math.max(0, k - 1);
    const b = Math.min(m - 1, k + 1);
    const dx = w.x[b] - w.x[a];
    const dz = w.z[b] - w.z[a];
    const l = Math.hypot(dx, dz) || 1;
    x[k] = dz / l;
    z[k] = -dx / l;
  }
  return { x, z };
}

type Box = { minX: number; maxX: number; minZ: number; maxZ: number };
const near = (a: Box, b: Box, margin: number): boolean =>
  a.minX - margin <= b.maxX && b.minX - margin <= a.maxX && a.minZ - margin <= b.maxZ && b.minZ - margin <= a.maxZ;

/**
 * Moves wires apart sideways where they run together. Keeps what it worked out for pairs of wires
 * and for groups of wires that run together, so moving one wire only works out its own group again.
 */
export class Spreader {
  private normals = new WeakMap<Samples, Normals>();
  private pairs = new WeakMap<Samples, WeakMap<Samples, PairContacts | null>>();
  private groups = new Map<string, Float64Array[]>();
  /** Each wire's contacts with the posts, for the posts they were found among. */
  private passes = new WeakMap<Samples, { posts: string; c: PostContacts | null }>();
  /** The wires last spread, and how. */
  private lastKey = '';
  private lastOut: (Float64Array | null)[] = [];

  private normalsOf(w: Samples): Normals {
    let n = this.normals.get(w);
    if (!n) this.normals.set(w, (n = normalsOf(w)));
    return n;
  }

  /**
   * How far each wire is moved sideways (to its left, seen from above) at each of its points, so
   * wires lie `width` apart centre to centre where they run together; null for a wire that doesn't
   * move. `keys` name each wire's path; `skip` marks wires left as they are (leads up in the air).
   * Wires go round `posts`, like a part's legs standing in their holes, rather than through them.
   */
  spread(
    wires: readonly Samples[],
    keys: readonly string[],
    skip: readonly boolean[],
    width: number,
    posts: readonly Post[] = [],
  ): (Float64Array | null)[] {
    const postKey = posts.map((p) => `${p.x.toFixed(2)},${p.z.toFixed(2)},${p.r.toFixed(2)}`).join(';');
    const signature = `${width}#${postKey}#${keys.map((k, i) => (skip[i] ? `!${k}` : k)).join('|')}`;
    if (signature === this.lastKey) return this.lastOut;
    const use = wires.map((w, k) => !skip[k] && w.length > 2 * width && w.x.length > 2);
    const normals = wires.map((w, k) => (use[k] ? this.normalsOf(w) : null));

    // Pairs running alongside each other; only wires whose bounds come near can.
    const found: { i: number; j: number; c: PairContacts }[] = [];
    const byX = wires
      .map((_, k) => k)
      .filter((k) => use[k])
      .sort((a, b) => wires[a].minX - wires[b].minX || a - b);
    for (let a = 0; a < byX.length; a++) {
      const p = byX[a];
      for (let b = a + 1; b < byX.length && wires[byX[b]].minX - NEAR <= wires[p].maxX; b++) {
        const q = byX[b];
        if (!near(wires[p], wires[q], NEAR)) continue;
        const i = Math.min(p, q);
        const j = Math.max(p, q);
        let row = this.pairs.get(wires[i]);
        if (!row) this.pairs.set(wires[i], (row = new WeakMap()));
        let c = row.get(wires[j]);
        if (c === undefined) {
          c = contactsOf(wires[i], normals[i]!, wires[j], normals[j]!, width);
          row.set(wires[j], c);
        }
        if (c) found.push({ i, j, c });
      }
    }

    // Wires passing through a post.
    const passes = wires.map((w, k) => {
      if (!use[k] || !posts.length) return null;
      const was = this.passes.get(w);
      if (was && was.posts === postKey) return was.c;
      const c = postContactsOf(w, normals[k]!, posts, width);
      this.passes.set(w, { posts: postKey, c });
      return c;
    });

    // Wires lying on each other are moved apart together, as a group. Groups that come to push
    // into each other once spread out (a bundle widening into the wire a hole beside it) are joined
    // and moved apart together.
    const parent = wires.map((_, k) => k);
    const find = (k: number): number => {
      while (parent[k] !== k) k = parent[k] = parent[parent[k]];
      return k;
    };
    for (const { i, j, c } of found) if (c.tight) parent[find(i)] = find(j);
    const out: (Float64Array | null)[] = wires.map(() => null);
    const groups = new Map<string, Float64Array[]>();
    for (let round = 0; round < 4; round++) {
      const members = new Map<number, number[]>();
      const inner = new Map<number, typeof found>();
      for (const f of found) {
        const r = find(f.i);
        if (r !== find(f.j)) continue;
        let list = inner.get(r);
        if (!list) inner.set(r, (list = []));
        list.push(f);
        let m = members.get(r);
        if (!m) members.set(r, (m = []));
        m.push(f.i, f.j);
      }
      passes.forEach((c, k) => {
        if (!c) return;
        const r = find(k);
        let m = members.get(r);
        if (!m) members.set(r, (m = []));
        m.push(k);
      });
      out.fill(null);
      for (const [r, all] of members) {
        const list = [...new Set(all)].sort((a, b) => a - b);
        // The same wires in the same order run together the same way.
        const key = list.map((k) => (passes[k] ? `${keys[k]}@${postKey}` : keys[k])).join('|');
        let offsets = groups.get(key) ?? this.groups.get(key);
        if (!offsets) offsets = relax(wires, normals as Normals[], list, inner.get(r) ?? [], width, passes, posts);
        groups.set(key, offsets);
        list.forEach((k, m) => {
          if (offsets![m].some((v) => Math.abs(v) > 1e-3)) out[k] = offsets![m];
        });
      }
      // Wires of different groups now lying on each other.
      let joined = false;
      for (const { i, j, c } of found) {
        if (find(i) === find(j) || (!out[i] && !out[j])) continue;
        if (crowded(wires, normals as Normals[], out, i, j, c, width)) {
          parent[find(i)] = find(j);
          joined = true;
        }
      }
      if (!joined) break;
    }
    this.groups = groups;
    this.lastKey = signature;
    this.lastOut = out;
    return out;
  }
}

/** Whether wires i and j, moved by `off`, come closer than a wire's width minus a hair anywhere they run alongside. */
function crowded(
  wires: readonly Samples[],
  normals: readonly Normals[],
  off: readonly (Float64Array | null)[],
  i: number,
  j: number,
  c: PairContacts,
  width: number,
): boolean {
  for (let e = 0; e < c.k.length; e++) {
    if (gapAt(wires, normals, off[i], off[j], i, j, c.k[e], c.s[e], c.side[e]) < width - 0.15) return true;
  }
  return false;
}

/** How far wire j lies to the given side of wire i at i's point k, both moved by their offsets. */
function gapAt(
  wires: readonly Samples[],
  normals: readonly Normals[],
  oi: Float64Array | null,
  oj: Float64Array | null,
  i: number,
  j: number,
  k: number,
  s: number,
  side: number,
): number {
  const q = wires[j];
  const nq = normals[j];
  const f = Math.min(q.x.length - 2, Math.floor(s));
  const t = s - f;
  const w0 = 1 - t;
  const nix = normals[i].x[k];
  const niz = normals[i].z[k];
  const o = oj ? w0 * oj[f] + t * oj[f + 1] : 0;
  const qx = q.x[f] + (q.x[f + 1] - q.x[f]) * t + o * (w0 * nq.x[f] + t * nq.x[f + 1]);
  const qz = q.z[f] + (q.z[f + 1] - q.z[f]) * t + o * (w0 * nq.z[f] + t * nq.z[f + 1]);
  const px = wires[i].x[k] + (oi ? oi[k] : 0) * nix;
  const pz = wires[i].z[k] + (oi ? oi[k] : 0) * niz;
  return side * ((qx - px) * nix + (qz - pz) * niz);
}

/**
 * Where a wire passes close enough to a post to touch it, and which side of it the post stands on.
 * A wire right over a post goes round it on the side it was drawn a hair to, or else its left.
 */
function postContactsOf(w: Samples, nw: Normals, posts: readonly Post[], width: number): PostContacts | null {
  const ks: number[] = [];
  const ps: number[] = [];
  const sides: number[] = [];
  posts.forEach((p, e) => {
    const reach = p.r + width / 2;
    if (p.x < w.minX - reach || p.x > w.maxX + reach || p.z < w.minZ - reach || p.z > w.maxZ + reach) return;
    const at: number[] = [];
    let sum = 0;
    for (const c of w.chunks) {
      if (p.x < c.minX - reach || p.x > c.maxX + reach || p.z < c.minZ - reach || p.z > c.maxZ + reach) continue;
      for (let k = c.from; k <= c.to; k++) {
        if (at[at.length - 1] === k) continue;
        if (Math.hypot(p.x - w.x[k], p.z - w.z[k]) >= reach) continue;
        at.push(k);
        sum += (p.x - w.x[k]) * nw.x[k] + (p.z - w.z[k]) * nw.z[k];
      }
    }
    if (!at.length) return;
    // A wire coming up out of the post's own hole doesn't go round it.
    if (
      Math.hypot(p.x - w.x[0], p.z - w.z[0]) < p.r ||
      Math.hypot(p.x - w.x[w.x.length - 1], p.z - w.z[w.x.length - 1]) < p.r
    )
      return;
    const side = Math.abs(sum / at.length) > 0.02 ? Math.sign(sum) : -1;
    for (const k of at) {
      ks.push(k);
      ps.push(e);
      sides.push(side);
    }
  });
  if (!ks.length) return null;
  return { k: Int32Array.from(ks), post: Int32Array.from(ps), side: Int8Array.from(sides) };
}

/** Where wire p runs alongside wire q, near enough to need keeping apart, with the side q is kept on along each stretch. */
function contactsOf(p: Samples, np: Normals, q: Samples, nq: Normals, width: number): PairContacts | null {
  const m = p.x.length;
  const best = new Float64Array(m).fill(Infinity);
  const at = new Float64Array(m);
  const nearQ = p.chunks.filter((c) => near(c, q, NEAR));
  if (!nearQ.length) return null;
  const nearP = q.chunks.filter((c) => near(c, p, NEAR));
  for (const cp of nearQ) {
    for (const cq of nearP) {
      if (!near(cp, cq, NEAR)) continue;
      for (let k = cp.from; k <= cp.to; k++) {
        const x = p.x[k];
        const z = p.z[k];
        if (x < cq.minX - NEAR || x > cq.maxX + NEAR || z < cq.minZ - NEAR || z > cq.maxZ + NEAR) continue;
        for (let e = cq.from; e < cq.to; e++) {
          const ax = q.x[e];
          const az = q.z[e];
          const dx = q.x[e + 1] - ax;
          const dz = q.z[e + 1] - az;
          const len2 = dx * dx + dz * dz;
          const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2)) : 0;
          const ex = x - ax - t * dx;
          const ez = z - az - t * dz;
          const d2 = ex * ex + ez * ez;
          if (d2 < best[k]) {
            best[k] = d2;
            at[k] = e + t;
          }
        }
      }
    }
  }
  // Points near q and running alongside it, in stretches.
  const ks: number[] = [];
  const ss: number[] = [];
  const sides: number[] = [];
  const which: number[] = [];
  let stretches = 0;
  let stretch: { k: number; s: number }[] = [];
  const close = (): void => {
    if (!stretch.length) return;
    const side = sideOf(p, np, q, stretch, width);
    if (side !== 0) {
      // Every other point is close enough to keep two wires apart, and halves the work.
      for (let e = 0; e < stretch.length; e++) {
        if (e % 2 && e !== stretch.length - 1) continue;
        const c = stretch[e];
        ks.push(c.k);
        ss.push(c.s);
        sides.push(side);
        which.push(stretches);
      }
      stretches++;
    }
    stretch = [];
  };
  for (let k = 0; k < m; k++) {
    if (!(best[k] < NEAR * NEAR)) continue;
    const e = Math.min(q.x.length - 1, Math.round(at[k]));
    const along = Math.abs(np.x[k] * nq.x[e] + np.z[k] * nq.z[e]) >= PARALLEL;
    if (!along) continue;
    if (stretch.length && k - stretch[stretch.length - 1].k > 2) close();
    stretch.push({ k, s: at[k] });
  }
  close();
  if (!ks.length) return null;
  let tight = false;
  for (let e = 0; e < ks.length && !tight; e++) tight = best[ks[e]] < width * width;
  return {
    k: Int32Array.from(ks),
    s: Float64Array.from(ss),
    side: Int8Array.from(sides),
    stretch: Int32Array.from(which),
    tight,
  };
}

/**
 * Which side of wire p wire q lies on along a stretch they run together: 1 for p's left, -1 for its
 * right, 0 where they only cross there. Wires already side by side keep their sides. Wires on one
 * line take sides from the way they part beyond the stretch, so the one that turns off left first
 * lies on the left; where nothing settles it, the later wire goes on the left (or the right, the
 * same way on the board whichever way p runs).
 */
function sideOf(
  p: Samples,
  np: Normals,
  q: Samples,
  stretch: readonly { k: number; s: number }[],
  width: number,
): number {
  const at = (w: Samples, s: number): [number, number] => {
    const f = Math.max(0, Math.min(w.x.length - 1, s));
    const a = Math.min(w.x.length - 2, Math.floor(f));
    const t = f - a;
    return [w.x[a] + (w.x[a + 1] - w.x[a]) * t, w.z[a] + (w.z[a + 1] - w.z[a]) * t];
  };
  const lateral = (k: number, s: number, frame: number): number => {
    const [px, pz] = at(p, k);
    const [qx, qz] = at(q, s);
    return (qx - px) * np.x[frame] + (qz - pz) * np.z[frame];
  };
  const first = stretch[0];
  const last = stretch[stretch.length - 1];
  const a = lateral(first.k, first.s, first.k);
  const b = lateral(last.k, last.s, last.k);
  let overlap = 0;
  let sum = 0;
  for (const c of stretch) {
    const l = lateral(c.k, c.s, c.k);
    sum += l;
    if (Math.abs(l) < width) overlap++;
  }
  const mean = sum / stretch.length;
  // Crossing at a shallow angle: they swap sides, and only touch where they cross.
  if (Math.sign(a) !== Math.sign(b) && Math.abs(a) > width / 2 && Math.abs(b) > width / 2 && overlap * p.step < SHARED)
    return 0;
  if (Math.abs(mean) > width / 2 && Math.sign(a) === Math.sign(b)) return Math.sign(mean);
  // On one line: look past each end of the stretch to where they part.
  const way = last.s >= first.s ? 1 : -1;
  const lp = LOOK / p.step;
  const lq = LOOK / q.step;
  const before = lateral(first.k - lp, first.s - way * lq, first.k);
  const after = lateral(last.k + lp, last.s + way * lq, last.k);
  const v = before + after + mean;
  if (Math.abs(v) > 0.05) return Math.sign(v);
  const ux = np.x[first.k];
  return ux > 1e-6 || (Math.abs(ux) <= 1e-6 && np.z[first.k] > 0) ? 1 : -1;
}

/**
 * Pushes a group of wires apart where they run together, a little at a time, keeping each one's ends
 * in their holes and its fans no steeper than FAN. Hands back each member's sideways moves.
 */
function relax(
  wires: readonly Samples[],
  normals: readonly Normals[],
  list: readonly number[],
  pairs: readonly { i: number; j: number; c: PairContacts }[],
  width: number,
  passes: readonly (PostContacts | null)[] = [],
  posts: readonly Post[] = [],
): Float64Array[] {
  const index = new Map(list.map((k, m) => [k, m]));
  const off = list.map((k) => new Float64Array(wires[k].x.length));
  const offOf = (k: number): Float64Array => off[index.get(k)!];
  // Flattened contacts.
  let count = 0;
  for (const { c } of pairs) count += c.k.length;
  const ci = new Int32Array(count);
  const cj = new Int32Array(count);
  const oi: Float64Array[] = new Array(count);
  const oj: Float64Array[] = new Array(count);
  const ck = new Int32Array(count);
  const cs = new Float64Array(count);
  const side = new Int8Array(count);
  const vote = new Int8Array(count);
  const group = new Int32Array(count);
  let e = 0;
  let groups = 0;
  for (const { i, j, c } of pairs) {
    let most = -1;
    for (let t = 0; t < c.k.length; t++, e++) {
      group[e] = groups + c.stretch[t];
      most = Math.max(most, c.stretch[t]);
      vote[e] = c.side[t];
      ci[e] = i;
      cj[e] = j;
      oi[e] = offOf(i);
      oj[e] = offOf(j);
      ck[e] = c.k[t];
      cs[e] = c.s[t];
      side[e] = c.side[t];
    }
    groups += most + 1;
  }
  const sum = new Float64Array(groups);
  const counted = new Int32Array(groups);
  /**
   * Each stretch keeps the side the wires have come to lie on, so wires taking sides that can't all
   * hold (A left of B, B of C, C of A) settle into some order across the bundle rather than fight.
   * Wires still on top of each other take the side voted for.
   */
  const choose = (): void => {
    sum.fill(0);
    counted.fill(0);
    for (let e = 0; e < count; e++) {
      sum[group[e]] += gapAt(wires, normals, oi[e], oj[e], ci[e], cj[e], ck[e], cs[e], 1);
      counted[group[e]]++;
    }
    for (let e = 0; e < count; e++) {
      const mean = sum[group[e]] / counted[group[e]];
      side[e] = Math.abs(mean) > 0.1 ? Math.sign(mean) : vote[e];
    }
  };

  const push = (): void => {
    for (let e = 0; e < count; e++) {
      const i = ci[e];
      const j = cj[e];
      const k = ck[e];
      const sg = side[e];
      const q = wires[j];
      const nq = normals[j];
      const a = oi[e];
      const b = oj[e];
      const f = Math.min(q.x.length - 2, Math.floor(cs[e]));
      const t = cs[e] - f;
      const w0 = 1 - t;
      const nix = normals[i].x[k];
      const niz = normals[i].z[k];
      const njx = w0 * nq.x[f] + t * nq.x[f + 1];
      const njz = w0 * nq.z[f] + t * nq.z[f + 1];
      const o = w0 * b[f] + t * b[f + 1];
      const qx = q.x[f] + (q.x[f + 1] - q.x[f]) * t + o * njx;
      const qz = q.z[f] + (q.z[f + 1] - q.z[f]) * t + o * njz;
      const px = wires[i].x[k] + a[k] * nix;
      const pz = wires[i].z[k] + a[k] * niz;
      const gap = sg * ((qx - px) * nix + (qz - pz) * niz);
      if (gap >= width) continue;
      const dot = njx * nix + njz * niz;
      const b0 = w0 * dot;
      const b1 = t * dot;
      const lambda = (width - gap) / (1 + b0 * b0 + b1 * b1);
      a[k] -= sg * lambda;
      // Contacts are on every other point: the one between moves with it.
      if (k + 1 < a.length - 1) a[k + 1] -= sg * lambda;
      b[f] += sg * lambda * b0;
      b[f + 1] += sg * lambda * b1;
    }
  };
  /** Moves each wire off the posts it passes, to the side away from them. */
  const round = (): void => {
    list.forEach((w, m) => {
      const c = passes[w];
      if (!c) return;
      const o = off[m];
      const nw = normals[w];
      const p = wires[w];
      for (let e = 0; e < c.k.length; e++) {
        const k = c.k[e];
        const post = posts[c.post[e]];
        const need = post.r + width / 2;
        const px = p.x[k] + o[k] * nw.x[k];
        const pz = p.z[k] + o[k] * nw.z[k];
        const along = (post.x - px) * -nw.z[k] + (post.z - pz) * nw.x[k];
        if (Math.abs(along) >= need) continue;
        // How far to the side it has to be here, passing round the post.
        const clear = Math.sqrt(need * need - along * along);
        const gap = c.side[e] * ((post.x - px) * nw.x[k] + (post.z - pz) * nw.z[k]);
        if (gap < clear) o[k] -= c.side[e] * (clear - gap);
      }
    });
  };
  // Ends stay in their holes, and a wire turns aside no more steeply than FAN.
  const shape = (): void => {
    list.forEach((w, m) => {
      const o = off[m];
      const { step, length } = wires[w];
      const last = o.length;
      const most = FAN * step;
      for (let k = 0; k < last; k++) {
        const cap = Math.min(MOST, FAN * Math.min(k * step, length - k * step));
        o[k] = Math.max(-cap, Math.min(cap, o[k]));
      }
      for (let k = 1; k < last; k++) o[k] = Math.max(o[k - 1] - most, Math.min(o[k - 1] + most, o[k]));
      for (let k = last - 2; k >= 0; k--) o[k] = Math.max(o[k + 1] - most, Math.min(o[k + 1] + most, o[k]));
    });
  };
  /** Rounds off where a wire starts and stops fanning, so it bends there smoothly instead of kinking. */
  const smooth = (mm: number): void => {
    list.forEach((w, m) => {
      const o = off[m];
      const half = Math.max(1, Math.round(mm / wires[w].step));
      const last = o.length;
      for (let pass = 0; pass < 2; pass++) {
        const copy = o.slice();
        let sum = 0;
        // A running sum over the window, with zeros past the ends.
        for (let k = -half; k <= half; k++) sum += k >= 0 && k < last ? copy[k] : 0;
        for (let k = 0; k < last; k++) {
          o[k] = sum / (2 * half + 1);
          const add = k + half + 1;
          const drop = k - half;
          sum += (add < last ? copy[add] : 0) - (drop >= 0 ? copy[drop] : 0);
        }
        o[0] = o[last - 1] = 0;
      }
    });
  };

  for (let pass = 0; pass < ROUNDS; pass++) {
    if (pass % 4 === 2) choose();
    push();
    round();
    shape();
  }
  smooth(1.2);
  for (let pass = 0; pass < MORE; pass++) {
    push();
    round();
    shape();
  }
  smooth(0.6);
  // Rounding off mustn't take a wire back into a leg it goes round.
  round();
  return off;
}
