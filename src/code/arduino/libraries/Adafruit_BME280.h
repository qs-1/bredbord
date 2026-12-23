// A BME280 temperature, humidity and pressure sensor on I2C. Written for Bredbord, with the functions sketches use of
// Adafruit's library of the same name. The sums are the ones in the chip's datasheet, in whole numbers.
#pragma once
#include <Wire.h>
#include "Adafruit_Sensor.h"

#define BME280_ADDRESS 0x77
#define BME280_ADDRESS_ALTERNATE 0x76

class Adafruit_BME280 {
public:
  enum sensor_sampling {
    SAMPLING_NONE, SAMPLING_X1, SAMPLING_X2, SAMPLING_X4, SAMPLING_X8, SAMPLING_X16
  };
  enum sensor_mode { MODE_SLEEP = 0, MODE_FORCED = 1, MODE_NORMAL = 3 };
  enum sensor_filter { FILTER_OFF, FILTER_X2, FILTER_X4, FILTER_X8, FILTER_X16 };
  enum standby_duration {
    STANDBY_MS_0_5, STANDBY_MS_62_5, STANDBY_MS_125, STANDBY_MS_250, STANDBY_MS_500, STANDBY_MS_1000,
    STANDBY_MS_10, STANDBY_MS_20
  };

private:
  /** One of the three things it measures, as a sensor of its own. */
  class Part : public Adafruit_Sensor {
  public:
    Part(Adafruit_BME280 *bme, int32_t type) : bme(bme), type(type) {}
    bool getEvent(sensors_event_t *e) override {
      blank(e, type);
      if (type == SENSOR_TYPE_PRESSURE) e->pressure = bme->readPressure() / 100;
      else if (type == SENSOR_TYPE_RELATIVE_HUMIDITY) e->relative_humidity = bme->readHumidity();
      else e->temperature = bme->readTemperature();
      return true;
    }
    void getSensor(sensor_t *s) override {
      if (type == SENSOR_TYPE_PRESSURE) describe(s, "BME280", type, 300, 1100, 0.012F);
      else if (type == SENSOR_TYPE_RELATIVE_HUMIDITY) describe(s, "BME280", type, 0, 100, 3);
      else describe(s, "BME280", type, -40, 85, 0.01F);
    }

  private:
    Adafruit_BME280 *bme;
    int32_t type;
  };

public:
  bool begin(uint8_t address = BME280_ADDRESS, TwoWire *bus = &Wire) {
    addr = address;
    wire = bus;
    wire->begin();
    return init();
  }
  bool init() {
    id = get(0xD0);
    if (id != 0x60) return false;
    set(0xE0, 0xB6);
    delay(10);
    while (get(0xF3) & 1) delay(10);
    readCoefficients();
    setSampling();
    delay(100);
    return true;
  }
  void setSampling(sensor_mode mode = MODE_NORMAL, sensor_sampling temperature = SAMPLING_X16,
                   sensor_sampling pressure = SAMPLING_X16, sensor_sampling humidity = SAMPLING_X16,
                   sensor_filter filter = FILTER_OFF, standby_duration standby = STANDBY_MS_0_5) {
    measure = temperature << 5 | pressure << 2 | mode;
    // Its settings can only be counted on to change while it sleeps, and humidity's only with CTRL_MEAS after it.
    set(0xF4, MODE_SLEEP);
    set(0xF2, humidity);
    set(0xF5, standby << 5 | filter << 2);
    set(0xF4, measure);
  }
  bool takeForcedMeasurement() {
    if ((measure & 3) != MODE_FORCED) return false;
    set(0xF4, measure);
    const uint32_t began = millis();
    while (get(0xF3) & 0x08) {
      if (millis() - began > 2000) return false;
      delay(1);
    }
    return true;
  }

