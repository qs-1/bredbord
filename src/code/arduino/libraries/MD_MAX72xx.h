// MD_MAX72XX, written for Bredbord: 8 × 8 matrices on MAX7219s, any number in a row, as one long picture. The usual
// functions, over the Arduino's SPI or on any three pins.
//
// Column 0 is at the right, on the module whose DIN is on the Arduino, and row 0 at the top. How a board's rows and
// columns go to its chip differs from one kind to another: the matrix on the desk is an FC16_HW. Told it's another
// kind, it shows everything mirrored or turned, as it does in life.
#pragma once

#include <Arduino.h>
#include <SPI.h>
#include "BredbordFont.h"

#define ROW_SIZE 8
#define COL_SIZE 8
#define MAX_INTENSITY 0xf
#define MAX_SCANLIMIT 7

class MD_MAX72XX {
public:
  // Whether the chip's digits are rows; whether its columns, and its rows, are the other way round.
  enum moduleType_t : uint8_t {
    DR0CR0RR0_HW, DR0CR0RR1_HW, DR0CR1RR0_HW, DR0CR1RR1_HW, DR1CR0RR0_HW, DR1CR0RR1_HW, DR1CR1RR0_HW, DR1CR1RR1_HW,
    GENERIC_HW = DR0CR1RR0_HW, FC16_HW = DR1CR0RR0_HW, PAROLA_HW = DR1CR1RR0_HW, ICSTATION_HW = DR1CR1RR1_HW
  };
  enum controlRequest_t : uint8_t { SHUTDOWN, SCANLIMIT, INTENSITY, TEST, DECODE, UPDATE, WRAPAROUND };
  enum controlValue_t : uint8_t { OFF, ON };
  enum transformType_t : uint8_t { TSL, TSR, TSU, TSD, TFLR, TFUD, TRC, TINV };
  typedef const uint8_t fontType_t;

  MD_MAX72XX(moduleType_t mod, uint8_t dataPin, uint8_t clkPin, uint8_t csPin, uint8_t numDevices = 1)
      : kind(mod), din(dataPin), clk(clkPin), cs(csPin), count(numDevices), spi(false) {}
  MD_MAX72XX(moduleType_t mod, uint8_t csPin, uint8_t numDevices = 1)
      : kind(mod), din(MOSI), clk(SCK), cs(csPin), count(numDevices), spi(true) {}
  // An Arduino Nano has one SPI, so it's that whichever is given.
  MD_MAX72XX(moduleType_t mod, SPIClass &, uint8_t csPin, uint8_t numDevices = 1)
      : MD_MAX72XX(mod, csPin, numDevices) {}
  ~MD_MAX72XX() { free(digits); }

  bool begin() {
    digits = (uint8_t *)calloc(count, 8);
    if (!digits) return false;
    pinMode(cs, OUTPUT);
    digitalWrite(cs, HIGH);
    if (spi) SPI.begin();
    else {
      pinMode(din, OUTPUT);
      pinMode(clk, OUTPUT);
    }
    control(TEST, OFF);
    control(SCANLIMIT, MAX_SCANLIMIT);
    control(INTENSITY, MAX_INTENSITY / 2);
    control(DECODE, OFF);
    clear();
    control(SHUTDOWN, OFF);
    return true;
  }
  void setModuleType(moduleType_t mod) { kind = mod; }

  bool control(uint8_t dev, controlRequest_t mode, int value) { return control(dev, dev, mode, value); }
  void control(controlRequest_t mode, int value) { control(0, count - 1, mode, value); }
  bool control(uint8_t startDev, uint8_t endDev, controlRequest_t mode, int value) {
    if (endDev < startDev || endDev >= count) return false;
    switch (mode) {
      case SHUTDOWN: tell(startDev, endDev, 0x0c, value == OFF); break;
      case SCANLIMIT: tell(startDev, endDev, 0x0b, min(value, MAX_SCANLIMIT)); break;
      case INTENSITY: tell(startDev, endDev, 0x0a, min(value, MAX_INTENSITY)); break;
      case TEST: tell(startDev, endDev, 0x0f, value == ON); break;
      case DECODE: tell(startDev, endDev, 0x09, value == ON ? 0xff : 0); break;
      case UPDATE: {
        updates = value == ON;
        flush();
        break;
      }
      case WRAPAROUND: wraps = value == ON; break;
    }
    return true;
  }

