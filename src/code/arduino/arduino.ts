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
  Adafruit_NeoPixel.h: LEDs of any colour on one wire
  FastLED.h: The same LEDs, with colour tools
  EEPROM.h: Memory kept without power
  Keypad.h: Keys in rows and columns
  Encoder.h: Knobs that turn without end
  RotaryEncoder.h: The same, a click at a time
  SevSeg.h: Digits of seven segments, straight from pins
  MFRC522.h: RFID cards, with an RC522 reader
  IRremote.h: Infrared remote controls
  LedControl.h: 8 × 8 LED matrices and digits, on a MAX7219
  MD_Parola.h: Text that scrolls across LED matrices
  MD_MAX72xx.h: LED matrices as one long picture
  TM1637Display.h: Four digits and a colon, on a TM1637
  TM1637.h: The same, a figure at a time
  LiquidCrystal.h: Character LCDs
  LiquidCrystal_I2C.h: Character LCDs on I2C
  MPU6050.h: The MPU-6050, as raw numbers
  MPU6050_light.h: The MPU-6050, as angles
  DallasTemperature.h: DS18B20 thermometers
  DHT.h: DHT11 and DHT22, temperature and humidity
  DHT_U.h: The same, through Adafruit_Sensor.h
  DHT11.h: A DHT11, in whole numbers
  SimpleDHT.h: DHT11 and DHT22, with errors that say why
  dht.h: DHT11 and DHT22, the older DHTLib
  HCSR04.h: The HC-SR04 distance sensor
  OneWire.h: Parts that share one wire
  NewPing.h: Distance sensors, with a timer
  Ultrasonic.h: Distance sensors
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
  NewPing: list(`
    ping: Microseconds till the echo; 0 for none
    ping_cm: Centimetres; 0 for nothing in range
    ping_in: Inches; 0 for nothing in range
    ping_median: The middle one of a few pings, in microseconds
    convert_cm: Microseconds to centimetres
    ping_timer: Ping and carry on; calls a function to check
    check_timer: Whether the echo has come, in that function
    ping_result: Its microseconds
  `),
  DHT: list(`
    begin: Start
    readTemperature: Degrees Celsius, or Fahrenheit with true; NAN for no answer
    readHumidity: Percent; NAN for no answer
    computeHeatIndex: How warm it feels, from a temperature and a humidity
    convertCtoF: Celsius to Fahrenheit
    convertFtoC: Fahrenheit to Celsius
  `),
  DallasTemperature: list(`
    begin: Look for them on the wire
    getDeviceCount: How many there are
    requestTemperatures: Have them all measure
    getTempCByIndex: What one of them measured, in Celsius, counted from 0
    getTempFByIndex: The same in Fahrenheit
    getAddress: The number of one of them, into a DeviceAddress
    getTempC: What the one with a number measured
    getTempF: The same in Fahrenheit
    setResolution: From 9 to 12 bits; fewer is quicker
    getResolution: How many bits
    setWaitForConversion: Whether requestTemperatures waits till they're done
    isConversionComplete: Whether they are
    isConnected: Whether the one with a number answers
    setHighAlarmTemp: From how many degrees up it alarms
    setLowAlarmTemp: From how many degrees down it alarms
    hasAlarm: Whether it does
  `),
  OneWire: list(`
    reset: Start over; 1 if anything answers
    search: The number of the next one, into 8 bytes
    reset_search: Search from the first again
    select: The next command is for the one with a number
    skip: The next command is for all of them
    write: Send a byte
    read: Read a byte
    crc8: The check that ends what's read; a static function
  `),
  DHT11: list(`
    readTemperature: Degrees Celsius, or an error
    readHumidity: Percent, or an error
    readTemperatureHumidity: Both at once; 0 if it answered
    getErrorString: What an error means
    setDelay: How long it waits before each reading, in ms
  `),
  SimpleDHT11: list(`
    read: Both in whole numbers; 0 if it answered
    read2: The same, with decimals
  `),
  SimpleDHT22: list(`
    read: Both in whole numbers; 0 if it answered
    read2: The same, with decimals
  `),
  dht: list(`
    read11: Ask a DHT11; 0 if it answered
    read22: Ask a DHT22; 0 if it answered
    temperature: Degrees Celsius
    humidity: Percent
  `),
  DHT_Unified: list(`
    begin: Start
    temperature: Its thermometer; getEvent reads it
    humidity: Its humidity sensor; getEvent reads it
  `),
  Ultrasonic: list(`
    read: Centimetres, or inches with INC
  `),
  UltraSonicDistanceSensor: list(`
    measureDistanceCm: Centimetres; -1 for nothing in range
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
  Adafruit_NeoPixel: list(`
    begin: Start
    setPixelColor: Which LED, then red, green and blue, or one colour
    show: Send the colours; nothing changes till then
    clear: All off, at the next show
    fill: One colour, from one LED, for so many
    setBrightness: 0–255 for all of them
    Color: Red, green and blue as one colour, 0–255 each
    ColorHSV: A colour from its hue, 0–65535
    gamma32: Evens a colour out for the eye
    rainbow: All of them, starting at a hue
    numPixels: How many there are
    getPixelColor: What an LED is set to
    setPin: Another pin
  `),
  Keypad: list(`
    getKey: The key just pressed, or NO_KEY
    waitForKey: Wait till one is pressed
    getState: PRESSED, HOLD, RELEASED or IDLE
    setDebounceTime: How long a key takes to settle, in ms
    setHoldTime: How long till it counts as held, in ms
    addEventListener: A function to call with each key
    isPressed: Whether this key has just been pressed
  `),
  Encoder: list(`
    read: Where it is, 4 for each click
    readAndReset: The same, then back to 0
    write: Call where it is this
  `),
  RotaryEncoder: list(`
    tick: Look at its pins; call it often
    getPosition: Which click it is at
    setPosition: Call this click so
    getDirection: Which way it turned since the last time
    getRPM: How fast it is turning
  `),
  SevSeg: list(`
    begin: COMMON_CATHODE or COMMON_ANODE, how many digits, their pins, the segments' pins, true for resistors on those
    refreshDisplay: Light the next digit; call it as often as you can
    setNumber: A number, then how many places after the point
    setNumberF: The same, for a number with a fraction
    setChars: Letters and digits
    setSegments: The bars themselves, a byte for each digit
    setBrightness: 0 to 100
    blank: Nothing showing
  `),
  MFRC522: list(`
    PCD_Init: Start the reader
    PCD_DumpVersionToSerial: Its version, printed
    PICC_IsNewCardPresent: Whether a card has come
    PICC_ReadCardSerial: Read its number, into uid
    uid: The card: uidByte, size, sak
    PICC_HaltA: Done with this card
    PICC_DumpToSerial: All of a card, printed; give it &rfid.uid
    PCD_Authenticate: Open a sector: PICC_CMD_MF_AUTH_KEY_A, a block, &key, &rfid.uid
    PCD_StopCrypto1: Done with its sectors
    MIFARE_Read: A block, a buffer of 18 bytes, and its size
    MIFARE_Write: A block, 16 bytes, 16
    MIFARE_GetValue: A block kept as a number
    MIFARE_SetValue: Make a block a number
    GetStatusCodeName: What a result means, in words
  `),
  IRrecv: list(`
    begin: The pin of the receiver
    decode: Whether something has come
    resume: Ready for the next
    decodedIRData: What came: command, address, flags
    printIRResultShort: What came, printed; give it &Serial
    enableIRIn: Start listening, the older way
  `),
  TM1637Display: list(`
    showNumberDec: A number, then true to fill up with zeros
    showNumberDecEx: The same, with points: 0b01000000 for the colon
    showNumberHexEx: A number in base 16
    setBrightness: 0 to 7, then false for off
    setSegments: The bars themselves, an array of 4 bytes
    encodeDigit: The bars of a figure, 0–15
    clear: Nothing showing
  `),
  TM1637: list(`
    init: Nothing showing, to begin with
    set: How bright, 0–7
    point: Whether the colon is lit, POINT_ON or POINT_OFF
    display: Which digit, 0–3, then a figure, 0–15
    displayNum: A number, then how many decimals
    displayStr: Text, going by if it's long
    clearDisplay: Nothing showing
  `),
  MD_Parola: list(`
    begin: Wake the matrices
    displayText: What to show, and how it comes in and goes out
    displayScroll: Text going by
    displayAnimate: Moves it on; true once it's done
    displayReset: Start again
    displayClear: All dark
    print: Shown at once
    setIntensity: Brightness, 0 to 15
    setSpeed: Between two steps, in ms
    setPause: How long it rests, in ms
    setTextAlignment: PA_LEFT, PA_CENTER or PA_RIGHT
    setTextBuffer: Another text
    setTextEffect: How it comes in and goes out
    setInvert: Dark on light
    setZone: Which matrices are one zone's
  `),
  MD_MAX72XX: list(`
    begin: Wake the matrices
    clear: All dark
    setPoint: One LED: row, column, on
    setRow: A row at once
    setColumn: A column at once, the top in bit 0
    setChar: A letter, its left edge at this column
    transform: Move, turn or flip the picture
    control: Brightness and the like
    update: Show what's changed
  `),
  LedControl: list(`
    shutdown: Which one, then false to wake it
    setIntensity: Which one, then how bright, 0–15
    clearDisplay: All off, on one of them
    setLed: Which one, row, column, on or off
    setRow: Which one, a row, its 8 dots as a byte
    setColumn: Which one, a column, its 8 dots as a byte
    setDigit: On digits: which one, which digit, 0–15, and its point
    setChar: On digits: a letter that seven bars can show
    setScanLimit: Which one, then its last row, 0–7
    getDeviceCount: How many there are
  `),
  CFastLED: list(`
    addLeds: Which LEDs, their pin and colour order, then the array and how many
    show: Send the colours; nothing changes till then
    clear: All off
    setBrightness: 0–255 for all of them
    delay: Wait, and keep showing
    setMaxPowerInVoltsAndMilliamps: Dims them to stay under that
  `),
  CRGB: list(`
    r: Red, 0–255
    g: Green, 0–255
    b: Blue, 0–255
    setRGB: Red, green and blue
    setHSV: Hue, saturation and brightness, 0–255 each
    fadeToBlackBy: A little darker, out of 256
    nscale8: Dimmed to so many 256ths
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
  FastLED: 'CFastLED',
};

/** What a header brings that it isn't named after. */
const BROUGHT: Readonly<Record<string, readonly Suggestion[]>> = {
  'Adafruit_NeoPixel.h': list(`
    NEO_GRB: Colours sent green first, as a WS2812 wants
    NEO_KHZ800: 800,000 bits a second, as a WS2812 wants
  `),
  'FastLED.h': list(`
    CRGB: A colour, as red, green and blue
    CHSV: A colour, as hue, saturation and brightness
    WS2812B: The LEDs on a stick or a ring
    NEOPIXEL: WS2812B with its colours in the right order
    GRB: Green first, as a WS2812B wants
    fill_solid: An array, how many and a colour
    fill_rainbow: An array, how many, the first hue and the step
    fadeToBlackBy: A whole array a little darker
    beatsin8: A number that swings, so many times a minute
    EVERY_N_MILLISECONDS: Runs what follows every so often
    random8: 0–255
    qadd8: Adds, and stops at 255
    scale8: So many 256ths of a number
  `),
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
