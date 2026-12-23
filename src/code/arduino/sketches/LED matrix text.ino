// Text going by on 8 x 8 matrices with a MAX7219 each: DIN to D11, CS to D10, CLK to D13, VCC to 5V and GND to GND.
// For more than one, put DOUT of each on DIN of the one to its left, and all their CS and CLK together.
#include <MD_Parola.h>

const int HOW_MANY = 1;
MD_Parola matrix(MD_MAX72XX::FC16_HW, 10, HOW_MANY);

void setup() {
  matrix.begin();
  matrix.setIntensity(4);  // 0 to 15
  // The text, where it stops, ms a step, ms it rests, and how it comes in and goes out.
  matrix.displayText("Hello!", PA_CENTER, 90, 0, PA_SCROLL_LEFT, PA_SCROLL_LEFT);
}

void loop() {
  // True when the text has been in and out: start it again.
  if (matrix.displayAnimate()) matrix.displayReset();
}
