// MicroPython for the Pico, for the editor: colours, suggestions and programs to start from. What's wrong in
// the code is MicroPython's own compiler's to say (engine/sim/pico/check.ts).

import type { StreamParser } from '@codemirror/language';
import { python } from '@codemirror/legacy-modes/mode/python';
import { byName, type Example, type Language, type Suggestion } from './language';
import { driverNames } from './pico/drivers';

/** `name: what it does`, a line each. */
const list = (text: string): Suggestion[] =>
  text
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      const [label, detail] = line.trim().split(/: (.*)/);
      return { label, detail };
    });

const MODULES = list(`
  machine: Pins and the chip's hardware
  time: Waiting and the time
  rp2: PIO, DMA and the BOOTSEL button
  framebuf: Drawing into a buffer
  math: Sine, square root and the rest
  random: Random numbers
  struct: Numbers to bytes and back
  array: Lists of numbers, packed
  micropython: Help for speed and memory
  gc: Memory
  os: Files on its flash
  sys: The system
  json: Text to data and back
  asyncio: Doing things side by side
  _thread: The second core
`).concat(driverNames().map((label) => ({ label, detail: 'A driver, saved with your program' })));
const BUILTINS = list(`
  print: Text to the serial monitor
  input: A line from the serial monitor
  range: Numbers in a row
  len: How many
  int: A whole number
  float: A decimal number
  str: Text
  bytes: Bytes, fixed
  bytearray: Bytes that can change
  list: A list
  dict: A dictionary
  tuple: A list that can't change
  abs: Without its sign
  min: The smallest
  max: The largest
  round: To so many places
  sum: All added up
  enumerate: Each with its number
  zip: Side by side
  sorted: In order
  open: A file
  hex: As hexadecimal
  bin: As binary
  chr: A character by its number
  ord: A character's number
  isinstance: Whether it's of a kind
`);
const WORDS = list(`
  def: A function
  class: A kind of object
  while: Repeat while something's true
  for: Repeat for each
  if: Only if
  elif: Or else if
  else: Otherwise
  try: Catch errors
  except: When there's an error
  finally: Whatever happens
  with: With something open
  return: Leave the function
  import: Use a module
  from: Some of a module
  pass: Do nothing
  break: Leave the loop
  continue: Next time round
  lambda: A function in a line
  global: A name from outside
  True: Yes
  False: No
  None: Nothing
`);

