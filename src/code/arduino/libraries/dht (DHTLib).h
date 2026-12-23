// A DHT11 or a DHT22, with the readings left in the object. Written for Bredbord, with the functions sketches use of Rob
// Tillaart's DHTLib, whose header is dht.h.
#pragma once
#include <Arduino.h>
#include "BredbordDHT.h"

#define DHT_LIB_VERSION (F("0.1.38"))

#define DHTLIB_OK 0
#define DHTLIB_ERROR_CHECKSUM -1
#define DHTLIB_ERROR_TIMEOUT -2
#define DHTLIB_ERROR_CONNECT -3
#define DHTLIB_ERROR_ACK_L -4
#define DHTLIB_ERROR_ACK_H -5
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
  int read2301(uint8_t pin) { return ask(pin, false); }
  int read2302(uint8_t pin) { return ask(pin, false); }
  int read2303(uint8_t pin) { return ask(pin, false); }
  int read2320(uint8_t pin) { return ask(pin, false); }
  int read2322(uint8_t pin) { return ask(pin, false); }
  int read(uint8_t pin) { return ask(pin, false); }

  // Interrupts are kept out while it listens whatever this says.
  bool getDisableIRQ() { return alone; }
  void setDisableIRQ(bool on) { alone = on; }

private:
  int ask(uint8_t pin, bool old) {
    const BredbordDHT::Answer answer = wire.ask(pin, old ? wire.OLD : wire.NEW);
    if (answer == wire.SILENT) {
      humidity = temperature = DHTLIB_INVALID_VALUE;
      return DHTLIB_ERROR_CONNECT;
    }
    humidity = old ? wire.data[0] : wire.humidity22();
    temperature = old ? wire.data[2] : wire.temperature22();
    return answer == wire.GOOD ? DHTLIB_OK : DHTLIB_ERROR_CHECKSUM;
  }
  BredbordDHT wire = {};
  bool alone = false;
};
