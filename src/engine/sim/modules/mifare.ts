// A MIFARE Classic 1K card, or a key fob with the same chip: 16 sectors of 4 blocks of 16 bytes, the last block of each
// with its two keys and what they allow. It has no battery: a reader's field runs it, and it only ever answers.
//
// What it does is in MF1 IC S50's datasheet; how a reader finds it and picks it is ISO/IEC 14443-3. Between a reader
// and a card that know the same key everything's scrambled, which nothing outside the two can see, so here it isn't.

/** What it sends back: `last` bits in its last byte (0 is all 8), so many seconds after it could have at the earliest. */
export interface Answer {
  readonly bytes: readonly number[];
  readonly last?: number;
  readonly after?: number;
}

const BLOCK = 16;
const BLOCKS = 64;
export const CARD_BYTES = BLOCK * BLOCKS;
/** From the field coming on to it being able to answer, seconds, and what it needs to write a block. */
const STARTS = 1e-3;
const WRITES = 3.5e-3;

const REQA = 0x26;
const WUPA = 0x52;
const ACK: Answer = { bytes: [0x0a], last: 4 };
const NAK = 0x04;
const NAK_CRC = 0x05;

/** The two check bytes after a message. */
export function crcA(bytes: ArrayLike<number>, crc = 0x6363): number {
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >> 1) ^ 0x8408 : crc >> 1;
  }
  return crc;
}
const checked = (bytes: readonly number[]): number[] => {
  const crc = crcA(bytes);
  return [...bytes, crc & 255, crc >> 8];
};

/** A new one's bytes: its number and its maker's in block 0, and both keys of every sector all ones. */
export function blankCard(uid: readonly number[]): Uint8Array {
  const bytes = new Uint8Array(CARD_BYTES);
  bytes.set([...uid, uid.reduce((a, b) => a ^ b, 0), 0x08, 0x04, 0x00, 0x62, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69]);
  for (let block = 3; block < BLOCKS; block += 4) {
    bytes.fill(0xff, block * BLOCK, (block + 1) * BLOCK);
    bytes.set([0xff, 0x07, 0x80, 0x69], block * BLOCK + 6);
  }
  return bytes;
}

type Does = 'read' | 'write' | 'add' | 'take';
/** Which keys may do what to a block of data, by its three access bits, C1 the highest. */
const DATA: Readonly<Record<Does, readonly string[]>> = {
  read: ['AB', 'AB', 'AB', 'B', 'AB', 'B', 'AB', ''],
  write: ['AB', '', '', 'B', 'B', '', 'B', ''],
  add: ['AB', '', '', '', '', '', 'B', ''],
  take: ['AB', 'AB', '', '', '', '', 'AB', ''],
};
/** And to a sector's last block: write key A, write the access bits, read key B, write key B. */
const LAST = {
  keyA: ['A', 'A', '', 'B', 'B', '', '', ''],
  bits: ['', 'A', '', 'B', '', 'B', '', ''],
  seeB: ['A', 'A', 'A', '', '', '', '', ''],
  keyB: ['A', 'A', '', 'B', 'B', '', '', ''],
} as const;

export class Card {
  private state: 'idle' | 'ready' | 'active' | 'halted' = 'idle';
  /** Woken after it was halted, so that's what it goes back to. */
  private woken = false;
  /** The sector it has been given a key of, and which. */
  private sector = -1;
  private key: 'A' | 'B' = 'A';
  /** What the message it's waiting for is about. */
  private next: { does: 'write' | 'add' | 'take' | 'restore'; block: number } | null = null;
  /** What it's been told to keep in mind for a transfer: a block's 16 bytes. */
  private held: Uint8Array | null = null;
  private since = Infinity;

  constructor(
    private readonly bytes: Uint8Array,
    private readonly wrote: () => void,
  ) {}

  get uid(): number[] {
    return [...this.bytes.subarray(0, 4)];
  }

