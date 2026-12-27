// A water level sensor: S to A0, + to D7 and - to GND.
// It is on only while it is read, as its bare traces corrode with current in them.
const int POWER = 7;

void setup() {
  Serial.begin(115200);
  pinMode(POWER, OUTPUT);
}

void loop() {
  digitalWrite(POWER, HIGH);
  delay(10);
  int level = analogRead(A0);
  digitalWrite(POWER, LOW);

  // 0 when dry, and more the deeper it is.
  Serial.println(level);
  delay(500);
}
