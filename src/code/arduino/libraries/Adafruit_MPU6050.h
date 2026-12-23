// An MPU-6050 accelerometer and gyroscope on I2C. Written for Bredbord, with the functions sketches use of
// Adafruit's library of the same name: metres a second squared, radians a second and degrees Celsius.
#pragma once
#include <Wire.h>
#include "Adafruit_Sensor.h"

#define MPU6050_I2CADDR_DEFAULT 0x68
#define MPU6050_DEVICE_ID 0x68

typedef enum { MPU6050_RANGE_2_G, MPU6050_RANGE_4_G, MPU6050_RANGE_8_G, MPU6050_RANGE_16_G } mpu6050_accel_range_t;
typedef enum {
  MPU6050_RANGE_250_DEG, MPU6050_RANGE_500_DEG, MPU6050_RANGE_1000_DEG, MPU6050_RANGE_2000_DEG
} mpu6050_gyro_range_t;
typedef enum {
  MPU6050_BAND_260_HZ, MPU6050_BAND_184_HZ, MPU6050_BAND_94_HZ, MPU6050_BAND_44_HZ, MPU6050_BAND_21_HZ,
  MPU6050_BAND_10_HZ, MPU6050_BAND_5_HZ
} mpu6050_bandwidth_t;
typedef enum {
  MPU6050_HIGHPASS_DISABLE, MPU6050_HIGHPASS_5_HZ, MPU6050_HIGHPASS_2_5_HZ, MPU6050_HIGHPASS_1_25_HZ,
  MPU6050_HIGHPASS_0_63_HZ, MPU6050_HIGHPASS_UNUSED, MPU6050_HIGHPASS_HOLD
} mpu6050_highpass_t;
typedef enum {
  MPU6050_CYCLE_1_25_HZ, MPU6050_CYCLE_5_HZ, MPU6050_CYCLE_20_HZ, MPU6050_CYCLE_40_HZ
} mpu6050_cycle_rate_t;
typedef enum {
  MPU6050_INTR_8MHz, MPU6050_PLL_GYROX, MPU6050_PLL_GYROY, MPU6050_PLL_GYROZ, MPU6050_PLL_EXT_32K,
  MPU6050_PLL_EXT_19MHZ, MPU6050_STOP = 7
} mpu6050_clock_select_t;

class Adafruit_MPU6050 {
  /** One of the three things it measures, as a sensor of its own. */
  class Part : public Adafruit_Sensor {
  public:
    Part(Adafruit_MPU6050 *mpu, int32_t type) : mpu(mpu), type(type) {}
    bool getEvent(sensors_event_t *e) override {
      mpu->readAll();
      mpu->fill(blank(e, type));
      return true;
    }
    void getSensor(sensor_t *s) override {
      if (type == SENSOR_TYPE_ACCELEROMETER) describe(s, "MPU6050_A", type, -156.9064F, 156.9064F, 0.061F);
      else if (type == SENSOR_TYPE_GYROSCOPE) describe(s, "MPU6050_G", type, -34.906585F, 34.906585F, 0.00013316F);
      else describe(s, "MPU6050_T", type, -40, 105, 0.00294F);
    }
    static sensors_event_t &empty(sensors_event_t *e, int32_t type) { return blank(e, type); }

  private:
    Adafruit_MPU6050 *mpu;
    int32_t type;
  };

public:
  bool begin(uint8_t address = MPU6050_I2CADDR_DEFAULT, TwoWire *bus = &Wire, int32_t = 0) {
    addr = address;
    wire = bus;
    wire->begin();
    if (get(0x75) != MPU6050_DEVICE_ID) return false;
    reset();
    setSampleRateDivisor(0);
    setFilterBandwidth(MPU6050_BAND_260_HZ);
    setGyroRange(MPU6050_RANGE_500_DEG);
    setAccelerometerRange(MPU6050_RANGE_2_G);
    set(0x6B, 0x01);
    delay(100);
    return true;
  }
  void reset() {
    set(0x6B, 0x80);
    while (get(0x6B) & 0x80) delay(1);
    delay(100);
    set(0x68, 0x07);
    delay(100);
  }
  bool getEvent(sensors_event_t *accel, sensors_event_t *gyro, sensors_event_t *temp) {
    readAll();
    fill(Part::empty(accel, SENSOR_TYPE_ACCELEROMETER));
    fill(Part::empty(gyro, SENSOR_TYPE_GYROSCOPE));
    fill(Part::empty(temp, SENSOR_TYPE_AMBIENT_TEMPERATURE));
    return true;
  }

