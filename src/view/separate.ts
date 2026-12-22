// Moves things along a line as little as will keep them apart: each wants to be somewhere, some must
// be at least so far above others, and the sum of the squares of the moves is the least it can be.
//
// The method is the one by Dwyer, Marriott and Stuckey ("Fast node overlap removal"). Things pressed
// against each other move as one block, joined by the gaps between them, and a block sits where its
// members would like it best on average. Blocks that collide are merged, and one held together by a
// gap that pulls rather than pushes is split there.

export interface Item {
  /** Where it wants to be, and how much it minds being moved. */
  want: number;
  weight: number;
}

/** `high` is at least `gap` above `low`; both are places in the list of items. */
export interface Gap {
  low: number;
  high: number;
  gap: number;
}

interface Link extends Gap {
  active: boolean;
}

interface Group {
  items: number[];
  /** Where an item with no offset is. */
  at: number;
  weight: number;
  /** Sum of weight × (want − offset). */
  pull: number;
}

const EPS = 1e-7;

/** Where each item ends up. */
export function separate(items: readonly Item[], gaps: readonly Gap[]): Float64Array {
  const n = items.length;
  const links: Link[] = gaps.map((g) => ({ ...g, active: false }));
  const of: Link[][] = items.map(() => []);
  for (const l of links) {
    of[l.low].push(l);
    of[l.high].push(l);
  }
  const offset = new Float64Array(n);
  const group: Group[] = items.map((v, i) => ({ items: [i], at: v.want, weight: v.weight, pull: v.weight * v.want }));
  const place = (i: number): number => group[i].at + offset[i];
  // Where each item is, and the gaps in flat lists: the search for the one shortest of room goes
  // through them all every time, so it has to be quick.
  const at = Float64Array.from(items, (v) => v.want);
  const lows = Int32Array.from(gaps, (g) => g.low);
  const highs = Int32Array.from(gaps, (g) => g.high);
  const sizes = Float64Array.from(gaps, (g) => g.gap);
  /** 1 for a gap that's active or given up, which isn't looked at. */
  const skip = new Uint8Array(gaps.length);
  const index = new Map(links.map((l, k) => [l, k]));
  const moved = (g: Group): void => {
    for (const i of g.items) at[i] = g.at + offset[i];
  };

  /** The items held to `from` by active gaps, without passing `cut`. */
  const held = (from: number, cut: Link | null): number[] => {
    const out = [from];
    const by: (Link | null)[] = [cut];
    for (let k = 0; k < out.length; k++)
      for (const l of of[out[k]]) {
        if (!l.active || l === by[k] || l === cut) continue;
        out.push(l.low === out[k] ? l.high : l.low);
        by.push(l);
      }
    return out;
  };
  const regroup = (list: number[]): Group => {
    const g: Group = { items: list, at: 0, weight: 0, pull: 0 };
    for (const i of list) {
      g.weight += items[i].weight;
      g.pull += items[i].weight * (items[i].want - offset[i]);
      group[i] = g;
    }
    g.at = g.pull / g.weight;
    moved(g);
    return g;
  };
  const merge = (l: Link): void => {
    const a = group[l.low];
    const b = group[l.high];
    const [keep, move, by] =
      a.items.length >= b.items.length
        ? [a, b, offset[l.low] + l.gap - offset[l.high]]
        : [b, a, offset[l.high] - l.gap - offset[l.low]];
    for (const i of move.items) {
      offset[i] += by;
      group[i] = keep;
      keep.items.push(i);
    }
    keep.weight += move.weight;
    keep.pull += move.pull - move.weight * by;
    keep.at = keep.pull / keep.weight;
    moved(keep);
    l.active = true;
    skip[index.get(l)!] = 1;
  };

  /** How hard each active gap in a group pushes, worked out from the ends of its tree inwards. */
  const push = new Map<Link, number>();
  const measure = (g: Group): void => {
    const root = g.items[0];
    const order = [root];
    const by: (Link | null)[] = [null];
    const parent = [-1];
    for (let k = 0; k < order.length; k++)
      for (const l of of[order[k]]) {
        if (!l.active || l === by[k]) continue;
        order.push(l.low === order[k] ? l.high : l.low);
        by.push(l);
        parent.push(k);
      }
    const sum = order.map((i) => items[i].weight * (place(i) - items[i].want));
    for (let k = order.length - 1; k > 0; k--) {
      const l = by[k]!;
      push.set(l, l.high === order[k] ? sum[k] : -sum[k]);
      sum[parent[k]] += sum[k];
    }
  };
  /** The active gaps on the way from one item to another in the same group, and whether each is passed upwards. */
  const way = (from: number, to: number): { l: Link; up: boolean }[] => {
    const seen = new Map<number, { l: Link; prev: number } | null>([[from, null]]);
    const todo = [from];
    while (todo.length) {
      const i = todo.pop()!;
      if (i === to) break;
      for (const l of of[i]) {
        if (!l.active) continue;
        const j = l.low === i ? l.high : l.low;
        if (seen.has(j)) continue;
        seen.set(j, { l, prev: i });
        todo.push(j);
      }
    }
    const out: { l: Link; up: boolean }[] = [];
    for (let i = to; i !== from;) {
      const s = seen.get(i)!;
      out.push({ l: s.l, up: s.l.high === i });
      i = s.prev;
    }
    return out;
  };
  const split = (l: Link): void => {
    l.active = false;
    skip[index.get(l)!] = 0;
    const a = held(l.low, l);
    const b = held(l.high, l);
    regroup(a);
    regroup(b);
  };

  const satisfy = (): void => {
    for (let guard = 0; guard < 20 * links.length + 100; guard++) {
      let found = -1;
      let by = EPS;
      for (let k = 0; k < skip.length; k++) {
        if (skip[k]) continue;
        const short = sizes[k] - at[highs[k]] + at[lows[k]];
        if (short > by) {
          by = short;
          found = k;
        }
      }
      if (found < 0) return;
      const worst = links[found];
      if (group[worst.low] !== group[worst.high]) {
        merge(worst);
        continue;
      }
      // Both in one block already: let go of the gap between them that pushes least, if it may move that way.
      measure(group[worst.low]);
      let least: Link | null = null;
      for (const { l, up } of way(worst.low, worst.high))
        if (up && (!least || push.get(l)! < push.get(least)!)) least = l;
      if (!least) {
        // It would close a ring, so it can't be kept.
        skip[found] = 1;
        continue;
      }
      split(least);
      if (group[worst.low] !== group[worst.high] && worst.gap - at[worst.high] + at[worst.low] > EPS) merge(worst);
    }
  };

  satisfy();
  for (let round = 0; round < 60; round++) {
    let again = false;
    for (const g of new Set(group)) {
      if (g.items.length < 2) continue;
      measure(g);
      let least: Link | null = null;
      const seen = new Set(g.items.flatMap((i) => of[i].filter((l) => l.active)));
      for (const l of seen) if (push.get(l)! < -1e-6 && (!least || push.get(l)! < push.get(least)!)) least = l;
      if (!least) continue;
      split(least);
      again = true;
    }
    if (!again) break;
    satisfy();
  }
  return at;
}
