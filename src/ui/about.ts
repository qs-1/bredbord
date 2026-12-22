// What a part is for, in a few plain sentences, and where its datasheet is: the selection card's
// About fold. Only parts get one (not boards, wires or instruments), and only parts with a real
// part number get a datasheet: a resistor or a button has nothing worth opening.

import type { PartDef } from '../engine/parts';

export interface About {
  /** One to three short sentences: what it does and how it's used. */
  readonly text: string;
  /** The maker's datasheet (a PDF or the product's page), opened in a new tab. */
  readonly datasheet?: string;
}

const TI = (name: string): string => `https://www.ti.com/lit/ds/symlink/${name}.pdf`;
const ONSEMI = (name: string): string => `https://www.onsemi.com/pdf/datasheet/${name}.pdf`;

/** By part id: chips, diodes, transistors and modules, each with its own part number. */
const BY_ID: Readonly<Record<string, About>> = {
  '74LS00': {
    text: 'Each output goes low only when both its inputs are high. Every other gate can be built from NANDs alone.',
    datasheet: TI('sn74ls00'),
  },
  '74LS02': {
    text: 'Each output goes high only when both its inputs are low. Like the NAND, enough NORs can make any other gate.',
    datasheet: TI('sn74ls02'),
  },
  '74LS04': {
    text: 'Each output is the opposite of its input: high in, low out.',
    datasheet: TI('sn74ls04'),
  },
  '74LS14': {
    text: 'Inverters whose inputs switch at two different levels, so a slow or noisy signal comes out as clean edges. With a resistor and a capacitor, one makes a simple clock.',
    datasheet: TI('sn74ls14'),
  },
  '74LS08': {
    text: 'Each output goes high only when both its inputs are high.',
    datasheet: TI('sn74ls08'),
  },
  '74LS10': {
    text: 'Each output goes low only when all three of its inputs are high.',
    datasheet: TI('sn74ls10'),
  },
  '74LS11': {
    text: 'Each output goes high only when all three of its inputs are high.',
    datasheet: TI('sn74ls11'),
  },
  '74LS27': {
    text: 'Each output goes high only when all three of its inputs are low.',
    datasheet: TI('sn74ls27'),
  },
  '74LS32': {
    text: 'Each output goes high when either of its inputs is high.',
    datasheet: TI('sn74ls32'),
  },
  '74LS86': {
    text: 'Each output goes high when its two inputs differ. Handy for comparing bits, and for flipping a bit on command.',
    datasheet: TI('sn74ls86a'),
  },
  '74LS74': {
    text: 'On each rising edge of its clock, Q takes the level at D and holds it until the next. Preset and clear (active low) set or reset it at once.',
    datasheet: TI('sn74ls74a'),
  },
  '74LS76': {
    text: 'On each falling clock edge, J and K low holds, J high sets, K high resets, and both high toggles. Active-low preset and clear override the clock immediately.',
    datasheet: TI('sn54ls76a'),
  },
  '74LS107': {
    text: 'Two JK flip-flops triggered on the falling clock edge: J and K low holds, J high sets, K high resets, and both high toggles. Active-low clear resets Q to zero immediately.',
    datasheet: TI('sn74ls107a'),
  },
  '74LS138': {
    text: 'Three address inputs pick one of eight outputs and pull it low; the rest stay high. Often used for chip-select decoding to enable one device on a bus at a time.',
    datasheet: TI('sn74ls138'),
  },
  '74LS139': {
    text: 'Two address inputs pick one of four outputs and pull it low. Each half has its own enable, active low.',
    datasheet: TI('sn74ls139a'),
  },
  '74LS47': {
    text: 'Turns a number from 0 to 9 on four inputs into the seven segment lines of a digit. Its outputs pull low to light a segment, so it drives common anode displays, each segment through its own resistor.',
    datasheet: TI('sn74ls47'),
  },
  '74LS125': {
    text: 'Each buffer passes its input through while its enable is low. When enable is high, the output goes high-impedance, letting multiple chips share one wire.',
    datasheet: TI('sn74ls125a'),
  },
  '74LS157': {
    text: 'One select input chooses, for all four at once, whether each output follows its A input (low) or its B input (high).',
    datasheet: TI('sn74ls157'),
  },
  '74HC153': {
    text: 'Two select inputs choose which of four inputs each output follows. It is CMOS: its inputs must never be left floating.',
    datasheet: TI('sn74hc153'),
  },
  '74LS161': {
    text: 'Counts up in binary on each rising clock edge while both enables are high. It can load a value or clear to zero, and its carry output goes high at 15, to chain counters.',
    datasheet: TI('sn74ls161a'),
  },
  '74LS193': {
    text: 'Counts up on a pulse at one clock input and down on the other. It can load a value or clear, and its carry and borrow outputs chain counters.',
    datasheet: TI('sn74ls193'),
  },
  '74LS173': {
    text: 'Stores four bits on a rising clock edge while its load inputs are low. Its outputs can switch to high-impedance, letting the register connect directly to a shared bus.',
    datasheet: TI('sn74ls173a'),
  },
  '74LS245': {
    text: 'Passes eight bits from its A side to its B side, or back, as DIR says, while its enable is low. The usual way to put a register onto a shared bus.',
    datasheet: TI('sn74ls245'),
  },
  '74LS273': {
    text: 'Eight D flip-flops on one clock: on each rising edge all eight outputs take the levels at their inputs. Clear sets them all to zero.',
    datasheet: TI('sn74ls273'),
  },
  '74LS283': {
    text: 'Adds two 4-bit numbers and a carry in, giving a 4-bit sum and a carry out. Chain two for 8 bits; with XOR gates on one input it can subtract too.',
    datasheet: TI('sn74ls283'),
  },
  '74HC595': {
    text: 'Bits go in one at a time on a data pin and a clock, then a pulse on the latch clock copies all eight to the outputs at once. Three wires drive eight outputs, and more chips chain on.',
    datasheet: TI('sn74hc595'),
  },
  '74HC165': {
    text: 'Holding load low takes a snapshot of eight inputs; then each clock pulse shifts one of them out of a single pin. The usual way to read eight buttons with three wires.',
    datasheet: TI('sn74hc165'),
  },
  NE555: {
    text: 'Two resistors and a capacitor make it a clock, at about 1.44 ÷ ((R1 + 2·R2) × C) hertz. Wired as a one-shot, a pulse on its trigger gives one output pulse 1.1 × R × C long.',
    datasheet: TI('ne555'),
  },
  W65C02S: {
    text: 'An 8-bit processor with 16 address lines, so it can reach 64K. At reset it reads where to start from $FFFC and $FFFD. Its clock can be slowed right down, or stopped, to watch it step.',
    datasheet: 'https://www.westerndesigncenter.com/wdc/documentation/w65c02s.pdf',
  },
  AT28C256: {
    text: 'Memory that keeps its contents with the power off, and can be rewritten in the circuit. Fifteen address lines pick one of 32,768 bytes. It usually holds a processor’s program.',
    datasheet: 'https://ww1.microchip.com/downloads/en/DeviceDoc/doc0006.pdf',
  },
  '28C16': {
    text: 'Memory that keeps its contents with the power off. Eleven address lines pick one of 2,048 bytes, which makes it a handy lookup table: digits for a display, or a computer’s microcode.',
    datasheet: 'https://ww1.microchip.com/downloads/en/DeviceDoc/doc0540.pdf',
  },
  '62256': {
    text: 'Volatile static RAM storing 32,768 bytes, losing its contents when power is removed. Chip enable, output enable, and write enable are all active low.',
  },
  '74LS189': {
    text: 'Stores 16 words of 4 bits each. Data reads back inverted, and its outputs go high-impedance whenever the chip is deselected or writing.',
  },
  '1N4148': {
    text: 'Lets current through one way only, from anode to cathode; the black band marks the cathode. Small and fast, for signals and logic.',
    datasheet: 'https://www.vishay.com/docs/81857/1n4148.pdf',
  },
  '1N4007': {
    text: 'Lets current through one way only, up to 1 A; the band marks the cathode. Guards a circuit against its power being put in backwards.',
    datasheet: 'https://www.vishay.com/docs/88503/1n4001.pdf',
  },
  '2N3904': {
    text: 'A small current into the base lets one about 150 times larger flow from collector to emitter, up to 200 mA. Switches an LED or buzzer from a logic output, with a resistor of a few kΩ on the base.',
    datasheet: ONSEMI('2n3903-d'),
  },
  '2N2222': {
    text: 'An NPN transistor that lets a small base current switch a much larger collector-to-emitter current, up to 600 mA. Drives heavier loads like a small motor or relay through a base resistor.',
    datasheet: ONSEMI('pn2222a-d'),
  },
  '2N3906': {
    text: 'A PNP transistor that conducts from emitter to collector when its base is pulled roughly 0.7 V below its emitter, up to 200 mA. Used to switch the positive (high) side of a load.',
    datasheet: ONSEMI('2n3906-d'),
  },
  nano: {
    text: 'A small board around an ATmega328P microcontroller. It runs a program, reading and driving its pins: D0 to D13 digital, A0 to A7 analog inputs.',
    datasheet: 'https://docs.arduino.cc/hardware/nano',
  },
  'lcd-1602': {
    text: 'Two rows of 16 characters, run by an HD44780 controller. RS chooses a command or a character, the data lines carry it, and a pulse on E sends it.',
    datasheet: 'https://www.sparkfun.com/datasheets/LCD/HD44780.pdf',
  },
  pico: {
    text: 'A Raspberry Pi board around the RP2040: two Arm Cortex-M0+ cores, 264 KB of RAM and 2 MB of flash. Here it runs Doom, or any .uf2 you load, with a TFT screen on its SPI pins and an I2S amplifier for the sound.',
    datasheet: 'https://datasheets.raspberrypi.com/pico/pico-datasheet.pdf',
  },
  'tft-st7735': {
    text: 'A 1.8" colour screen of 160 × 128 pixels, run by an ST7735 controller. Pixels arrive over SPI (SCL and SDA) while CS is low; DC says whether a byte is a command or data, and BL lights it.',
    datasheet: 'https://www.displayfuture.com/Display/datasheet/controller/ST7735.pdf',
  },
  'oled-ssd1306': {
    text: 'A 0.96" screen of 128 × 64 dots that light by themselves, run by an SSD1306 controller. It takes commands and picture bytes over I2C at address 0x3C: SCL is the clock and SDA the data. It works from 3.3 V or 5 V.',
    datasheet: 'https://cdn-shop.adafruit.com/datasheets/SSD1306.pdf',
  },
  'i2s-amp': {
    text: 'A MAX98357A amplifier with a small speaker. Sound arrives as numbers over I2S: BCLK ticks once a bit, DIN carries the bits, and LRC says whether they are for the left or the right. Left open, SD plays both sides together and GAIN is 9 dB; SD to GND turns it off.',
    datasheet: 'https://www.analog.com/media/en/technical-documentation/data-sheets/max98357a-max98357b.pdf',
  },
};

