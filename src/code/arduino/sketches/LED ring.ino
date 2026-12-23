// A ring of 16 WS2812B LEDs: DIN to D6, VCC to 5V and GND to GND.
#include <FastLED.h>

const int COUNT = 16;
CRGB leds[COUNT];

void setup() {
  FastLED.addLeds<NEOPIXEL, 6>(leds, COUNT);
  FastLED.setBrightness(80);  // out of 255; all 16 at full white take 0.8 A
}

void loop() {
  static int at = 0;
  static uint8_t hue = 0;

  // One light runs round, and those behind it fade out.
  fadeToBlackBy(leds, COUNT, 60);
  leds[at] = CHSV(hue, 230, 255);
  FastLED.show();

  at = (at + 1) % COUNT;
  hue += 3;
  delay(45);
}
