// Distance sensors like the HC-SR04, asked with a ping. Written for Bredbord, with the functions sketches use of the
// NewPing library: ones that wait for the echo, and one that leaves a timer to listen for it.
#pragma once
#include <Arduino.h>

#define MAX_SENSOR_DISTANCE 500
#define US_ROUNDTRIP_CM 57
#define US_ROUNDTRIP_IN 146
#define ONE_PIN_ENABLED true
#ifndef ROUNDING_ENABLED
#define ROUNDING_ENABLED false
#endif
#define TRIGGER_WIDTH 12
#define NO_ECHO 0
#define MAX_SENSOR_DELAY 5800
#define ECHO_TIMER_FREQ 24
#define PING_MEDIAN_DELAY 29000
#define PING_OVERHEAD 5
#define PING_TIMER_OVERHEAD 13

/**
 * Timer 2, called every so often: what the ones that don't wait are done with. tone() counts with that timer too, so
 * only one of them at a time; it has the timer's other interrupt, A, so a sketch can have both.
 */
static void (*newPingCall)() = nullptr;
static volatile unsigned int newPingEvery = 0, newPingLeft = 0;
ISR(TIMER2_COMPB_vect) {
  if (newPingEvery) {
    if (--newPingLeft) return;
    newPingLeft = newPingEvery;
  }
  if (newPingCall) newPingCall();
}

class NewPing {
public:
  NewPing(uint8_t trigger, uint8_t echo, unsigned int most = MAX_SENSOR_DISTANCE) : trigger(trigger), echo(echo) {
    setMost(most);
    pinMode(echo, INPUT);
    pinMode(trigger, OUTPUT);
    digitalWrite(trigger, LOW);
    onePin = trigger == echo;
  }

  /** Microseconds till the echo came back, or NO_ECHO. */
  unsigned int ping(unsigned int most = 0) {
    if (most > 0) setMost(most);
    if (!send()) return NO_ECHO;
    while (digitalRead(echo))
      if (micros() - began > longest) return NO_ECHO;
    return micros() - began - PING_OVERHEAD;
  }
  unsigned long ping_cm(unsigned int most = 0) { return convert_cm(ping(most)); }
  unsigned long ping_in(unsigned int most = 0) { return convert_in(ping(most)); }
  /** The middle one of a few pings, leaving out those with no echo. */
  unsigned long ping_median(uint8_t times = 5, unsigned int most = 0) {
    unsigned int us[times];
    uint8_t heard = 0;
    for (uint8_t i = 0; i < times; i++) {
      const unsigned long at = micros();
      const unsigned int t = ping(most);
      if (t != NO_ECHO) {
        uint8_t k = heard++;
        for (; k > 0 && us[k - 1] > t; k--) us[k] = us[k - 1];
        us[k] = t;
      }
      // An echo still on its way would be taken for the next one's.
      const unsigned long took = micros() - at;
      if (i + 1 < times && took < PING_MEDIAN_DELAY) delay((PING_MEDIAN_DELAY - took) / 1000);
    }
    return heard ? us[heard / 2] : NO_ECHO;
  }
  static unsigned int convert_cm(unsigned int us) { return scaled(us, US_ROUNDTRIP_CM); }
  static unsigned int convert_in(unsigned int us) { return scaled(us, US_ROUNDTRIP_IN); }

  /** Pings and carries on: `call` is called over and over, and asks check_timer() whether the echo has come. */
  void ping_timer(void (*call)(), unsigned int most = 0) {
    if (most > 0) setMost(most);
    if (send()) timer_us(ECHO_TIMER_FREQ, call);
  }
  /** True once it has; ping_result is then its microseconds. */
  boolean check_timer() {
    if (micros() - began > longest) {
      timer_stop();
      return false;
    }
    if (digitalRead(echo)) return false;
    timer_stop();
    ping_result = micros() - began - PING_TIMER_OVERHEAD;
    return true;
  }
  unsigned long ping_result = 0;

  static void timer_us(unsigned int every, void (*call)()) {
    start(call, 0);
    // Ticks of 4 microseconds.
    OCR2A = OCR2B = min((every >> 2) - 1, 255);
    TIMSK2 |= 1 << OCIE2B;
  }
  static void timer_ms(unsigned long every, void (*call)()) {
    start(call, every);
    OCR2A = OCR2B = 249;
    TIMSK2 |= 1 << OCIE2B;
  }
  static void timer_stop() { TIMSK2 &= ~(1 << OCIE2B); }

private:
  static unsigned int scaled(unsigned int us, unsigned int by) {
    if (!ROUNDING_ENABLED) return us / by;
    return us ? max((us + by / 2) / by, 1U) : NO_ECHO;
  }
  static void start(void (*call)(), unsigned int every) {
    timer_stop();
    newPingCall = call;
    newPingEvery = newPingLeft = every;
    TCCR2A = 1 << WGM21;
    TCCR2B = 1 << CS22;
    TCNT2 = 0;
  }
  void setMost(unsigned int cm) {
    longest = (unsigned long)(min(cm, (unsigned int)MAX_SENSOR_DISTANCE) + 1) * US_ROUNDTRIP_CM;
  }
  /** Asks for a ping and waits till ECHO goes up, which starts the clock. */
  bool send() {
    if (onePin) pinMode(trigger, OUTPUT);
    digitalWrite(trigger, LOW);
    delayMicroseconds(4);
    digitalWrite(trigger, HIGH);
    delayMicroseconds(TRIGGER_WIDTH);
    digitalWrite(trigger, LOW);
    // With TRIG and ECHO on the one pin, it listens on it now.
    if (onePin) pinMode(trigger, INPUT);
    // Still listening for the one before.
    if (digitalRead(echo)) return false;
    const unsigned long asked = micros();
    while (!digitalRead(echo))
      if (micros() - asked > longest + MAX_SENSOR_DELAY) return false;
    began = micros();
    return true;
  }

  uint8_t trigger, echo;
  bool onePin;
  unsigned long longest = 0, began = 0;
};