  /** The field has come on round it, or gone. */
  field(on: boolean, at: number): void {
    if (on === this.since < Infinity) return;
    this.since = on ? at : Infinity;
    this.woken = false;
    this.rest();
  }

  private rest(): void {
    this.state = this.woken ? 'halted' : 'idle';
    this.woken = false;
    this.sector = -1;
    this.next = this.held = null;
  }

  private bits(block: number): number {
    const [, , , , , , b6, b7, b8] = this.trailer(block);
    // Each is there twice, once upside down: if they don't agree nothing's allowed.
    if ((b6 & 15) !== (~(b7 >> 4) & 15) || b6 >> 4 !== (~b8 & 15) || (b7 & 15) !== (~(b8 >> 4) & 15)) return -1;
    const k = block % 4;
    return (((b7 >> (4 + k)) & 1) << 2) | (((b8 >> k) & 1) << 1) | ((b8 >> (4 + k)) & 1);
  }
  private trailer(block: number): Uint8Array {
    const at = ((block >> 2) * 4 + 3) * BLOCK;
    return this.bytes.subarray(at, at + BLOCK);
  }
  private at(block: number): Uint8Array {
    return this.bytes.subarray(block * BLOCK, (block + 1) * BLOCK);
  }

  private may(table: readonly string[], block: number): boolean {
    const bits = this.bits(block);
    if (block >> 2 !== this.sector || bits < 0) return false;
    // A key B that can be read is only data, and opens nothing.
    const last = this.bits(block | 3);
    if (this.key === 'B' && (last < 0 || LAST.seeB[last])) return false;
    return table[bits].includes(this.key);
  }

  /** A reader says it has a key, and proves it. */
  opens(key: 'A' | 'B', block: number, code: readonly number[], uid: readonly number[], at: number): boolean {
    if (at < this.since + STARTS || this.state !== 'active' || block >= BLOCKS) return false;
    const its = this.trailer(block).subarray(key === 'A' ? 0 : 10);
    if (!code.every((b, i) => b === its[i]) || !this.uid.every((b, i) => b === uid[i])) {
      this.rest();
      return false;
    }
    this.sector = block >> 2;
    this.key = key;
    this.next = this.held = null;
    return true;
  }

  /** What it says to a message, `last` bits of its last byte (0 is all 8), scrambled if `secret`; null is nothing. */
  hears(message: readonly number[], last: number, secret: boolean, at: number): Answer | null {
    if (at < this.since + STARTS) return null;
    if (secret !== this.sector >= 0) return this.gone();
    if (last === 7 && message.length === 1) {
      const wakes = message[0] === WUPA || (message[0] === REQA && this.state === 'idle');
      if (this.state === 'ready' || this.state === 'active' || !wakes) {
        if (this.state !== 'halted') this.rest();
        return null;
      }
      this.woken = this.state === 'halted';
      this.state = 'ready';
      return { bytes: [0x04, 0x00] };
    }
    if (this.state === 'ready') return this.picked(message, last);
    return this.state === 'active' && !last ? this.told(message) : this.gone();
  }

  private gone(): null {
    if (this.state !== 'halted') this.rest();
    return null;
  }
  private no(why = NAK): Answer {
    this.rest();
    return { bytes: [why], last: 4 };
  }

  /** One reader may have several cards by it: it asks for their numbers, and names the one it wants. */
  private picked(message: readonly number[], last: number): Answer | null {
    const number = [...this.uid, this.bytes[4]];
    const [select, count = 0, ...named] = message;
    if (select !== 0x93) return this.gone();
    if (count === 0x70) {
      const asked = message.slice(0, -2);
      if (asked.length !== 7 || !checked(asked).every((b, i) => b === message[i])) return this.gone();
      if (!number.every((b, i) => b === named[i])) return this.gone();
      this.state = 'active';
      return { bytes: checked([0x08]) };
    }
    // The first bits of a number: those whose it is say the rest of it.
    const bits = ((count >> 4) - 2) * 8 + (count & 7);
    if (bits < 0 || bits > 32 || (count & 7) !== last) return this.gone();
    for (let k = 0; k < bits; k++) if ((((named[k >> 3] ?? 0) ^ number[k >> 3]) >> (k & 7)) & 1) return this.gone();
    return { bytes: number.slice(bits >> 3).map((b, i) => (i ? b : b & (0xff << (bits & 7)))) };
  }

