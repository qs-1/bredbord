// An MPU-6050 with its angles worked out: the gyroscope's turning added up, and kept from drifting by the
// accelerometer. Written for Bredbord, with the functions sketches use of the library of the same name. Angles are
// in degrees, acceleration in g.
#pragma once
#include <Arduino.h>
#include <Wire.h>

#define MPU6050_ADDR 0x68
#define CALIB_OFFSET_NB_MES 500
#define DEFAULT_GYRO_COEFF 0.98

class MPU6050 {
public:
  MPU6050(TwoWire &w) : wire(&w) {}

  /** 0 if it answered. */
  byte begin(int gyro = 1, int acc = 0) {
    const byte status = writeData(0x6B, 0x01);
    writeData(0x19, 0x00);
    writeData(0x1A, 0x00);
    setGyroConfig(gyro);
    setAccConfig(acc);
    update();
    angleX = getAccAngleX();
    angleY = getAccAngleY();
    preInterval = millis();
    return status;
  }
  byte writeData(byte reg, byte data) {
    wire->beginTransmission(address);
    wire->write(reg);
    wire->write(data);
    return wire->endTransmission();
  }
  byte readData(byte reg) {
    wire->beginTransmission(address);
    wire->write(reg);
    wire->endTransmission(true);
    wire->requestFrom(address, (uint8_t)1);
    return wire->read();
  }

  byte setGyroConfig(int n) {
    if (n < 0 || n > 3) return 1;
    gyroScale = n == 0 ? 131.0 : n == 1 ? 65.5 : n == 2 ? 32.8 : 16.4;
    return writeData(0x1B, n << 3);
  }
  byte setAccConfig(int n) {
    if (n < 0 || n > 3) return 1;
    accScale = 16384 >> n;
    return writeData(0x1C, n << 3);
  }
  void setGyroOffsets(float x, float y, float z) { gyroOff[0] = x; gyroOff[1] = y; gyroOff[2] = z; }
  void setAccOffsets(float x, float y, float z) { accOff[0] = x; accOff[1] = y; accOff[2] = z; }
  void setFilterGyroCoef(float c) { coef = c < 0 || c > 1 ? DEFAULT_GYRO_COEFF : c; }
  void setFilterAccCoef(float c) { setFilterGyroCoef(1.0 - c); }
  void setAddress(uint8_t a) { address = a; }
  uint8_t getAddress() { return address; }

  /** What it reads lying still, taken off everything after. */
  void calcOffsets(bool gyro = true, bool acc = true) {
    if (gyro) setGyroOffsets(0, 0, 0);
    if (acc) setAccOffsets(0, 0, 0);
    float sum[6] = {};
    for (int i = 0; i < CALIB_OFFSET_NB_MES; i++) {
      fetchData();
      for (byte k = 0; k < 3; k++) { sum[k] += acceleration[k]; sum[3 + k] += rate[k]; }
      sum[2] -= 1.0;
      delay(1);
    }
    for (byte k = 0; k < 3; k++) {
      if (acc) accOff[k] = sum[k] / CALIB_OFFSET_NB_MES;
      if (gyro) gyroOff[k] = sum[3 + k] / CALIB_OFFSET_NB_MES;
    }
  }
  void calcGyroOffsets() { calcOffsets(true, false); }
  void calcAccOffsets() { calcOffsets(false, true); }

  void fetchData() {
    wire->beginTransmission(address);
    wire->write(0x3B);
    wire->endTransmission(false);
    wire->requestFrom(address, (uint8_t)14);
    int16_t raw[7];
    for (byte i = 0; i < 7; i++) { raw[i] = wire->read() << 8; raw[i] |= wire->read(); }
    temp = (raw[3] + 12412.0) / 340.0;
    for (byte k = 0; k < 3; k++) {
      acceleration[k] = raw[k] / accScale - accOff[k];
      rate[k] = raw[4 + k] / gyroScale - gyroOff[k];
    }
    if (upsideDownMounting) acceleration[2] = -acceleration[2];
  }
  void update() {
    fetchData();
    const float sign = acceleration[2] < 0 ? -1 : 1;
    accAngleX = atan2(acceleration[1], sign * sqrt(sq(acceleration[2]) + sq(acceleration[0]))) * RAD_TO_DEG;
    accAngleY = -atan2(acceleration[0], sqrt(sq(acceleration[2]) + sq(acceleration[1]))) * RAD_TO_DEG;
    const unsigned long now = millis();
    const float dt = (now - preInterval) * 1e-3;
    preInterval = now;
    angleX = wrap(coef * (accAngleX + wrap(angleX + rate[0] * dt - accAngleX, 180)) + (1 - coef) * accAngleX, 180);
    angleY = wrap(coef * (accAngleY + wrap(angleY + sign * rate[1] * dt - accAngleY, 90)) + (1 - coef) * accAngleY, 90);
    angleZ += rate[2] * dt;
  }

  float getTemp() { return temp; }
  float getAccX() { return acceleration[0]; }
  float getAccY() { return acceleration[1]; }
  float getAccZ() { return acceleration[2]; }
  float getGyroX() { return rate[0]; }
  float getGyroY() { return rate[1]; }
  float getGyroZ() { return rate[2]; }
  float getAccXoffset() { return accOff[0]; }
  float getAccYoffset() { return accOff[1]; }
  float getAccZoffset() { return accOff[2]; }
  float getGyroXoffset() { return gyroOff[0]; }
  float getGyroYoffset() { return gyroOff[1]; }
  float getGyroZoffset() { return gyroOff[2]; }
  float getAccAngleX() { return accAngleX; }
  float getAccAngleY() { return accAngleY; }
  float getAngleX() { return angleX; }
  float getAngleY() { return angleY; }
  float getAngleZ() { return angleZ; }

  bool upsideDownMounting = false;

private:
  static float wrap(float angle, float limit) {
    while (angle > limit) angle -= 2 * limit;
    while (angle < -limit) angle += 2 * limit;
    return angle;
  }
  TwoWire *wire;
  uint8_t address = MPU6050_ADDR;
  float gyroScale = 65.5, accScale = 16384, coef = DEFAULT_GYRO_COEFF, temp = 0;
  float acceleration[3] = {}, rate[3] = {}, accOff[3] = {}, gyroOff[3] = {};
  float accAngleX = 0, accAngleY = 0, angleX = 0, angleY = 0, angleZ = 0;
  unsigned long preInterval = 0;
};
