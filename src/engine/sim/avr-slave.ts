// The ATmega328P spoken to by another: its I2C port answering to its own address, and its SPI port with somebody
// else working the clock. avr8js has neither. Both follow the wires edge by edge, as the hardware does, and the
// program hears of a whole byte.

import type { CPU } from 'avr8js';

const [TWSR, TWAR, TWDR, TWCR, TWAMR] = [0xb9, 0xba, 0xbb, 0xbc, 0xbd];
/** TWCR: a byte's done (the bus waits while it's set), answer, and on. */
const [TWINT, TWEA, TWEN] = [0x80, 0x40, 0x04];

/** What it tells the program, in TWSR. */
const enum Say {
  Nothing = 0xf8,
  /** Called to take bytes, or (`General`) everybody was; each byte taken, answered or not; and that's all. */
  CalledToTake = 0x60,
  General = 0x70,
  Took = 0x80,
  TookLast = 0x88,
  GeneralTook = 0x90,
  GeneralTookLast = 0x98,
  Stopped = 0xa0,
  /** Called to give bytes; each given and wanted, given and not, and the last it had. */
  CalledToGive = 0xa8,
  Gave = 0xb8,
  Refused = 0xc0,
  GaveLast = 0xc8,
}

const enum Phase {
  Idle,
  Address,
  Take,
  Give,
}

export class I2cSlave {
  /** What it does to the wires: 0 holds one low. */
  sda: 0 | 1 = 1;
  scl: 0 | 1 = 1;
  /** Somebody has the bus: between a START and a STOP. */
  busy = false;
  private phase = Phase.Idle;
  private bits = 0;
  private acc = 0;
  private out = 0;
  private answered = false;
  /** The program has said this is the last byte it has. */
  private last = false;
  private general = false;
  /** Called, and not yet let go: it's told when the talk ends. */
  private called = false;
  /** Something more to say once the program has dealt with what was said last. */
  private next: Say | null = null;
  private was = { sda: 1 as 0 | 1, scl: 1 as 0 | 1 };

  /** `say` puts a status in TWSR and sets TWINT; `later` does something a moment on. */
  constructor(
    private readonly cpu: CPU,
    private readonly say: (status: number) => void,
    private readonly later: (act: () => void) => void,
  ) {}

  /** Whether it answers to anything. */
  get listening(): boolean {
    const { data } = this.cpu;
    return (data[TWCR] & (TWEN | TWEA)) === (TWEN | TWEA) && data[TWAR] !== 0;
  }
  get engaged(): boolean {
    return this.called || this.phase !== Phase.Idle;
  }

  reset(): void {
    this.sda = this.scl = 1;
    this.busy = this.called = false;
    this.phase = Phase.Idle;
    this.next = null;
  }

  /** The wires are now at these levels. `own`: this chip has the bus itself. */
  step(sda: 0 | 1, scl: 0 | 1, own: boolean): void {
    const { was } = this;
    this.was = { sda, scl };
    if (scl && was.scl) {
      if (sda !== was.sda) this.mark(!sda, own);
    } else if (own || this.phase === Phase.Idle) return;
    else if (scl) this.rise(sda);
    else if (was.scl) this.fall();
  }

  private mark(start: boolean, own: boolean): void {
    this.busy = start && !own;
    const told = this.called && this.phase !== Phase.Give;
    this.called = false;
    this.sda = 1;
    this.phase = start && !own && this.listening ? Phase.Address : Phase.Idle;
    this.bits = this.acc = 0;
    if (told) this.tell(Say.Stopped);
  }

  private rise(bit: 0 | 1): void {
    if (++this.bits <= 8) this.acc = ((this.acc << 1) | bit) & 0xff;
    // The master wants no more when it doesn't answer.
    else if (this.phase === Phase.Give) this.answered = !bit;
  }

  private fall(): void {
    const { data } = this.cpu;
    if (this.bits < 8) {
      if (this.phase === Phase.Give) this.sda = this.bit();
      return;
    }
    if (this.bits === 8) {
      if (this.phase === Phase.Address) this.answered = this.mine();
      else if (this.phase === Phase.Take) {
        this.answered = !!(data[TWCR] & TWEA);
        data[TWDR] = this.acc;
      }
      this.sda = this.phase !== Phase.Give && this.answered ? 0 : 1;
      return;
    }
    // The ninth is over: the bus waits here till the program has dealt with the byte.
    const { phase, answered, general } = this;
    this.sda = 1;
    this.bits = 0;
    if (phase === Phase.Address) {
      if (!answered) {
        this.phase = Phase.Idle;
        return;
      }
      this.called = true;
      this.phase = this.acc & 1 ? Phase.Give : Phase.Take;
      this.scl = 0;
      this.tell(this.phase === Phase.Give ? Say.CalledToGive : general ? Say.General : Say.CalledToTake);
      return;
    }
    this.scl = 0;
    if (phase === Phase.Give) this.tell(!answered ? Say.Refused : this.last ? Say.GaveLast : Say.Gave);
    else if (general) this.tell(answered ? Say.GeneralTook : Say.GeneralTookLast);
    else this.tell(answered ? Say.Took : Say.TookLast);
  }

