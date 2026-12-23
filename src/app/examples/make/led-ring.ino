// A light that runs round a ring of 16, with a tail. The left knob picks its colour, the right one how fast it goes.
#include <Adafruit_NeoPixel.h>

const int COUNT = 16;
Adafruit_NeoPixel ring(COUNT, 6, NEO_GRB + NEO_KHZ800);

float at = 0;

void setup() {
  ring.begin();
}

void loop() {
  unsigned int hue = analogRead(A0) * 64;
  at += analogRead(A1) / 1023.0;
  if (at >= COUNT) at -= COUNT;

  for (int i = 0; i < COUNT; i++) {
    // How far behind the light this one is, going round.
    float behind = at - i;
    if (behind < 0) behind += COUNT;
    int glow = max(0, 255 - int(behind * 32));
    // The tail drifts a little away from the colour in front.
    ring.setPixelColor(i, ring.gamma32(ring.ColorHSV(hue + behind * 900, 255, glow)));
  }
  ring.show();
  delay(20);
}