  private told(message: readonly number[]): Answer | null {
    const { next } = this;
    this.next = null;
    const body = message.slice(0, -2);
    if (message.length < 3 || !checked(body).every((b, i) => b === message[i])) return this.no(NAK_CRC);
    if (next) return this.finishes(next, body);
    const [command, block] = body;
    if (command === 0x50 && block === 0) {
      this.woken = true;
      this.rest();
      return null;
    }
    if (body.length !== 2 || block >= BLOCKS) return this.no();
    const last = block % 4 === 3;
    if (command === 0x30) return this.reads(block, last);
    if (command === 0xa0) {
      const any = [LAST.keyA, LAST.bits, LAST.keyB].some((table) => this.may(table, block));
      if (!block || !(last ? any : this.may(DATA.write, block))) return this.no();
      this.next = { does: 'write', block };
      return ACK;
    }
    if (last || !block) return this.no();
    if (command === 0xb0) {
      if (!this.held || !this.may(DATA.take, block)) return this.no();
      this.at(block).set(this.held);
      this.wrote();
      return { ...ACK, after: WRITES };
    }
    const does = { 0xc0: 'take', 0xc1: 'add', 0xc2: 'restore' }[command] as 'take' | 'add' | 'restore' | undefined;
    if (!does || !this.may(does === 'add' ? DATA.add : DATA.take, block) || valueIn(this.at(block)) === null)
      return this.no();
    this.next = { does, block };
    return ACK;
  }

  private reads(block: number, last: boolean): Answer {
    if (!last) return this.may(DATA.read, block) ? { bytes: checked([...this.at(block)]) } : this.no();
    if (block >> 2 !== this.sector) return this.no();
    const bytes = [...this.at(block)];
    bytes.fill(0, 0, 6);
    if (!this.may(LAST.seeB, block)) bytes.fill(0, 10);
    return { bytes: checked(bytes) };
  }

  private finishes({ does, block }: NonNullable<Card['next']>, body: readonly number[]): Answer | null {
    if (does !== 'write') {
      if (body.length !== 4) return this.no();
      const by = body[0] | (body[1] << 8) | (body[2] << 16) | (body[3] << 24);
      const from = valueIn(this.at(block))!;
      const to = does === 'add' ? from + by : does === 'take' ? from - by : from;
      this.held = valueBlock(to | 0, this.at(block)[12]);
      // It only says something if it's wrong.
      return null;
    }
    if (body.length !== BLOCK) return this.no();
    const its = this.at(block);
    if (block % 4 < 3) its.set(body);
    else {
      const [a, bits, b] = [LAST.keyA, LAST.bits, LAST.keyB].map((table) => this.may(table, block));
      if (a) its.set(body.slice(0, 6), 0);
      if (b) its.set(body.slice(10), 10);
      if (bits) its.set(body.slice(6, 10), 6);
    }
    this.wrote();
    return { ...ACK, after: WRITES };
  }
}

/** The number in a block kept as a value: there three times, once upside down, and an address four times. */
function valueIn(block: Uint8Array): number | null {
  const v = new DataView(block.buffer, block.byteOffset, BLOCK);
  const n = v.getInt32(0, true);
  const [a, b, c, d] = block.subarray(12);
  return v.getInt32(4, true) === ~n && v.getInt32(8, true) === n && a === c && b === d && a === (~b & 255) ? n : null;
}
function valueBlock(n: number, address: number): Uint8Array {
  const block = new Uint8Array(BLOCK);
  const v = new DataView(block.buffer);
  v.setInt32(0, n, true);
  v.setInt32(4, ~n, true);
  v.setInt32(8, n, true);
  block.set([address, ~address & 255, address, ~address & 255], 12);
  return block;
}
