// A small motor takes more than a pin can give, so a 2N2222 switches it: motor + to 5V, motor − to the
// collector, emitter to GND, base to D9 through 220 Ω. Put a 1N4148 across the motor, its stripe at +.
const int MOTOR = 9;

void setup() {
  pinMode(MOTOR, OUTPUT);
}

void loop() {
  for (int speed = 40; speed <= 255; speed += 5) {
    analogWrite(MOTOR, speed);
    delay(60);
  }
  analogWrite(MOTOR, 0);  // it coasts to a stop
  delay(2000);
}
