// A DHT11 or a DHT22, with the readings left in the object. Written for Bredbord, with the functions sketches use of Rob
// Tillaart's DHTLib, whose header is dht.h.
#pragma once
#include <Arduino.h>
#include "BredbordDHT.h"

#define DHTLIB_OK 0
#define DHTLIB_ERROR_CHECKSUM -1
#define DHTLIB_ERROR_TIMEOUT -2
#define DHTLIB_INVALID_VALUE -999

class dht {
public:
  double humidity = DHTLIB_INVALID_VALUE;
  double temperature = DHTLIB_INVALID_VALUE;

  int read11(uint8_t pin) { return ask(pin, true); }
  int read12(uint8_t pin) { return ask(pin, true); }
  int read22(uint8_t pin) { return ask(pin, false); }
  int read21(uint8_t pin) { return ask(pin, false); }
  int read33(uint8_t pin) { return ask(pin, false); }
  int read44(uint8_t pin) { return ask(pin, false); }
  int read(uint8_t pin) { return ask(pin, false); }

private:
  int ask(uint8_t pin, bool old) {
    const BredbordDHT::Answer answer = wire.ask(pin, old ? wire.OLD : wire.NEW);
    if (answer == wire.SILENT) {
      humidity = temperature = DHTLIB_INVALID_VALUE;
      return DHTLIB_ERROR_TIMEOUT;
    }
    humidity = old ? wire.data[0] : wire.humidity22();
    temperature = old ? wire.data[2] : wire.temperature22();
    return answer == wire.GOOD ? DHTLIB_OK : DHTLIB_ERROR_CHECKSUM;
  }
  BredbordDHT wire = {};
};
