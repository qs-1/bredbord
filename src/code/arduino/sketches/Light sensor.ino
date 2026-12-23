// A light sensor and a 10 kOhm resistor in a row from 5V to GND, with A0 between the two: 5V, sensor, A0, resistor, GND.
// The brighter it is, the higher A0 goes. The built-in LED comes on in the dark, as a street lamp does.
const int DARK = 300;
const int LIGHT = 400;
bool lit = false;

void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  int level = analogRead(A0);
  // Two levels, so that it doesn't flicker at dusk.
  if (level < DARK) lit = true;
  if (level > LIGHT) lit = false;
  digitalWrite(LED_BUILTIN, lit);
  Serial.println(level);
  delay(100);
}
