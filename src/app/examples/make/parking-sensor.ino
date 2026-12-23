// A parking sensor: the nearer something is, the faster it beeps. Pick the distance sensor and move its slider.
#include <NewPing.h>
#include <TM1637Display.h>

const int BUZZER = 8;
const int LIGHTS[] = {4, 5, 6};  // green, yellow, red

NewPing sonar(12, 11, 200);  // TRIG, ECHO, and no further than 200 cm
TM1637Display display(2, 3);  // CLK, DIO

unsigned long beeped = 0;

void setup() {
  pinMode(BUZZER, OUTPUT);
  for (int pin : LIGHTS) pinMode(pin, OUTPUT);
  display.setBrightness(5);
}

void loop() {
  int cm = sonar.ping_cm();  // 0 when nothing's in reach
  if (cm) display.showNumberDec(cm);
  else display.clear();

  bool far = cm >= 60, near = cm > 0 && cm < 25;
  digitalWrite(LIGHTS[0], far);
  digitalWrite(LIGHTS[1], cm && !far && !near);
  digitalWrite(LIGHTS[2], near);

  // A short beep, then as long a rest as there is room.
  if (cm && cm < 100 && millis() - beeped > cm * 10UL) {
    beeped = millis();
    digitalWrite(BUZZER, HIGH);
    delay(40);
    digitalWrite(BUZZER, LOW);
  }
  delay(30);
}
