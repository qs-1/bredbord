// Reading and writing a chip's registers over I2C. Written for Bredbord, with the functions sketches use of the
// library of the same name.
#pragma once
#include <Arduino.h>
#include <Wire.h>

#define I2CDEV_ARDUINO_WIRE 1
#define I2CDEV_BUILTIN_FASTWIRE 2
#define I2CDEV_IMPLEMENTATION I2CDEV_ARDUINO_WIRE

class I2Cdev {
public:
  static int8_t readBytes(uint8_t addr, uint8_t reg, uint8_t length, uint8_t *data, uint16_t = 0) {
    Wire.beginTransmission(addr);
    Wire.write(reg);
    Wire.endTransmission();
    int8_t n = 0;
    for (uint8_t left = Wire.requestFrom(addr, length); left; left--) data[n++] = Wire.read();
    return n;
  }
  static int8_t readByte(uint8_t addr, uint8_t reg, uint8_t *data, uint16_t = 0) { return readBytes(addr, reg, 1, data); }
  /** `n` bits, the highest of them bit `from`. */
  static int8_t readBits(uint8_t addr, uint8_t reg, uint8_t from, uint8_t n, uint8_t *data, uint16_t = 0) {
    uint8_t b = 0;
    const int8_t count = readByte(addr, reg, &b);
    *data = b >> (from - n + 1) & ((1 << n) - 1);
    return count;
  }
  static int8_t readBit(uint8_t addr, uint8_t reg, uint8_t bit, uint8_t *data, uint16_t = 0) {
    return readBits(addr, reg, bit, 1, data);
  }
  static bool writeBytes(uint8_t addr, uint8_t reg, uint8_t length, const uint8_t *data) {
    Wire.beginTransmission(addr);
    Wire.write(reg);
    Wire.write(data, length);
    return Wire.endTransmission() == 0;
  }
  static bool writeByte(uint8_t addr, uint8_t reg, uint8_t data) { return writeBytes(addr, reg, 1, &data); }
  static bool writeWord(uint8_t addr, uint8_t reg, uint16_t data) {
    const uint8_t b[] = {(uint8_t)(data >> 8), (uint8_t)data};
    return writeBytes(addr, reg, 2, b);
  }
  static bool writeBits(uint8_t addr, uint8_t reg, uint8_t from, uint8_t n, uint8_t data) {
    uint8_t b;
    if (!readByte(addr, reg, &b)) return false;
    const uint8_t mask = ((1 << n) - 1) << (from - n + 1);
    return writeByte(addr, reg, (b & ~mask) | (data << (from - n + 1) & mask));
  }
  static bool writeBit(uint8_t addr, uint8_t reg, uint8_t bit, uint8_t data) {
    return writeBits(addr, reg, bit, 1, data ? 1 : 0);
  }
};