const PIN = list(`
  value: 0 or 1; set it with one
  on: To 1
  off: To 0
  toggle: The other way
  irq: Run a function when it changes
  init: Set it up again
  OUT: Drives the pin
  IN: Reads the pin
  PULL_UP: Held high
  PULL_DOWN: Held low
  OPEN_DRAIN: Pulls low or lets go
  IRQ_RISING: Low to high
  IRQ_FALLING: High to low
`);
/** What follows the dot, by module or by class. */
const MEMBERS: Readonly<Record<string, readonly Suggestion[]>> = {
  machine: list(`
    Pin: A GPIO pin, by number or "LED"
    PWM: Pulses on a pin
    ADC: A voltage, on GP26–28
    UART: Serial on two pins
    SPI: SPI on its pins
    I2C: I2C on its pins
    I2S: Sound out to an amplifier
    Timer: Run a function on time
    RTC: The real-time clock
    WDT: Restarts it if it stops answering
    SoftI2C: I2C on any pins
    SoftSPI: SPI on any pins
    freq: The clock speed
    reset: Start again
    unique_id: Its flash's own number
    lightsleep: Sleep, then go on
    deepsleep: Sleep, then start again
    time_pulse_us: How long a pulse lasts
  `),
  time: list(`
    sleep: Wait, in seconds
    sleep_ms: Wait, in milliseconds
    sleep_us: Wait, in microseconds
    ticks_ms: A millisecond count
    ticks_us: A microsecond count
    ticks_diff: How far apart two counts are
    ticks_add: A count moved on
    time: Seconds since 1970
    localtime: The date and time
  `),
  rp2: list(`
    PIO: A PIO block
    StateMachine: One of the 8 PIO state machines
    asm_pio: A PIO program
    DMA: A DMA channel
    bootsel_button: Whether BOOTSEL is held
  `),
  framebuf: list(`
    FrameBuffer: Pixels to draw on
    RGB565: 16-bit colour
    MONO_VLSB: 1 bit, in columns
    MONO_HLSB: 1 bit, in rows
    GS8: 8-bit grey
  `),
  math: list(`
    pi: 3.14159…
    sin: Sine
    cos: Cosine
    sqrt: Square root
    floor: Down to a whole number
    ceil: Up to a whole number
    atan2: The angle to a point
  `),
  random: list(`
    randint: A whole number between two
    random: A number from 0 to 1
    choice: One of a list
    uniform: A number between two
  `),
  struct: list(`
    pack: Numbers to bytes
    unpack: Bytes to numbers
    calcsize: How many bytes
  `),
  Pin: PIN,
  PWM: list(`
    freq: Pulses a second
    duty_u16: How long on, 0–65535
    duty_ns: How long on, in nanoseconds
    deinit: Stop
  `),
  ADC: list(`
    read_u16: The voltage, 0–65535 for 0–3.3 V
    CORE_TEMP: The temperature sensor
  `),
  UART: list(`
    write: Send bytes
    read: The bytes that came
    readline: A line that came
    any: How many bytes have come
    init: Set it up again
  `),
  SPI: list(`
    write: Send bytes
    read: Take bytes
    readinto: Take bytes into a buffer
    write_readinto: Swap bytes
    init: Set it up again
  `),
  I2C: list(`
    scan: Addresses that answer
    readfrom: Bytes from an address
    writeto: Bytes to an address
    readfrom_mem: From a device's register
    writeto_mem: To a device's register
  `),
  I2S: list(`
    write: Send samples
    deinit: Stop
    TX: Sends
    MONO: One channel
    STEREO: Two channels
  `),
  Timer: list(`
    init: Its period and what it runs
    deinit: Stop
    PERIODIC: Again and again
    ONE_SHOT: Once
  `),
  SSD1306_I2C: list(`
    show: Send the picture to the screen
    fill: All one colour
    text: Text, 8 pixels high
    pixel: One pixel
    line: A line
    rect: A rectangle; filled if asked
    ellipse: An ellipse; filled if asked
    contrast: How bright, 0 to 255
    invert: Black on white
    poweroff: Switch it off
    poweron: And on again
  `),
  Matrix8x8: list(`
    show: Send the picture to the matrix
    brightness: 0 to 15
    fill: All on or off
    text: Text, 8 dots high
    pixel: One dot
    line: A line
    rect: A rectangle; filled if asked
    scroll: Move it all
  `),
  FrameBuffer: list(`
    fill: All one colour
    pixel: One pixel
    hline: A line across
    vline: A line down
    line: A line
    rect: A rectangle; filled if asked
    ellipse: An ellipse; filled if asked
    text: Text, 8 pixels high
    scroll: Move it all
    blit: Another buffer onto it
  `),
};
/** Classes of objects people make; what's made from each one is found in the code. */
const CLASSES = new Set([
  'Pin',
  'PWM',
  'ADC',
  'UART',
  'SPI',
  'I2C',
  'I2S',
  'Timer',
  'FrameBuffer',
  'SSD1306_I2C',
  'Matrix8x8',
]);

const GLOBAL: readonly Suggestion[] = [...BUILTINS, ...WORDS, ...MODULES];
const KNOWN = new Set(GLOBAL.map((s) => s.label));

/** Whether the end of `line` is code: not in text or a comment. */
function inCode(line: string): boolean {
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
    } else if (c === '#') return false;
    else if (c === '"' || c === "'") quote = c;
  }
  return !quote;
}

function suggest(before: string, source: () => string): { word: string; options: readonly Suggestion[] } | null {
  const imported = /^\s*(?:import|from)\s+(\w*)$/.exec(before);
  if (imported) return { word: imported[1], options: MODULES };
  const from = /^\s*from\s+(\w+)\s+import\s+(?:.*,\s*)?(\w*)$/.exec(before);
  if (from) return MEMBERS[from[1]] ? { word: from[2], options: MEMBERS[from[1]] } : null;
  if (!inCode(before)) return null;
  const member = /(?:^|[^\w.])([A-Za-z_]\w*)\.(\w*)$/.exec(before);
  if (member) {
    const [, object, word] = member;
    // A module, a class, or something made from a class: `led = Pin(25, Pin.OUT)`.
    const made = new RegExp(`\\b${object}\\s*=\\s*(?:\\w+\\.)?(\\w+)\\(`).exec(source())?.[1];
    const options = MEMBERS[object] ?? (made && CLASSES.has(made) ? MEMBERS[made] : undefined);
    return options ? { word, options } : null;
  }
  const word = /(?:^|[^\w.])([A-Za-z_]\w*)$/.exec(before)?.[1];
  if (!word) return null;
  // The word being typed is in the code as well, so it only counts if it's there again.
  const uses = new Map<string, number>();
  for (const name of source().match(/[A-Za-z_]\w{2,}/g) ?? []) uses.set(name, (uses.get(name) ?? 0) + 1);
  const own = [...uses]
    .filter(([name, n]) => !KNOWN.has(name) && (name !== word || n > 1))
    .map(([label]) => ({ label }));
  return { word, options: [...GLOBAL, ...own] };
}

