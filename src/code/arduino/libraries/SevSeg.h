// SevSeg, written for Bredbord: digits of seven segments wired straight to pins, lit a few at a time in turn.
#pragma once

#include <Arduino.h>

#define MAXNUMDIGITS 8

// What the digit and segment pins do to light one.
#define COMMON_CATHODE 0
#define COMMON_ANODE 1
#define N_TRANSISTORS 2
#define P_TRANSISTORS 3
#define NP_COMMON_CATHODE 1
#define NP_COMMON_ANODE 0

class SevSeg {
public:
  // `digits` from the left; `segments` in the order A to G and then the point. `resOnSegments`: the resistors are on
  // the segment pins, so a digit is lit at a time; or else on the digit pins, and a segment is.
  void begin(uint8_t hardware, uint8_t count, const uint8_t digits[], const uint8_t segments[],
             bool resOnSegments = false, bool updateWithDelays = false, bool leadingZeros = false,
             bool disableDecPoint = false) {
    digitOn = hardware == COMMON_ANODE || hardware == N_TRANSISTORS;
    segmentOn = hardware == COMMON_CATHODE || hardware == N_TRANSISTORS;
    numDigits = min(count, (uint8_t)MAXNUMDIGITS);
    numSegments = disableDecPoint ? 7 : 8;
    byDigit = resOnSegments;
    delays = updateWithDelays;
    zeros = leadingZeros;
    for (uint8_t i = 0; i < numDigits; i++) start(digitPins[i] = digits[i], !digitOn);
    for (uint8_t i = 0; i < numSegments; i++) start(segmentPins[i] = segments[i], !segmentOn);
    blank();
  }

  // Goes on to the next digit or segment when it's time to. Call it as often as you can.
  void refreshDisplay() {
    uint8_t all = byDigit ? numDigits : numSegments;
    if (!all) return;
    if (delays) {
      for (uint8_t i = 0; i < all; i++) {
        light(i, true);
        delayMicroseconds(onTime);
        light(i, false);
        if (offTime) delayMicroseconds(offTime);
      }
      return;
    }
    unsigned long now = micros();
    if (now - since < (resting ? offTime : onTime)) return;
    since = now;
    if (!resting) {
      light(place, false);
      if (offTime) {
        resting = true;
        return;
      }
    }
    resting = false;
    place = place + 1 < all ? place + 1 : 0;
    light(place, true);
  }

  // 0 to 100 keeps each lit longer; below 0, down to -100, leaves them all off for longer.
  void setBrightness(int16_t brightness) {
    brightness = constrain(brightness, -200, 200);
    onTime = brightness > 0 ? map(brightness, 0, 100, 1, 2000) : 0;
    offTime = brightness > 0 ? 0 : map(brightness, 0, -100, 1, 2000);
    if (!offTime) resting = false;
  }

  // `places` is how many digits come after the point: setNumber(3141, 3) shows 3.141.
  void setNumber(int32_t number, int8_t places = -1, bool hex = false) { show(number, places, hex); }
  void setNumberF(float number, int8_t places = -1, bool hex = false) {
    for (int8_t i = 0; i < places; i++) number *= hex ? 16 : 10;
    show((int32_t)(number + (number < 0 ? -0.5f : 0.5f)), places, hex);
  }

  // Letters, digits, spaces, '-', '_' and '*' for a degree sign. A '.' goes with what's before it.
  void setChars(const char text[]) {
    memset(codes, 0, sizeof codes);
    for (uint8_t i = 0; i < numDigits && *text; i++) {
      if (*text != '.') codes[i] = codeOf(*text++);
      if (*text == '.') {
        codes[i] |= POINT;
        text++;
      }
    }
  }

