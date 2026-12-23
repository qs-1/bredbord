// Strips, sticks and rings of WS2812 LEDs. Written for Bredbord, with the functions sketches use of Adafruit's
// library of the same name. Colours are kept in RAM, three bytes to an LED, till show() sends them.
#pragma once
#include <Arduino.h>
#include "BredbordPixels.h"

// Which byte goes first, second and third: two bits each for white, red, green and blue.
typedef uint16_t neoPixelType;
#define NEO_RGB ((0 << 6) | (0 << 4) | (1 << 2) | (2))
#define NEO_RBG ((0 << 6) | (0 << 4) | (2 << 2) | (1))
#define NEO_GRB ((1 << 6) | (1 << 4) | (0 << 2) | (2))
#define NEO_GBR ((2 << 6) | (2 << 4) | (0 << 2) | (1))
#define NEO_BRG ((1 << 6) | (1 << 4) | (2 << 2) | (0))
#define NEO_BGR ((2 << 6) | (2 << 4) | (1 << 2) | (0))
#define NEO_RGBW ((3 << 6) | (0 << 4) | (1 << 2) | (2))
#define NEO_GRBW ((3 << 6) | (1 << 4) | (0 << 2) | (2))
#define NEO_KHZ800 0x0000
#define NEO_KHZ400 0x0100

class Adafruit_NeoPixel {
public:
  Adafruit_NeoPixel(uint16_t n, int16_t pin = 6, neoPixelType type = NEO_GRB + NEO_KHZ800) {
    updateType(type);
    updateLength(n);
    setPin(pin);
  }
  Adafruit_NeoPixel() {}
  ~Adafruit_NeoPixel() {
    free(pixels);
    if (pin >= 0) pinMode(pin, INPUT);
  }

  bool begin() {
    if (pin >= 0) {
      pinMode(pin, OUTPUT);
      digitalWrite(pin, LOW);
    }
    begun = true;
    return true;
  }
  void show() {
    if (!pixels || pin < 0) return;
    // They show what they have once the line has been quiet a while: a new picture has to wait for that.
    while (!canShow()) {}
    bredbordPixels(pin, pixels, numBytes);
    endTime = micros();
  }
  bool canShow() {
    uint32_t now = micros();
    if (endTime > now) endTime = now;
    return now - endTime >= 300;
  }
  void setPin(int16_t p) {
    if (begun && pin >= 0) pinMode(pin, INPUT);
    pin = p;
    if (begun && p >= 0) {
      pinMode(p, OUTPUT);
      digitalWrite(p, LOW);
    }
  }
  int16_t getPin() const { return pin; }

  void setPixelColor(uint16_t n, uint8_t r, uint8_t g, uint8_t b, uint8_t w = 0) {
    if (n >= numLEDs) return;
    uint8_t *p = at(n);
    p[wOffset] = dimmed(w);
    p[rOffset] = dimmed(r);
    p[gOffset] = dimmed(g);
    p[bOffset] = dimmed(b);
  }
  void setPixelColor(uint16_t n, uint32_t c) {
    setPixelColor(n, (uint8_t)(c >> 16), (uint8_t)(c >> 8), (uint8_t)c, (uint8_t)(c >> 24));
  }
  uint32_t getPixelColor(uint16_t n) const {
    if (n >= numLEDs) return 0;
    const uint8_t *p = at(n);
    uint32_t c = (uint32_t)full(p[rOffset]) << 16 | (uint32_t)full(p[gOffset]) << 8 | full(p[bOffset]);
    return each() == 4 ? c | (uint32_t)full(p[wOffset]) << 24 : c;
  }
  void fill(uint32_t c = 0, uint16_t first = 0, uint16_t count = 0) {
    if (first >= numLEDs) return;
    uint16_t end = !count || count > numLEDs - first ? numLEDs : first + count;
    for (uint16_t i = first; i < end; i++) setPixelColor(i, c);
  }
  void clear() { if (pixels) memset(pixels, 0, numBytes); }

