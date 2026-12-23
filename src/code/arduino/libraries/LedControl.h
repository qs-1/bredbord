// LedControl, written for Bredbord: MAX7219s, one or a few in a row, driving an 8 × 8 matrix or eight digits each.
// The usual functions, sent on any three pins.
#pragma once

#include <Arduino.h>

class LedControl {
public:
  // Its DIN, CLK and CS pins, and how many there are, the first being the one whose DIN is on the Arduino.
  LedControl(int dataPin, int clkPin, int csPin, int numDevices = 1)
      : din(dataPin), clk(clkPin), cs(csPin), count(numDevices < 1 || numDevices > 8 ? 8 : numDevices) {
    pinMode(din, OUTPUT);
    pinMode(clk, OUTPUT);
    pinMode(cs, OUTPUT);
    digitalWrite(cs, HIGH);
    for (int i = 0; i < count; i++) {
      send(i, TEST, 0);
      setScanLimit(i, 7);
      send(i, DECODE, 0);
      clearDisplay(i);
      // Dark till the sketch wakes it with shutdown(i, false).
      shutdown(i, true);
    }
  }

  int getDeviceCount() { return count; }
  void shutdown(int addr, bool status) { send(addr, SHUTDOWN, status ? 0 : 1); }
  // The last row or digit it shows, 0 to 7.
  void setScanLimit(int addr, int limit) {
    if (limit >= 0 && limit < 8) send(addr, SCAN_LIMIT, limit);
  }
  // 0 to 15.
  void setIntensity(int addr, int intensity) {
    if (intensity >= 0 && intensity < 16) send(addr, INTENSITY, intensity);
  }
  void clearDisplay(int addr) {
    for (int i = 0; i < 8; i++) setRow(addr, i, 0);
  }

  void setLed(int addr, int row, int col, boolean state) {
    if (!has(addr, row) || col < 0 || col > 7) return;
    byte &bits = rows[addr][row];
    bitWrite(bits, 7 - col, state);
    send(addr, row + 1, bits);
  }
  // A row at once, bit 7 at the left.
  void setRow(int addr, int row, byte value) {
    if (!has(addr, row)) return;
    rows[addr][row] = value;
    send(addr, row + 1, value);
  }
  // A column at once, bit 7 at the top.
  void setColumn(int addr, int col, byte value) {
    for (int row = 0; row < 8; row++) setLed(addr, row, col, bitRead(value, 7 - row));
  }

  // On digits: 0 to 15 as it's written in hex.
  void setDigit(int addr, int digit, byte value, boolean dp) {
    if (value < 16) setRow(addr, digit, bars(value < 10 ? '0' + value : 'a' + value - 10) | (dp ? 0x80 : 0));
  }
  void setChar(int addr, int digit, char value, boolean dp) {
    setRow(addr, digit, bars(value) | (dp ? 0x80 : 0));
  }

private:
  enum { DECODE = 9, INTENSITY, SCAN_LIMIT, SHUTDOWN, TEST = 15 };
  uint8_t din, clk, cs;
  int count;
  byte rows[8][8];

  bool has(int addr, int row) { return addr >= 0 && addr < count && row >= 0 && row < 8; }

  // Bits 6 to 0 are the bars a to g. What seven bars can't show is a blank.
  static byte bars(char c) {
    static const byte digits[] PROGMEM = {0x7e, 0x30, 0x6d, 0x79, 0x33, 0x5b, 0x5f, 0x70,
                                          0x7f, 0x7b, 0x77, 0x1f, 0x4e, 0x3d, 0x4f, 0x47};
    if (c >= '0' && c <= '9') return pgm_read_byte(digits + (c - '0'));
    char lower = c | 0x20;
    if (lower >= 'a' && lower <= 'f') return pgm_read_byte(digits + (lower - 'a' + 10));
    switch (lower) {
      case 'h': return 0x37;
      case 'l': return 0x0e;
      case 'p': return 0x67;
    }
    switch (c) {
      case '-': return 0x01;
      case '_': return 0x08;
      case '.':
      case ',': return 0x80;
    }
    return 0;
  }

  // An address and a value to one of them, and to the others in the row a 0, which tells them nothing.
  void send(int addr, byte address, byte value) {
    if (addr < 0 || addr >= count) return;
    digitalWrite(cs, LOW);
    // The furthest first: what's sent moves on through them all.
    for (int i = count - 1; i >= 0; i--) {
      shiftOut(din, clk, MSBFIRST, i == addr ? address : 0);
      shiftOut(din, clk, MSBFIRST, i == addr ? value : 0);
    }
    digitalWrite(cs, HIGH);
  }
};
