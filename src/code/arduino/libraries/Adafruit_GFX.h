// Drawing on a screen of dots: lines, shapes, pictures and text. Written for Bredbord, with the functions
// sketches use of Adafruit's library of the same name.
#pragma once
#include <Arduino.h>
#include "BredbordFont.h"

class Adafruit_GFX : public Print {
public:
  Adafruit_GFX(int16_t w, int16_t h) : WIDTH(w), HEIGHT(h), _width(w), _height(h) {}

  virtual void drawPixel(int16_t x, int16_t y, uint16_t color) = 0;
  virtual void startWrite() {}
  virtual void endWrite() {}
  virtual void drawFastVLine(int16_t x, int16_t y, int16_t h, uint16_t color) {
    for (; h > 0; h--) drawPixel(x, y++, color);
  }
  virtual void drawFastHLine(int16_t x, int16_t y, int16_t w, uint16_t color) {
    for (; w > 0; w--) drawPixel(x++, y, color);
  }
  virtual void fillRect(int16_t x, int16_t y, int16_t w, int16_t h, uint16_t color) {
    for (; w > 0; w--) drawFastVLine(x++, y, h, color);
  }
  virtual void fillScreen(uint16_t color) { fillRect(0, 0, _width, _height, color); }
  virtual void setRotation(uint8_t r) {
    rotation = r & 3;
    _width = rotation & 1 ? HEIGHT : WIDTH;
    _height = rotation & 1 ? WIDTH : HEIGHT;
  }
  virtual void invertDisplay(bool) {}

  void drawLine(int16_t x0, int16_t y0, int16_t x1, int16_t y1, uint16_t color) {
    bool steep = abs(y1 - y0) > abs(x1 - x0);
    if (steep) { swap(x0, y0); swap(x1, y1); }
    if (x0 > x1) { swap(x0, x1); swap(y0, y1); }
    int16_t dx = x1 - x0, dy = abs(y1 - y0), err = dx / 2, step = y0 < y1 ? 1 : -1;
    for (; x0 <= x1; x0++) {
      if (steep) drawPixel(y0, x0, color); else drawPixel(x0, y0, color);
      err -= dy;
      if (err < 0) { y0 += step; err += dx; }
    }
  }
  void drawRect(int16_t x, int16_t y, int16_t w, int16_t h, uint16_t color) {
    drawFastHLine(x, y, w, color);
    drawFastHLine(x, y + h - 1, w, color);
    drawFastVLine(x, y, h, color);
    drawFastVLine(x + w - 1, y, h, color);
  }
  void drawCircle(int16_t x0, int16_t y0, int16_t r, uint16_t color) {
    drawPixel(x0, y0 + r, color); drawPixel(x0, y0 - r, color);
    drawPixel(x0 + r, y0, color); drawPixel(x0 - r, y0, color);
    corners(x0, y0, r, 15, 0, 0, color);
  }
  void fillCircle(int16_t x0, int16_t y0, int16_t r, uint16_t color) {
    drawFastVLine(x0, y0 - r, 2 * r + 1, color);
    sides(x0, y0, r, 3, 0, color);
  }
  void drawRoundRect(int16_t x, int16_t y, int16_t w, int16_t h, int16_t r, uint16_t color) {
    r = min(r, min(w, h) / 2);
    drawFastHLine(x + r, y, w - 2 * r, color);
    drawFastHLine(x + r, y + h - 1, w - 2 * r, color);
    drawFastVLine(x, y + r, h - 2 * r, color);
    drawFastVLine(x + w - 1, y + r, h - 2 * r, color);
    corners(x + r, y + r, r, 15, w - 2 * r - 1, h - 2 * r - 1, color);
  }
  void fillRoundRect(int16_t x, int16_t y, int16_t w, int16_t h, int16_t r, uint16_t color) {
    r = min(r, min(w, h) / 2);
    fillRect(x + r, y, w - 2 * r, h, color);
    sides(x + w - r - 1, y + r, r, 1, h - 2 * r - 1, color);
    sides(x + r, y + r, r, 2, h - 2 * r - 1, color);
  }
  void drawTriangle(int16_t x0, int16_t y0, int16_t x1, int16_t y1, int16_t x2, int16_t y2, uint16_t color) {
    drawLine(x0, y0, x1, y1, color);
    drawLine(x1, y1, x2, y2, color);
    drawLine(x2, y2, x0, y0, color);
  }
  void fillTriangle(int16_t x0, int16_t y0, int16_t x1, int16_t y1, int16_t x2, int16_t y2, uint16_t color) {
    if (y0 > y1) { swap(y0, y1); swap(x0, x1); }
    if (y1 > y2) { swap(y2, y1); swap(x2, x1); }
    if (y0 > y1) { swap(y0, y1); swap(x0, x1); }
    for (int16_t y = y0; y <= y2; y++) {
      int16_t a = y2 == y0 ? x0 : x0 + (int32_t)(x2 - x0) * (y - y0) / (y2 - y0);
      int16_t b = y < y1 || y1 == y2 ? (y1 == y0 ? x1 : x0 + (int32_t)(x1 - x0) * (y - y0) / (y1 - y0))
                                     : x1 + (int32_t)(x2 - x1) * (y - y1) / (y2 - y1);
      if (a > b) swap(a, b);
      drawFastHLine(a, y, b - a + 1, color);
    }
  }
  void drawBitmap(int16_t x, int16_t y, const uint8_t bitmap[], int16_t w, int16_t h, uint16_t color) {
    for (int16_t j = 0; j < h; j++)
      for (int16_t i = 0; i < w; i++)
        if (pgm_read_byte(&bitmap[j * ((w + 7) / 8) + i / 8]) & (128 >> (i & 7))) drawPixel(x + i, y + j, color);
  }
  void drawBitmap(int16_t x, int16_t y, const uint8_t bitmap[], int16_t w, int16_t h, uint16_t color, uint16_t bg) {
    for (int16_t j = 0; j < h; j++)
      for (int16_t i = 0; i < w; i++)
        drawPixel(x + i, y + j,
          pgm_read_byte(&bitmap[j * ((w + 7) / 8) + i / 8]) & (128 >> (i & 7)) ? color : bg);
  }

