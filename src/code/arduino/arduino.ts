// Arduino's C++, for the editor: colours, suggestions, layout and sketches to start from. What's wrong in
// the code is the compiler's to say (compiler.ts).

import type { StreamParser } from '@codemirror/language';
import { cpp } from '@codemirror/legacy-modes/mode/clike';
import type { Language, Suggestion } from '../language';
import { EXAMPLES } from './examples';

/** `name: what it does`, a line each. */
const list = (text: string): Suggestion[] =>
  text
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      const [label, detail] = line.trim().split(/: (.*)/);
      return { label, detail };
    });

const FUNCTIONS = list(`
  analogRead: A pin's voltage, 0–1023
  analogReference: What analogRead measures against
  analogWrite: PWM on a pin, 0–255
  attachInterrupt: Run a function when a pin changes
  bitClear: Set a bit to 0
  bitRead: One bit of a number
  bitSet: Set a bit to 1
  bitWrite: Set a bit to 0 or 1
  constrain: Keep within two limits
  delay: Wait, in milliseconds
  delayMicroseconds: Wait, in microseconds
  detachInterrupt: Stop an interrupt
  digitalPinToInterrupt: The interrupt of a pin
  digitalRead: HIGH or LOW on a pin
  digitalWrite: Set a pin HIGH or LOW
  highByte: Upper 8 bits
  interrupts: Let interrupts in
  lowByte: Lower 8 bits
  map: Move a number from one range to another
  max: The larger of two
  micros: Microseconds since the start
  millis: Milliseconds since the start
  min: The smaller of two
  noInterrupts: Keep interrupts out
  noTone: Stop a tone
  pgm_read_byte: A byte from PROGMEM
  pinMode: Make a pin an input or output
  pulseIn: How long a pulse lasts, in microseconds
  random: A random number
  randomSeed: Where random starts
  shiftIn: Read a byte bit by bit
  shiftOut: Send a byte bit by bit
  tone: A square wave on a pin
`);
const CONSTANTS = list(`
  HIGH: 5 V
  LOW: 0 V
  INPUT: Reads the pin
  INPUT_PULLUP: Reads the pin, held high
  OUTPUT: Drives the pin
  LED_BUILTIN: The L LED, pin 13
  LSBFIRST: Lowest bit first
  MSBFIRST: Highest bit first
  RISING: Low to high
  FALLING: High to low
  CHANGE: Either way
  PROGMEM: Keep it in flash
  A0: Analogue pin
  A1: Analogue pin
  A2: Analogue pin
  A3: Analogue pin
  A4: Analogue pin
  A5: Analogue pin
  A6: Analogue pin, input only
  A7: Analogue pin, input only
`);
const OBJECTS = list(`
  Serial: The serial monitor
  Wire: I2C, on A4 and A5
  SPI: SPI, on 11, 12 and 13
  EEPROM: Memory kept without power
`);
const HEADERS = list(`
  Adafruit_GFX.h: Lines, shapes and text on a screen
  Adafruit_SSD1306.h: OLED screens
  EEPROM.h: Memory kept without power
  LiquidCrystal.h: Character LCDs
  Servo.h: Servo motors
  SoftwareSerial.h: Serial on any pins
  SPI.h: SPI
  Stepper.h: Stepper motors
  Wire.h: I2C
`);
const WORDS = list(`
  boolean: true or false
  byte: 0–255
  word: 0–65535
  String: Text that can grow
  setup: Runs once, at the start
  loop: Runs over and over
  for: Repeat, counting
  while: Repeat while something's true
  return: Leave the function
  switch: Pick by a number
  const: Never changes
  unsigned: Never below 0
  #include: Use a library
  #define: Name something
`);
const PRINTING = `
  print: Send text or a number
  println: The same, then a new line
  write: Send a byte`;
