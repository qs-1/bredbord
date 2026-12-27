// An 8 x 8 panel of WS2812B LEDs: DIN to D6, VCC to 5V and GND to GND.
#include <FastLED.h>

const int SIDE = 8;
CRGB leds[SIDE * SIDE];

void setup() {
  FastLED.addLeds<NEOPIXEL, 6>(leds, SIDE * SIDE);
  FastLED.setBrightness(30);  // out of 255; all 64 at full white take over 3 A
}

void loop() {
  static uint8_t step = 0;

  // Rings of colour going out from the middle.
  for (int y = 0; y < SIDE; y++) {
    for (int x = 0; x < SIDE; x++) {
      int across = 2 * x - 7;
      int down = 2 * y - 7;
      uint8_t hue = 20 * sqrt16(across * across + down * down) - step;
      leds[y * SIDE + x] = CHSV(hue, 255, 255);  // each row runs from left to right
    }
  }
  FastLED.show();

  step += 3;
  delay(20);
}
