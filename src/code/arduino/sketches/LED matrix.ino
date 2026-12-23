// An 8 x 8 matrix on a MAX7219: DIN to D11, CS to D10, CLK to D13, VCC to 5V and GND to GND.
#include <LedControl.h>

LedControl matrix(11, 13, 10, 1);  // DIN, CLK, CS, and how many

const byte SMILE[8] = {
  B00111100,
  B01000010,
  B10100101,
  B10000001,
  B10100101,
  B10011001,
  B01000010,
  B00111100,
};
const byte HEART[8] = {
  B00000000,
  B01100110,
  B11111111,
  B11111111,
  B11111111,
  B01111110,
  B00111100,
  B00011000,
};

void draw(const byte picture[]) {
  for (int row = 0; row < 8; row++) matrix.setRow(0, row, picture[row]);
}

void setup() {
  matrix.shutdown(0, false);  // it starts asleep
  matrix.setIntensity(0, 8);  // 0 to 15
}

void loop() {
  draw(SMILE);
  delay(1000);

  // Two beats of a heart.
  draw(HEART);
  for (int beat = 0; beat < 2; beat++) {
    for (int i = 2; i < 16; i++) {
      matrix.setIntensity(0, i);
      delay(15);
    }
    for (int i = 15; i > 1; i--) {
      matrix.setIntensity(0, i);
      delay(25);
    }
  }
  matrix.setIntensity(0, 8);
}