  void drawChar(int16_t x, int16_t y, unsigned char c, uint16_t color, uint16_t bg, uint8_t size) {
    drawChar(x, y, c, color, bg, size, size);
  }
  void drawChar(int16_t x, int16_t y, unsigned char c, uint16_t color, uint16_t bg, uint8_t sx, uint8_t sy) {
    if (x >= _width || y >= _height || x + 6 * sx <= 0 || y + 8 * sy <= 0) return;
    for (int8_t i = 0; i < 6; i++) {
      uint8_t line = i < 5 && c >= 0x20 && c < 0x80 ? pgm_read_byte(&bredbordFont[(c - 0x20) * 5 + i]) : 0;
      // A degree sign, which has a place of its own in the real one's letters.
      if (i < 4 && (c == 247 || c == 248)) line = i == 0 || i == 3 ? 0x06 : 0x09;
      for (int8_t j = 0; j < 8; j++, line >>= 1) {
        uint16_t dot = line & 1 ? color : bg;
        if (!(line & 1) && bg == color) continue;
        if (sx == 1 && sy == 1) drawPixel(x + i, y + j, dot);
        else fillRect(x + i * sx, y + j * sy, sx, sy, dot);
      }
    }
  }
  size_t write(uint8_t c) override {
    if (c == '\n') { cursor_x = 0; cursor_y += textsize_y * 8; }
    else if (c != '\r') {
      if (wrap && cursor_x + textsize_x * 6 > _width) { cursor_x = 0; cursor_y += textsize_y * 8; }
      drawChar(cursor_x, cursor_y, c, textcolor, textbgcolor, textsize_x, textsize_y);
      cursor_x += textsize_x * 6;
    }
    return 1;
  }
  using Print::write;
  void getTextBounds(const char *text, int16_t x, int16_t y, int16_t *x1, int16_t *y1, uint16_t *w, uint16_t *h) {
    int16_t wide = 0, line = 0, lines = 1;
    for (; *text; text++) {
      if (*text == '\n') { lines++; line = 0; }
      else if (*text != '\r') {
        if (wrap && x + (line + 1) * textsize_x * 6 > _width) { lines++; line = 0; x = 0; }
        wide = max(wide, ++line);
      }
    }
    *x1 = x; *y1 = y; *w = wide * textsize_x * 6; *h = lines * textsize_y * 8;
  }
  void getTextBounds(const String &s, int16_t x, int16_t y, int16_t *x1, int16_t *y1, uint16_t *w, uint16_t *h) {
    getTextBounds(s.c_str(), x, y, x1, y1, w, h);
  }

