// The MAX98357A I2S amplifier breakout and its speaker, on pins 1–7 LRC, BCLK, DIN, GAIN, SD, GND, VIN.
//
// It takes I2S: a bit of DIN on each rising BCLK, most significant first, a word for the left channel while
// LRC is low and the right while it's high, each starting one clock after LRC changes. SD picks what it
// plays by its voltage: under 0.16 V off, then (L + R) / 2, the right, and over 1.4 V the left; on the
// breakout it sits on a 1 MΩ pull-up against the chip's 100 kΩ pull-down, so left open it mixes both.
// GAIN open is 9 dB, to ground 12 dB, to VIN 6 dB. Driven by a microcontroller with nothing else on its
// wires, it's handed samples whole (`word`) instead of following the clock.

import type { ChipIO, ChipModel, ChipState } from './chips';

const LRC = 1;
const BCLK = 2;
const DIN = 3;
const GAIN = 4;
const SD = 5;

/** Samples kept for the speaker to take. */
const RING = 1 << 15;

export interface AmpState {
  /** What the speaker plays, -1–1, as a ring; `written` counts every sample put in. */
  ring: Float32Array;
  written: number;
  /** Samples a second, as measured from when they come. */
  hz: number;
  /** The left sample of the pair coming in, and when the pairs being counted began. */
  left: number;
  since: number;
  pairs: number;
  /** A word coming in bit by bit: the channel, its bits, how many, and LRC at the last clock. */
  ch: number;
  acc: number;
  bits: number;
  lrc: number;
}

const fresh = (): AmpState => ({
  ring: new Float32Array(RING),
  written: 0,
  hz: 0,
  left: 0,
  since: NaN,
  pairs: 0,
  ch: 0,
  acc: 0,
  bits: 0,
  lrc: 0,
});

/** What SD and GAIN make of a left and right sample. */
function mix(io: ChipIO, left: number, right: number): number | null {
  const sd = io.volts(SD);
  if (!(sd >= 0.16)) return null;
  const v = sd < 0.77 ? (left + right) / 2 : sd < 1.4 ? right : left;
  const g = io.connected?.(GAIN) ? io.volts(GAIN) : NaN;
  const gain = !Number.isFinite(g) ? 1 : g < 0.3 ? Math.SQRT2 : g > io.vcc - 0.3 ? Math.SQRT1_2 : 1;
  return Math.max(-1, Math.min(1, v * gain));
}

/** A whole sample for `channel` (0 left), its first bit at bit 31, that came at `now`. */
function sample(io: ChipIO, a: AmpState, value: number, channel: number, now: number): void {
  const v = (value | 0) / 2 ** 31;
  if (!channel) {
    a.left = v;
    return;
  }
  if (Number.isNaN(a.since) || now - a.since > 0.5) {
    a.since = now;
    a.pairs = 0;
  } else if (++a.pairs >= 2048) {
    a.hz = a.pairs / (now - a.since);
    a.since = now;
    a.pairs = 0;
  }
  const out = mix(io, a.left, v);
  if (out === null) return;
  a.ring[a.written++ & (RING - 1)] = out;
}

export const AMP_MODEL: ChipModel = {
  family: 'CMOS',
  vcc: 7,
  gnd: 6,
  inputs: [LRC, BCLK, DIN, GAIN, SD],
  outputs: [],
  minVcc: 2.5,
  bias: [{ pin: SD, volts: (vcc) => (vcc * 100) / 1100, g: 1 / 1e6 + 1 / 1e5 }],
  reads: { mode: 'i2s', clock: BCLK, data: DIN, select: LRC },
  eval(io, s) {
    const a = (s.amp ??= fresh());
    if (!io.rose(BCLK)) return;
    // This bit is the last of the word for the channel LRC was on at the clock before.
    const ch = a.lrc;
    a.lrc = io.get(LRC);
    if (ch !== a.ch) {
      if (a.bits) sample(io, a, a.bits < 32 ? a.acc << (32 - a.bits) : a.acc, a.ch, io.now);
      a.ch = ch;
      a.acc = a.bits = 0;
    }
    if (a.bits < 32) a.acc = (a.acc << 1) | io.get(DIN);
    a.bits++;
  },
  word(io, s, value, channel, _bits, at) {
    sample(io, (s.amp ??= fresh()), value, channel, at);
  },
};

/** The samples played since `from` (a count of `written`), and the rate they're at. */
export function ampSound(a: ChipState['amp'], from: number): { samples: Float32Array; hz: number; to: number } | null {
  if (!a || !a.hz) return null;
  const n = Math.min(a.written - from, RING);
  const samples = new Float32Array(Math.max(0, n));
  for (let i = 0; i < n; i++) samples[i] = a.ring[(a.written - n + i) & (RING - 1)];
  return { samples, hz: a.hz, to: a.written };
}