  mpu6050_accel_range_t getAccelerometerRange() { return (mpu6050_accel_range_t)bits(0x1C, 3, 2); }
  void setAccelerometerRange(mpu6050_accel_range_t r) { bits(0x1C, 3, 2, r); }
  mpu6050_gyro_range_t getGyroRange() { return (mpu6050_gyro_range_t)bits(0x1B, 3, 2); }
  void setGyroRange(mpu6050_gyro_range_t r) { bits(0x1B, 3, 2, r); }
  mpu6050_bandwidth_t getFilterBandwidth() { return (mpu6050_bandwidth_t)bits(0x1A, 0, 3); }
  void setFilterBandwidth(mpu6050_bandwidth_t b) { bits(0x1A, 0, 3, b); }
  mpu6050_highpass_t getHighPassFilter() { return (mpu6050_highpass_t)bits(0x1C, 0, 3); }
  void setHighPassFilter(mpu6050_highpass_t f) { bits(0x1C, 0, 3, f); }
  uint8_t getSampleRateDivisor() { return get(0x19); }
  void setSampleRateDivisor(uint8_t d) { set(0x19, d); }
  mpu6050_clock_select_t getClock() { return (mpu6050_clock_select_t)bits(0x6B, 0, 3); }
  void setClock(mpu6050_clock_select_t c) { bits(0x6B, 0, 3, c); }
  mpu6050_cycle_rate_t getCycleRate() { return (mpu6050_cycle_rate_t)bits(0x6C, 6, 2); }
  void setCycleRate(mpu6050_cycle_rate_t r) { bits(0x6C, 6, 2, r); }

  void setInterruptPinPolarity(bool activeLow) { bits(0x37, 7, 1, activeLow); }
  void setInterruptPinLatch(bool held) { bits(0x37, 5, 1, held); }
  void setI2CBypass(bool on) { bits(0x37, 1, 1, on); bits(0x6A, 5, 1, !on); }
  void setMotionInterrupt(bool on) { bits(0x38, 6, 1, on); }
  bool getMotionInterruptStatus() { return get(0x3A) >> 6 & 1; }
  void setMotionDetectionThreshold(uint8_t t) { set(0x1F, t); }
  uint8_t getMotionDetectionThreshold() { return get(0x1F); }
  void setMotionDetectionDuration(uint8_t ms) { set(0x20, ms); }
  uint8_t getMotionDetectionDuration() { return get(0x20); }

  bool enableSleep(bool on) { bits(0x6B, 6, 1, on); return true; }
  bool enableCycle(bool on) { bits(0x6B, 5, 1, on); return true; }
  bool setTemperatureStandby(bool on) { bits(0x6B, 3, 1, on); return true; }
  bool setAccelerometerStandby(bool x, bool y, bool z) { bits(0x6C, 3, 3, x << 2 | y << 1 | z); return true; }
  bool setGyroStandby(bool x, bool y, bool z) { bits(0x6C, 0, 3, x << 2 | y << 1 | z); return true; }

  Adafruit_Sensor *getAccelerometerSensor() { return &accelPart; }
  Adafruit_Sensor *getGyroSensor() { return &gyroPart; }
  Adafruit_Sensor *getTemperatureSensor() { return &tempPart; }

private:
  void set(uint8_t reg, uint8_t value) {
    wire->beginTransmission(addr);
    wire->write(reg);
    wire->write(value);
    wire->endTransmission();
  }
  bool ask(uint8_t reg, uint8_t n) {
    wire->beginTransmission(addr);
    wire->write(reg);
    wire->endTransmission(false);
    return wire->requestFrom(addr, n) == n;
  }
  uint8_t get(uint8_t reg) { return ask(reg, 1) ? wire->read() : 0; }
  uint8_t bits(uint8_t reg, uint8_t from, uint8_t n) { return get(reg) >> from & ((1 << n) - 1); }
  void bits(uint8_t reg, uint8_t from, uint8_t n, uint8_t value) {
    const uint8_t mask = ((1 << n) - 1) << from;
    set(reg, (get(reg) & ~mask) | (value << from & mask));
  }
  void readAll() {
    // What the numbers mean depends on the ranges it's set to.
    accelScale = 16384 >> getAccelerometerRange();
    gyroScale = 131.0F / (1 << getGyroRange());
    if (ask(0x3B, 14))
      for (uint8_t i = 0; i < 7; i++) {
        const uint8_t high = wire->read();
        raw[i] = high << 8 | wire->read();
      }
  }
  void fill(sensors_event_t &e) {
    if (e.type == SENSOR_TYPE_AMBIENT_TEMPERATURE) e.temperature = raw[3] / 340.0F + 36.53F;
    else if (e.type == SENSOR_TYPE_ACCELEROMETER)
      for (uint8_t i = 0; i < 3; i++) e.acceleration.v[i] = raw[i] / accelScale * SENSORS_GRAVITY_STANDARD;
    else
      for (uint8_t i = 0; i < 3; i++) e.gyro.v[i] = raw[4 + i] / gyroScale * SENSORS_DPS_TO_RADS;
  }

  TwoWire *wire = &Wire;
  uint8_t addr = MPU6050_I2CADDR_DEFAULT;
  float accelScale = 16384, gyroScale = 131;
  /** As it sends them: acceleration, temperature, rotation. */
  int16_t raw[7] = {};
  Part accelPart{this, SENSOR_TYPE_ACCELEROMETER}, gyroPart{this, SENSOR_TYPE_GYROSCOPE},
      tempPart{this, SENSOR_TYPE_AMBIENT_TEMPERATURE};
};
