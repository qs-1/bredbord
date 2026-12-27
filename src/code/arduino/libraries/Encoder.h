// Encoder, written for Bredbord: a knob whose two contacts close by turns, counted four times a click.
#pragma once

#include <Arduino.h>

class Encoder {
public:
  // D2 and D3 tell it by themselves when they change; on other pins, read() has to be called often enough.
  Encoder(uint8_t pin1, uint8_t pin2) : a(pin1), b(pin2) {
    pinMode(a, INPUT_PULLUP);
    pinMode(b, INPUT_PULLUP);
    // Time for the pull-ups to bring them up.
    delayMicroseconds(2000);
    was = look();
    listen(a);
    listen(b);
  }

  int32_t read() {
    noInterrupts();
    update();
    int32_t now = position;
    interrupts();
    return now;
  }
  int32_t readAndReset() {
    noInterrupts();
    update();
    int32_t now = position;
    position = 0;
    interrupts();
    return now;
  }
  void write(int32_t to) {
    noInterrupts();
    was = look();
    position = to;
    interrupts();
  }

private:
  uint8_t look() { return digitalRead(a) | digitalRead(b) << 1; }

  void update() {
    // By the two pins as they were and as they are: a step on, a step back, or two at once, which is taken for on.
    static const int8_t STEPS[] = {0, 1, -1, 2, -1, 0, -2, 1, 1, -2, 0, -1, 2, -1, 1, 0};
    uint8_t now = look();
    position += STEPS[was | now << 2];
    was = now;
  }

  void listen(uint8_t pin) {
    int8_t which = digitalPinToInterrupt(pin);
    if (which < 0 || which > 1) return;
    on(which) = this;
    attachInterrupt(which, which ? second : first, CHANGE);
  }
  static Encoder *&on(uint8_t which) {
    static Encoder *all[2];
    return all[which];
  }
  static void first() { on(0)->update(); }
  static void second() { on(1)->update(); }

  uint8_t a, b;
  volatile uint8_t was = 0;
  volatile int32_t position = 0;
};
