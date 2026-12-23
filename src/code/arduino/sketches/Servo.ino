// A micro servo: brown to GND, red to 5V, orange (SIG) to D9.
#include <Servo.h>

Servo arm;

void setup() {
  arm.attach(9);
}

void loop() {
  for (int angle = 0; angle <= 180; angle++) {
    arm.write(angle);
    delay(10);
  }
  delay(300);
  arm.write(0);  // back in one go, as fast as it can
  delay(700);
}