  uint8_t getDeviceCount() { return count; }
  uint16_t getColumnCount() { return count * 8; }

  void update() { send(); }
  void update(controlValue_t mode) { control(UPDATE, mode); }
  void update(uint8_t) { send(); }
  bool wraparound(controlValue_t mode) { return control(0, count - 1, WRAPAROUND, mode); }

  // Shifted left or right, the picture asks for the column to bring in, and tells of the one that drops off.
  void setShiftDataInCallback(uint8_t (*callback)(uint8_t dev, transformType_t t)) { brings = callback; }
  void setShiftDataOutCallback(void (*callback)(uint8_t dev, transformType_t t, uint8_t colData)) { drops = callback; }

  void clear() { clear(0, count - 1); }
  bool clear(uint8_t dev) { return clear(dev, dev); }
  bool clear(uint8_t startDev, uint8_t endDev) {
    if (endDev < startDev || endDev >= count) return false;
    memset(digits + startDev * 8, 0, (endDev - startDev + 1) * 8);
    changed = 0xff;
    return flush();
  }

  bool getPoint(uint8_t r, uint16_t c) { return r < 8 && c < getColumnCount() && point(r, c); }
  bool setPoint(uint8_t r, uint16_t c, bool state) {
    if (r >= 8 || c >= getColumnCount()) return false;
    put(r, c, state);
    return flush();
  }

  // A column's bits, the top row in bit 0.
  uint8_t getColumn(uint16_t c) {
    uint8_t value = 0;
    if (c < getColumnCount())
      for (uint8_t r = 0; r < 8; r++) value |= point(r, c) << r;
    return value;
  }
  uint8_t getColumn(uint8_t dev, uint8_t c) { return getColumn((uint16_t)(dev * 8 + c)); }
  bool setColumn(uint16_t c, uint8_t value) {
    if (c >= getColumnCount()) return false;
    for (uint8_t r = 0; r < 8; r++) put(r, c, value >> r & 1);
    return flush();
  }
  bool setColumn(uint8_t dev, uint8_t c, uint8_t value) { return setColumn((uint16_t)(dev * 8 + c), value); }
  // Columns `startDev` to `endDev` on, from `col` down: a character's, as getChar gives them.
  bool setBuffer(uint16_t col, uint8_t size, uint8_t *data) {
    if (col >= getColumnCount()) return false;
    const bool was = updates;
    updates = false;
    for (uint8_t i = 0; i < size && col >= i; i++) setColumn((uint16_t)(col - i), data[i]);
    updates = was;
    return flush();
  }
  bool getBuffer(uint16_t col, uint8_t size, uint8_t *data) {
    if (col >= getColumnCount()) return false;
    for (uint8_t i = 0; i < size && col >= i; i++) data[i] = getColumn((uint16_t)(col - i));
    return true;
  }

  // A row of one module, column 0 in bit 0.
  uint8_t getRow(uint8_t dev, uint8_t r) {
    uint8_t value = 0;
    if (dev < count && r < 8)
      for (uint8_t c = 0; c < 8; c++) value |= point(r, dev * 8 + c) << c;
    return value;
  }
  bool setRow(uint8_t r, uint8_t value) { return setRow(0, count - 1, r, value); }
  bool setRow(uint8_t dev, uint8_t r, uint8_t value) { return setRow(dev, dev, r, value); }
  bool setRow(uint8_t startDev, uint8_t endDev, uint8_t r, uint8_t value) {
    if (r >= 8 || endDev < startDev || endDev >= count) return false;
    for (uint16_t c = startDev * 8; c < (endDev + 1) * 8; c++) put(r, c, value >> (c & 7) & 1);
    return flush();
  }

