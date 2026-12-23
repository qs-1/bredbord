// Just enough of WebAssembly to write one function of sums at a time: pieces of code are lists of bytes, and each of
// these makes a bigger piece out of smaller ones.

export type Code = readonly number[];

const PAGE = 65_536;
const I32 = 0x7f;
const F64 = 0x7c;

function leb(value: number): number[] {
  const out: number[] = [];
  for (;;) {
    const low = value & 0x7f;
    value >>= 7;
    if ((value === 0 && !(low & 0x40)) || (value === -1 && low & 0x40)) {
      out.push(low);
      return out;
    }
    out.push(low | 0x80);
  }
}
function uleb(value: number): number[] {
  const out: number[] = [];
  do {
    const low = value & 0x7f;
    value >>>= 7;
    out.push(value ? low | 0x80 : low);
  } while (value);
  return out;
}

const two =
  (op: number) =>
  (a: Code, b: Code): Code => [...a, ...b, op];
const one =
  (op: number) =>
  (a: Code): Code => [...a, op];

export const add = two(0xa0);
export const sub = two(0xa1);
export const mul = two(0xa2);
export const div = two(0xa3);
export const min = two(0xa4);
export const max = two(0xa5);
export const abs = one(0x99);
export const neg = one(0x9a);
export const nearest = one(0x9e);
export const eq = two(0x61);
export const lt = two(0x63);
export const gt = two(0x64);
export const le = two(0x65);
export const ge = two(0x66);
export const and = two(0x71);
export const or = two(0x72);
export const not = one(0x45);

export const f64 = (v: number): Code => [0x44, ...new Uint8Array(Float64Array.of(v).buffer)];
export const i32 = (v: number): Code => [0x41, ...leb(v)];
export const get = (local: number): Code => [0x20, ...uleb(local)];
export const set = (local: number, v: Code): Code => [...v, 0x21, ...uleb(local)];
/** Number `i` of the memory, all of which are doubles. */
export const load = (i: number): Code => [0x41, 0, 0x2b, 3, ...uleb(i * 8)];
export const store = (i: number, v: Code): Code => [0x41, 0, ...v, 0x39, 3, ...uleb(i * 8)];
export const plus = (i: number, v: Code): Code => store(i, add(load(i), v));
export const less = (i: number, v: Code): Code => store(i, sub(load(i), v));
/** `a` if `when`, or else `b`: both are worked out. */
export const either = (when: Code, a: Code, b: Code): Code => [...a, ...b, ...when, 0x1b];
export const iff = (when: Code, then: Code): Code => [...when, 0x04, 0x40, ...then, 0x0b];
/** Does `body` again for as long as `again` says so after it. */
export const loop = (body: Code, again: Code): Code => [0x03, 0x40, ...body, ...again, 0x0d, 0, 0x0b];
export const call = (fn: number, ...args: Code[]): Code => [...args.flat(), 0x10, ...uleb(fn)];
export const addInt = two(0x6a);
export const ltInt = two(0x48);

/** 2 to the power of a whole number `n` (a double), within what a double can be. */
export const power2 = (n: Code): Code => [
  ...n,
  // To a 64-bit whole number, plus 1023, moved up 52 places, and those bits taken for a double.
  0xfc,
  0x06,
  0x42,
  ...leb(1023),
  0x7c,
  0x42,
  52,
  0x86,
  0xbf,
];

export interface Fn {
  /** Doubles taken, or `ints` whole numbers; doubles given back, or a whole number. */
  takes: 'double' | 'int';
  gives: 'double' | 'int';
  /** How many doubles and whole numbers it keeps, after the one it takes. */
  doubles: number;
  ints: number;
  body: Code;
}

/** Makes functions that take one number and give one, with `doubles` doubles of memory between them; null if it can't. */
export function assemble(fns: Fn[], doubles: number): { memory: Float64Array; run: ((v: number) => number)[] } | null {
  if (typeof WebAssembly === 'undefined') return null;
  const out: number[] = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];
  const section = (id: number, body: number[]): void => {
    out.push(id, ...uleb(body.length));
    for (const b of body) out.push(b);
  };
  const kind = (k: 'double' | 'int'): number => (k === 'int' ? I32 : F64);
  const name = (s: string): number[] => [s.length, ...[...s].map((c) => c.charCodeAt(0))];
  section(1, [...uleb(fns.length), ...fns.flatMap((f) => [0x60, 1, kind(f.takes), 1, kind(f.gives)])]);
  section(3, [...uleb(fns.length), ...fns.flatMap((_, i) => uleb(i))]);
  section(5, [1, 0x00, ...uleb(Math.max(1, Math.ceil((doubles * 8) / PAGE)))]);
  section(7, [
    ...uleb(fns.length + 1),
    ...name('m'),
    2,
    0,
    ...fns.flatMap((_, i) => [...name(`f${i}`), 0, ...uleb(i)]),
  ]);
  const code: number[] = uleb(fns.length);
  for (const f of fns) {
    const head = [2, ...uleb(f.doubles), F64, ...uleb(f.ints), I32];
    code.push(...uleb(head.length + f.body.length + 1), ...head);
    for (const b of f.body) code.push(b);
    code.push(0x0b);
  }
  section(10, code);
  try {
    const { exports } = new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(out)));
    return {
      memory: new Float64Array((exports.m as WebAssembly.Memory).buffer, 0, doubles),
      run: fns.map((_, i) => exports[`f${i}`] as (v: number) => number),
    };
  } catch {
    // A browser that won't take code made as it goes.
    return null;
  }
}
