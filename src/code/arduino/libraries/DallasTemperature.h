// DS18B20 thermometers and their like on a OneWire. Written for Bredbord, with the functions sketches use of the
// DallasTemperature library.
#pragma once
#include <OneWire.h>

#define DALLASTEMPLIBVERSION "3.9.0"
#define DEVICE_DISCONNECTED_C -127
#define DEVICE_DISCONNECTED_F -196.6
#define DEVICE_DISCONNECTED_RAW -7040

#define DS18S20MODEL 0x10
#define DS1822MODEL 0x22
#define DS18B20MODEL 0x28
#define DS1825MODEL 0x3B
#define DS28EA00MODEL 0x42

/** A thermometer's number. */
typedef uint8_t DeviceAddress[8];

class DallasTemperature {
public:
  typedef uint8_t ScratchPad[9];
  typedef void AlarmHandler(const uint8_t *);
  struct request_t {
    bool result;
    unsigned long timestamp;
    operator bool() { return result; }
  };

  DallasTemperature() {}
  DallasTemperature(OneWire *wire) : wire(wire) {}
  DallasTemperature(OneWire *wire, uint8_t pullup) : wire(wire) { setPullupPin(pullup); }
  void setOneWire(OneWire *w) { wire = w; }
  void setPullupPin(uint8_t pin) {
    pullup = pin;
    pinMode(pin, OUTPUT);
    digitalWrite(pin, HIGH);
  }

  /** Looks for what's on the wire. */
  void begin() {
    wire->reset_search();
    devices = thermometers = 0;
    DeviceAddress a;
    while (wire->search(a)) {
      if (!validAddress(a)) continue;
      devices++;
      if (!validFamily(a)) continue;
      thermometers++;
      if (!parasite && readPowerSupply(a)) parasite = true;
      bits = max(bits, getResolution(a));
    }
  }
  uint8_t getDeviceCount() { return devices; }
  uint8_t getDS18Count() { return thermometers; }
  bool validAddress(const uint8_t *a) { return OneWire::crc8(a, 7) == a[7]; }
  bool validFamily(const uint8_t *a) {
    return a[0] == DS18B20MODEL || a[0] == DS18S20MODEL || a[0] == DS1822MODEL || a[0] == DS1825MODEL ||
           a[0] == DS28EA00MODEL;
  }
  /** The number of the one that was found `index`th, counted from 0. */
  bool getAddress(uint8_t *a, uint8_t index) {
    wire->reset_search();
    for (uint8_t i = 0; i <= index && wire->search(a); i++)
      if (i == index) return validAddress(a);
    return false;
  }
  bool isConnected(const uint8_t *a) {
    ScratchPad s;
    return isConnected(a, s);
  }
  bool isConnected(const uint8_t *a, uint8_t *s) { return readScratchPad(a, s) && !blank(s) && OneWire::crc8(s, 8) == s[8]; }
  bool readScratchPad(const uint8_t *a, uint8_t *s) {
    if (!call(a, 0xBE)) return false;
    wire->read_bytes(s, 9);
    return wire->reset();
  }
  void writeScratchPad(const uint8_t *a, const uint8_t *s) {
    call(a, 0x4E);
    // The high alarm, the low one, and how many bits.
    wire->write_bytes(s + 2, a[0] == DS18S20MODEL ? 2 : 3);
    if (autoSave) saveScratchPad(a);
    else wire->reset();
  }
  /** Has it keep its settings without power, or go back to those it kept. With no number, all of them. */
  bool saveScratchPad(const uint8_t *a = nullptr) {
    if (!call(a, 0x48, parasite)) return false;
    delay(20);
    return wire->reset();
  }
  bool saveScratchPadByIndex(uint8_t index) {
    DeviceAddress a;
    return getAddress(a, index) && saveScratchPad(a);
  }
  bool recallScratchPad(const uint8_t *a = nullptr) {
    if (!call(a, 0xB8)) return false;
    const unsigned long from = millis();
    while (!wire->read_bit())
      if (millis() - from > 20) return false;
    return wire->reset();
  }
  bool recallScratchPadByIndex(uint8_t index) {
    DeviceAddress a;
    return getAddress(a, index) && recallScratchPad(a);
  }
  void setAutoSaveScratchPad(bool flag) { autoSave = flag; }
  bool getAutoSaveScratchPad() { return autoSave; }
  /** Whether it, or any of them, lives off the wire instead of a supply. */
  bool readPowerSupply(const uint8_t *a = nullptr) {
    if (!call(a, 0xB4)) return false;
    const bool off = !wire->read_bit();
    wire->reset();
    return off;
  }
  bool isParasitePowerMode() { return parasite; }

