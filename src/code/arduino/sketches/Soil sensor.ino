// A capacitive soil sensor: VCC to 5V, GND to GND and AOUT to A0. The wetter the soil, the lower it reads.
// The built-in LED comes on when the plant needs water.
const int IN_AIR = 520;  // yours will differ a little: read it dry, then in a glass of water
const int IN_WATER = 260;

void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  int moisture = map(analogRead(A0), IN_AIR, IN_WATER, 0, 100);
  digitalWrite(LED_BUILTIN, moisture < 30 ? HIGH : LOW);
  Serial.print(moisture);
  Serial.println(" %");
  delay(500);
}
