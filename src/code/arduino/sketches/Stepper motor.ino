// A 28BYJ-48 stepper on its ULN2003 board: IN1 to D8, IN2 to D9, IN3 to D10, IN4 to D11, + to 5V, − to GND.
#include <Stepper.h>

const int STEPS = 2048;  // in one turn of its shaft

// IN2 and IN3 change places here: that's the order its coils come in.
Stepper motor(STEPS, 8, 10, 9, 11);

void setup() {
  motor.setSpeed(12);  // turns a minute; past 15 it misses steps
}

void loop() {
  motor.step(STEPS / 4);
  delay(500);
  motor.step(-STEPS / 4);
  delay(500);
}
