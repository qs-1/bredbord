// An RGB LED, common cathode: R to D9, G to D10 and B to D11, each through a 220 Ohm resistor, and its - leg to GND.
// For a common anode one, + goes to 5V and each colour is 255 minus the number here.
const int R = 9;
const int G = 10;
const int B = 11;

void show(int red, int green, int blue) {
  analogWrite(R, red);
  analogWrite(G, green);
  analogWrite(B, blue);
}

void setup() {
  pinMode(R, OUTPUT);
  pinMode(G, OUTPUT);
  pinMode(B, OUTPUT);
}

void loop() {
  // Red to green, green to blue, and blue back to red.
  for (int i = 0; i <= 255; i++) {
    show(255 - i, i, 0);
    delay(8);
  }
  for (int i = 0; i <= 255; i++) {
    show(0, 255 - i, i);
    delay(8);
  }
  for (int i = 0; i <= 255; i++) {
    show(i, 0, 255 - i);
    delay(8);
  }
}
