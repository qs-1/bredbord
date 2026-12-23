// The one wire that DS18B20 thermometers and their like are read over. Written for Bredbord, with the functions
// sketches use of the OneWire library.
#pragma once
#include <Arduino.h>

class OneWire {
public:
  OneWire() {}
  OneWire(uint8_t pin) { begin(pin); }
  void begin(uint8_t pin) {
    pinMode(pin, INPUT);
    mask = digitalPinToBitMask(pin);
    in = portInputRegister(digitalPinToPort(pin));
    mode = portModeRegister(digitalPinToPort(pin));
    out = portOutputRegister(digitalPinToPort(pin));
    reset_search();
  }

  /** Starts over: 1 if anything on the wire answers. */
  uint8_t reset() {
    let();
    // Nobody can answer on a wire that nothing holds up.
    for (uint8_t tries = 125; !high(); delayMicroseconds(2))
      if (--tries == 0) return 0;
    hold();
    delayMicroseconds(480);
    const uint8_t before = SREG;
    cli();
    let();
    delayMicroseconds(70);
    const uint8_t there = !high();
    SREG = before;
    delayMicroseconds(410);
    return there;
  }

  void write_bit(uint8_t v) {
    const uint8_t before = SREG;
    cli();
    hold();
    delayMicroseconds(v & 1 ? 10 : 65);
    // Driven high rather than let go of, so that one that lives off the wire gets what it needs.
    *out |= mask;
    SREG = before;
    delayMicroseconds(v & 1 ? 55 : 5);
  }
  uint8_t read_bit() {
    const uint8_t before = SREG;
    cli();
    hold();
    delayMicroseconds(3);
    let();
    delayMicroseconds(10);
    const uint8_t bit = high();
    SREG = before;
    delayMicroseconds(53);
    return bit;
  }
  /** With `power` the wire is left driven high after it, till depower(). */
  void write(uint8_t v, uint8_t power = 0) {
    for (uint8_t i = 0; i < 8; i++, v >>= 1) write_bit(v);
    if (!power) depower();
  }
  uint8_t read() {
    uint8_t v = 0;
    for (uint8_t i = 0; i < 8; i++) v |= read_bit() << i;
    return v;
  }
  void write_bytes(const uint8_t *bytes, uint16_t count, bool power = false) {
    while (count--) write(*bytes++, 1);
    if (!power) depower();
  }
  void read_bytes(uint8_t *bytes, uint16_t count) {
    while (count--) *bytes++ = read();
  }
  void depower() {
    const uint8_t before = SREG;
    cli();
    let();
    SREG = before;
  }

  /** What's asked next is for the one with this number, or for all of them. */
  void select(const uint8_t number[8]) {
    write(0x55);
    write_bytes(number, 8);
  }
  void skip() { write(0xCC); }

  void reset_search() {
    lastFork = 0;
    finished = false;
    memset(found, 0, sizeof found);
  }
  /** The next search finds those of this kind first. */
  void target_search(uint8_t family) {
    reset_search();
    found[0] = family;
    lastFork = 64;
  }
  /** Finds the next one on the wire and gives its number; false when there are no more. */
  bool search(uint8_t *number, bool all = true) {
    if (finished || !reset()) {
      reset_search();
      return false;
    }
    write(all ? 0xF0 : 0xEC);
    uint8_t fork = 0;
    for (uint8_t i = 1; i <= 64; i++) {
      uint8_t &byte = found[(i - 1) / 8];
      const uint8_t bit = 1 << ((i - 1) % 8);
      const uint8_t ones = read_bit(), zeros = read_bit();
      if (ones && zeros) {
        reset_search();
        return false;
      }
      // Where some have a 0 there and others a 1, it goes by the 0s first, and remembers to come back for the 1s.
      bool way = ones;
      if (!ones && !zeros) {
        way = i < lastFork ? byte & bit : i == lastFork;
        if (!way) fork = i;
      }
      if (way) byte |= bit;
      else byte &= ~bit;
      write_bit(way);
    }
    depower();
    lastFork = fork;
    finished = !fork;
    if (!found[0]) {
      reset_search();
      return false;
    }
    memcpy(number, found, 8);
    return true;
  }

  static uint8_t crc8(const uint8_t *bytes, uint8_t count) {
    uint8_t crc = 0;
    while (count--) {
      uint8_t byte = *bytes++;
      for (uint8_t i = 0; i < 8; i++, byte >>= 1) crc = crc >> 1 ^ ((crc ^ byte) & 1 ? 0x8C : 0);
    }
    return crc;
  }
  static uint16_t crc16(const uint8_t *bytes, uint16_t count, uint16_t crc = 0) {
    while (count--) {
      crc ^= *bytes++;
      for (uint8_t i = 0; i < 8; i++) crc = crc >> 1 ^ (crc & 1 ? 0xA001 : 0);
    }
    return crc;
  }
  static bool check_crc16(const uint8_t *bytes, uint16_t count, const uint8_t *inverted, uint16_t crc = 0) {
    crc = ~crc16(bytes, count, crc);
    return (crc & 0xFF) == inverted[0] && crc >> 8 == inverted[1];
  }

private:
  bool high() const { return *in & mask; }
  void let() {
    *mode &= ~mask;
    *out &= ~mask;
  }
  void hold() {
    *out &= ~mask;
    *mode |= mask;
  }

  uint8_t mask = 0;
  volatile uint8_t *in = nullptr, *mode = nullptr, *out = nullptr;
  uint8_t found[8] = {};
  uint8_t lastFork = 0;
  bool finished = false;
};
