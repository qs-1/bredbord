// An MPU-6050: SDA to A4, SCL to A5, VCC to 5V and GND to GND. Tilt it on its card.
#include <Wire.h>
#include <Adafruit_MPU6050.h>
#include <Adafruit_Sensor.h>

Adafruit_MPU6050 mpu;

void setup() {
  Serial.begin(115200);
  while (!mpu.begin()) {
    Serial.println("No answer: check the wiring");
    delay(1000);
  }
  mpu.setFilterBandwidth(MPU6050_BAND_21_HZ);
}

void loop() {
  sensors_event_t a, g, temp;
  mpu.getEvent(&a, &g, &temp);

  // Gravity pulls along each axis by how far it's tilted.
  float x = atan2(a.acceleration.y, a.acceleration.z) * RAD_TO_DEG;
  float y = atan2(-a.acceleration.x, hypot(a.acceleration.y, a.acceleration.z)) * RAD_TO_DEG;
  Serial.print("Tilt about X ");
  Serial.print(x, 0);
  Serial.print(", about Y ");
  Serial.println(y, 0);
  delay(250);
}
