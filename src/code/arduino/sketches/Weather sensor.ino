// A BME280: SDA to A4, SCL to A5, VIN to 5V and GND to GND.
#include <Wire.h>
#include <Adafruit_BME280.h>

Adafruit_BME280 bme;

void setup() {
  Serial.begin(115200);
  while (!bme.begin(0x76)) {
    Serial.println("No answer: check the wiring");
    delay(1000);
  }
}

void loop() {
  Serial.print(bme.readTemperature(), 1);
  Serial.print(" C, ");
  Serial.print(bme.readHumidity(), 0);
  Serial.print(" % humidity, ");
  Serial.print(bme.readPressure() / 100, 0);
  Serial.print(" hPa, ");
  Serial.print(bme.readAltitude(1013.25), 0);
  Serial.println(" m up");
  delay(1000);
}