  void setCursor(int16_t x, int16_t y) { cursor_x = x; cursor_y = y; }
  void setTextColor(uint16_t c) { textcolor = textbgcolor = c; }
  void setTextColor(uint16_t c, uint16_t bg) { textcolor = c; textbgcolor = bg; }
  void setTextSize(uint8_t s) { setTextSize(s, s); }
  void setTextSize(uint8_t x, uint8_t y) { textsize_x = max(x, 1); textsize_y = max(y, 1); }
  void setTextWrap(bool w) { wrap = w; }
  void cp437(bool = true) {}
  int16_t width() const { return _width; }
  int16_t height() const { return _height; }
  uint8_t getRotation() const { return rotation; }
  int16_t getCursorX() const { return cursor_x; }
  int16_t getCursorY() const { return cursor_y; }

protected:
  static void swap(int16_t &a, int16_t &b) { int16_t t = a; a = b; b = t; }
  int16_t WIDTH, HEIGHT, _width, _height, cursor_x = 0, cursor_y = 0;
  uint16_t textcolor = 0xFFFF, textbgcolor = 0xFFFF;
  uint8_t textsize_x = 1, textsize_y = 1, rotation = 0;
  bool wrap = true;

private:
  /** The quarters of a circle picked by `which`, pulled apart by w and h. */
  void corners(int16_t x0, int16_t y0, int16_t r, uint8_t which, int16_t w, int16_t h, uint16_t color) {
    int16_t f = 1 - r, dx = 1, dy = -2 * r, x = 0, y = r;
    while (x < y) {
      if (f >= 0) { y--; dy += 2; f += dy; }
      x++; dx += 2; f += dx;
      if (which & 4) { drawPixel(x0 + w + x, y0 + h + y, color); drawPixel(x0 + w + y, y0 + h + x, color); }
      if (which & 2) { drawPixel(x0 + w + x, y0 - y, color); drawPixel(x0 + w + y, y0 - x, color); }
      if (which & 8) { drawPixel(x0 - y, y0 + h + x, color); drawPixel(x0 - x, y0 + h + y, color); }
      if (which & 1) { drawPixel(x0 - y, y0 - x, color); drawPixel(x0 - x, y0 - y, color); }
    }
  }
  /** The right (1) and left (2) halves of a filled circle, `h` taller. */
  void sides(int16_t x0, int16_t y0, int16_t r, uint8_t which, int16_t h, uint16_t color) {
    int16_t f = 1 - r, dx = 1, dy = -2 * r, x = 0, y = r, px = 0, py = r;
    h++;
    while (x < y) {
      if (f >= 0) { y--; dy += 2; f += dy; }
      x++; dx += 2; f += dx;
      if (x < y + 1) {
        if (which & 1) drawFastVLine(x0 + x, y0 - y, 2 * y + h, color);
        if (which & 2) drawFastVLine(x0 - x, y0 - y, 2 * y + h, color);
      }
      if (y != py) {
        if (which & 1) drawFastVLine(x0 + py, y0 - px, 2 * px + h, color);
        if (which & 2) drawFastVLine(x0 - py, y0 - px, 2 * px + h, color);
        py = y;
      }
      px = x;
    }
  }
};

/** A picture in memory to draw on, a bit to each dot. */
class GFXcanvas1 : public Adafruit_GFX {
public:
  GFXcanvas1(uint16_t w, uint16_t h) : Adafruit_GFX(w, h), buffer((uint8_t *)calloc((w + 7) / 8 * h, 1)) {}
  ~GFXcanvas1() { free(buffer); }
  void drawPixel(int16_t x, int16_t y, uint16_t color) override {
    if (!buffer || x < 0 || y < 0 || x >= _width || y >= _height) return;
    uint8_t &b = buffer[y * ((WIDTH + 7) / 8) + x / 8];
    if (color) b |= 128 >> (x & 7); else b &= ~(128 >> (x & 7));
  }
  uint8_t *getBuffer() const { return buffer; }

private:
  uint8_t *buffer;
};
