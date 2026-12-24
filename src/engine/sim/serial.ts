// A serial line, as a wire: 1 at rest, then for each byte a 0, its bits from the lowest up, perhaps a parity bit, and 1
// for a bit or more. Both ends have to go at the same speed, and one that doesn't reads rubbish.

export interface Framing {
  /** Seconds a bit lasts. */
  bit: number;
  /** Bits in a byte, 5 to 8. */
  data: number;
  parity?: 'odd' | 'even' | 'mark' | 'space';
  /** Stop bits: 1, 1.5 or 2. */
  stops: number;
}

/** The parity bit for `value`. */
export function parityOf(value: number, parity: NonNullable<Framing['parity']>): number {
  if (parity === 'mark') return 1;
  if (parity === 'space') return 0;
  let ones = 0;
  for (let v = value; v; v >>= 1) ones ^= v & 1;
  return parity === 'odd' ? ones ^ 1 : ones;
}

/** A byte on the wire from `at` on: when it changes, and to what. It ends at `end`, at rest. */
export function frame(value: number, at: number, how: Framing): { edges: [at: number, level: number][]; end: number } {
  const bits = [0];
  for (let i = 0; i < how.data; i++) bits.push((value >> i) & 1);
  if (how.parity) bits.push(parityOf(value & ((1 << how.data) - 1), how.parity));
  bits.push(1);
  const edges: [number, number][] = [];
  let level = 1;
  bits.forEach((bit, i) => {
    if (bit !== level) edges.push([at + i * how.bit, bit]);
    level = bit;
  });
  return { edges, end: at + (bits.length - 1 + how.stops) * how.bit };
}

export interface Received {
  value: number;
  /** It didn't end as it should: the wrong speed, most likely. */
  framing: boolean;
  parity: boolean;
}

/** Reads a serial line, by looking at it in the middle of each bit. */
export class SerialReader {
  private level = 1;
  /** When the byte under way began, or NaN between bytes. */
  private from = NaN;
  private bits = 0;
  private count = 0;

  /** Follows the line, which goes to `level` at `at`. Gives a byte if that shows one to have ended. */
  change(level: number, at: number, how: Framing): Received | null {
    if (level === this.level) return null;
    const got = this.look(at, how);
    this.level = level;
    if (!level && Number.isNaN(this.from)) {
      this.from = at;
      this.bits = this.count = 0;
    }
    return got;
  }

  /** When the byte under way can be read (Infinity: there's none). */
  due(how: Framing): number {
    return Number.isNaN(this.from) ? Infinity : this.from + (this.length(how) - 0.5) * how.bit;
  }

  /** Reads as far as `at`: gives a byte once it's all there. */
  look(at: number, how: Framing): Received | null {
    const length = this.length(how);
    // `at` can be a hair short of the middle of a bit it was worked out from.
    while (this.from + (this.count + 0.5) * how.bit <= at + how.bit * 1e-6) {
      this.bits |= this.level << this.count++;
      // Gone by the middle of the first bit: it was only a click.
      if (this.count === 1 && this.level) {
        this.from = NaN;
        return null;
      }
      if (this.count < length) continue;
      this.from = NaN;
      const value = (this.bits >> 1) & ((1 << how.data) - 1);
      return {
        value,
        framing: !this.level,
        parity: !!how.parity && ((this.bits >> (1 + how.data)) & 1) !== parityOf(value, how.parity),
      };
    }
    return null;
  }

  forget(): void {
    this.from = NaN;
  }

  /** The line is at `level`, and that means nothing. */
  rest(level: number): void {
    this.level = level;
    this.from = NaN;
  }

  private length({ data, parity }: Framing): number {
    return data + (parity ? 3 : 2);
  }
}