// One for each kind of part, named after it.
const programs = import.meta.glob<string>('./pico/programs/*.py', { query: '?raw', import: 'default', eager: true });

const EXAMPLES: readonly Example[] = [
  {
    title: 'Blink',
    source: `from machine import Pin
import time

led = Pin("LED", Pin.OUT)  # the LED on the board

while True:
    led.toggle()
    time.sleep(0.5)
`,
  },
  {
    title: 'Button',
    source: `from machine import Pin

button = Pin(14, Pin.IN, Pin.PULL_UP)  # the other leg goes to GND
led = Pin(15, Pin.OUT)  # through a resistor and an LED to GND

while True:
    led.value(not button.value())
`,
  },
  {
    title: 'Fade',
    source: `from machine import Pin, PWM
import time

led = PWM(Pin(15), freq=1000)  # through a resistor and an LED to GND

while True:
    for duty in list(range(0, 65536, 1024)) + list(range(65535, -1, -1024)):
        led.duty_u16(duty)
        time.sleep_ms(10)
`,
  },
  {
    title: 'Voltage',
    source: `from machine import ADC
import time

knob = ADC(26)  # GP26, between 3V3 and GND through a potentiometer

while True:
    volts = knob.read_u16() / 65535 * 3.3
    print(f"{volts:.2f} V")
    time.sleep(0.5)
`,
  },
  {
    title: 'Serial',
    source: `name = input("What's your name? ")
print("Hello,", name)
`,
  },
  {
    title: 'Screen',
    source: `# A 1.8" ST7735 screen: SCL GP18, SDA GP19, DC GP16, CS GP17, RES GP20, VCC and BL 3V3.
from machine import Pin, SPI
import framebuf
import time

W, H = 160, 128
spi = SPI(0, baudrate=24_000_000, sck=Pin(18), mosi=Pin(19))
dc = Pin(16, Pin.OUT)
cs = Pin(17, Pin.OUT, value=1)
rst = Pin(20, Pin.OUT, value=1)


def command(c, data=b""):
    cs(0)
    dc(0)
    spi.write(bytes([c]))
    dc(1)
    if data:
        spi.write(data)
    cs(1)


rst(0)
time.sleep_ms(5)
rst(1)
time.sleep_ms(5)
command(0x11)  # wake up
time.sleep_ms(120)
command(0x3A, b"\\x05")  # 16-bit colour
command(0x36, b"\\xA8")  # landscape
command(0x29)  # on

buffer = bytearray(W * H * 2)
screen = framebuf.FrameBuffer(buffer, W, H, framebuf.RGB565)


def colour(r, g, b):
    c = (r & 0xF8) << 8 | (g & 0xFC) << 3 | b >> 3
    return (c & 0xFF) << 8 | c >> 8  # the screen takes the high byte first


def show():
    command(0x2A, bytes([0, 0, 0, W - 1]))
    command(0x2B, bytes([0, 0, 0, H - 1]))
    command(0x2C, buffer)


x, dx = W // 2, 2
while True:
    screen.fill(colour(0, 0, 64))
    screen.text("Hello, Pico!", 32, 20, colour(255, 255, 255))
    screen.ellipse(x, 80, 12, 12, colour(255, 200, 0), True)
    show()
    x += dx
    if x <= 12 or x >= W - 12:
        dx = -dx
`,
  },
  {
    title: 'Sound',
    source: `# A MAX98357A amplifier: BCLK GP27, LRC GP28, DIN GP26, VIN VBUS.
from machine import I2S, Pin
import math
import struct

RATE = 16000
amp = I2S(0, sck=Pin(27), ws=Pin(28), sd=Pin(26), mode=I2S.TX, bits=16, format=I2S.MONO, rate=RATE, ibuf=8000)


def tone(hz, ms):
    period = RATE // hz
    wave = b"".join(struct.pack("<h", int(8000 * math.sin(2 * math.pi * i / period))) for i in range(period))
    for _ in range(RATE * ms // 1000 // period):
        amp.write(wave)


while True:
    for hz in (262, 330, 392, 523):
        tone(hz, 250)
`,
  },
  ...byName(programs),
];

const grammar: StreamParser<unknown> = { ...python, name: 'micropython' };

export const PYTHON: Language = {
  id: 'micropython',
  name: 'MicroPython',
  indent: 4,
  symbols: [
    [':', '(', ')', '[', ']', '=', '"', '#', '_', '.'],
    ['{', '}', "'", '+', '-', '*', '/', '<', '>', ','],
  ],
  grammar,
  suggest,
  examples: EXAMPLES,
};