  /** From 9 to 12 bits. */
  uint8_t getResolution() { return bits; }
  void setResolution(uint8_t n) {
    bits = constrain(n, 9, 12);
    DeviceAddress a;
    wire->reset_search();
    for (uint8_t i = 0; i < devices && wire->search(a); i++)
      if (validAddress(a)) setResolution(a, bits, true);
  }
  uint8_t getResolution(const uint8_t *a) {
    if (a[0] == DS18S20MODEL) return 12;
    ScratchPad s;
    return isConnected(a, s) ? 9 + (s[4] >> 5 & 3) : 0;
  }
  bool setResolution(const uint8_t *a, uint8_t n, bool only = false) {
    if (a[0] == DS18S20MODEL) return true;
    ScratchPad s;
    if (!isConnected(a, s)) return false;
    n = constrain(n, 9, 12);
    const uint8_t setting = (n - 9) << 5 | 0x1F;
    if (s[4] != setting) {
      s[4] = setting;
      writeScratchPad(a, s);
    }
    // How long to wait is by the finest of them.
    if (!only) {
      bits = n;
      if (devices > 1) {
        DeviceAddress other;
        wire->reset_search();
        for (uint8_t i = 0; i < devices && bits < 12 && wire->search(other); i++) bits = max(bits, getResolution(other));
      }
    }
    return true;
  }

  void setWaitForConversion(bool flag) { waits = flag; }
  bool getWaitForConversion() { return waits; }
  void setCheckForConversion(bool flag) { checks = flag; }
  bool getCheckForConversion() { return checks; }
  bool isConversionComplete() { return wire->read_bit(); }
  static int16_t millisToWaitForConversion(uint8_t n) { return n == 9 ? 94 : n == 10 ? 188 : n == 11 ? 375 : 750; }
  int16_t millisToWaitForConversion() { return millisToWaitForConversion(bits); }
  /** Waits till they have measured, for as long as so many bits can take from `from` on. */
  void blockTillConversionComplete(uint8_t n) { blockTillConversionComplete(n, millis()); }
  void blockTillConversionComplete(uint8_t n, unsigned long from) {
    const unsigned long most = millisToWaitForConversion(n);
    if (checks && !parasite)
      while (!isConversionComplete() && millis() - from < most) delay(5);
    else {
      if (pullup != NONE) digitalWrite(pullup, LOW);
      delay(most);
      if (pullup != NONE) digitalWrite(pullup, HIGH);
    }
  }

  /** Has all of them measure, and waits till they have unless told not to. */
  request_t requestTemperatures() { return request(nullptr, bits); }
  request_t requestTemperaturesByAddress(const uint8_t *a) {
    const uint8_t n = getResolution(a);
    return n ? request(a, n) : request_t{false, millis()};
  }
  request_t requestTemperaturesByIndex(uint8_t index) {
    DeviceAddress a;
    return getAddress(a, index) ? requestTemperaturesByAddress(a) : request_t{false, millis()};
  }

  /** What it measured, in 128ths of a degree Celsius. */
  int32_t getTemp(const uint8_t *a, byte tries = 0) {
    ScratchPad s;
    do {
      if (isConnected(a, s)) return raw(a, s);
    } while (tries--);
    return DEVICE_DISCONNECTED_RAW;
  }
  float getTempC(const uint8_t *a, byte tries = 0) { return rawToCelsius(getTemp(a, tries)); }
  float getTempF(const uint8_t *a, byte tries = 0) { return rawToFahrenheit(getTemp(a, tries)); }
  /** DEVICE_DISCONNECTED_C if there's no such one, or it didn't answer. */
  float getTempCByIndex(uint8_t index) {
    DeviceAddress a;
    return getAddress(a, index) ? getTempC(a) : DEVICE_DISCONNECTED_C;
  }
  float getTempFByIndex(uint8_t index) {
    DeviceAddress a;
    return getAddress(a, index) ? getTempF(a) : DEVICE_DISCONNECTED_F;
  }
  static float toFahrenheit(float c) { return c * 1.8f + 32; }
  static float toCelsius(float f) { return (f - 32) * 0.555555556f; }
  static float rawToCelsius(int32_t v) { return v <= DEVICE_DISCONNECTED_RAW ? DEVICE_DISCONNECTED_C : v * 0.0078125f; }
  static float rawToFahrenheit(int32_t v) {
    return v <= DEVICE_DISCONNECTED_RAW ? DEVICE_DISCONNECTED_F : v * 0.0140625f + 32;
  }
  static int16_t celsiusToRaw(float c) { return c * 128; }

