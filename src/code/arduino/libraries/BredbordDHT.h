// How a DHT11 or a DHT22 is asked for a reading over its one wire: what the libraries for them here share. Written for
// Bredbord.
#pragma once
#include <Arduino.h>

struct BredbordDHT {
  enum Answer : uint8_t { GOOD, SILENT, GARBLED };
  /** Humidity, then temperature, two bytes each, and the sum of those four. */
  uint8_t data[5];

  /** Asks the sensor on `pin`, holding its wire low for `hold` microseconds, and looks `after` microseconds later. */
  Answer ask(uint8_t pin, uint16_t hold, uint8_t after = 55) {
    mask = digitalPinToBitMask(pin);
    port = portInputRegister(digitalPinToPort(pin));
    memset(data, 0, sizeof data);
    pinMode(pin, INPUT_PULLUP);
    delay(1);
    pinMode(pin, OUTPUT);
    digitalWrite(pin, LOW);
    delay(hold / 1000);
    delayMicroseconds(hold % 1000);

    const uint8_t interrupts = SREG;
    pinMode(pin, INPUT_PULLUP);
    delayMicroseconds(after);
    // Anything else that ran now would make a bit look longer than it is.
    cli();
    bool heard = stays(0) && stays(mask);
    for (uint8_t i = 0; heard && i < 40; i++) {
      const uint16_t low = stays(0);
      const uint16_t high = stays(mask);
      heard = low && high;
      data[i / 8] = data[i / 8] << 1 | (high > low);
    }
    SREG = interrupts;
    if (!heard) return SILENT;
    return data[4] == (uint8_t)(data[0] + data[1] + data[2] + data[3]) ? GOOD : GARBLED;
  }

  /** The way a DHT22 writes them: tenths, with the sign in the top bit. */
  float humidity22() const { return ((unsigned)data[0] << 8 | data[1]) * 0.1f; }
  float temperature22() const {
    const float t = ((unsigned)(data[2] & 0x7f) << 8 | data[3]) * 0.1f;
    return data[2] & 0x80 ? -t : t;
  }
  /** The way a DHT11 does: whole degrees, tenths beside them, and the sign on those. */
  float temperature11() const {
    const float t = data[2];
    return (data[3] & 0x80 ? -1 - t : t) + (data[3] & 0x0f) * 0.1f;
  }

  /** The wire held low asks for a reading: 18 ms for the older ones, 1 for the others. */
  static const uint16_t OLD = 20000;
  static const uint16_t NEW = 1100;

private:
  /** How long the wire stays as it's expected to be, in turns of this loop; 0 if it isn't, or doesn't change. */
  uint16_t stays(uint8_t level) {
    uint16_t turns = 0;
    while ((*port & mask) == level)
      if (++turns == 1000) return 0;
    return turns;
  }
  uint8_t mask;
  volatile uint8_t *port;
};
