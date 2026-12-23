// A part on an I2C bus spoken to a byte at a time, without a circuit: quick to ask about its registers, and about
// what they say at any moment.

import type { I2cDevice } from '../../src/engine/sim/i2c';

export class Master {
  now = 0;
  constructor(
    private readonly device: I2cDevice,
    readonly address: number,
  ) {}

  /** Writes bytes to it; how many it took, or −1 for no answer. */
  write(...bytes: number[]): number {
    if (!this.device.hears(this.address, this.now)) return -1;
    this.device.begin?.(false, this.now);
    const refused = bytes.findIndex((byte) => !this.device.write(byte, this.now));
    this.device.end?.(this.now);
    return refused < 0 ? bytes.length : refused;
  }

  /** Reads `n` bytes from register `reg` on, or from where it is. */
  read(reg: number | null, n = 1): number[] {
    if (reg !== null) this.write(reg);
    if (!this.device.hears(this.address, this.now)) return [];
    this.device.begin?.(true, this.now);
    const bytes = Array.from({ length: n }, () => this.device.read(this.now));
    this.device.end?.(this.now);
    return bytes;
  }

  /** The same, as 16-bit numbers with a sign, high byte first. */
  words(reg: number, n: number): number[] {
    const b = this.read(reg, 2 * n);
    return Array.from({ length: n }, (_, i) => ((b[2 * i] << 24) | (b[2 * i + 1] << 16)) >> 16);
  }
}
