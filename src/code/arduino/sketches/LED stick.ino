// A stick of 8 WS2812B LEDs: DIN to D6, VCC to 5V and GND to GND.
#include <Adafruit_NeoPixel.h>

const int COUNT = 8;
Adafruit_NeoPixel strip(COUNT, 6, NEO_GRB + NEO_KHZ800);

void setup() {
  strip.begin();
  strip.setBrightness(60);  // out of 255; all 8 at full white take 0.4 A
}

void loop() {
  // One LED after another, each in the next colour round the rainbow.
  static uint16_t hue = 0;
  for (int i = 0; i < COUNT; i++) {
    strip.setPixelColor(i, strip.gamma32(strip.ColorHSV(hue)));
    strip.show();
    delay(60);
    hue += 65536 / COUNT;
  }

  // Then the whole rainbow, going round.
  for (long first = 0; first < 5 * 65536; first += 512) {
    strip.rainbow(first);
    strip.show();
    delay(5);
  }
}
