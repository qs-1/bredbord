// A BME280 on a small purple board: temperature, humidity and air pressure over I2C at address 0x76, on pins
// SDA, SCL, GND, VIN.
//
// The chip gives raw numbers and the figures it was calibrated with in the factory, and the program does the
// maths. So what's set on its card is taken back through that maths here to the raw numbers that come to it.
// It sleeps until told to measure, once (forced) or over and over (normal). A measurement takes a time that
// depends on how many samples it averages, and its numbers all change together at the end of it.
//
// Writes come in pairs, a register and its value, and don't go on to the next one by themselves; reads do.

import { i2cModel, I2cTarget, type I2cModule } from '../i2c';
import { Around } from './around';
import { noise } from './noise';

/** The figures every BME280 has its own of, by the datasheet's names: these are typical ones. */
export const DIG = {
  T1: 27504,
  T2: 26435,
  T3: -1000,
  P1: 36477,
  P2: -10685,
  P3: 3024,
  P4: 2855,
  P5: 140,
  P6: -7,
  P7: 15500,
  P8: -14600,
  P9: 6000,
  H1: 75,
  H2: 362,
  H3: 0,
  H4: 313,
  H5: 50,
  H6: 30,
} as const;

const ID = 0xd0;
const RESET = 0xe0;
const CTRL_HUM = 0xf2;
const STATUS = 0xf3;
const CTRL_MEAS = 0xf4;
const CONFIG = 0xf5;
const DATA = 0xf7;

/** Samples averaged for each setting of three bits; 0 leaves that one out. */
const SAMPLES = [0, 1, 2, 4, 8, 16, 16, 16];
/** How long it rests between measurements in normal mode, seconds. */
const STANDBY = [0.5e-3, 62.5e-3, 125e-3, 250e-3, 500e-3, 1, 10e-3, 20e-3];
/** How long it goes on copying its figures into its registers after a reset, seconds. */
const COPYING = 2e-3;
/** What the raw numbers read when there's nothing to say: 20 bits for temperature and pressure, 16 for humidity. */
const NOTHING = [0x80000, 0x80000, 0x8000] as const;
/** The noise in one sample: °C, Pa and %. */
const NOISE = { temperature: 0.005, pressure: 3.3, humidity: 0.02 };

/** The datasheet's formulas: `fine` carries the temperature into the other two. */
export function fineTemperature(raw: number): number {
  const a = (raw / 16384 - DIG.T1 / 1024) * DIG.T2;
  const b = raw / 131072 - DIG.T1 / 8192;
  return a + b * b * DIG.T3;
}
/** Pascals. */
export function pressureOf(raw: number, fine: number): number {
  let a = fine / 2 - 64000;
  let b = (a * a * DIG.P6) / 32768;
  b += a * DIG.P5 * 2;
  b = b / 4 + DIG.P4 * 65536;
  a = ((DIG.P3 * a * a) / 524288 + DIG.P2 * a) / 524288;
  a = (1 + a / 32768) * DIG.P1;
  let p = ((1048576 - raw - b / 4096) * 6250) / a;
  a = (DIG.P9 * p * p) / 2147483648;
  b = (p * DIG.P8) / 32768;
  return (p += (a + b + DIG.P7) / 16);
}
/** Percent, before it's kept to 0–100. */
export function humidityOf(raw: number, fine: number): number {
  const t = fine - 76800;
  const h =
    (raw - (DIG.H4 * 64 + (DIG.H5 / 16384) * t)) *
    ((DIG.H2 / 65536) * (1 + (DIG.H6 / 67108864) * t * (1 + (DIG.H3 / 67108864) * t)));
  return h * (1 - (DIG.H1 * h) / 524288);
}

/** The raw number of so many bits that `f` makes `wanted` of, or comes nearest to it: `f` only goes one way. */
function rawFor(wanted: number, bits: number, f: (raw: number) => number): number {
  let [low, high] = [0, 2 ** bits - 1];
  const rises = f(high) > f(low);
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (f(mid) < wanted === rises) low = mid;
    else high = mid;
  }
  return Math.abs(f(low) - wanted) < Math.abs(f(high) - wanted) ? low : high;
}

const u16 = (value: number): [number, number] => [value & 0xff, (value >> 8) & 0xff];

function calibration(): Uint8Array {
  const regs = new Uint8Array(256);
  const { T1, T2, T3, P1, P2, P3, P4, P5, P6, P7, P8, P9, H1, H2, H3, H4, H5, H6 } = DIG;
  regs.set([T1, T2, T3, P1, P2, P3, P4, P5, P6, P7, P8, P9].flatMap(u16), 0x88);
  regs[0xa1] = H1;
  // H4 and H5 are 12 bits each and share the byte between them.
  regs.set([...u16(H2), H3, H4 >> 4, (H4 & 15) | ((H5 & 15) << 4), H5 >> 4, H6], 0xe1);
  regs[ID] = 0x60;
  return regs;
}

export class Bme280 implements I2cModule {
  readonly port = new I2cTarget(this);
  readonly around = new Around('sensor-bme280');
  private readonly regs = calibration();
  private at = 0;
  /** The next byte written says which register. */
  private addressed = false;
  /** Humidity's setting waits here until CTRL_MEAS is written. */
  private humSamples = 0;
  private copiedBy = 0;
  /** When the measurement under way ends, Infinity for none, and how long one takes. */
  private ends = Infinity;
  private takes = 0;
  private count = 0;
  private now = 0;
  private air: Readonly<Record<string, number>> = {};
  /** What the filter has come to, or null before it has seen anything. */
  private smooth: { temperature: number; pressure: number } | null = null;
  /** The numbers as they were when this read began: they never change half way through. */
  private shadow: Uint8Array = new Uint8Array(8);