  // A bit for each segment: A is the lowest, the point the highest.
  void setSegments(const uint8_t segments[]) { memcpy(codes, segments, numDigits); }
  void setSegmentsDigit(uint8_t digit, uint8_t segments) {
    if (digit < numDigits) codes[digit] = segments;
  }
  void getSegments(uint8_t segments[]) { memcpy(segments, codes, numDigits); }
  void blank() {
    memset(codes, 0, sizeof codes);
    // Lit ones go out now, not when it's next their turn.
    for (uint8_t i = 0; i < numDigits; i++) digitalWrite(digitPins[i], !digitOn);
    for (uint8_t i = 0; i < numSegments; i++) digitalWrite(segmentPins[i], !segmentOn);
  }
  uint8_t getNumDigits() { return numDigits; }

private:
  static const uint8_t POINT = 0x80;
  static const uint8_t DASH = 0x40;

  static void start(uint8_t pin, bool level) {
    pinMode(pin, OUTPUT);
    digitalWrite(pin, level);
  }

  static uint8_t codeOf(char c) {
    // 0 to 9, then A to Z as near as seven segments get to them.
    static const uint8_t CODES[] = {0x3F, 0x06, 0x5B, 0x4F, 0x66, 0x6D, 0x7D, 0x07, 0x7F, 0x6F, 0x77, 0x7C,
                                    0x39, 0x5E, 0x79, 0x71, 0x3D, 0x76, 0x30, 0x0E, 0x76, 0x38, 0x00, 0x54,
                                    0x3F, 0x73, 0x67, 0x50, 0x6D, 0x78, 0x3E, 0x3E, 0x00, 0x76, 0x6E, 0x5B};
    if (c >= '0' && c <= '9') return CODES[c - '0'];
    if (c >= 'a' && c <= 'z') c -= 'a' - 'A';
    if (c >= 'A' && c <= 'Z') return CODES[c - 'A' + 10];
    return c == ' ' || c == '.' ? 0 : c == '_' ? 0x08 : c == '*' ? 0x63 : DASH;
  }

  void show(int32_t number, int8_t places, bool hex) {
    const uint8_t base = hex ? 16 : 10;
    bool below = number < 0;
    uint32_t left = below ? -(uint32_t)number : number;
    // The minus sign is always the first digit.
    int8_t first = below ? 1 : 0;
    memset(codes, 0, sizeof codes);
    for (int8_t i = numDigits - 1, place = 0; i >= first; i--, place++) {
      if (!left && place && place > places && !zeros) break;
      uint8_t digit = left % base;
      left /= base;
      codes[i] = codeOf(digit < 10 ? '0' + digit : 'A' + digit - 10);
    }
    if (below) codes[0] = DASH;
    // One that doesn't fit is a dash in every digit.
    if (left) memset(codes, DASH, sizeof codes);
    if (places >= 0 && places < numDigits) codes[numDigits - 1 - places] |= POINT;
  }

  // Lights digit or segment `i` with all that go with it, or puts it out.
  void light(uint8_t i, bool on) {
    if (byDigit) {
      if (on) digitalWrite(digitPins[i], digitOn);
      for (uint8_t s = 0; s < numSegments; s++)
        if (!on || bitRead(codes[i], s)) digitalWrite(segmentPins[s], on == segmentOn);
      if (!on) digitalWrite(digitPins[i], !digitOn);
    } else {
      if (on) digitalWrite(segmentPins[i], segmentOn);
      for (uint8_t d = 0; d < numDigits; d++)
        if (!on || bitRead(codes[d], i)) digitalWrite(digitPins[d], on == digitOn);
      if (!on) digitalWrite(segmentPins[i], !segmentOn);
    }
  }

  uint8_t digitPins[MAXNUMDIGITS];
  uint8_t segmentPins[8];
  uint8_t codes[MAXNUMDIGITS] = {};
  uint8_t numDigits = 0, numSegments = 0, place = 0;
  bool digitOn = false, segmentOn = true, byDigit = false, delays = false, zeros = false, resting = false;
  unsigned long since = 0;
  uint16_t onTime = 2000, offTime = 0;
};
