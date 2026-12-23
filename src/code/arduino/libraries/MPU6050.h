// An MPU-6050 accelerometer and gyroscope on I2C, in the numbers it sends. Written for Bredbord, with the functions
// sketches use of the library of the same name that goes with I2Cdev. Its motion processor isn't here.
#pragma once
#include "I2Cdev.h"

#define MPU6050_ADDRESS_AD0_LOW 0x68
#define MPU6050_ADDRESS_AD0_HIGH 0x69
#define MPU6050_DEFAULT_ADDRESS MPU6050_ADDRESS_AD0_LOW
#define MPU6050_GYRO_FS_250 0x00
#define MPU6050_GYRO_FS_500 0x01
#define MPU6050_GYRO_FS_1000 0x02
#define MPU6050_GYRO_FS_2000 0x03
#define MPU6050_ACCEL_FS_2 0x00
#define MPU6050_ACCEL_FS_4 0x01
#define MPU6050_ACCEL_FS_8 0x02
#define MPU6050_ACCEL_FS_16 0x03
#define MPU6050_CLOCK_INTERNAL 0x00
#define MPU6050_CLOCK_PLL_XGYRO 0x01
#define MPU6050_DLPF_BW_256 0x00
#define MPU6050_DLPF_BW_188 0x01
#define MPU6050_DLPF_BW_98 0x02
#define MPU6050_DLPF_BW_42 0x03
#define MPU6050_DLPF_BW_20 0x04
#define MPU6050_DLPF_BW_10 0x05
#define MPU6050_DLPF_BW_5 0x06

class MPU6050 {
public:
  MPU6050(uint8_t address = MPU6050_DEFAULT_ADDRESS) : addr(address) {}

  void initialize() {
    setClockSource(MPU6050_CLOCK_PLL_XGYRO);
    setFullScaleGyroRange(MPU6050_GYRO_FS_250);
    setFullScaleAccelRange(MPU6050_ACCEL_FS_2);
    setSleepEnabled(false);
  }
  bool testConnection() { return getDeviceID() == 0x34; }
  uint8_t getDeviceID() { return bits(0x75, 6, 6); }
  void reset() { I2Cdev::writeBit(addr, 0x6B, 7, 1); }

  void getMotion6(int16_t *ax, int16_t *ay, int16_t *az, int16_t *gx, int16_t *gy, int16_t *gz) {
    uint8_t b[14] = {};
    I2Cdev::readBytes(addr, 0x3B, 14, b);
    int16_t *out[] = {ax, ay, az, nullptr, gx, gy, gz};
    for (uint8_t i = 0; i < 7; i++) if (out[i]) *out[i] = b[2 * i] << 8 | b[2 * i + 1];
  }
  void getAcceleration(int16_t *x, int16_t *y, int16_t *z) { three(0x3B, x, y, z); }
  void getRotation(int16_t *x, int16_t *y, int16_t *z) { three(0x43, x, y, z); }
  int16_t getAccelerationX() { return word(0x3B); }
  int16_t getAccelerationY() { return word(0x3D); }
  int16_t getAccelerationZ() { return word(0x3F); }
  int16_t getTemperature() { return word(0x41); }
  int16_t getRotationX() { return word(0x43); }
  int16_t getRotationY() { return word(0x45); }
  int16_t getRotationZ() { return word(0x47); }

  uint8_t getRate() { return bits(0x19, 7, 8); }
  void setRate(uint8_t rate) { I2Cdev::writeByte(addr, 0x19, rate); }
  uint8_t getDLPFMode() { return bits(0x1A, 2, 3); }
  void setDLPFMode(uint8_t mode) { I2Cdev::writeBits(addr, 0x1A, 2, 3, mode); }
  uint8_t getFullScaleGyroRange() { return bits(0x1B, 4, 2); }
  void setFullScaleGyroRange(uint8_t range) { I2Cdev::writeBits(addr, 0x1B, 4, 2, range); }
  uint8_t getFullScaleAccelRange() { return bits(0x1C, 4, 2); }
  void setFullScaleAccelRange(uint8_t range) { I2Cdev::writeBits(addr, 0x1C, 4, 2, range); }
  void setClockSource(uint8_t source) { I2Cdev::writeBits(addr, 0x6B, 2, 3, source); }
  bool getSleepEnabled() { return bits(0x6B, 6, 1); }
  void setSleepEnabled(bool on) { I2Cdev::writeBit(addr, 0x6B, 6, on); }

  uint8_t getIntStatus() { return bits(0x3A, 7, 8); }
  uint8_t getIntEnabled() { return bits(0x38, 7, 8); }
  void setIntEnabled(uint8_t which) { I2Cdev::writeByte(addr, 0x38, which); }
  void setIntDataReadyEnabled(bool on) { I2Cdev::writeBit(addr, 0x38, 0, on); }
  bool getIntDataReadyStatus() { return bits(0x3A, 0, 1); }
  void setInterruptMode(bool low) { I2Cdev::writeBit(addr, 0x37, 7, low); }
  void setInterruptLatch(bool held) { I2Cdev::writeBit(addr, 0x37, 5, held); }

  int16_t getXAccelOffset() { return word(0x06); }
  int16_t getYAccelOffset() { return word(0x08); }
  int16_t getZAccelOffset() { return word(0x0A); }
  int16_t getXGyroOffset() { return word(0x13); }
  int16_t getYGyroOffset() { return word(0x15); }
  int16_t getZGyroOffset() { return word(0x17); }
  void setXAccelOffset(int16_t v) { I2Cdev::writeWord(addr, 0x06, v); }
  void setYAccelOffset(int16_t v) { I2Cdev::writeWord(addr, 0x08, v); }
  void setZAccelOffset(int16_t v) { I2Cdev::writeWord(addr, 0x0A, v); }
  void setXGyroOffset(int16_t v) { I2Cdev::writeWord(addr, 0x13, v); }
  void setYGyroOffset(int16_t v) { I2Cdev::writeWord(addr, 0x15, v); }
  void setZGyroOffset(int16_t v) { I2Cdev::writeWord(addr, 0x17, v); }

private:
  uint8_t bits(uint8_t reg, uint8_t from, uint8_t n) {
    uint8_t v = 0;
    I2Cdev::readBits(addr, reg, from, n, &v);
    return v;
  }
  int16_t word(uint8_t reg) {
    uint8_t b[2] = {};
    I2Cdev::readBytes(addr, reg, 2, b);
    return b[0] << 8 | b[1];
  }
  void three(uint8_t reg, int16_t *x, int16_t *y, int16_t *z) {
    uint8_t b[6] = {};
    I2Cdev::readBytes(addr, reg, 6, b);
    *x = b[0] << 8 | b[1];
    *y = b[2] << 8 | b[3];
    *z = b[4] << 8 | b[5];
  }
  uint8_t addr;
};
