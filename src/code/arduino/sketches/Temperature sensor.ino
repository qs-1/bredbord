// A TMP36: +VS to 5V, VOUT to A0 and GND to GND. It gives half a volt at 0 C, and 10 mV more for each degree.
void setup() {
  Serial.begin(115200);
}

void loop() {
  float volts = analogRead(A0) * 5.0 / 1024;
  Serial.print((volts - 0.5) * 100, 1);
  Serial.println(" C");
  delay(500);
}
