// TM1637Display, written for Bredbord: four digits and a colon on a TM1637, on any two pins.
#pragma once

#include <Arduino.h>

// The bars of a digit, for setSegments: A at the top, then clockwise to F, and G across the middle.
#define SEG_A 0b00000001
#define SEG_B 0b00000010
#define SEG_C 0b00000100
#define SEG_D 0b00001000
#define SEG_E 0b00010000
#define SEG_F 0b00100000
#define SEG_G 0b01000000
#define SEG_DP 0b10000000
#define DEFAULT_BIT_DELAY 100

class TM1637Display {
public:
  // `bitDelay` is how long each step on the wires takes, in millionths of a second.
  TM1637Display(uint8_t pinClk, uint8_t pinDIO, unsigned int bitDelay = DEFAULT_BIT_DELAY)
      : clk(pinClk), dio(pinDIO), wait(bitDelay) {
    // Let go of, the resistors on the board hold them high.
    pinMode(clk, INPUT);
    pinMode(dio, INPUT);
    digitalWrite(clk, LOW);
    digitalWrite(dio, LOW);
  }

  // 0 to 7, shown from the next time something is.
  void setBrightness(uint8_t brightness, bool on = true) { control = (brightness & 7) | (on ? 8 : 0); }

  void setSegments(const uint8_t segments[], uint8_t length = 4, uint8_t pos = 0) {
    start();
    send(0x40);
    stop();
    start();
    send(0xC0 | (pos & 3));
    for (uint8_t i = 0; i < length; i++) send(segments[i]);
    stop();
    start();
    send(0x80 | control);
    stop();
  }

  void clear() {
    const uint8_t none[4] = {0, 0, 0, 0};
    setSegments(none);
  }

  void showNumberDec(int num, bool leading_zero = false, uint8_t length = 4, uint8_t pos = 0) {
    showNumberDecEx(num, 0, leading_zero, length, pos);
  }
  // `dots` has a bit for each digit's point, the first digit's highest: 0b01000000 is the colon.
  void showNumberDecEx(int num, uint8_t dots = 0, bool leading_zero = false, uint8_t length = 4, uint8_t pos = 0) {
    showNumber(num < 0 ? -10 : 10, num < 0 ? -(uint16_t)num : num, dots, leading_zero, length, pos);
  }
  void showNumberHexEx(uint16_t num, uint8_t dots = 0, bool leading_zero = false, uint8_t length = 4,
                       uint8_t pos = 0) {
    showNumber(16, num, dots, leading_zero, length, pos);
  }

  static uint8_t encodeDigit(uint8_t digit) {
    static const uint8_t bars[] = {0x3F, 0x06, 0x5B, 0x4F, 0x66, 0x6D, 0x7D, 0x07,
                                   0x7F, 0x6F, 0x77, 0x7C, 0x39, 0x5E, 0x79, 0x71};
    return bars[digit & 15];
  }

protected:
  void showNumber(int8_t base, uint16_t num, uint8_t dots, bool leading_zero, uint8_t length, uint8_t pos) {
    uint8_t digits[4] = {0, 0, 0, 0};
    if (length > 4) length = 4;
    bool minus = base < 0;
    uint8_t by = minus ? -base : base;
    for (int8_t i = length - 1; i >= 0; i--) {
      if (num || i == length - 1 || leading_zero) digits[i] = encodeDigit(num % by);
      if (minus && (leading_zero ? i == 0 : !num)) {
        digits[i] = SEG_G;
        minus = false;
      }
      num /= by;
    }
    for (uint8_t i = 0; i < 4; i++, dots <<= 1) digits[i] |= dots & 0x80;
    setSegments(digits, length, pos);
  }

  void start() {
    pinMode(dio, OUTPUT);
    delayMicroseconds(wait);
  }
  void stop() {
    pinMode(dio, OUTPUT);
    delayMicroseconds(wait);
    pinMode(clk, INPUT);
    delayMicroseconds(wait);
    pinMode(dio, INPUT);
    delayMicroseconds(wait);
  }
  // A byte, its lowest bit first. True if the display said it got it.
  bool send(uint8_t value) {
    for (uint8_t i = 0; i < 8; i++, value >>= 1) {
      pinMode(clk, OUTPUT);
      delayMicroseconds(wait);
      pinMode(dio, value & 1 ? INPUT : OUTPUT);
      delayMicroseconds(wait);
      pinMode(clk, INPUT);
      delayMicroseconds(wait);
    }
    pinMode(clk, OUTPUT);
    pinMode(dio, INPUT);
    delayMicroseconds(wait);
    pinMode(clk, INPUT);
    delayMicroseconds(wait);
    bool got = digitalRead(dio) == LOW;
    if (got) pinMode(dio, OUTPUT);
    delayMicroseconds(wait);
    pinMode(clk, OUTPUT);
    delayMicroseconds(wait);
    return got;
  }

private:
  uint8_t clk, dio;
  unsigned int wait;
  uint8_t control = 0;
};
