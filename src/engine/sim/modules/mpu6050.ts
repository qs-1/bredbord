// An MPU-6050 on its usual blue board (GY-521): an accelerometer, a gyroscope and a thermometer over I2C at 0x68, or
// 0x69 with AD0 high. How it's tilted is set on its card, about the X and Y axes printed on the board.
//
// It wakes up asleep, showing nothing till a program clears the SLEEP bit. From then on it takes a sample at a
// steady rate and puts it in its registers, and in its FIFO if that's on. Nothing happens here at each sample
// unless somebody has wired INT: what a sample comes to depends only on when it's taken, so it's worked out when
// it's asked for, and it's the same whoever asks.
//
// Not here: the motion processor (DMP) that some libraries load a program into, and the bus on XDA and XCL that it
// can read a compass on.

import { i2cModel, I2cTarget, type I2cModule } from '../i2c';
import { Around } from './around';
import { noise } from './noise';

const PIN = { int: 1, ad0: 2, sda: 5, scl: 6, gnd: 7, vcc: 8 } as const;

const R = {
  accelOffset: 0x06,
  gyroOffset: 0x13,
  divider: 0x19,
  config: 0x1a,
  gyroConfig: 0x1b,
  accelConfig: 0x1c,
  motionThreshold: 0x1f,
  motionTime: 0x20,
  fifoEnable: 0x23,
  pinConfig: 0x37,
  intEnable: 0x38,
  intStatus: 0x3a,
  data: 0x3b,
  pathReset: 0x68,
  userControl: 0x6a,
  power: 0x6b,
  standby: 0x6c,
  fifoCount: 0x72,
  fifo: 0x74,
  whoAmI: 0x75,
} as const;

/** What a program can't write over: what it measures, says and is. */
const readOnly = (reg: number): boolean =>
  (reg >= R.intStatus && reg <= 0x60) || reg === R.fifoCount || reg === R.fifoCount + 1 || reg === R.whoAmI;

const enum Int {
  DataReady = 0x01,
  Overflow = 0x10,
  Motion = 0x40,
}

const FIFO_SIZE = 1024;
/** How quickly the board swings round to a tilt it's given, seconds: that's what the gyroscope feels. */
const SWING = 0.12;
/** Bandwidth for each setting of the low-pass filter, Hz, which is what lets noise through. */
const BANDWIDTH = [260, 184, 94, 44, 21, 10, 5, 260];
/** Noise per root hertz: g, and degrees a second. */
const NOISE = { accel: 400e-6, gyro: 0.005 };
/** For each setting of the high-pass filter: how long a change goes on counting as movement, seconds. */
const HIGH_PASS = [0, 0.032, 0.064, 0.127, 0.253];
const CELSIUS = 25;
/** An INT pulse, when it isn't held till it's read, seconds. */
const PULSE = 50e-6;
/** The board's regulator, volts: its pull-ups and INT go no higher. */
const LOGIC = 3.3;

const RAD = Math.PI / 180;

/** One axis on its way round: where it was and when it set off, and where it's going. Degrees. */
interface Swing {
  from: number;
  to: number;
  since: number;
}

export class Mpu6050 implements I2cModule {
  readonly port = new I2cTarget(this);
  readonly around = new Around('sensor-mpu6050');
  private regs = new Uint8Array(128);
  private at = 0;
  private addressed = false;
  private ad0 = 0;
  private now = 0;
  private x: Swing | null = null;
  private y: Swing | null = null;
  /** When it was woken, and at what rate it has sampled since; samples are counted from there. */
  private woke = Infinity;
  private period = 1e-3;
  /** The last sample its registers, its FIFO and its status have taken in. */
  private taken = 0;
  private status = 0;
  /** When its motion detector will have seen enough of a movement under way. */
  private motionSeen = Infinity;
  /** The sample shown, as bytes from ACCEL_XOUT_H on: held still while it's being read. */
  private sample: Uint8Array = new Uint8Array(14);
  private queue: number[] = [];

  constructor() {
    this.reset();
  }

  private reset(): void {
    this.regs.fill(0);
    this.regs[R.power] = 0x40;
    this.regs[R.whoAmI] = 0x68;
    this.sample.fill(0);
    this.queue = [];
    this.status = this.taken = 0;
    this.motionSeen = Infinity;
    this.woke = Infinity;
  }

  /** How it's held, from `now` on. */
  tilt(now: number, around: Readonly<Record<string, number>>, ad0: number): void {
    this.run(now);
    this.ad0 = ad0;
    const to = (swing: Swing | null, angle: number): Swing =>
      !swing
        ? { from: angle, to: angle, since: now }
        : swing.to === angle
          ? swing
          : { from: angleOf(swing, now), to: angle, since: now };
    const [x, y] = [to(this.x, around.x), to(this.y, around.y)];
    if (this.x && (x !== this.x || y !== this.y)) this.moved(now, x, y);
    [this.x, this.y] = [x, y];
  }

