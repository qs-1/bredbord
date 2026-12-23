// Temperature and humidity from a DHT11, DHT12, DHT21 or DHT22. Written for Bredbord, with the functions sketches use
// of Adafruit's library of the same name.
#pragma once
#include <Arduino.h>
#include "BredbordDHT.h"

static const uint8_t DHT11 = 11;
static const uint8_t DHT12 = 12;
static const uint8_t DHT21 = 21;
static const uint8_t DHT22 = 22;
static const uint8_t AM2301 = 21;

class DHT {
public:
  /** The third number was for faster boards and isn't used any more. */
  DHT(uint8_t pin, uint8_t type, uint8_t = 6)
      : pin(pin), type(type) {}

  /** `after`: how long after letting go of the wire it looks for the answer, microseconds. */
  void begin(uint8_t after = 55) {
    pinMode(pin, INPUT_PULLUP);
    lastRead = millis() - EVERY;
    this->after = after;
  }

  /** Degrees Celsius, or Fahrenheit with true; NAN if the sensor didn't answer. */
  float readTemperature(bool fahrenheit = false, bool force = false) {
    if (!read(force)) return NAN;
    float t;
    if (type == DHT11) t = wire.temperature11();
    else if (type == DHT12) t = (wire.data[2] & 0x80 ? -1 : 1) * (wire.data[2] + (wire.data[3] & 0x0f) * 0.1f);
    else t = wire.temperature22();
    return fahrenheit ? convertCtoF(t) : t;
  }
  /** Percent; NAN if the sensor didn't answer. */
  float readHumidity(bool force = false) {
    if (!read(force)) return NAN;
    if (type == DHT11 || type == DHT12) return wire.data[0] + wire.data[1] * 0.1f;
    return wire.humidity22();
  }

  float convertCtoF(float c) { return c * 1.8f + 32; }
  float convertFtoC(float f) { return (f - 32) * 0.55555f; }
  float computeHeatIndex(bool fahrenheit = true) {
    return computeHeatIndex(readTemperature(fahrenheit), readHumidity(), fahrenheit);
  }
  /** How warm it feels, by the US weather service's formula; `t` is in Fahrenheit unless told otherwise. */
  float computeHeatIndex(float t, float humidity, bool fahrenheit = true) {
    if (!fahrenheit) t = convertCtoF(t);
    const float h = humidity;
    float feels = 0.5f * (t + 61 + (t - 68) * 1.2f + h * 0.094f);
    if (feels > 79) {
      feels = -42.379f + 2.04901523f * t + 10.14333127f * h - 0.22475541f * t * h - 0.00683783f * t * t -
              0.05481717f * h * h + 0.00122874f * t * t * h + 0.00085282f * t * h * h - 0.00000199f * t * t * h * h;
      if (h < 13 && t >= 80 && t <= 112) feels -= (13 - h) * 0.25f * sqrt((17 - fabs(t - 95)) * 0.05882f);
      else if (h > 85 && t >= 80 && t <= 87) feels += (h - 85) * 0.1f * (87 - t) * 0.2f;
    }
    return fahrenheit ? feels : convertFtoC(feels);
  }

  /** Asks the sensor, unless that was less than two seconds ago: then it's the same answer again. */
  bool read(bool force = false) {
    const uint32_t now = millis();
    if (!force && now - lastRead < EVERY) return good;
    lastRead = now;
    return good = ask();
  }

private:
  static const uint32_t EVERY = 2000;

  bool ask() { return wire.ask(pin, type == DHT22 || type == DHT21 ? wire.NEW : wire.OLD, after) == wire.GOOD; }

  const uint8_t pin, type;
  BredbordDHT wire = {};
  uint8_t after = 55;
  uint32_t lastRead = 0;
  bool good = false;
};
