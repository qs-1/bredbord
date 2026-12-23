// An active buzzer: + to D8, − to GND. It beeps by itself while the pin is high.
const int BUZZER = 8;

void setup() {
  pinMode(BUZZER, OUTPUT);
}

void beep(int length) {
  digitalWrite(BUZZER, HIGH);
  delay(length);
  digitalWrite(BUZZER, LOW);
  delay(100);
}

void loop() {
  beep(60);
  beep(60);
  beep(300);
  delay(1500);
}
