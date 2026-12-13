// Turns a CPU's bus log into the lines the bus trace panel shows. Pure, so it can be tested.
import { disassemble } from './asm65c02';
import { OPERAND_BYTES, OPS } from './opcodes65c02';
import type { BusRecord } from './sim/chips';

export type BusViewMode = 'instructions' | 'cycles';

const hex = (n: number, digits: number): string => n.toString(16).toUpperCase().padStart(digits, '0');

export function formatTime(t: number): string {
  return t < 1 ? `${(t * 1000).toFixed(3)} ms` : `${t.toFixed(4)} s`;
}

/** The instruction fetched in row `i` (an opcode fetch), or null while its operand bytes haven't been read yet. */
function decode(rows: readonly BusRecord[], i: number): { text: string; bytes: number[] } | null {
  const r = rows[i];
  const length = 1 + OPERAND_BYTES[OPS[r.data].mode];
  if (i + length > rows.length) return null;
  const bytes = rows.slice(i, i + length).map((x) => x.data);
  return { text: disassemble((a) => bytes[(a - r.addr) & 0xffff] ?? 0, r.addr).text, bytes };
}

/** Rows after `since` (a circuit time), as text lines, newest last. */
export function formatBus(log: readonly BusRecord[], mode: BusViewMode, since = -1, maxLines = 300): string[] {
  const rows = log.filter((r) => r.t > since);
  const lines: string[] = [];
  rows.forEach((r, i) => {
    if (mode === 'instructions') {
      if (!r.sync) return;
      const d = decode(rows, i);
      lines.push(
        `${hex(r.addr, 4)}  ${(d ? d.bytes.map((b) => hex(b, 2)).join(' ') : hex(r.data, 2)).padEnd(8)}  ${d ? d.text : '…'}`,
      );
    } else {
      const d = r.sync ? decode(rows, i) : null;
      const what = r.sync ? (d ? d.text : OPS[r.data].mnemonic) : '';
      lines.push(
        `${formatTime(r.t).padStart(11)}  ${hex(r.addr, 4)}  ${r.read ? 'R' : 'W'}  ${hex(r.data, 2)}  ${r.sync ? '▸ ' : '  '}${what}`,
      );
    }
  });
  return lines.slice(-maxLines);
}

/** One row of the bus trace table: an instruction, or one clock cycle. */
export interface BusRow {
  /** The clock cycle's number since the power came on. */
  cycle: string;
  addr: string;
  /** The instruction's bytes, or the cycle's data byte. */
  data: string;
  /** R or W, for a cycle. */
  rw: string;
  /** The instruction fetched (disassembled), or '' for a cycle that isn't a fetch. */
  text: string;
  write: boolean;
}

