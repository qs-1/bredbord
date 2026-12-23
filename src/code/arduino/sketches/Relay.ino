// A relay's coil takes 100 mA, so a 2N2222 switches it: COIL A to 5V, COIL B to the collector, emitter to GND,
// base to D8 through 470 Ω. Put a 1N4148 across the coil, its stripe at COIL A. What's switched goes on COM1 and NO1.
const int RELAY = 8;

void setup() {
  pinMode(RELAY, OUTPUT);
}

void loop() {
  digitalWrite(RELAY, HIGH);  // COM1 is joined to NO1
  delay(1000);
  digitalWrite(RELAY, LOW);  // and back to NC1
  delay(1000);
}
