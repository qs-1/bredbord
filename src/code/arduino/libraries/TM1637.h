// TM1637, written for Bredbord: the other well-known way to use the four digits, a figure at a time.
#pragma once

#include "TM1637Display.h"

#define POINT_ON 1
#define POINT_OFF 0
#define BRIGHT_DARKEST 0
#define BRIGHT_TYPICAL 2
#define BRIGHTEST 7
// A figure that shows nothing.
#define BLANK 0x7F

class TM1637 {
public:
  TM1637(uint8_t clk, uint8_t data) : wires(clk, data, 50) {}

  void init() { clearDisplay(); }
  void clearDisplay() {
    for (uint8_t i = 0; i < 4; i++) figures[i] = BLANK;
    show();
  }
  void set(uint8_t brightness = BRIGHT_TYPICAL, uint8_t = 0x40, uint8_t = 0xC0) { wires.setBrightness(brightness); }
  // Whether the colon is lit, from the next time something is shown.
  void point(boolean on) { colon = on; }

  // All four, or one of them: 0 to 15.
  void display(int8_t DispData[]) {
    for (uint8_t i = 0; i < 4; i++) figures[i] = DispData[i];
    show();
  }
  void display(uint8_t BitAddr, int8_t DispData) {
    figures[BitAddr & 3] = DispData;
    show();
  }
  void displayNum(int num) {
    bool minus = num < 0;
    uint16_t left = minus ? -(uint16_t)num : num;
    for (int8_t i = 3; i >= 0; i--, left /= 10) {
      figures[i] = left || i == 3 ? left % 10 : minus ? MINUS : BLANK;
      if (figures[i] == MINUS) minus = false;
    }
    show();
  }

private:
  static const int8_t MINUS = 0x7E;
  void show() {
    uint8_t bars[4];
    for (uint8_t i = 0; i < 4; i++)
      bars[i] = (figures[i] == BLANK ? 0 : figures[i] == MINUS ? SEG_G : TM1637Display::encodeDigit(figures[i])) |
                (colon ? SEG_DP : 0);
    wires.setSegments(bars);
  }
  TM1637Display wires;
  int8_t figures[4] = {BLANK, BLANK, BLANK, BLANK};
  bool colon = false;
};