  constructor() {
    this.clear();
  }

  private clear(): void {
    this.regs.fill(0, CTRL_HUM, 0x100);
    this.humSamples = 0;
    this.smooth = null;
    this.ends = Infinity;
    this.show(NOTHING);
  }

  /** Goes on to `now` as it was, and then the air round it is this. */
  surround(now: number, air: Readonly<Record<string, number>>): void {
    this.run(now);
    this.air = air;
  }

  hears(address: number): boolean {
    return address === 0x76;
  }

  begin(reading: boolean, now: number): void {
    this.run(now);
    this.addressed = !reading;
    this.shadow = this.regs.slice(DATA, DATA + 8);
  }

  write(byte: number, now: number): boolean {
    this.run(now);
    if (this.addressed) {
      this.at = byte;
      this.addressed = false;
      return true;
    }
    this.addressed = true;
    if (this.at === RESET) {
      if (byte === 0xb6) {
        this.clear();
        this.copiedBy = now + COPYING;
      }
    } else if (this.at === CTRL_HUM) this.regs[CTRL_HUM] = byte & 7;
    else if (this.at === CONFIG) this.regs[CONFIG] = byte & 0xfd;
    else if (this.at === CTRL_MEAS) {
      this.regs[CTRL_MEAS] = byte;
      this.humSamples = SAMPLES[this.regs[CTRL_HUM]];
      if (byte & 3) this.start(now);
      else this.ends = Infinity;
    }
    return true;
  }

  read(now: number): number {
    this.run(now);
    const at = this.at;
    this.at = (at + 1) & 0xff;
    if (at === STATUS) return (this.measuring ? 8 : 0) | (now < this.copiedBy ? 1 : 0);
    return at >= DATA && at < DATA + 8 ? this.shadow[at - DATA] : this.regs[at];
  }

  /** 1 for forced, 3 for normal. */
  private get mode(): number {
    return this.regs[CTRL_MEAS] & 3;
  }

  private get measuring(): boolean {
    return this.now >= this.ends - this.takes && this.now < this.ends;
  }

  private start(at: number): void {
    const [t, p, h] = [this.regs[CTRL_MEAS] >> 5, (this.regs[CTRL_MEAS] >> 2) & 7]
      .map((k) => SAMPLES[k])
      .concat(this.humSamples);
    this.takes = (1 + 2 * t + (p && 2 * p + 0.5) + (h && 2 * h + 0.5)) / 1000;
    this.ends = at + this.takes;
  }

  /** Finishes the measurements that end by `now`. */
  private run(now: number): void {
    if (!(now > this.now)) return;
    this.now = now;
    if (now < this.ends) return;
    let rounds = 1;
    if (this.mode === 3) {
      const every = this.takes + STANDBY[this.regs[CONFIG] >> 5];
      rounds = 1 + Math.floor((now - this.ends) / every);
      this.ends += rounds * every;
    } else {
      this.regs[CTRL_MEAS] &= ~3;
      this.ends = Infinity;
    }
    this.count += rounds;
    this.measure(rounds);
  }

  /** The numbers `rounds` measurements come to, the air being the same for all of them. */
  private measure(rounds: number): void {
    const { count, air } = this;
    const [t, p] = [this.regs[CTRL_MEAS] >> 5, (this.regs[CTRL_MEAS] >> 2) & 7].map((k) => SAMPLES[k]);
    const h = this.humSamples;
    const seen = (value: number, one: number, samples: number, channel: number): number =>
      value + (one / Math.sqrt(samples || 1)) * noise(count, channel);
    let temperature = seen(air.temperature, NOISE.temperature, t, 0);
    let pressure = seen(air.pressure * 100, NOISE.pressure, p, 1);
    // Each measurement moves the filter part of the way there, and the first one all of it.
    const filter = [1, 2, 4, 8, 16, 16, 16, 16][(this.regs[CONFIG] >> 2) & 7];
    if (this.smooth) {
      const left = ((filter - 1) / filter) ** rounds;
      temperature += (this.smooth.temperature - temperature) * left;
      pressure += (this.smooth.pressure - pressure) * left;
    }
    this.smooth = { temperature, pressure };
    const rawT = rawFor(temperature, 20, (raw) => fineTemperature(raw) / 5120);
    const fine = fineTemperature(rawT);
    this.show([
      t ? rawT : NOTHING[0],
      p ? rawFor(pressure, 20, (raw) => pressureOf(raw, fine)) : NOTHING[1],
      h ? rawFor(seen(air.humidity, NOISE.humidity, h, 2), 16, (raw) => humidityOf(raw, fine)) : NOTHING[2],
    ]);
  }

  private show([t, p, h]: readonly number[]): void {
    const long = (raw: number): number[] => [raw >> 12, (raw >> 4) & 0xff, (raw & 15) << 4];
    this.regs.set([...long(p), ...long(t), h >> 8, h & 0xff], DATA);
  }

  says(): string {
    if (this.mode === 3) return 'Measuring over and over';
    return this.count ? 'Measures when it’s asked' : 'Asleep until a program asks it to measure';
  }
}

export const BME280_MODEL = i2cModel({
  sda: 1,
  scl: 2,
  gnd: 3,
  vcc: 4,
  // Its regulator and the chip go on working a good way below 3.3 V.
  minVcc: 2,
  make: () => new Bme280(),
  eval(io, module) {
    const sensor = module as Bme280;
    sensor.surround(io.now, sensor.around.of(io));
  },
});