  bool transform(transformType_t type) { return transform(0, count - 1, type); }
  // One module's, with nobody asked.
  bool transform(uint8_t dev, transformType_t type) {
    uint8_t (*const in)(uint8_t, transformType_t) = brings;
    void (*const out)(uint8_t, transformType_t, uint8_t) = drops;
    brings = nullptr;
    drops = nullptr;
    const bool done = transform(dev, dev, type);
    brings = in;
    drops = out;
    return done;
  }
  bool transform(uint8_t startDev, uint8_t endDev, transformType_t type) {
    if (endDev < startDev || endDev >= count) return false;
    const bool was = updates;
    updates = false;
    const uint16_t first = startDev * 8, last = endDev * 8 + 7;
    if (type == TSL) {
      const uint8_t over = getColumn(last);
      if (drops && !wraps) drops(endDev, type, over);
      for (uint16_t c = last; c > first; c--) setColumn(c, getColumn((uint16_t)(c - 1)));
      setColumn(first, wraps ? over : brings ? brings(startDev, type) : 0);
    } else if (type == TSR) {
      const uint8_t over = getColumn(first);
      if (drops && !wraps) drops(startDev, type, over);
      for (uint16_t c = first; c < last; c++) setColumn(c, getColumn((uint16_t)(c + 1)));
      setColumn(last, wraps ? over : brings ? brings(endDev, type) : 0);
    } else if (type == TFLR) {
      for (uint8_t dev = startDev; dev <= endDev; dev++)
        for (uint8_t c = 0; c < 4; c++) {
          const uint8_t one = getColumn(dev, c);
          setColumn(dev, c, getColumn(dev, (uint8_t)(7 - c)));
          setColumn(dev, (uint8_t)(7 - c), one);
        }
    } else if (type == TRC) {
      for (uint8_t dev = startDev; dev <= endDev; dev++) {
        uint8_t old[8];
        for (uint8_t c = 0; c < 8; c++) old[c] = getColumn(dev, c);
        // A quarter turn clockwise: what was at the top is at the right.
        for (uint8_t c = 0; c < 8; c++) {
          uint8_t turned = 0;
          for (uint8_t r = 0; r < 8; r++) turned |= (old[7 - r] >> c & 1) << r;
          setColumn(dev, c, turned);
        }
      }
    } else
      for (uint16_t c = first; c <= last; c++) {
        uint8_t v = getColumn(c);
        if (type == TSU) v = v >> 1 | (wraps ? v << 7 : 0);
        else if (type == TSD) v = v << 1 | (wraps ? v >> 7 : 0);
        else if (type == TINV) v = ~v;
        else if (type == TFUD) {
          uint8_t other = 0;
          for (uint8_t r = 0; r < 8; r++) other |= (v >> r & 1) << (7 - r);
          v = other;
        }
        setColumn(c, v);
      }
    updates = was;
    return flush();
  }

  // ---- letters ----

  // `f`: each character's width and then its columns, all in a row from character 0; or with a header before them that
  // says which there are. None, or 0: the usual letters.
  bool setFont(fontType_t *f) {
    font = f;
    return true;
  }
  fontType_t *getFont() { return font; }
  uint8_t getMaxFontWidth() { return 8; }
  uint8_t getFontHeight() { return 8; }

