// TM1637, written for Bredbord: the other well-known way to use the four digits, a figure or a letter at a time.
#pragma once

#include "TM1637Display.h"

#define POINT_ON 1
#define POINT_OFF 0
#define BRIGHT_DARKEST 0
#define BRIGHT_TYPICAL 2
#define BRIGHTEST 7

class TM1637 {
public:
  TM1637(uint8_t clk, uint8_t data) : wires(clk, data, 50) {}

  void init() { clearDisplay(); }
  void clearDisplay() {
    for (uint8_t i = 0; i < 4; i++) display(i, NOTHING);
  }
  void set(uint8_t brightness = BRIGHT_TYPICAL, uint8_t = 0x40, uint8_t = 0xC0) { wires.setBrightness(brightness); }
  // Whether the colon is lit, from the next time its digit, the second, is shown.
  void point(boolean on) { colon = on; }

  // All four, or one of them: 0 to 15, or a character.
  void display(int8_t DispData[]) {
    uint8_t bars[4];
    for (uint8_t i = 0; i < 4; i++) bars[i] = coding(DispData[i]);
    wires.setSegments(bars);
  }
  void display(uint8_t BitAddr, int8_t DispData) {
    const uint8_t bars = coding(DispData);
    wires.setSegments(&bars, 1, BitAddr);
  }

  // With `decimal` places, where two of them light the colon for a point. As the real one has it, a minus stays at the
  // far left, and nothing at all shows for 0.
  void displayNum(float num, int decimal = 0, bool show_minus = true) {
    int left = round(fabs(num) * pow(10, decimal));
    const bool minus = show_minus && num < 0;
    point(decimal == 2);
    for (int8_t i = 3; i >= minus; i--, left /= 10) display(i, left ? left % 10 : NOTHING);
    if (minus) display(0, '-');
  }
  // Up to four characters stay; more go by from right to left, a step every `loop_delay` milliseconds.
  void displayStr(const char *str, uint16_t loop_delay = 500) {
    const int size = strlen(str);
    const bool stays = size <= 4;
    for (int from = stays ? 0 : -4; from <= (stays ? 0 : size); from++) {
      for (int8_t i = 0; i < 4; i++) {
        const int at = from + i;
        display(i, at >= 0 && at < size ? str[at] : NOTHING);
      }
      if (!stays) delay(loop_delay);
    }
  }

  // The bars that show a figure or a character, with the colon's.
  int8_t coding(int8_t data) const { return bars(data) | (colon ? SEG_DP : 0); }

private:
  static const int8_t NOTHING = 0x7F;

  static uint8_t bars(int8_t data) {
    if (data >= 0 && data < 16) return TM1637Display::encodeDigit(data);
    if (data >= '0' && data <= '9') return TM1637Display::encodeDigit(data - '0');
    switch (data) {
      case '-': return SEG_G;
      case '_': return SEG_D;
      case '^': return SEG_A;
      case '*': return SEG_A | SEG_B | SEG_F | SEG_G;
      // Letters that look one way large and another small.
      case 'a': return 0x5F;
      case 'c': return 0x58;
      case 'h': return 0x74;
      case 'i': return 0x04;
      case 'j': return 0x16;
      case 'q': return 0x67;
      case 'w': return 0x2A;
    }
    static const uint8_t letters[] = {0x77, 0x7C, 0x39, 0x5E, 0x79, 0x71, 0x35, 0x76, 0x06, 0x1E, 0x75, 0x38, 0x37,
                                      0x54, 0x5C, 0x73, 0x7B, 0x50, 0x6D, 0x78, 0x1C, 0x3E, 0x7E, 0x76, 0x6E, 0x1B};
    return isalpha(data) ? letters[(data & 0x1F) - 1] : 0;
  }

  TM1637Display wires;
  bool colon = false;
};