  hears(address: number): boolean {
    return address === (this.ad0 ? 0x69 : 0x68);
  }

  begin(reading: boolean, now: number): void {
    this.run(now);
    this.addressed = !reading;
    if (reading) this.show();
  }

  write(byte: number, now: number): boolean {
    this.run(now);
    if (this.addressed) {
      this.at = byte & 0x7f;
      this.addressed = false;
      return true;
    }
    const at = this.at;
    if (at !== R.fifo) this.at = (at + 1) & 0x7f;
    if (at === R.fifo) this.push([byte]);
    if (readOnly(at) || at === R.fifo) return true;
    this.regs[at] = byte;
    if (at === R.power && byte & 0x80) this.reset();
    // These do their work and clear themselves.
    if (at === R.userControl) {
      if (byte & 4) this.queue = [];
      this.regs[at] = byte & 0xf8;
    }
    if (at === R.pathReset) this.regs[at] = 0;
    if (at === R.power || at === R.divider || at === R.config) this.pace(now);
    return true;
  }

  read(now: number): number {
    this.run(now);
    const at = this.at;
    if (at !== R.fifo) this.at = (at + 1) & 0x7f;
    // Reading its status clears it, or reading anything does, by INT_RD_CLEAR.
    const { status } = this;
    if (at === R.intStatus || this.regs[R.pinConfig] & 0x10) this.status = 0;
    if (at === R.intStatus) return status;
    if (at >= R.data && at < R.data + 14) return this.sample[at - R.data];
    if (at === R.fifoCount) return this.queue.length >> 8;
    if (at === R.fifoCount + 1) return this.queue.length & 0xff;
    if (at === R.fifo) return this.queue.shift() ?? 0;
    return this.regs[at];
  }

  /** How often it samples has changed, or whether it does. */
  private pace(now: number): void {
    const awake = !(this.regs[R.power] & 0x40);
    const filter = this.regs[R.config] & 7;
    const period = (1 + this.regs[R.divider]) / (filter === 0 || filter === 7 ? 8000 : 1000);
    if (awake && this.woke < Infinity && period === this.period) return;
    this.period = period;
    this.woke = awake ? now : Infinity;
    this.taken = 0;
  }

  /** How many samples it has taken by `now`. */
  private samplesBy(now: number): number {
    return now < this.woke ? 0 : Math.floor((now - this.woke) / this.period + 1e-6);
  }

  /** Takes in the samples up to `now`. */
  private run(now: number): void {
    if (!(now > this.now)) return;
    this.now = now;
    const n = this.samplesBy(now);
    if (n > this.taken) {
      this.status |= Int.DataReady;
      if (this.regs[R.userControl] & 0x40 && this.regs[R.fifoEnable] & 0xf8)
        // Any older than these have been pushed out again by now.
        for (let k = Math.max(this.taken + 1, n - FIFO_SIZE / 2); k <= n; k++) this.push(this.chosen(this.bytes(k)));
      this.taken = n;
    }
    if (now >= this.motionSeen) {
      this.status |= Int.Motion;
      this.motionSeen = Infinity;
    }
  }

  private push(bytes: readonly number[]): void {
    this.queue.push(...bytes);
    if (this.queue.length <= FIFO_SIZE) return;
    this.queue.splice(0, this.queue.length - FIFO_SIZE);
    this.status |= Int.Overflow;
  }

  /** What of a sample goes in the FIFO. */
  private chosen(bytes: Uint8Array): number[] {
    const on = this.regs[R.fifoEnable];
    return [
      ...(on & 0x08 ? bytes.subarray(0, 6) : []),
      ...(on & 0x80 ? bytes.subarray(6, 8) : []),
      ...[0x40, 0x20, 0x10].flatMap((bit, k) => (on & bit ? [...bytes.subarray(8 + 2 * k, 10 + 2 * k)] : [])),
    ];
  }

  /** Puts the latest sample in the registers. */
  private show(): void {
    if (this.taken) this.sample = this.bytes(this.taken);
  }

