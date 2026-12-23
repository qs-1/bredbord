// Distance sensors like the HC-SR04. Written for Bredbord, with the functions sketches use of the Ultrasonic library.
#pragma once
#include <Arduino.h>

#define CM 28
#define INC 71

class Ultrasonic {
public:
  Ultrasonic(uint8_t trigger, uint8_t echo, unsigned long timeOut = 20000UL)
      : trigger(trigger), echo(echo), timeOut(timeOut) {
    pinMode(trigger, OUTPUT);
    pinMode(echo, INPUT);
  }
  /** How far, in centimetres or with INC in inches; 0 or more than it can hear for nothing. */
  unsigned int read(uint8_t unit = CM) { return timing() / unit / 2; }
  unsigned int distanceRead(uint8_t unit = CM) { return read(unit); }
  void setTimeout(unsigned long us) { timeOut = us; }
  void setMaxDistance(unsigned long cm) { timeOut = cm * CM * 2; }

private:
  unsigned long timing() {
    digitalWrite(trigger, LOW);
    delayMicroseconds(2);
    digitalWrite(trigger, HIGH);
    delayMicroseconds(10);
    digitalWrite(trigger, LOW);
    return pulseIn(echo, HIGH, timeOut);
  }
  uint8_t trigger, echo;
  unsigned long timeOut;
};
