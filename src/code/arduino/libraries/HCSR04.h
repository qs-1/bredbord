// The HC-SR04 distance sensor. Written for Bredbord, with what sketches use of the two libraries that go by this name:
// one has the class UltraSonicDistanceSensor, the other HCSR04.
#pragma once
#include <Arduino.h>

class UltraSonicDistanceSensor {
public:
  UltraSonicDistanceSensor(byte trigger, byte echo, unsigned short most = 400, unsigned long timeOut = 0)
      : trigger(trigger), echo(echo), most(most), timeOut(timeOut) {
    pinMode(trigger, OUTPUT);
    pinMode(echo, INPUT);
  }
  /** Centimetres, or -1 for nothing in range. */
  float measureDistanceCm() { return measureDistanceCm(19.307F); }
  float measureDistanceCm(float celsius) {
    digitalWrite(trigger, LOW);
    delayMicroseconds(2);
    digitalWrite(trigger, HIGH);
    delayMicroseconds(10);
    digitalWrite(trigger, LOW);
    // Sound goes faster the warmer the air is.
    const float perMicrosecond = 0.03313F + 0.0000606F * celsius;
    const unsigned long us = pulseIn(echo, HIGH, timeOut ? timeOut : (unsigned long)(2.5F * most / perMicrosecond));
    const float cm = us / 2.0F * perMicrosecond;
    return cm == 0 || cm > most ? -1 : cm;
  }

private:
  byte trigger, echo;
  unsigned short most;
  unsigned long timeOut;
};

class HCSR04 {
public:
  HCSR04(int trigger, int echo) : trigger(trigger), echo(echo) {
    pinMode(trigger, OUTPUT);
    pinMode(echo, INPUT);
  }
  /** Centimetres; 0 for nothing in range. */
  float dist() const {
    digitalWrite(trigger, LOW);
    delayMicroseconds(2);
    digitalWrite(trigger, HIGH);
    delayMicroseconds(10);
    digitalWrite(trigger, LOW);
    return pulseIn(echo, HIGH, 23529) / 58.8235F;
  }

private:
  int trigger, echo;
};
