// The bench signal generator: its shape and sockets, shared by the netlist (its sockets are holes), the simulator
// and the 3D model, and what it puts out.

import type { GeneratorDoc } from './circuit';
import type { Wave } from './sim/wave';
import { formatFrequency } from './scope';
import { playedBy } from './sounds';
import type { HoleSet } from './supply';

type Hole = HoleSet['holes'][number];

/** Case size, mm: x across the front, y up, z front to back. The front faces +z. */
export const GENERATOR_SIZE = { x: 112, y: 52, z: 90 } as const;

/** Its two sockets on the front panel, relative to its centre on the desk. */
export const GENERATOR_TERMINALS = {
  OUT: { x: 44, y: 16, z: GENERATOR_SIZE.z / 2 + 4 },
  GND: { x: 30, y: 16, z: GENERATOR_SIZE.z / 2 + 4 },
} as const;
export type GeneratorTerminalName = keyof typeof GENERATOR_TERMINALS;

export const isGeneratorTerminal = (hole: string): hole is GeneratorTerminalName => hole === 'OUT' || hole === 'GND';

const terminal = (name: GeneratorTerminalName, index: number): Hole => ({
  index,
  name,
  kind: 'rail',
  col: -1,
  row: -1,
  x: GENERATOR_TERMINALS[name].x,
  z: GENERATOR_TERMINALS[name].z,
  group: index,
});
const TERMINALS = [terminal('OUT', 0), terminal('GND', 1)];

export const GENERATOR_HOLES: HoleSet = {
  holes: TERMINALS,
  groups: [[0], [1]],
  hole: (name) => TERMINALS.find((h) => h.name === name),
};

export const WAVES = ['sine', 'square', 'triangle', 'guitar', 'drums', 'file', 'live'] as const;
export const WAVE_NAMES = {
  ...{ sine: 'Sine', square: 'Square', triangle: 'Triangle' },
  ...{ guitar: 'Guitar', drums: 'Drums', file: 'Sound file', live: 'Live input' },
} as const;
export type WaveShape = (typeof WAVES)[number];
/** Whether it's a sound that's played rather than a wave that goes round `hz` times a second. */
export const isSound = (wave: WaveShape): boolean => wave === 'live' || isRecorded(wave);
/** Whether that's there already, to be played faster or slower. */
export const isRecorded = (wave: WaveShape): boolean => wave === 'guitar' || wave === 'drums' || wave === 'file';
/** The ones there are to go through on a generator: its own file only once it has one, and what's live only if it's that. */
export const wavesOf = (g: Pick<GeneratorDoc, 'sound' | 'wave'>): readonly WaveShape[] =>
  WAVES.filter((w) => (w !== 'file' || g.sound) && (w !== 'live' || g.wave === w));

/** What it's set to put out: "Sine, 1 kHz", "Guitar", or "Drums, 0.5× speed". */
export const waveSays = ({ wave, hz, speed }: Pick<GeneratorDoc, 'wave' | 'hz' | 'speed'>): string =>
  `${WAVE_NAMES[wave]}${!isSound(wave) ? `, ${formatFrequency(hz)}` : speed && isRecorded(wave) ? `, ${speedSays(speed)} speed` : ''}`;
export const speedSays = (speed = 1): string => `${Number(speed.toFixed(2))}×`;

/** What its knobs reach: hertz, volts from the bottom of the wave to its top, and volts its middle is moved by. */
export const GENERATOR_RANGE = { hz: [0.1, 1e6], volts: [0, 20], offset: [-10, 10], speed: [0.25, 4] } as const;
/** A new one gives 0 to 5 V, which a chip can take, a thousand times a second. */
export const GENERATOR_USUAL = { wave: 'square', hz: 1000, volts: 5, offset: 2.5 } as const;
/** What a sound comes out at to begin with: about what a guitar's own pickup gives. */
export const SOUND_USUAL = { volts: 0.2, offset: 0 } as const;
/** Its settings as it can have them: within its knobs' reach, no nearer than they set, and never past 10 V either way. */
export function withinReach<T extends Pick<GeneratorDoc, 'hz' | 'volts' | 'offset' | 'speed'>>(g: T): T {
  const keep = (v: number, [least, most]: readonly [number, number] | readonly number[]): number =>
    Math.min(most, Math.max(least, v));
  const cents = (v: number): number => Math.round(v * 100) / 100;
  const volts = cents(keep(g.volts, GENERATOR_RANGE.volts));
  const spare = GENERATOR_RANGE.offset[1] - volts / 2;
  const { speed: _, ...rest } = g;
  const speed = cents(keep(g.speed ?? 1, GENERATOR_RANGE.speed));
  return {
    ...(rest as T),
    ...(speed === 1 ? {} : { speed }),
    hz: Number(keep(g.hz, GENERATOR_RANGE.hz).toPrecision(4)),
    volts,
    offset: cents(keep(g.offset, [-spare, spare])),
  };
}

/** Every one's output has this in line with it, ohms. */
export const GENERATOR_OHMS = 50;

/** How little an exponential bends, that's used for a straight line: as a share of the line's height. */
const BEND = 1e-5;

/** Which half of a wave it's in at `t`, counted from the start of time. */
const halfAt = (hz: number, t: number): number => Math.floor(t * 2 * hz + 1e-6);

/** What generator `g` puts out from time `t` on, above `ground` volts, and when that stops being so (never, for a sine). */
export function waveOf(g: GeneratorDoc, ground: number, t: number): { wave: Wave; until: number } {
  const dc = ground + g.offset;
  const amp = g.volts / 2;
  if (g.off || !amp)
    return { wave: { dc: g.off ? ground : dc, amp: 0, omega: 0, lambda: 0, from: 0 }, until: Infinity };
  if (isSound(g.wave)) {
    const play = playedBy(g);
    return {
      wave: { dc, amp: play ? amp : 0, omega: 0, lambda: 0, from: 0, ...(play ? { play } : {}) },
      until: Infinity,
    };
  }
  if (g.wave === 'sine') return { wave: { dc, amp, omega: 2 * Math.PI * g.hz, lambda: 0, from: 0 }, until: Infinity };
  const half = halfAt(g.hz, t);
  const until = (half + 1) / (2 * g.hz);
  const up = half % 2 === 0;
  if (g.wave === 'square') return { wave: { dc: dc + (up ? amp : -amp), amp: 0, omega: 0, lambda: 0, from: 0 }, until };
  // A straight line, as the start of an exponential far too slow to see bend.
  const from = up ? -amp : amp;
  const size = (2 * from) / BEND;
  return {
    wave: { dc: dc + from - size, amp: size, omega: 0, lambda: BEND * 2 * g.hz, from: half / (2 * g.hz) },
    until,
  };
}
