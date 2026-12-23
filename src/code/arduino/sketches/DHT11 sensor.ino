// A DHT11 on its small board: + to 5V, OUT to D2 and - to GND. One without a board also needs 10 kOhm from its data
// pin to 5V.
#include <DHT.h>

DHT dht(2, DHT11);

void setup() {
  Serial.begin(115200);
  dht.begin();
}

void loop() {
  // The library asks it no more than once every two seconds.
  delay(2000);
  float humidity = dht.readHumidity();
  float temperature = dht.readTemperature();
  if (isnan(humidity) || isnan(temperature)) {
    Serial.println("No answer: check the wiring");
    return;
  }
  Serial.print(temperature, 0);
  Serial.print(" C, ");
  Serial.print(humidity, 0);
  Serial.print(" % humidity, feels like ");
  Serial.print(dht.computeHeatIndex(temperature, humidity, false), 0);
  Serial.println(" C");
}