/** By kind, for the parts without a part number worth looking up. */
const BY_KIND: Partial<Record<PartDef['kind'], About>> = {
  led: {
    text: 'Lights when current flows from its anode (the longer leg) to its cathode (the flat side). It always needs a resistor in series: 220 Ω to 1 kΩ from 5 V.',
  },
  resistor: {
    text: 'Limits current: the current through it is the voltage across it divided by its resistance. Its coloured bands give its value, and it goes either way round.',
  },
  pot: {
    text: 'A resistor with a contact that slides along it as the knob turns, so the middle leg’s voltage moves between those of the outer two.',
  },
  power: {
    text: 'Feeds the breadboard’s power rails, red for the supply and blue for ground. The jumper on each side picks 5 V, 3.3 V or off.',
  },
  button: {
    text: 'Joins its two pairs of legs while it’s held down. With a resistor pulling the input the other way, it gives a logic input a clear high or low.',
  },
  slide: {
    text: 'Joins its middle leg to one end leg or the other, depending on which way it’s slid.',
  },
  pushswitch: {
    text: 'Press once to switch, press again to switch back. Inside are two separate changeover switches that move together.',
  },
  dipswitch: {
    text: 'A row of tiny on and off switches, each joining the two pins across from it. With pull-up or pull-down resistors, it sets a number by hand.',
  },
  display: {
    text: 'Seven LEDs in the shape of a digit, plus a decimal point, with one leg shared by all of them. Each segment still needs its own resistor.',
  },
  bargraph: {
    text: 'Ten LEDs in a row, each with its own pair of pins. Each needs a resistor, which a resistor network supplies in one piece.',
  },
  network: {
    text: 'Eight resistors with one end of each joined to pin 1, by the dot. Pin 1 to ground or the supply makes eight pull-downs or pull-ups at once.',
  },
};

export function aboutPart(def: PartDef): About | null {
  if (def.kind === 'capacitor')
    return def.style === 'ceramic'
      ? {
          text: 'Stores a little charge. A 100 nF one beside each chip’s power pins smooths out the supply. It goes either way round.',
        }
      : {
          text: 'Stores much more charge, for timing and smoothing a supply. The stripe marks its negative leg: it must go the right way round.',
        };
  if (def.kind === 'display')
    return {
      text: `${BY_KIND.display!.text} ${
        def.common === 'cathode'
          ? 'Common cathode: the shared leg goes to ground, and a segment lights when its pin is driven high.'
          : 'Common anode: the shared leg goes to the supply, and a segment lights when its pin is pulled low.'
      }`,
    };
  return BY_ID[def.id] ?? BY_KIND[def.kind] ?? null;
}
