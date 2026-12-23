// A DHT11 or a DHT22, with an error for each thing that can go wrong. Written for Bredbord, with the functions sketches
// use of Winlin's library of the same name.
#pragma once
#include <Arduino.h>
#include "BredbordDHT.h"

#define SimpleDHTErrSuccess 0
#define SimpleDHTErrStartLow 16
#define SimpleDHTErrStartHigh 17
#define SimpleDHTErrDataLow 18
#define SimpleDHTErrDataRead 19
#define SimpleDHTErrDataEOF 20
#define SimpleDHTErrDataChecksum 21
#define SimpleDHTErrZeroSamples 22
#define SimpleDHTErrNoPin 23
#define SimpleDHTErrPinMode 24
#define SimpleDHTErrCode(error) ((error) & 0xff)
#define SimpleDHTErrDuration(error) (((error) & 0xff00) >> 8)

class SimpleDHT {
public:
  SimpleDHT() {}
  explicit SimpleDHT(int pin) : pin(pin) {}
  void setPin(int pin) { this->pin = pin; }
  /** The pin holds its wire up while it listens whichever it's told, which does no harm beside a module's own resistor. */
  int setPinInputMode(uint8_t mode) {
    return mode == INPUT || mode == INPUT_PULLUP ? SimpleDHTErrSuccess : SimpleDHTErrPinMode;
  }

  /** In whole numbers. `data`, if it's given, gets the 40 bits, one in each. */
  int read(byte *temperature, byte *humidity, byte data[40]) { return read(pin, temperature, humidity, data); }
  int read(int pin, byte *temperature, byte *humidity, byte data[40]) {
    float t, h;
    const int error = read2(pin, &t, &h, data);
    if (!error) {
      if (temperature) *temperature = (byte)(int)t;
      if (humidity) *humidity = (byte)(int)h;
    }
    return error;
  }
  int read2(float *temperature, float *humidity, byte data[40]) { return read2(pin, temperature, humidity, data); }
  int read2(int pin, float *temperature, float *humidity, byte data[40]) {
    if (pin < 0) return SimpleDHTErrNoPin;
    const BredbordDHT::Answer answer = wire.ask(pin, hold());
    if (answer == wire.SILENT) return SimpleDHTErrStartLow;
    if (data)
      for (byte i = 0; i < 40; i++) data[i] = bitRead(wire.data[i / 8], 7 - i % 8);
    if (answer == wire.GARBLED) return SimpleDHTErrDataChecksum;
    if (temperature) *temperature = warmth();
    if (humidity) *humidity = damp();
    return SimpleDHTErrSuccess;
  }

protected:
  virtual uint16_t hold() const = 0;
  virtual float warmth() const = 0;
  virtual float damp() const = 0;
  int pin = -1;
  BredbordDHT wire = {};
};

class SimpleDHT11 : public SimpleDHT {
public:
  using SimpleDHT::SimpleDHT;

protected:
  uint16_t hold() const override { return wire.OLD; }
  float warmth() const override { return wire.temperature11(); }
  float damp() const override { return wire.data[0]; }
};

class SimpleDHT22 : public SimpleDHT {
public:
  using SimpleDHT::SimpleDHT;

protected:
  uint16_t hold() const override { return wire.NEW; }
  float warmth() const override { return wire.temperature22(); }
  float damp() const override { return wire.humidity22(); }
};
