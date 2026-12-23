// An L293D turns a motor both ways: EN1,2 to D9, 1A to D8, 2A to D7, the motor between 1Y and 2Y.
// VCC1 to 5V, VCC2 to the motor's own supply (5V will do for a small one), and GND to GND.
const int ENABLE = 9;
const int IN1 = 8;
const int IN2 = 7;

void setup() {
  pinMode(ENABLE, OUTPUT);
  pinMode(IN1, OUTPUT);
  pinMode(IN2, OUTPUT);
}

// From -255, full speed backwards, to 255.
void drive(int speed) {
  digitalWrite(IN1, speed > 0);
  digitalWrite(IN2, speed < 0);
  analogWrite(ENABLE, abs(speed));
}

void loop() {
  drive(255);
  delay(2000);
  drive(0);
  delay(1000);
  drive(-150);
  delay(2000);
  drive(0);
  delay(1000);
}
