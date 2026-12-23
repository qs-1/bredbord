// A joystick: GND to GND, +5V to 5V, VRx to A0, VRy to A1 and SW to D2.
const int SWITCH = 2;

void setup() {
  Serial.begin(115200);
  // The switch joins the pin to ground, so something has to hold it up the rest of the time.
  pinMode(SWITCH, INPUT_PULLUP);
}

void loop() {
  // 0 at the left and at the top, and about 512 in the middle.
  Serial.print("x ");
  Serial.print(analogRead(A0));
  Serial.print("  y ");
  Serial.print(analogRead(A1));
  Serial.println(digitalRead(SWITCH) == LOW ? "  pressed" : "");
  delay(100);
}
