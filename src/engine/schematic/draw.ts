// What a schematic sheet is drawn from: lines and curves, dots and text, in the sheet's units (a
// hundredth of an inch, y down). The screen draws them as SVG and the download writes them as PDF.

/** One step of a path: move, line, cubic curve or close. Absolute coordinates. */
export type PathCmd =
  ['M', number, number] | ['L', number, number] | ['C', number, number, number, number, number, number] | ['Z'];

/** What a mark is, which picks its colour and weight. */
export type Ink =
  | 'sym' // a symbol's outline and leads
  | 'fill' // a symbol's filled parts (diode triangles, arrowheads)
  | 'wire'
  | 'dot' // a junction
  | 'power' // ground and supply symbols
  | 'flag' // a net label's outline
  | 'frame'
  | 'thin'; // the frame's inner lines

export type TextInk = 'ref' | 'value' | 'pin' | 'net' | 'power' | 'frame' | 'title' | 'sheets';

export interface PathPrim {
  k: 'path';
  d: PathCmd[];
  ink: Ink;
  fill?: boolean;
  dash?: boolean;
  /** A colour of its own, in place of its ink's (an LED's light). */
  color?: string;
  /** The net it belongs to (wires, dots, power symbols, labels), for highlighting. */
  net?: number;
  /** The part it belongs to. */
  part?: string;
}

export interface CirclePrim {
  k: 'circle';
  x: number;
  y: number;
  r: number;
  ink: Ink;
  fill?: boolean;
  color?: string;
  net?: number;
  part?: string;
}

export interface TextPrim {
  k: 'text';
  x: number;
  /** Baseline. */
  y: number;
  /** May hold combining overlines (U+0304/U+0305) on the characters that carry a bar. */
  s: string;
  size: number;
  anchor: 'start' | 'middle' | 'end';
  ink: TextInk;
  /** In the mono face, as part names and chip labels are. */
  mono?: boolean;
  /** Turned to read upwards. */
  up?: boolean;
  net?: number;
  part?: string;
}

/** Bredbord's logo, `px` units to an art pixel, its top left at (x, y). */
export interface LogoPrim {
  k: 'logo';
  x: number;
  y: number;
  px: number;
}

export type Prim = PathPrim | CirclePrim | TextPrim | LogoPrim;

/** A box, x and y its top left. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A rectangle with rounded corners, as a path. */
export function roundRect(pen: Pen, x: number, y: number, w: number, h: number, r: number): Pen {
  const k = r * (1 - KAPPA);
  return pen
    .M(x + r, y)
    .L(x + w - r, y)
    .C(x + w - k, y, x + w, y + k, x + w, y + r)
    .L(x + w, y + h - r)
    .C(x + w, y + h - k, x + w - k, y + h, x + w - r, y + h)
    .L(x + r, y + h)
    .C(x + k, y + h, x, y + h - k, x, y + h - r)
    .L(x, y + r)
    .C(x, y + k, x + k, y, x + r, y)
    .Z();
}

/** Builds a path one step at a time. */
export class Pen {
  readonly d: PathCmd[] = [];
  M(x: number, y: number): this {
    this.d.push(['M', x, y]);
    return this;
  }
  L(x: number, y: number): this {
    this.d.push(['L', x, y]);
    return this;
  }
  C(x1: number, y1: number, x2: number, y2: number, x: number, y: number): this {
    this.d.push(['C', x1, y1, x2, y2, x, y]);
    return this;
  }
  Z(): this {
    this.d.push(['Z']);
    return this;
  }
  /** A straight line on its own. */
  line(x1: number, y1: number, x2: number, y2: number): this {
    return this.M(x1, y1).L(x2, y2);
  }
  rect(x: number, y: number, w: number, h: number): this {
    return this.M(x, y)
      .L(x + w, y)
      .L(x + w, y + h)
      .L(x, y + h)
      .Z();
  }
}

/** Bézier handle length for a quarter circle. */
export const KAPPA = 0.5523;

/** A quarter-turn rotation (0–3, clockwise) and a shift: how a symbol sits on the sheet. */
export interface Place {
  rot: 0 | 1 | 2 | 3;
  x: number;
  y: number;
}

export function placePoint(p: Place, x: number, y: number): [number, number] {
  let a = x;
  let b = y;
  for (let i = 0; i < p.rot; i++) [a, b] = [-b, a];
  return [a + p.x, b + p.y];
}

/** A path, circle or text moved to where its symbol sits. Text keeps reading left to right. */
export function placePrim(p: Place, prim: Prim): Prim {
  if (prim.k === 'logo') return prim;
  if (prim.k === 'path') {
    const d = prim.d.map((c): PathCmd => {
      if (c[0] === 'Z') return c;
      if (c[0] === 'C') {
        const [x1, y1] = placePoint(p, c[1], c[2]);
        const [x2, y2] = placePoint(p, c[3], c[4]);
        const [x, y] = placePoint(p, c[5], c[6]);
        return ['C', x1, y1, x2, y2, x, y];
      }
      const [x, y] = placePoint(p, c[1], c[2]);
      return [c[0], x, y];
    });
    return { ...prim, d };
  }
  const [x, y] = placePoint(p, prim.x, prim.y);
  return { ...prim, x, y };
}

/** The box a path's points (and a circle) take up, without regard to curves bulging out. */
export function primBox(prims: readonly Prim[]): Box {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const add = (x: number, y: number): void => {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  };
  for (const prim of prims) {
    if (prim.k === 'path') {
      for (const c of prim.d) {
        if (c[0] === 'Z') continue;
        for (let i = 1; i < c.length; i += 2) add(c[i] as number, c[i + 1] as number);
      }
    } else if (prim.k === 'logo') {
      add(prim.x, prim.y);
      add(prim.x + 45 * prim.px, prim.y + 11 * prim.px);
    } else if (prim.k === 'circle') {
      add(prim.x - prim.r, prim.y - prim.r);
      add(prim.x + prim.r, prim.y + prim.r);
    }
  }
  return x0 === Infinity ? { x: 0, y: 0, w: 0, h: 0 } : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
