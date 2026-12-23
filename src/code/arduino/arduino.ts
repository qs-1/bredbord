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
  AccelStepper.h: Steppers that speed up and slow down
  pitches.h: Notes for tone()
  Adafruit_BME280.h: Temperature, humidity and pressure
  Adafruit_GFX.h: Lines, shapes and text on a screen
  Adafruit_MPU6050.h: The MPU-6050 tilt sensor
  Adafruit_Sensor.h: What Adafruit's sensor libraries share
  Adafruit_SSD1306.h: OLED screens
  EEPROM.h: Memory kept without power
  LiquidCrystal.h: Character LCDs
  LiquidCrystal_I2C.h: Character LCDs on I2C
  MPU6050.h: The MPU-6050, as raw numbers
  MPU6050_light.h: The MPU-6050, as angles
  RTClib.h: Real-time clocks, dates and times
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
  LiquidCrystal_I2C: list(`
    init: Start
    begin: Start, in some versions of the library
    backlight: Light on
    noBacklight: Light off
    clear: Empty the screen
    home: Cursor to the top left
    setCursor: Column and row, from 0
    createChar: Draw a character
    cursor: Show the cursor
    noCursor: Hide the cursor
    blink: Blink the cursor
    noBlink: Stop blinking
    display: Show the text
    noDisplay: Hide the text, but keep it
    scrollDisplayLeft: Move it all left
    scrollDisplayRight: Move it all right
    ${PRINTING}
  `),
  Adafruit_MPU6050: list(`
    begin: Start and wake it; false if it doesn't answer
    getEvent: Read it all: acceleration, rotation, temperature
    setAccelerometerRange: MPU6050_RANGE_2_G up to 16_G
    setGyroRange: MPU6050_RANGE_250_DEG up to 2000_DEG
    setFilterBandwidth: MPU6050_BAND_21_HZ is smooth, 260_HZ is quick
    setSampleRateDivisor: Fewer readings a second
    setMotionInterrupt: Pull INT when it's moved
    setMotionDetectionThreshold: How big a movement counts
    setMotionDetectionDuration: How long it has to last, in milliseconds
    getMotionInterruptStatus: Whether it has been moved
    enableSleep: true to sleep, false to wake
  `),
  /** What getEvent fills in. */
  sensors_event_t: list(`
    acceleration: .x, .y and .z, in m/s²; 9.8 is gravity
    gyro: .x, .y and .z, in radians a second
    temperature: In °C
    relative_humidity: In percent
    pressure: In hPa
    timestamp: When it was read, in milliseconds
  `),
  MPU6050: list(`
    initialize: Start and wake it
    testConnection: Whether it answers
    getMotion6: All six numbers, acceleration then rotation
    getAcceleration: Its three axes; 16384 is gravity
    getRotation: Its three axes; 131 is a degree a second
    getTemperature: As a raw number
    setFullScaleAccelRange: 0 to 3, for 2, 4, 8 or 16 g
    setFullScaleGyroRange: 0 to 3, for 250 up to 2000 degrees a second
    setDLPFMode: 0 to 6, from quick to smooth
    setXAccelOffset: Corrects what it reads lying level
    setYAccelOffset: Corrects what it reads lying level
    setZAccelOffset: Corrects what it reads lying level
    setSleepEnabled: true to sleep, false to wake
  `),
  MPU6050_light: list(`
    begin: Start and wake it; 0 if it answers
    calcOffsets: Learn what still and level reads like: don't move it
    update: Read it; call it in loop
    getAngleX: Tilt about X, in degrees
    getAngleY: Tilt about Y, in degrees
    getAngleZ: How far it has turned, in degrees
    getAccX: Acceleration, in g
    getAccY: Acceleration, in g
    getAccZ: Acceleration, in g
    getGyroX: Rotation, in degrees a second
    getGyroY: Rotation, in degrees a second
    getGyroZ: Rotation, in degrees a second
    getTemp: In °C
    setAddress: 0x69 with AD0 high
  `),
  Adafruit_BME280: list(`
    begin: Start, with the address, 0x76; false if it doesn't answer
    readTemperature: In °C
    readHumidity: In percent
    readPressure: In pascals; divide by 100 for hPa
    readAltitude: Metres up, from the pressure at sea level in hPa
    setSampling: How often and how carefully it measures
    takeForcedMeasurement: Measure once, now
  `),
  RTC_DS3231: list(`
    begin: Start; false if it doesn't answer
    now: The date and time
    adjust: Set the date and time
    lostPower: Whether it has to be set
    getTemperature: In °C
    setAlarm1: Pull SQW low at a time, to the second
    setAlarm2: Pull SQW low at a time, to the minute
    alarmFired: Whether alarm 1 or 2 has gone off
    clearAlarm: Ready for the next time
    disableAlarm: Alarm off
    writeSqwPinMode: DS3231_SquareWave1Hz, or DS3231_OFF for alarms
  `),
  DateTime: list(`
    year: 2030
    month: 1–12
    day: 1–31
    hour: 0–23
    minute: 0–59
    second: 0–59
    dayOfTheWeek: 0 is Sunday
    twelveHour: 1–12
    isPM: Whether it's past noon
    unixtime: Seconds since 1970
    timestamp: The date and time as text
    toString: Fills in a pattern like "hh:mm:ss"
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
  AccelStepper: list(`
    setMaxSpeed: The most steps a second
    setAcceleration: Steps a second, each second
    moveTo: Where to go, in steps
    move: How far to go from here
    run: Takes a step if it's time to; call it in loop
    runToPosition: Goes there before carrying on
    distanceToGo: Steps still to go
    currentPosition: Where it is
    setCurrentPosition: Call here this many steps
    setSpeed: Steps a second, steady
    runSpeed: Takes a step at that speed if it's time to
    stop: Slow down and stop
    disableOutputs: Coils off, to save current
  `),
};
const KNOWN_OBJECTS: Readonly<Record<string, string>> = {
  Serial: 'HardwareSerial',
  Wire: 'TwoWire',
  SPI: 'SPIClass',
  EEPROM: 'EEPROMClass',
};

/** What a header brings that it isn't named after. */
const BROUGHT: Readonly<Record<string, readonly Suggestion[]>> = {
  'Adafruit_MPU6050.h': list('sensors_event_t: One reading'),
  'MPU6050_light.h': list('MPU6050: The sensor; give it Wire'),
  'RTClib.h': list(`
    RTC_DS3231: The clock
    DateTime: A date and time
    TimeSpan: Days, hours, minutes and seconds
  `),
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
    // It may be one of several: sensors_event_t a, g, temp;
    const declared = new RegExp(`\\b([A-Za-z_]\\w*)\\s+(?:\\w+\\s*,\\s*)*${object}\\b`);
    const type = KNOWN_OBJECTS[object] ?? declared.exec(source())?.[1] ?? '';
    // Two libraries call their class that.
    const light = type === 'MPU6050' && /<MPU6050_light\.h>/.test(source());
    const options = MEMBERS[light ? 'MPU6050_light' : type];
    return options ? { word, options } : null;
  }
  const word = /(?:^|[^\w.])(#?[A-Za-z_]\w*)$/.exec(before)?.[1];
  if (!word) return null;
  const included = [...source().matchAll(/^\s*#\s*include\s*[<"]([\w.]+)/gm)].flatMap(
    ([, header]) => BROUGHT[header] ?? [],
  );
  const global = [...GLOBAL, ...included];
  const known = new Set(global.map((s) => s.label));
  // The word being typed is in the code as well, so it only counts if it's there again.
  const uses = new Map<string, number>();
  for (const name of source().match(/[A-Za-z_]\w{2,}/g) ?? []) uses.set(name, (uses.get(name) ?? 0) + 1);
  const own = [...uses]
    .filter(([name, n]) => !known.has(name) && (name !== word || n > 1))
    .map(([label]) => ({ label }));
  return { word, options: [...global, ...own] };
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