  // A character's columns, left to right, and how many.
  uint8_t getChar(uint16_t c, uint8_t size, uint8_t *buf) {
    if (!buf) return 0;
    if (font) {
      const uint8_t *at = font;
      uint16_t n = 0, last = 255;
      if (pgm_read_byte(at) == 'F') {
        const uint8_t version = pgm_read_byte(at + 1);
        if (version == 1) {
          n = pgm_read_byte(at + 2);
          last = pgm_read_byte(at + 3);
          at += 5;
        } else {
          n = pgm_read_byte(at + 2) << 8 | pgm_read_byte(at + 3);
          last = pgm_read_byte(at + 4) << 8 | pgm_read_byte(at + 5);
          at += 7;
        }
      }
      if (c < n || c > last) return 0;
      for (; n < c; n++) at += pgm_read_byte(at) + 1;
      const uint8_t width = min(pgm_read_byte(at), size);
      for (uint8_t i = 0; i < width; i++) buf[i] = pgm_read_byte(at + 1 + i);
      return width;
    }
    if (c == ' ') {
      buf[0] = buf[1] = 0;
      return 2;
    }
    // The degree sign is the one people reach for that isn't among the letters.
    if (c == 0xb0) {
      const uint8_t ring[] = {0x06, 0x09, 0x09, 0x06};
      memcpy(buf, ring, 4);
      return 4;
    }
    if (c < 0x20 || c > 0x7e) return 0;
    const uint8_t *at = bredbordFont + (c - 0x20) * 5;
    uint8_t from = 0, to = 5;
    // Without the empty columns round it, so an i is as narrow as it looks.
    while (from < 4 && !pgm_read_byte(at + from)) from++;
    while (to > from + 1 && !pgm_read_byte(at + to - 1)) to--;
    for (uint8_t i = from; i < to; i++) buf[i - from] = pgm_read_byte(at + i);
    return to - from;
  }
  // Writes a character with its left edge at column `col`, and says how wide it was.
  uint8_t setChar(uint16_t col, uint16_t c) {
    uint8_t buf[8];
    const uint8_t width = getChar(c, sizeof buf, buf);
    setBuffer(col, width, buf);
    return width;
  }

private:
  moduleType_t kind;
  const uint8_t din, clk, cs, count;
  const bool spi;
  // For each module, what its chip's eight digits hold.
  uint8_t *digits = nullptr;
  fontType_t *font = nullptr;
  // The digits not sent yet.
  uint8_t changed = 0;
  bool updates = true, wraps = false;
  uint8_t (*brings)(uint8_t dev, transformType_t t) = nullptr;
  void (*drops)(uint8_t dev, transformType_t t, uint8_t colData) = nullptr;

  // Which digit of its module's chip a point is in, and which bit of it.
  void find(uint8_t r, uint8_t c, uint8_t &digit, uint8_t &bit) const {
    if (kind & 2) c = 7 - c;
    if (kind & 1) r = 7 - r;
    digit = kind & 4 ? r : c;
    bit = kind & 4 ? c : r;
  }
  bool point(uint8_t r, uint16_t c) const {
    uint8_t digit, bit;
    find(r, c & 7, digit, bit);
    return digits[(c & ~7) + digit] >> bit & 1;
  }
  void put(uint8_t r, uint16_t c, bool state) {
    uint8_t digit, bit;
    find(r, c & 7, digit, bit);
    uint8_t &held = digits[(c & ~7) + digit];
    if ((held >> bit & 1) == state) return;
    held ^= 1 << bit;
    changed |= 1 << digit;
  }

  bool flush() {
    if (updates) send();
    return true;
  }
  void send() {
    for (uint8_t digit = 0; digit < 8; digit++) {
      if (!(changed >> digit & 1)) continue;
      open();
      // The furthest first: what's sent moves on through them all.
      for (uint8_t dev = count; dev-- > 0;) word(digit + 1, digits[dev * 8 + digit]);
      close();
    }
    changed = 0;
  }
  void tell(uint8_t startDev, uint8_t endDev, uint8_t address, uint8_t value) {
    open();
    for (uint8_t dev = count; dev-- > 0;) {
      const bool to = dev >= startDev && dev <= endDev;
      word(to ? address : 0, to ? value : 0);
    }
    close();
  }
  void open() {
    if (spi) SPI.beginTransaction(SPISettings(8000000, MSBFIRST, SPI_MODE0));
    digitalWrite(cs, LOW);
  }
  void word(uint8_t address, uint8_t value) {
    if (spi) {
      SPI.transfer(address);
      SPI.transfer(value);
    } else {
      shiftOut(din, clk, MSBFIRST, address);
      shiftOut(din, clk, MSBFIRST, value);
    }
  }
  void close() {
    digitalWrite(cs, HIGH);
    if (spi) SPI.endTransaction();
  }
};