/** The first row of a log (oldest first) whose time is after `since`. */
function firstAfter(log: readonly BusRecord[], since: number): number {
  let lo = 0;
  let hi = log.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (log[mid].t > since) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/**
 * A view of a CPU's bus log for a table that draws only the rows on screen. Each update reads only the
 * cycles logged since the last one (to find the opcode fetches, for Instructions), and a row is decoded
 * only when it's asked for, so the cost doesn't grow with the log.
 */
export class BusTrace {
  private log: readonly BusRecord[] | null = null;
  private mode: BusViewMode = 'cycles';
  private since = -1;
  /** The cycle number of every opcode fetch kept, oldest first, from `head` on. */
  private syncs: number[] = [];
  private head = 0;
  /** The last cycle number read into `syncs`. */
  private scanned = 0;
  /** The cycle number of the first row shown. */
  private first = 0;
  /** How many rows there are after `since`. */
  length = 0;

  /** A record's cycle number: its own count, or its place in the log (counting from 1) without one. */
  private static cycleOf(log: readonly BusRecord[], i: number): number {
    return log[i].n ?? i + 1;
  }

  /** The log's place for a cycle number, or -1 if it's gone. */
  private indexOf(cycle: number): number {
    const log = this.log!;
    if (!log.length) return -1;
    const i = cycle - BusTrace.cycleOf(log, 0);
    return i >= 0 && i < log.length ? i : -1;
  }

  /**
   * Brings the view up to date with the log. Returns how many rows went from the front since last time
   * (the log drops its oldest half when it fills up), so a table scrolled back can stay on the same rows.
   * A different copy of the same log (Freeze keeps one) counts the same way.
   */
  update(log: readonly BusRecord[], mode: BusViewMode, since = -1): number {
    const n = log.length;
    const lastCycle = n ? BusTrace.cycleOf(log, n - 1) : 0;
    // A different mode or cleared time, or a log that started over (the power went off and on): no rows
    // carry over. Another copy of the log, carrying on from this one: read it from the top, and count.
    const restart = lastCycle < this.scanned || mode !== this.mode || since !== this.since;
    const swap = !restart && log !== this.log;
    const before = { first: this.first, length: this.length };
    const oldSyncs = swap && mode === 'instructions' ? this.syncs.slice(this.head) : null;
    let dropped = 0;
    if (restart || swap) {
      this.log = log;
      this.mode = mode;
      this.since = since;
      this.syncs = [];
      this.head = 0;
      this.scanned = 0;
    }
    if (!n) {
      this.first = 0;
      this.length = 0;
      return 0;
    }
    const base = BusTrace.cycleOf(log, 0);
    if (mode === 'instructions') {
      for (let i = Math.max(0, this.scanned + 1 - base); i < n; i++) if (log[i].sync) this.syncs.push(base + i);
      // Fetches whose cycles have left the log, or that came before `since`.
      let h = this.head;
      while (h < this.syncs.length && (this.syncs[h] < base || log[this.syncs[h] - base].t <= since)) h++;
      dropped = h - this.head;
      if (h > 1024 && h > this.syncs.length / 2) {
        this.syncs = this.syncs.slice(h);
        h = 0;
      }
      this.head = h;
      this.length = this.syncs.length - h;
      this.first = this.length ? this.syncs[h] : 0;
    } else {
      const i = firstAfter(log, since);
      this.length = n - i;
      this.first = i < n ? base + i : 0;
    }
    this.scanned = lastCycle;
    if (restart || !before.length) return 0;
    if (mode === 'cycles') dropped = this.first - before.first;
    else if (oldSyncs) {
      // The rows of the old copy that come before this one's first.
      dropped = 0;
      while (dropped < oldSyncs.length && oldSyncs[dropped] < this.first) dropped++;
    }
    return Math.max(0, Math.min(before.length, dropped));
  }

  /** Row `k` of the view (0 the oldest), or null if it's left the log. */
  row(k: number): BusRow | null {
    const log = this.log;
    if (!log || k < 0 || k >= this.length) return null;
    const cycle = this.mode === 'instructions' ? this.syncs[this.head + k] : this.first + k;
    const i = this.indexOf(cycle);
    if (i < 0) return null;
    const r = log[i];
    const d = r.sync ? decode(log, i) : null;
    return {
      cycle: String(cycle),
      addr: hex(r.addr, 4),
      data: this.mode === 'instructions' && d ? d.bytes.map((b) => hex(b, 2)).join(' ') : hex(r.data, 2),
      rw: r.read ? 'R' : 'W',
      text: r.sync ? (d ? d.text : `${OPS[r.data].mnemonic} …`) : '',
      write: !r.read,
    };
  }
}

/** The same rows as formatBus, as table cells, newest last. */
export function busRows(log: readonly BusRecord[], mode: BusViewMode, since = -1, maxRows = 300): BusRow[] {
  const view = new BusTrace();
  view.update(log, mode, since);
  const out: BusRow[] = [];
  for (let k = Math.max(0, view.length - maxRows); k < view.length; k++) out.push(view.row(k)!);
  return out;
}