  /** Sample `n` as it's read, high bytes first: acceleration, temperature, rotation. */
  private bytes(n: number): Uint8Array {
    const { regs } = this;
    const t = this.woke + n * this.period;
    const width = Math.sqrt(1.57 * BANDWIDTH[regs[R.config] & 7]);
    const accelScale = 16384 >> ((regs[R.accelConfig] >> 3) & 3);
    const gyroScale = 131 / (1 << ((regs[R.gyroConfig] >> 3) & 3));
    const off = regs[R.standby];
    const word = (reg: number): number => (((regs[reg] << 8) | regs[reg + 1]) << 16) >> 16;
    const { g, rate } = this.motion(t);
    const out = new Uint8Array(14);
    const put = (k: number, value: number): void => {
      const v = Math.max(-32768, Math.min(32767, Math.round(value)));
      out[2 * k] = (v >> 8) & 0xff;
      out[2 * k + 1] = v & 0xff;
    };
    for (let k = 0; k < 3; k++) {
      // The offsets a program sets are in the scales of 16 g and 1000 degrees a second.
      const accel = g[k] + NOISE.accel * width * noise(n, k) + word(R.accelOffset + 2 * k) / 2048;
      const gyro = rate[k] + NOISE.gyro * width * noise(n, 3 + k) + word(R.gyroOffset + 2 * k) / 32.8;
      put(k, off & (0x20 >> k) ? 0 : accel * accelScale);
      put(4 + k, off & (4 >> k) ? 0 : gyro * gyroScale);
    }
    if (!(regs[R.power] & 8)) put(3, (CELSIUS - 36.53) * 340 + 6 * noise(n, 6));
    return out;
  }

  /** What it feels at `t`: gravity along each of its axes, in g, and how fast it turns about them, degrees a second. */
  private motion(t: number): { g: number[]; rate: number[] } {
    const { x, y } = this;
    if (!x || !y) return { g: [0, 0, 1], rate: [0, 0, 0] };
    const [roll, pitch] = [angleOf(x, t) * RAD, angleOf(y, t) * RAD];
    const [rolling, pitching] = [speedOf(x, t), speedOf(y, t)];
    return {
      g: [-Math.sin(pitch), Math.cos(pitch) * Math.sin(roll), Math.cos(pitch) * Math.cos(roll)],
      rate: [rolling, pitching * Math.cos(roll), -pitching * Math.sin(roll)],
    };
  }

  /** It has been moved: whether that's enough, and goes on long enough, for its motion detector. */
  private moved(now: number, x: Swing, y: Swing): void {
    const { regs } = this;
    const hold = HIGH_PASS[regs[R.accelConfig] & 7] ?? 0;
    const threshold = regs[R.motionThreshold] * 0.002;
    if (!(this.woke <= now) || !hold || !threshold) return;
    // The change the filter lets through, in g, which dies away as the swing does.
    const change = Math.hypot(speedOf(x, now), speedOf(y, now)) * RAD * hold;
    const lasts = SWING * Math.log(change / threshold);
    const needs = regs[R.motionTime] * 1e-3;
    if (lasts > needs) this.motionSeen = Math.min(this.motionSeen, now + needs);
  }

  /** INT: whether it's driven high, and when that changes by itself. */
  interrupt(now: number): { high: boolean; next: number } {
    const { regs } = this;
    const config = regs[R.pinConfig];
    const enabled = regs[R.intEnable];
    let active = !!(this.status & enabled);
    let next = Infinity;
    if (enabled & Int.DataReady && this.woke < Infinity) {
      const last = this.woke + this.taken * this.period;
      next = last + this.period;
      if (!(config & 0x20)) {
        active = this.taken > 0 && now < last + PULSE - 1e-9;
        if (active) next = last + PULSE;
      }
    }
    if (enabled & Int.Motion) next = Math.min(next, this.motionSeen);
    return { high: active === !(config & 0x80), next };
  }

  says(): string {
    const { x, y } = this;
    if (!x || !y) return '';
    const held = x.to || y.to ? `Tilted ${x.to}° about X and ${y.to}° about Y` : 'Lying level';
    return this.woke < Infinity ? held : `${held}, asleep until a program wakes it`;
  }
}

const angleOf = ({ from, to, since }: Swing, t: number): number =>
  to + (from - to) * Math.exp(-Math.max(0, t - since) / SWING);
const speedOf = ({ from, to, since }: Swing, t: number): number =>
  t < since ? 0 : ((to - from) / SWING) * Math.exp(-(t - since) / SWING);

export const MPU6050_MODEL = i2cModel({
  ...PIN,
  minVcc: 3,
  pullUp: (vcc) => Math.min(vcc, LOGIC),
  make: () => new Mpu6050(),
  inputs: [PIN.ad0],
  outputs: [PIN.int],
  bias: [
    { pin: PIN.ad0, volts: () => 0, g: 1 / 4700 },
    // Letting go of INT is driving it high: from the board's 3.3 V, not from VCC as an output here would.
    { pin: PIN.int, volts: (vcc) => Math.min(vcc, LOGIC), g: 1 / 100 },
  ],
  clocked: true,
  eval(io, module, s) {
    const mpu = module as Mpu6050;
    mpu.tilt(io.now, mpu.around.of(io), io.get(PIN.ad0));
    const { high, next } = mpu.interrupt(io.now);
    io.set(PIN.int, high ? null : 0);
    s.wake = io.connected?.(PIN.int) ? next : Infinity;
  },
});
