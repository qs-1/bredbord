// A DHT11's temperature and humidity in whole numbers. Written for Bredbord, with the functions sketches use of Dhruba
// Saha's library of the same name.
#pragma once
#include <Arduino.h>
#include "BredbordDHT.h"

class DHT11 {
public:
  static const int ERROR_TIMEOUT = 253;
  static const int ERROR_CHECKSUM = 254;
  static const int TIMEOUT_DURATION = 1000;

  explicit DHT11(int pin) : pin(pin) {}

  /** Degrees Celsius, or one of the errors. */
  int readTemperature() { return ask() ?: wire.data[2]; }
  /** Percent, or one of the errors. */
  int readHumidity() { return ask() ?: wire.data[0]; }
  /** Both at once: 0, or one of the errors. */
  int readTemperatureHumidity(int &temperature, int &humidity) {
    const int error = ask();
    if (!error) {
      temperature = wire.data[2];
      humidity = wire.data[0];
    }
    return error;
  }
  /** How long it waits before each reading, in ms. */
  void setDelay(unsigned long ms) { wait = ms; }

  static String getErrorString(int error) {
    if (error == ERROR_TIMEOUT) return "Error 253 Reading from DHT11 timed out.";
    if (error == ERROR_CHECKSUM) return "Error 254 Checksum mismatch while reading from DHT11.";
    return "Error Unknown.";
  }

private:
  int ask() {
    delay(wait);
    const BredbordDHT::Answer answer = wire.ask(pin, wire.OLD);
    return answer == wire.GOOD ? 0 : answer == wire.SILENT ? ERROR_TIMEOUT : ERROR_CHECKSUM;
  }
  const int pin;
  unsigned long wait = 500;
  BredbordDHT wire = {};
};
