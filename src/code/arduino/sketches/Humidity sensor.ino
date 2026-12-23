// A DHT22 on its small board: + to 5V, OUT to D2 and - to GND. One without a board also needs 10 kOhm from its data
// pin to 5V.
#include <DHT.h>

DHT dht(2, DHT22);

void setup() {
  Serial.begin(115200);
  dht.begin();
}

void loop() {
  // It measures once every two seconds.
  delay(2000);
  float humidity = dht.readHumidity();
  float temperature = dht.readTemperature();
  if (isnan(humidity) || isnan(temperature)) {
    Serial.println("No answer: check the wiring");
    return;
  }
  Serial.print(temperature, 1);
  Serial.print(" C, ");
  Serial.print(humidity, 1);
  Serial.println(" % humidity");
}
