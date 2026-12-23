// A DS18B20: GND to GND, DQ to D2 and VDD to 5V, with a 4.7 kOhm resistor from DQ to VDD. More of them can go on the
// same three wires, and share the resistor.
#include <OneWire.h>
#include <DallasTemperature.h>

OneWire wire(2);
DallasTemperature sensors(&wire);

void setup() {
  Serial.begin(115200);
  sensors.begin();
  Serial.print("Found ");
  Serial.println(sensors.getDeviceCount());
}

void loop() {
  // They all measure at once, which takes three quarters of a second.
  sensors.requestTemperatures();
  for (int i = 0; i < sensors.getDeviceCount(); i++) {
    float c = sensors.getTempCByIndex(i);
    if (c == DEVICE_DISCONNECTED_C) {
      Serial.println("No answer: check the wiring");
      continue;
    }
    Serial.print(c, 2);
    Serial.println(" C");
  }
  delay(250);
}
