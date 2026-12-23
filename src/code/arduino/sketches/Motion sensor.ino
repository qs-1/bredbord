// An HC-SR501: VCC to 5V, OUT to D2 and GND to GND. For its first minute it can go off by itself.
const int PIR = 2;
bool wasMoving = false;

void setup() {
  Serial.begin(115200);
  pinMode(PIR, INPUT);
  pinMode(LED_BUILTIN, OUTPUT);
  Serial.println("Watching");
}

void loop() {
  // OUT goes high when somebody moves, and stays high for a few seconds after.
  bool moving = digitalRead(PIR) == HIGH;
  digitalWrite(LED_BUILTIN, moving ? HIGH : LOW);
  if (moving != wasMoving) {
    wasMoving = moving;
    Serial.println(moving ? "Somebody moved" : "All quiet");
  }
}
