// Sketches to start from. The EEPROM ones are for Ben Eater's programmer: two 74HC595s for the address.

import { hexDigitRom } from '../../engine/roms';
import { byName, type Example } from '../language';

const BLINK = `void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  delay(1000);
  digitalWrite(LED_BUILTIN, LOW);
  delay(1000);
}
`;

const BUTTON = `const int BUTTON = 2;  // the other leg goes to GND

void setup() {
  pinMode(BUTTON, INPUT_PULLUP);
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  bool pressed = digitalRead(BUTTON) == LOW;
  digitalWrite(LED_BUILTIN, pressed ? HIGH : LOW);
}
`;

const KNOB = `void setup() {
  Serial.begin(9600);
}

void loop() {
  int reading = analogRead(A0);
  Serial.print(reading * 5.0 / 1023);
  Serial.println(" V");
  delay(500);
}
`;

const FADE = `const int LED = 9;  // a pin that can do PWM: 3, 5, 6, 9, 10 or 11

void setup() {
  pinMode(LED, OUTPUT);
}

void loop() {
  for (int level = 0; level < 256; level++) {
    analogWrite(LED, level);
    delay(4);
  }
  for (int level = 255; level >= 0; level--) {
    analogWrite(LED, level);
    delay(4);
  }
}
`;

const LCD = `#include <LiquidCrystal.h>

// RS, E, D4, D5, D6, D7
LiquidCrystal lcd(12, 11, 5, 4, 3, 2);

void setup() {
  lcd.begin(16, 2);
  lcd.print("Hello!");
}

void loop() {
  lcd.setCursor(0, 1);
  lcd.print(millis() / 1000);
}
`;

const PINS = `#define SHIFT_DATA 2
#define SHIFT_CLK 3
#define SHIFT_LATCH 4
#define EEPROM_D0 5
#define EEPROM_D7 12
#define WRITE_EN 13
`;

const READING = `
// The address goes out through the shift registers; the top bit low turns the EEPROM's outputs on.
void setAddress(int address, bool outputEnable) {
  shiftOut(SHIFT_DATA, SHIFT_CLK, MSBFIRST, (address >> 8) | (outputEnable ? 0x00 : 0x80));
  shiftOut(SHIFT_DATA, SHIFT_CLK, MSBFIRST, address);
  digitalWrite(SHIFT_LATCH, LOW);
  digitalWrite(SHIFT_LATCH, HIGH);
  digitalWrite(SHIFT_LATCH, LOW);
}

byte readEEPROM(int address) {
  for (int pin = EEPROM_D0; pin <= EEPROM_D7; pin++) pinMode(pin, INPUT);
  setAddress(address, true);
  byte data = 0;
  for (int pin = EEPROM_D7; pin >= EEPROM_D0; pin--) data = (data << 1) + digitalRead(pin);
  return data;
}

void printContents() {
  for (int base = 0; base < 256; base += 16) {
    char line[80];
    sprintf(line, "%03x: ", base);
    Serial.print(line);
    for (int offset = 0; offset < 16; offset++) {
      sprintf(line, offset == 8 ? "   %02x" : " %02x", readEEPROM(base + offset));
      Serial.print(line);
    }
    Serial.println();
  }
}
`;

const SETUP = `  pinMode(SHIFT_DATA, OUTPUT);
  pinMode(SHIFT_CLK, OUTPUT);
  pinMode(SHIFT_LATCH, OUTPUT);
  digitalWrite(WRITE_EN, HIGH);
  pinMode(WRITE_EN, OUTPUT);
  Serial.begin(9600);
`;

const READER = `${PINS}${READING}
void setup() {
${SETUP}
  Serial.println("Reading EEPROM");
  printContents();
}

void loop() {
}
`;

/** A sketch that writes these bytes into a 28C16 from address 0, and checks them. */
export function programmer(bytes: Uint8Array): string {
  const rows: string[] = [];
  for (let i = 0; i < bytes.length; i += 16)
    rows.push(`  ${Array.from(bytes.subarray(i, i + 16), (b) => `0x${b.toString(16).padStart(2, '0')}`).join(', ')},`);
  return `${PINS}
const byte data[] PROGMEM = {
${rows.join('\n')}
};
${READING}
void writeEEPROM(int address, byte data) {
  setAddress(address, false);
  for (int pin = EEPROM_D0; pin <= EEPROM_D7; pin++) {
    pinMode(pin, OUTPUT);
    digitalWrite(pin, data & 1);
    data = data >> 1;
  }
  digitalWrite(WRITE_EN, LOW);
  delayMicroseconds(1);
  digitalWrite(WRITE_EN, HIGH);
  delay(10);
}

void setup() {
${SETUP}
  Serial.print("Programming EEPROM");
  for (int address = 0; address < (int)sizeof(data); address++) {
    writeEEPROM(address, pgm_read_byte(&data[address]));
    if (address % 64 == 0) Serial.print(".");
  }
  Serial.println(" done");

  int wrong = 0;
  for (int address = 0; address < (int)sizeof(data); address++) {
    if (readEEPROM(address) != pgm_read_byte(&data[address])) wrong++;
  }
  if (wrong) {
    Serial.print("Verify failed, bytes that differ: ");
    Serial.println(wrong);
  } else {
    Serial.println("Verified");
  }
  printContents();
}

void loop() {
}
`;
}

// One for each kind of part, named after it.
const sketches = import.meta.glob<string>('./sketches/*.ino', { query: '?raw', import: 'default', eager: true });

export const EXAMPLES: readonly Example[] = [
  { title: 'Blink', source: BLINK },
  { title: 'Button', source: BUTTON },
  { title: 'Fade', source: FADE },
  { title: 'Read a voltage', source: KNOB },
  { title: 'LCD', source: LCD },
  ...byName(sketches),
  { title: 'EEPROM programmer', source: programmer(hexDigitRom().subarray(0, 16)) },
  { title: 'EEPROM reader', source: READER },
];
