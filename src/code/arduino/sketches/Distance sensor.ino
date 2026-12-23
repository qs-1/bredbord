// An HC-SR04: VCC to 5V, TRIG to D9, ECHO to D10 and GND to GND.
const int TRIG = 9;
const int ECHO = 10;

void setup() {
  Serial.begin(115200);
  pinMode(TRIG, OUTPUT);
  pinMode(ECHO, INPUT);
}

void loop() {
  // A pulse of 10 microseconds asks it to measure.
  digitalWrite(TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG, LOW);

  // ECHO is high while the sound is on its way there and back: 58 microseconds for each centimetre.
  unsigned long us = pulseIn(ECHO, HIGH, 30000);
  if (us == 0) {
    Serial.println("Nothing in range");
  } else {
    Serial.print(us / 58.0, 1);
    Serial.println(" cm");
  }
  delay(250);
}
