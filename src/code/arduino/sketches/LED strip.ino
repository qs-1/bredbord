// A strip of 30 WS2812B LEDs: DIN to D6, VCC to 5V and GND to GND.
#include <Adafruit_NeoPixel.h>

const int COUNT = 30;
Adafruit_NeoPixel strip(COUNT, 6, NEO_GRB + NEO_KHZ800);

void setup() {
  strip.begin();
  strip.setBrightness(50);  // out of 255; all 30 at full white take 1.6 A
}

void loop() {
  static uint16_t hue = 0;

  // A light runs to the end and back, with a tail behind it.
  for (int step = 0; step < 2 * COUNT; step++) {
    for (int i = 0; i < COUNT; i++) {
      int place = step < COUNT ? i : 2 * COUNT - 1 - i;
      int behind = step - place;
      int level = behind >= 0 && behind < 8 ? 255 >> behind : 0;
      strip.setPixelColor(i, strip.ColorHSV(hue, 255, level));
    }
    strip.show();
    hue += 400;
    delay(25);
  }
}