  /** Whether the address just heard is one it answers to. */
  private mine(): boolean {
    const { data } = this.cpu;
    this.general = this.acc === 0;
    if (!this.listening) return false;
    return this.general ? !!(data[TWAR] & 1) : !((this.acc ^ data[TWAR]) & 0xfe & ~data[TWAMR]);
  }

  private bit(): 0 | 1 {
    return ((this.out >> (7 - this.bits)) & 1) as 0 | 1;
  }

  private tell(status: Say): void {
    if (this.cpu.data[TWCR] & TWINT) this.next = status;
    else this.say(status);
  }

  /** The program has dealt with what it was told, and written `control` to TWCR. */
  go(control: number): void {
    const { data } = this.cpu;
    if (this.next !== null) {
      const { next } = this;
      this.next = null;
      this.later(() => this.say(next));
      return;
    }
    const status = data[TWSR] & 0xf8;
    if (status < Say.CalledToTake || status > Say.GaveLast) return;
    if (status === Say.CalledToGive || status === Say.Gave) {
      this.out = data[TWDR];
      this.last = !(control & TWEA);
      this.sda = this.bit();
    } else if ([Say.TookLast, Say.GeneralTookLast, Say.Refused, Say.GaveLast].includes(status)) {
      this.called = false;
      this.phase = Phase.Idle;
    }
    data[TWSR] = (data[TWSR] & 7) | Say.Nothing;
    // SDA is there a moment before the clock is let go.
    if (!this.scl) this.later(() => (this.scl = 1));
  }
}

const [SPCR, SPSR, SPDR] = [0x4c, 0x4d, 0x4e];
const [SPE, DORD, MSTR, CPOL, CPHA] = [0x40, 0x20, 0x10, 0x08, 0x04];
const [SPIF, WCOL] = [0x80, 0x40];

export class SpiSlave {
  /** What it has on MISO, or null while it isn't picked. */
  miso: 0 | 1 | null = null;
  private bits = 0;
  private shift = 0;
  private sck: 0 | 1 = 0;
  private picked = false;

  /** `took`: a whole byte has come. */
  constructor(
    private readonly cpu: CPU,
    private readonly took: (byte: number) => void,
  ) {
    const { data } = cpu;
    // Reading SPSR with the flag up and then SPDR clears it, whoever has the clock.
    let seen = false;
    const flag = { address: 0x22, flagRegister: SPSR, flagMask: SPIF, enableRegister: SPCR, enableMask: 0x80 };
    cpu.readHooks[SPSR] = () => {
      seen = !!(data[SPSR] & SPIF);
      return data[SPSR];
    };
    cpu.readHooks[SPDR] = () => {
      if (seen) {
        seen = false;
        data[SPSR] &= ~WCOL;
        cpu.clearInterrupt(flag);
      }
      return data[SPDR];
    };
  }

  /** It's on, with somebody else working the clock. */
  get on(): boolean {
    return (this.cpu.data[SPCR] & (SPE | MSTR)) === SPE;
  }

  /** The program has put this in SPDR, to go out with the next byte; false in the middle of one, when it can't. */
  load(byte: number): boolean {
    if (this.bits) return false;
    this.shift = byte;
    this.show();
    return true;
  }

  private show(): void {
    const { data } = this.cpu;
    if (this.picked) this.miso = ((data[SPCR] & DORD ? this.shift : this.shift >> 7) & 1) as 0 | 1;
  }

  /** The wires are now at these levels. */
  step(ss: 0 | 1, sck: 0 | 1, mosi: 0 | 1): void {
    const control = this.cpu.data[SPCR];
    const was = this.sck;
    this.sck = sck;
    if (!this.on || ss) {
      this.picked = false;
      this.miso = null;
      this.bits = 0;
      return;
    }
    if (!this.picked) {
      this.picked = true;
      this.show();
    }
    if (sck === was) return;
    // A bit is taken as the clock leaves its rest, or as it comes back to it.
    const leaving = sck !== (control & CPOL ? 1 : 0);
    if (leaving === !(control & CPHA)) {
      this.shift = control & DORD ? (this.shift >> 1) | (mosi << 7) : ((this.shift << 1) & 0xff) | mosi;
      if (++this.bits < 8) return;
      this.bits = 0;
      this.took(this.shift);
    } else this.show();
  }
}