const SERIAL = list(`
  begin: Start, at a speed
  available: How many bytes have come
  read: The next byte, or -1
  parseInt: The next whole number
  readString: Everything that has come
  readStringUntil: Up to a character
  flush: Wait until it's all sent
  ${PRINTING}
`);
/** What follows the dot, by what the object is. */
const MEMBERS: Readonly<Record<string, readonly Suggestion[]>> = {
  HardwareSerial: SERIAL,
  SoftwareSerial: SERIAL,
  TwoWire: list(`
    begin: Start
    beginTransmission: Talk to an address
    endTransmission: Send it; 0 if it was heard
    requestFrom: Ask for bytes
    available: How many bytes have come
    read: The next byte
    write: Queue a byte
  `),
  SPIClass: list(`
    begin: Start
    beginTransaction: Set speed and mode
    endTransaction: Done
    transfer: Swap a byte
  `),
  EEPROMClass: list(`
    read: A byte
    write: Store a byte
    update: Store a byte if it's different
    get: Read any value
    put: Store any value
    length: 1024
  `),
  LiquidCrystal: list(`
    begin: Columns and rows
    clear: Empty the screen
    home: Cursor to the top left
    setCursor: Column and row, from 0
    createChar: Draw a character
    cursor: Show the cursor
    noCursor: Hide the cursor
    blink: Blink the cursor
    noBlink: Stop blinking
    scrollDisplayLeft: Move it all left
    scrollDisplayRight: Move it all right
    ${PRINTING}
  `),
  Adafruit_SSD1306: list(`
    begin: Start, with SSD1306_SWITCHCAPVCC and the address, 0x3C
    display: Send the picture to the screen
    clearDisplay: Empty the picture
    setCursor: Where text goes, in dots
    setTextSize: 1 is 6 × 8 dots a letter
    setTextColor: SSD1306_WHITE, or black on white with two
    drawPixel: One dot
    drawLine: From one dot to another
    drawRect: A box's outline
    fillRect: A solid box
    drawCircle: Its middle and radius
    fillCircle: A solid circle
    drawBitmap: A picture from PROGMEM
    invertDisplay: Black on white
    ${PRINTING}
  `),
  Servo: list(`
    attach: Which pin it's on
    write: Turn to an angle, 0–180
    writeMicroseconds: Pulse length
    read: The last angle
    detach: Let go of the pin
  `),
  Stepper: list(`
    setSpeed: Turns a minute
    step: Steps to move
  `),
};
const KNOWN_OBJECTS: Readonly<Record<string, string>> = {
  Serial: 'HardwareSerial',
  Wire: 'TwoWire',
  SPI: 'SPIClass',
  EEPROM: 'EEPROMClass',
};

const GLOBAL: readonly Suggestion[] = [...FUNCTIONS, ...CONSTANTS, ...OBJECTS, ...WORDS];
const COLOURED = new Set([...FUNCTIONS, ...OBJECTS].map((s) => s.label));
const CONSTANT = new Set(CONSTANTS.map((s) => s.label));

const grammar: StreamParser<unknown> = {
  ...cpp,
  name: 'arduino',
  token(stream, state) {
    const kind = cpp.token(stream, state);
    if (kind !== 'variable') return kind;
    const word = stream.current();
    return COLOURED.has(word) ? 'builtin' : CONSTANT.has(word) ? 'atom' : kind;
  },
  languageData: {
    ...cpp.languageData,
    closeBrackets: { brackets: ['(', '[', '{', '"', "'"] },
  },
};

/** Which of a line's characters are code: not in text, a character or a comment. `open`: it starts inside a comment. */
function codeIn(line: string, open = false): { code: boolean[]; open: boolean } {
  const code: boolean[] = [];
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const two = line.slice(i, i + 2);
    if (open) {
      code.push(false);
      if (two === '*/') {
        code.push(false);
        i++;
        open = false;
      }
    } else if (quote) {
      code.push(false);
      if (line[i] === '\\') {
        code.push(false);
        i++;
      } else if (line[i] === quote) quote = '';
    } else if (two === '//') {
      while (code.length < line.length) code.push(false);
      break;
    } else if (two === '/*') {
      open = true;
      code.push(false);
    } else if (line[i] === '"' || line[i] === "'") {
      quote = line[i];
      code.push(false);
    } else code.push(true);
  }
  // Text still open at the end is being typed.
  return { code: quote ? [...code, false] : open ? [...code, false] : code, open };
}

