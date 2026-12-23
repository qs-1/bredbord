// An SSD1306 OLED screen on I2C. Written for Bredbord, with the functions sketches use of Adafruit's library of
// the same name. The picture is kept in RAM (a kilobyte of a Nano's two) till display() sends it.
#pragma once
#include <Wire.h>
#include "Adafruit_GFX.h"

#define SSD1306_BLACK 0
#define SSD1306_WHITE 1
#define SSD1306_INVERSE 2
#ifndef NO_ADAFRUIT_SSD1306_COLOR_COMPATIBILITY
#define BLACK SSD1306_BLACK
#define WHITE SSD1306_WHITE
#define INVERSE SSD1306_INVERSE
#endif
#define SSD1306_EXTERNALVCC 0x01
#define SSD1306_SWITCHCAPVCC 0x02
#define SSD1306_DISPLAYALLON_RESUME 0xA4
#define SSD1306_DISPLAYALLON 0xA5
#define SSD1306_NORMALDISPLAY 0xA6
#define SSD1306_INVERTDISPLAY 0xA7
#define SSD1306_DISPLAYOFF 0xAE
#define SSD1306_DISPLAYON 0xAF

class Adafruit_SSD1306 : public Adafruit_GFX {
public:
  Adafruit_SSD1306(uint8_t w, uint8_t h, TwoWire *wire = &Wire, int8_t rst = -1, uint32_t during = 400000UL,
                   uint32_t after = 100000UL)
      : Adafruit_GFX(w, h), wire(wire), during(during), after(after), rst(rst) {}
  ~Adafruit_SSD1306() { free(buffer); }

  bool begin(uint8_t vcc = SSD1306_SWITCHCAPVCC, uint8_t address = 0, bool reset = true, bool startWire = true) {
    if (!buffer && !(buffer = (uint8_t *)malloc(WIDTH * ((HEIGHT + 7) / 8)))) return false;
    clearDisplay();
    addr = address ? address : HEIGHT == 32 ? 0x3C : 0x3D;
    if (startWire) wire->begin();
    if (reset && rst >= 0) {
      pinMode(rst, OUTPUT);
      digitalWrite(rst, HIGH); delay(1);
      digitalWrite(rst, LOW); delay(10);
      digitalWrite(rst, HIGH);
    }
    const uint8_t init[] = {
      SSD1306_DISPLAYOFF, 0xD5, 0x80, 0xA8, (uint8_t)(HEIGHT - 1), 0xD3, 0x00, 0x40,
      0x8D, (uint8_t)(vcc == SSD1306_EXTERNALVCC ? 0x10 : 0x14), 0x20, 0x00, 0xA1, 0xC8,
      0xDA, (uint8_t)(HEIGHT == 64 ? 0x12 : 0x02), 0x81, 0xCF, 0xD9, 0xF1, 0xDB, 0x40,
      SSD1306_DISPLAYALLON_RESUME, SSD1306_NORMALDISPLAY, 0x2E, SSD1306_DISPLAYON};
    commands(init, sizeof init);
    return true;
  }
  void display() {
    const uint8_t all[] = {0x22, 0, 0xFF, 0x21, 0, (uint8_t)(WIDTH - 1)};
    commands(all, sizeof all);
    wire->setClock(during);
    uint8_t *at = buffer;
    for (uint16_t left = WIDTH * ((HEIGHT + 7) / 8); left;) {
      wire->beginTransmission(addr);
      wire->write((uint8_t)0x40);
      for (uint8_t n = 31; n && left; n--, left--) wire->write(*at++);
      wire->endTransmission();
    }
    wire->setClock(after);
  }
  void clearDisplay() { if (buffer) memset(buffer, 0, WIDTH * ((HEIGHT + 7) / 8)); }
  void invertDisplay(bool i) override { ssd1306_command(i ? SSD1306_INVERTDISPLAY : SSD1306_NORMALDISPLAY); }
  void dim(bool d) { const uint8_t c[] = {0x81, (uint8_t)(d ? 0 : 0xCF)}; commands(c, 2); }
  void ssd1306_command(uint8_t c) { commands(&c, 1); }
  void drawPixel(int16_t x, int16_t y, uint16_t color) override {
    if (x < 0 || y < 0 || x >= _width || y >= _height || !buffer) return;
    turn(x, y);
    uint8_t &b = buffer[x + (y / 8) * WIDTH], bit = 1 << (y & 7);
    if (color == SSD1306_WHITE) b |= bit; else if (color == SSD1306_BLACK) b &= ~bit; else b ^= bit;
  }
  bool getPixel(int16_t x, int16_t y) {
    if (x < 0 || y < 0 || x >= _width || y >= _height || !buffer) return false;
    turn(x, y);
    return buffer[x + (y / 8) * WIDTH] >> (y & 7) & 1;
  }
  uint8_t *getBuffer() { return buffer; }
  void startscrollright(uint8_t from, uint8_t to) { scroll(0x26, from, to); }
  void startscrollleft(uint8_t from, uint8_t to) { scroll(0x27, from, to); }
  void stopscroll() { ssd1306_command(0x2E); }

private:
  void turn(int16_t &x, int16_t &y) {
    if (rotation & 1) { swap(x, y); x = WIDTH - 1 - x; }
    if (rotation & 2) { x = WIDTH - 1 - x; y = HEIGHT - 1 - y; }
  }
  void commands(const uint8_t *c, uint8_t n) {
    wire->setClock(during);
    wire->beginTransmission(addr);
    wire->write((uint8_t)0x00);
    while (n--) wire->write(*c++);
    wire->endTransmission();
    wire->setClock(after);
  }
  void scroll(uint8_t way, uint8_t from, uint8_t to) {
    const uint8_t c[] = {way, 0, from, 0, to, 0, 0xFF, 0x2F};
    commands(c, sizeof c);
  }
  TwoWire *wire;
  uint8_t *buffer = nullptr;
  uint32_t during, after;
  int8_t rst;
  uint8_t addr = 0;
};
