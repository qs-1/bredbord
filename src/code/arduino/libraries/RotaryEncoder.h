// RotaryEncoder, written for Bredbord: a knob whose two contacts close by turns, counted a click at a time.
#pragma once

#include <Arduino.h>

class RotaryEncoder {
public:
  enum class Direction { NOROTATION = 0, CLOCKWISE = 1, COUNTERCLOCKWISE = -1 };
  // At a click both pins are high (FOUR3), both low (FOUR0), or either by turns (TWO03).
  enum class LatchMode { FOUR3 = 1, FOUR0 = 2, TWO03 = 3 };

  RotaryEncoder(LatchMode latch = LatchMode::FOUR0) : mode(latch) {}
  RotaryEncoder(int pin1, int pin2, LatchMode latch = LatchMode::FOUR0) : mode(latch), a(pin1), b(pin2) {
    if (a < 0 || b < 0) return;
    pinMode(a, INPUT_PULLUP);
    pinMode(b, INPUT_PULLUP);
    was = digitalRead(a) | digitalRead(b) << 1;
  }

  // Looks at the pins. Call it often, or from an interrupt on both.
  void tick() {
    if (a >= 0 && b >= 0) tick(digitalRead(a), digitalRead(b));
  }
  void tick(int sig1, int sig2) {
    // By the two pins as they are and as they were: a step on or a step back.
    static const int8_t STEPS[] = {0, -1, 1, 0, 1, 0, 0, -1, -1, 0, 0, 1, 0, 1, -1, 0};
    int8_t now = sig1 | sig2 << 1;
    if (now == was) return;
    steps += STEPS[now | was << 2];
    was = now;
    bool clicked = mode == LatchMode::FOUR3 ? now == 3 : mode == LatchMode::FOUR0 ? now == 0 : now == 0 || now == 3;
    if (!clicked) return;
    clicks = steps >> (mode == LatchMode::TWO03 ? 1 : 2);
    before = at;
    at = millis();
  }

  long getPosition() { return clicks; }
  void setPosition(long to) {
    uint8_t shift = mode == LatchMode::TWO03 ? 1 : 2;
    steps = (to << shift) | (steps & ((1 << shift) - 1));
    clicks = told = to;
  }
  // Which way it has gone since the last time this was called.
  Direction getDirection() {
    Direction way = clicks > told ? Direction::CLOCKWISE : clicks < told ? Direction::COUNTERCLOCKWISE : Direction::NOROTATION;
    told = clicks;
    return way;
  }

  unsigned long getMillisBetweenRotations() const { return at - before; }
  // For 20 clicks a turn. Slower the longer it is since the last one.
  unsigned long getRPM() {
    unsigned long between = max(at - before, millis() - at);
    return between ? 60000UL / (between * 20) : 0;
  }

private:
  LatchMode mode;
  int a = -1, b = -1;
  volatile int8_t was = 0;
  volatile long steps = 0, clicks = 0, told = 0;
  unsigned long at = 0, before = 0;
};