function suggest(before: string, source: () => string): { word: string; options: readonly Suggestion[] } | null {
  const include = /^\s*#\s*include\s*[<"]([\w.]*)$/.exec(before);
  if (include) return { word: include[1], options: HEADERS };
  const { code } = codeIn(before);
  if (code.length > before.length || code[before.length - 1] === false) return null;
  const member = /(?:^|\W)([A-Za-z_]\w*)\.(\w*)$/.exec(before);
  if (member) {
    const [, object, word] = member;
    const type = KNOWN_OBJECTS[object] ?? new RegExp(`\\b([A-Za-z_]\\w*)\\s+${object}\\b`).exec(source())?.[1] ?? '';
    const options = MEMBERS[type];
    return options ? { word, options } : null;
  }
  const word = /(?:^|[^\w.])(#?[A-Za-z_]\w*)$/.exec(before)?.[1];
  if (!word) return null;
  const known = new Set(GLOBAL.map((s) => s.label));
  // The word being typed is in the code as well, so it only counts if it's there again.
  const uses = new Map<string, number>();
  for (const name of source().match(/[A-Za-z_]\w{2,}/g) ?? []) uses.set(name, (uses.get(name) ?? 0) + 1);
  const own = [...uses]
    .filter(([name, n]) => !known.has(name) && (name !== word || n > 1))
    .map(([label]) => ({ label }));
  return { word, options: [...GLOBAL, ...own] };
}

const INDENT = 2;

/** Every line moved in as far as the brackets round it say, and nothing else changed. */
function format(source: string): string {
  let inComment = false;
  /** For each bracket still open: how far in its lines go. */
  const inside: { by: number; close: string; cases: boolean }[] = [];
  let carried = false;
  return source
    .split('\n')
    .map((raw) => {
      const started = inComment;
      const text = started ? raw.trimEnd() : raw.trim();
      const { code, open } = codeIn(text, inComment);
      inComment = open;
      const bare = [...text].map((c, i) => (code[i] ? c : ' ')).join('');
      // Brackets closed at the start of a line belong to the line that opened them.
      const closing = /^[\s)\]}]*/.exec(bare)![0].replace(/\s/g, '').length;
      const outer = inside.slice(0, Math.max(0, inside.length - closing));
      const label = /^(case\b.*|default\s*):/.test(bare) || /^(public|private|protected)\s*:/.test(bare);
      const within = outer.reduce((n, b) => n + b.by + (b.cases ? INDENT : 0), 0);
      const top = outer.at(-1);
      const flat = bare.startsWith('#');
      let column = flat ? 0 : within + (carried && !closing && !/^\{/.test(bare) ? INDENT : 0);
      if (label && top?.cases) column -= INDENT;
      for (const c of bare)
        if ('([{'.includes(c)) inside.push({ by: INDENT, close: c, cases: false });
        else if (')]}'.includes(c)) inside.pop();
      const now = inside.at(-1);
      if (/^(case\b.*|default\s*):/.test(bare) && now) now.cases = true;
      const last = bare.trimEnd().at(-1);
      // `if (x)` with what it does on the next line.
      if (last && !flat)
        carried = !inside.some((b) => b.close !== '{') && /^(if|for|while|else)\b/.test(bare) && !/[;{},]/.test(last);
      if (started) return text;
      return text ? ' '.repeat(Math.max(0, column)) + text : '';
    })
    .join('\n');
}

export const ARDUINO: Language = {
  id: 'arduino',
  name: 'Arduino C++',
  indent: INDENT,
  symbols: [
    ['{', '}', '(', ')', ';', '=', '"', '<', '>', '#', '_'],
    ['[', ']', '&', '|', '!', '+', '-', '/'],
  ],
  grammar,
  suggest,
  format,
  examples: EXAMPLES,
};