  float readTemperature() {
    int32_t raw = get24(0xFA);
    if (raw == 0x800000) return NAN;
    raw >>= 4;
    const int32_t a = ((raw / 8 - ((int32_t)T1 * 2)) * T2) / 2048;
    const int32_t b = raw / 16 - (int32_t)T1;
    fine = a + b * b / 4096 * T3 / 16384 + adjust;
    return (fine * 5 + 128) / 256 / 100.0F;
  }
  float readPressure() {
    readTemperature();
    int32_t raw = get24(0xF7);
    if (raw == 0x800000) return NAN;
    raw >>= 4;
    int64_t a = (int64_t)fine - 128000;
    int64_t b = a * a * P6 + a * P5 * 131072 + ((int64_t)P4 << 35);
    a = a * a * P3 / 256 + a * P2 * 4096;
    a = (((int64_t)1 << 47) + a) * P1 / 8589934592LL;
    if (a == 0) return 0;
    int64_t p = 1048576 - raw;
    p = (p * 2147483648LL - b) * 3125 / a;
    a = (int64_t)P9 * (p / 8192) * (p / 8192) / 33554432;
    b = (int64_t)P8 * p / 524288;
    p = (p + a + b) / 256 + (int64_t)P7 * 16;
    return (float)p / 256.0F;
  }
  float readHumidity() {
    readTemperature();
    ask(0xFD, 2);
    const int32_t raw = (int32_t)wire->read() << 8 | wire->read();
    if (raw == 0x8000) return NAN;
    const int32_t t = fine - 76800;
    int32_t a = (raw * 16384 - (int32_t)H4 * 1048576 - (int32_t)H5 * t + 16384) / 32768;
    const int32_t b = t * H6 / 1024 * (t * H3 / 2048 + 32768) / 1024 + 2097152;
    a *= (b * H2 + 8192) / 16384;
    const int32_t c = a / 32768;
    a -= c * c / 128 * H1 / 16;
    a = constrain(a, 0, 419430400);
    return (uint32_t)a / 4096 / 1024.0F;
  }
  /** Metres, from the pressure at sea level in hPa. */
  float readAltitude(float seaLevel) { return 44330.0 * (1.0 - pow(readPressure() / 100.0F / seaLevel, 0.1903)); }
  float seaLevelForAltitude(float altitude, float pressure) { return pressure / pow(1.0 - altitude / 44330.0, 5.255); }
  uint32_t sensorID() { return id; }
  float getTemperatureCompensation() { return adjust * 5 / 256 / 100.0F; }
  void setTemperatureCompensation(float degrees) { adjust = ((int32_t)(degrees * 100) << 8) / 5; }

  Adafruit_Sensor *getTemperatureSensor() { return &temperaturePart; }
  Adafruit_Sensor *getPressureSensor() { return &pressurePart; }
  Adafruit_Sensor *getHumiditySensor() { return &humidityPart; }

private:
  void set(uint8_t reg, uint8_t value) {
    wire->beginTransmission(addr);
    wire->write(reg);
    wire->write(value);
    wire->endTransmission();
  }
  void ask(uint8_t reg, uint8_t n) {
    wire->beginTransmission(addr);
    wire->write(reg);
    wire->endTransmission(false);
    wire->requestFrom(addr, n);
  }
  uint8_t get(uint8_t reg) { ask(reg, 1); return wire->available() ? wire->read() : 0; }
  uint32_t get24(uint8_t reg) {
    ask(reg, 3);
    uint32_t v = 0;
    for (uint8_t i = 0; i < 3; i++) v = v << 8 | (uint8_t)wire->read();
    return v;
  }
  /** A 16-bit figure, low byte first. */
  uint16_t word() { const uint8_t low = wire->read(); return (uint16_t)wire->read() << 8 | low; }
  void readCoefficients() {
    ask(0x88, 26);
    T1 = word(); T2 = word(); T3 = word();
    P1 = word(); P2 = word(); P3 = word(); P4 = word(); P5 = word(); P6 = word(); P7 = word(); P8 = word(); P9 = word();
    wire->read();
    H1 = wire->read();
    ask(0xE1, 7);
    H2 = word();
    H3 = wire->read();
    const int8_t high4 = wire->read();
    const uint8_t shared = wire->read();
    const int8_t high5 = wire->read();
    H4 = high4 * 16 | (shared & 15);
    H5 = high5 * 16 | shared >> 4;
    H6 = wire->read();
  }

  TwoWire *wire = &Wire;
  uint8_t addr = BME280_ADDRESS, id = 0, measure = 0;
  int32_t fine = 0, adjust = 0;
  uint16_t T1 = 0, P1 = 0;
  int16_t T2 = 0, T3 = 0, P2 = 0, P3 = 0, P4 = 0, P5 = 0, P6 = 0, P7 = 0, P8 = 0, P9 = 0, H2 = 0, H4 = 0, H5 = 0;
  uint8_t H1 = 0, H3 = 0;
  int8_t H6 = 0;
  Part temperaturePart{this, SENSOR_TYPE_AMBIENT_TEMPERATURE}, pressurePart{this, SENSOR_TYPE_PRESSURE},
      humidityPart{this, SENSOR_TYPE_RELATIVE_HUMIDITY};
};