  // Brightness is worked into the colours as they're kept, so changing it goes over what's there.
  void setBrightness(uint8_t b) {
    uint8_t now = b + 1;
    if (now == brightness) return;
    uint8_t was = brightness - 1;
    uint16_t scale = !was ? 0 : b == 255 ? 65535 / was : (((uint16_t)now << 8) - 1) / was;
    for (uint16_t i = 0; pixels && i < numBytes; i++) pixels[i] = (pixels[i] * scale) >> 8;
    brightness = now;
  }
  uint8_t getBrightness() const { return brightness - 1; }

  uint16_t numPixels() const { return numLEDs; }
  uint8_t *getPixels() const { return pixels; }
  void updateLength(uint16_t n) {
    free(pixels);
    numBytes = n * each();
    pixels = (uint8_t *)calloc(numBytes, 1);
    numLEDs = pixels ? n : 0;
    if (!pixels) numBytes = 0;
  }
  void updateType(neoPixelType t) {
    uint8_t was = each();
    wOffset = (t >> 6) & 3;
    rOffset = (t >> 4) & 3;
    gOffset = (t >> 2) & 3;
    bOffset = t & 3;
    if (pixels && was != each()) updateLength(numLEDs);
  }

  static uint32_t Color(uint8_t r, uint8_t g, uint8_t b) {
    return (uint32_t)r << 16 | (uint32_t)g << 8 | b;
  }
  static uint32_t Color(uint8_t r, uint8_t g, uint8_t b, uint8_t w) {
    return (uint32_t)w << 24 | Color(r, g, b);
  }
  // The hue goes once round in 65536: red, yellow at a sixth of the way, green, cyan, blue, magenta.
  static uint32_t ColorHSV(uint16_t hue, uint8_t sat = 255, uint8_t val = 255) {
    uint16_t h = (hue * 1530UL + 32768) / 65536;
    uint8_t part = h % 255, sixth = h / 255 % 6;
    uint8_t up = part, down = 255 - part, r, g, b;
    switch (sixth) {
      case 0: r = 255; g = up; b = 0; break;
      case 1: r = down; g = 255; b = 0; break;
      case 2: r = 0; g = 255; b = up; break;
      case 3: r = 0; g = down; b = 255; break;
      case 4: r = up; g = 0; b = 255; break;
      default: r = 255; g = 0; b = down;
    }
    uint16_t v = val + 1, s = sat + 1;
    uint8_t white = 255 - sat;
    return Color((((r * s) >> 8) + white) * v >> 8, (((g * s) >> 8) + white) * v >> 8,
                 (((b * s) >> 8) + white) * v >> 8);
  }
  static uint8_t gamma8(uint8_t x) { return pgm_read_byte(&bredbordGamma[x]); }
  static uint32_t gamma32(uint32_t c) {
    uint8_t *p = (uint8_t *)&c;
    for (uint8_t i = 0; i < 4; i++) p[i] = gamma8(p[i]);
    return c;
  }
  static uint8_t sine8(uint8_t x) { return 128 + 127.5 * sin(x * (2 * PI / 256)); }
  void rainbow(uint16_t firstHue = 0, int8_t reps = 1, uint8_t sat = 255, uint8_t val = 255, bool gammify = true) {
    for (uint16_t i = 0; i < numLEDs; i++) {
      uint32_t c = ColorHSV(firstHue + (int32_t)i * reps * 65536 / numLEDs, sat, val);
      setPixelColor(i, gammify ? gamma32(c) : c);
    }
  }

protected:
  uint8_t each() const { return wOffset == rOffset ? 3 : 4; }
  uint8_t *at(uint16_t n) const { return pixels + n * each(); }
  // Kept one more than it was set to, so that 255 is 0: as it is.
  uint8_t dimmed(uint8_t v) const { return brightness ? (v * brightness) >> 8 : v; }
  uint8_t full(uint8_t v) const { return brightness ? ((uint16_t)v << 8) / brightness : v; }

  bool begun = false;
  uint16_t numLEDs = 0, numBytes = 0;
  int16_t pin = -1;
  uint8_t brightness = 0;
  uint8_t *pixels = nullptr;
  uint8_t rOffset = 1, gOffset = 0, bOffset = 2, wOffset = 1;
  uint32_t endTime = 0;
};
