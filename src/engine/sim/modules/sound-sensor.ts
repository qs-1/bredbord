// A KY-038 sound sensor: a small microphone, and the two comparators of an LM393. The microphone draws a steady quarter
// of a milliamp through the trimmer, so AO rests at whatever that leaves, and sound is a ripple on it. The first
// comparator sets DO high while AO is under half the supply. The second lights the board's other LED with it.
//
// The circuit is the one Paul van Haastrecht drew from a real board, and a clap is what their scope showed AO do as
// the microphone was tapped: https://github.com/paulvha/KY-038

import type { ChipIO, ChipModel, ChipState } from '../chips';
import { OPAMP_MODELS } from '../opamps';
import { Around } from './around';
import type { ModuleState } from './index';

const [DO, PLUS, GND, AO] = [1, 2, 3, 4];
/** Inside it: half the supply, and the lit end of the second LED's resistor. */
const [HALF, LAMP] = [5, 6];

/** The microphone: what it draws at 2.5 V, how little more it does with more volts across it, and the volts it needs. */
const DRAWS = 0.25e-3;
const HOLDS = 80e3;
const NEEDS = 0.6;
/** What a sound does to that: 3.2 mV into 2.2 kΩ from one pascal, which is -50 dB, as its maker counts. */
const PER_PASCAL = 3.2e-3 / 2.2e3;
/** Decibels are counted from this many pascals. */
const FAINTEST = 20e-6;
/** The notes in a steady noise, hertz: all as loud, and none a multiple of another. */
const NOTES = [187, 431, 907, 1613];
/** How often it's worked out again while there's sound, seconds, and what's too little to bother with, amps. */
const STEP = 80e-6;
const NOTHING = 15e-9;

/** What tapping the microphone is called, among the controls. */
export const CLAP = 'clap';
/** A clap close by: milliseconds, and microamps more. */
const CLAPPED: readonly (readonly [ms: number, more: number])[] = [
  [0, 0],
  [0.2, -190],
  [0.7, -40],
  [1.1, 35],
  [1.7, -60],
  [2.9, -105],
  [3.8, -60],
  [4.4, 0],
  [5, 45],
  [6.2, 90],
  [8, 55],
  [10.5, 27],
  [13, 24],
  [16, 19],
  [20, 10],
  [26, 4],
  [34, 0],
];

/** What a clap `ms` ago does to what the microphone draws, amps. */
function clapped(ms: number): number {
  const k = CLAPPED.findIndex(([at]) => at > ms);
  if (k < 1) return 0;
  const [[from, a], [to, b]] = [CLAPPED[k - 1], CLAPPED[k]];
  return (a + ((b - a) * (ms - from)) / (to - from)) * 1e-6;
}

class SoundSensor implements ModuleState {
  private readonly around = new Around('sensor-sound');
  private io: ChipIO | null = null;
  private down = false;
  /** Circuit time of the last clap. */
  private clap = -Infinity;

  run(io: ChipIO, s: ChipState): void {
    this.io = io;
    const { now, vcc } = io;
    const { sound, trimmer } = this.around.of(io);
    const down = !!io.pressed?.(CLAP);
    if (down && !this.down) this.clap = now;
    this.down = down;

    const up = 1 / (trimmer * 1e3);
    io.join!(0, 1 / 100e3);
    io.join!(1, 1 / 100e3);
    io.join!(2, 1 / 10e3);
    io.join!(3, up);
    // Where AO rests if the microphone has volts enough to work on, and if not, it's as good as a resistor.
    const rest = (vcc * up - DRAWS + 2.5 / HOLDS) / (up + 1 / HOLDS);
    const works = rest > NEEDS;
    io.join!(4, works ? 0.5 / HOLDS : DRAWS / NEEDS, works ? 5 - DRAWS * 2 * HOLDS : 0);

    const loud = FAINTEST * 10 ** (sound / 20) * PER_PASCAL;
    const since = (now - this.clap) * 1e3;
    const clapping = since < CLAPPED.at(-1)![0];
    let more = clapping ? clapped(since) : 0;
    const steady = loud > NOTHING;
    if (steady) for (const hz of NOTES) more += loud * Math.SQRT1_2 * Math.sin(2 * Math.PI * hz * now);
    // It can't draw less than nothing, or more than leaves it volts to work on.
    more = Math.max(-DRAWS, Math.min(more, (rest - NEEDS) * (up + 1 / HOLDS)));
    io.join!(5, works ? 0.5 / HOLDS : 0, -more * 2 * HOLDS);
    s.wake = works && (clapping || steady) ? now + STEP : Infinity;
  }

  says(): string {
    const [ao, out] = [AO, DO].map((pin) => this.io?.volts(pin) ?? NaN);
    if (!Number.isFinite(ao)) return '';
    return `AO ${ao.toFixed(2)} V, DO ${out > (this.io?.vcc ?? 0) / 2 ? 'high' : 'low'}`;
  }
}

export const SOUND_SENSOR_MODEL: ChipModel = {
  family: 'ANALOG',
  vcc: PLUS,
  gnd: GND,
  minVcc: 3,
  maxVcc: 5.5,
  idle: 0.8e-3,
  clocked: true,
  inputs: [],
  outputs: [DO],
  within: 2,
  joins: [
    [PLUS, HALF],
    [HALF, GND],
    [PLUS, DO],
    [PLUS, AO],
    [AO, GND],
    [AO, GND],
  ],
  leds: [
    { anode: PLUS, cathode: GND, vf: 1.8, ohms: 1000 },
    { anode: PLUS, cathode: LAMP, vf: 1.9, ohms: 10e3 },
  ],
  amplifiers: {
    ...OPAMP_MODELS.LM393.amplifiers!,
    units: [
      { plus: HALF, minus: AO, out: DO },
      { plus: HALF, minus: DO, out: LAMP },
    ],
  },
  init: () => ({ module: new SoundSensor() }),
  eval(io, s) {
    (s.module as SoundSensor).run(io, s);
  },
};