  /** An alarm's temperatures are whole ones: it's on from the high one up and from the low one down. */
  void setHighAlarmTemp(const uint8_t *a, int8_t c) { set(a, 2, constrain(c, -55, 125)); }
  void setLowAlarmTemp(const uint8_t *a, int8_t c) { set(a, 3, constrain(c, -55, 125)); }
  int8_t getHighAlarmTemp(const uint8_t *a) { return get(a, 2); }
  int8_t getLowAlarmTemp(const uint8_t *a) { return get(a, 3); }
  bool hasAlarm(const uint8_t *a) {
    ScratchPad s;
    if (!isConnected(a, s)) return false;
    const int8_t c = raw(a, s) >> 7;
    return c <= (int8_t)s[3] || c >= (int8_t)s[2];
  }
  bool hasAlarm() {
    resetAlarmSearch();
    DeviceAddress a;
    return alarmSearch(a);
  }
  void resetAlarmSearch() { wire->reset_search(); }
  bool alarmSearch(uint8_t *a) { return wire->search(a, false); }
  void setAlarmHandler(const AlarmHandler *h) { handler = h; }
  bool hasAlarmHandler() { return handler != nullptr; }
  void processAlarms() {
    if (!handler) return;
    resetAlarmSearch();
    DeviceAddress a;
    while (alarmSearch(a))
      if (validAddress(a)) handler(a);
  }

  /** The alarm's two bytes, for a number of the sketch's own when it doesn't use the alarm. */
  void setUserData(const uint8_t *a, int16_t v) {
    ScratchPad s;
    if (getUserData(a) == v || !isConnected(a, s)) return;
    s[2] = v >> 8;
    s[3] = v & 0xFF;
    writeScratchPad(a, s);
  }
  int16_t getUserData(const uint8_t *a) {
    ScratchPad s;
    return isConnected(a, s) ? (int16_t)(s[2] << 8 | s[3]) : 0;
  }
  void setUserDataByIndex(uint8_t index, int16_t v) {
    DeviceAddress a;
    if (getAddress(a, index)) setUserData(a, v);
  }
  int16_t getUserDataByIndex(uint8_t index) {
    DeviceAddress a;
    return getAddress(a, index) ? getUserData(a) : 0;
  }

private:
  /** Starts over and gives one of them, or with no number all of them, something to do. */
  bool call(const uint8_t *a, uint8_t what, bool power = false) {
    if (!wire->reset()) return false;
    if (a) wire->select(a);
    else wire->skip();
    wire->write(what, power);
    return true;
  }
  request_t request(const uint8_t *a, uint8_t n) {
    request_t r = {call(a, 0x44, parasite), millis()};
    if (waits && r.result) blockTillConversionComplete(n, r.timestamp);
    return r;
  }
  static bool blank(const uint8_t *s) {
    for (uint8_t i = 0; i < 9; i++)
      if (s[i]) return false;
    return true;
  }
  static int32_t raw(const uint8_t *a, const uint8_t *s) {
    const int16_t v = (int16_t)(s[1] << 8 | s[0]);
    // The oldest of them has half degrees, and says how much further it had got.
    if (a[0] == DS18S20MODEL && s[7]) return ((int32_t)(v & 0xFFFE) << 6) - 32 + (((s[7] - s[6]) << 7) / s[7]);
    return (int32_t)v << 3;
  }
  void set(const uint8_t *a, uint8_t at, int8_t c) {
    ScratchPad s;
    if (!isConnected(a, s)) return;
    s[at] = c;
    writeScratchPad(a, s);
  }
  int8_t get(const uint8_t *a, uint8_t at) {
    ScratchPad s;
    return isConnected(a, s) ? (int8_t)s[at] : (int8_t)DEVICE_DISCONNECTED_C;
  }

  static const uint8_t NONE = 255;
  OneWire *wire = nullptr;
  const AlarmHandler *handler = nullptr;
  uint8_t pullup = NONE, devices = 0, thermometers = 0, bits = 9;
  bool parasite = false, waits = true, checks = true, autoSave = true;
};
