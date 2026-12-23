// IRremote, written for Bredbord: what a remote control sends, from an infrared receiver on any pin. It has both ways
// of asking: IrReceiver.begin(pin) with IrReceiver.decode(), and IRrecv with decode(&results). It uses timer 2, so
// analogWrite on 3 and 11 doesn't work beside it.
#pragma once

#include <Arduino.h>

#define VERSION_IRREMOTE "4.4.0"
#define ENABLE_LED_FEEDBACK true
#define DISABLE_LED_FEEDBACK false
#define USE_DEFAULT_FEEDBACK_LED_PIN 0

typedef enum {
  UNKNOWN = 0,
  PULSE_WIDTH,
  PULSE_DISTANCE,
  APPLE,
  DENON,
  JVC,
  LG,
  LG2,
  NEC,
  NEC2,
  ONKYO,
  PANASONIC,
  KASEIKYO,
  KASEIKYO_DENON,
  KASEIKYO_SHARP,
  KASEIKYO_JVC,
  KASEIKYO_MITSUBISHI,
  RC5,
  RC6,
  SAMSUNG,
  SAMSUNGLG,
  SAMSUNG48,
  SHARP,
  SONY
} decode_type_t;

#define IRDATA_FLAGS_EMPTY 0x00
#define IRDATA_FLAGS_IS_REPEAT 0x01
#define IRDATA_FLAGS_IS_AUTO_REPEAT 0x02
#define IRDATA_FLAGS_PARITY_FAILED 0x04
#define IRDATA_FLAGS_WAS_OVERFLOW 0x40

struct IRData {
  decode_type_t protocol;
  uint16_t address;
  uint16_t command;
  uint16_t extra;
  uint16_t numberOfBits;
  uint8_t flags;
  // As it came, the first bit lowest.
  uint32_t decodedRawData;
};

// The older way: `value` has the first bit highest, and is REPEAT while a key is held.
#define REPEAT 0xFFFFFFFF
struct decode_results {
  decode_type_t decode_type;
  uint16_t address;
  uint32_t value;
  uint16_t magnitude;
  uint8_t bits;
  bool isRepeat;
  volatile uint8_t *rawbuf;
  uint8_t rawlen;
  bool overflow;
};

// ---- listening: the pin is looked at every 50 millionths of a second, and how long it stays as it is counted ----

#define MICROS_PER_TICK 50
#define RAW_BUFFER_LENGTH 100
namespace ir {
// A gap this long, in ticks, ends a message.
const uint8_t END = 100;
enum State : uint8_t { WAITING, BURST, GAP, DONE };
static volatile struct {
  State state;
  uint8_t pin, led;
  bool blink, overflow;
  uint16_t ticks;
  uint8_t length;
  uint8_t raw[RAW_BUFFER_LENGTH];
} in;
static volatile uint8_t *port;
static uint8_t mask;

inline uint8_t clip(uint16_t ticks) { return ticks > 255 ? 255 : ticks; }
inline void note() {
  if (in.length < RAW_BUFFER_LENGTH) in.raw[in.length++] = clip(in.ticks);
  else in.overflow = true;
  in.ticks = 0;
}
}  // namespace ir

ISR(TIMER2_COMPB_vect) {
  using namespace ir;
  bool burst = !(*port & mask);
  if (in.ticks < 65535) in.ticks++;
  switch (in.state) {
    case WAITING:
      if (burst) {
        if (in.ticks > END) {
          in.length = 0;
          in.overflow = false;
          in.state = BURST;
        }
        in.ticks = 0;
      }
      break;
    case BURST:
      if (!burst) {
        note();
        in.state = GAP;
      }
      break;
    case GAP:
      if (burst) {
        note();
        in.state = BURST;
      } else if (in.ticks > END) in.state = DONE;
      break;
    case DONE:
      if (burst) in.ticks = 0;
  }
  if (in.blink) digitalWrite(in.led, burst);
}

class IRrecv {
public:
  IRrecv() {}
  IRrecv(uint8_t receivePin) { setReceivePin(receivePin); }
  IRrecv(uint8_t receivePin, uint8_t ledPin) {
    setReceivePin(receivePin);
    ir::in.led = ledPin;
    ir::in.blink = true;
  }

  void begin(uint8_t receivePin, bool enableLEDFeedback = false, uint8_t ledPin = USE_DEFAULT_FEEDBACK_LED_PIN) {
    setReceivePin(receivePin);
    ir::in.led = ledPin ? ledPin : LED_BUILTIN;
    blink13(enableLEDFeedback);
    start();
  }
  void setReceivePin(uint8_t receivePin) {
    ir::in.pin = receivePin;
    ir::port = portInputRegister(digitalPinToPort(receivePin));
    ir::mask = digitalPinToBitMask(receivePin);
  }
  // Flashes the L LED with what comes in.
  void blink13(bool on) {
    if (!ir::in.led) ir::in.led = LED_BUILTIN;
    if (on) pinMode(ir::in.led, OUTPUT);
    ir::in.blink = on;
  }

  void start() {
    pinMode(ir::in.pin, INPUT);
    uint8_t was = SREG;
    cli();
    TCCR2A = _BV(WGM21);
    TCCR2B = _BV(CS21);
    OCR2A = OCR2B = F_CPU / 8 / 1000000 * MICROS_PER_TICK - 1;
    TCNT2 = 0;
    TIMSK2 = _BV(OCIE2B);
    ir::in.ticks = 0;
    ir::in.state = ir::WAITING;
    SREG = was;
  }
  void stop() { TIMSK2 &= ~_BV(OCIE2B); }
  void end() { stop(); }
  void enableIRIn() { start(); }
  void disableIRIn() { stop(); }
  // Ready for the next message, once this one has been seen to.
  void resume() {
    if (ir::in.state == ir::DONE) ir::in.state = ir::WAITING;
  }
  bool isIdle() { return ir::in.state == ir::WAITING || ir::in.state == ir::DONE; }
  bool available() { return ir::in.state == ir::DONE; }

  bool decode() {
    if (ir::in.state != ir::DONE) return false;
    IRData &d = decodedIRData;
    d.flags = ir::in.overflow ? IRDATA_FLAGS_WAS_OVERFLOW : IRDATA_FLAGS_EMPTY;
    d.extra = 0;
    d.decodedRawData = 0;
    d.numberOfBits = 0;
    if (nec(d)) return true;
    d.protocol = UNKNOWN;
    d.address = d.command = 0;
    // A number that's the same whenever the same message comes.
    uint32_t hash = 2166136261UL;
    for (uint8_t i = 2; i < ir::in.length; i++) {
      uint8_t a = ir::in.raw[i - 2], b = ir::in.raw[i];
      hash = (hash * 16777619UL) ^ (b * 10 < a * 8 ? 0 : a * 10 < b * 8 ? 2 : 1);
    }
    d.decodedRawData = hash;
    if (ir::in.length >= 6) return true;
    // A speck of noise is no message.
    resume();
    return false;
  }
  bool decode(decode_results *results) {
    if (!decode()) return false;
    const IRData &d = decodedIRData;
    results->decode_type = d.protocol;
    results->address = d.address;
    results->bits = d.numberOfBits;
    results->isRepeat = d.flags & IRDATA_FLAGS_IS_REPEAT;
    results->magnitude = d.extra;
    results->rawbuf = ir::in.raw;
    results->rawlen = ir::in.length;
    results->overflow = ir::in.overflow;
    uint32_t value = d.decodedRawData;
    if (results->isRepeat) value = REPEAT;
    else if (d.protocol != UNKNOWN) {
      value = 0;
      for (uint8_t i = 0; i < 32; i++) value = value << 1 | (d.decodedRawData >> i & 1);
    }
    results->value = value;
    return true;
  }

  const char *getProtocolString() { return decodedIRData.protocol == NEC ? "NEC" : "UNKNOWN"; }
  bool printIRResultShort(Print *out, bool = true, bool = true) {
    const IRData &d = decodedIRData;
    out->print(F("Protocol="));
    out->print(getProtocolString());
    if (d.protocol == UNKNOWN) {
      out->print(F(" Hash=0x"));
      out->print(d.decodedRawData, HEX);
    } else {
      out->print(F(" Address=0x"));
      out->print(d.address, HEX);
      out->print(F(" Command=0x"));
      out->print(d.command, HEX);
      if (d.flags & IRDATA_FLAGS_IS_REPEAT) out->print(F(" Repeat"));
      else {
        out->print(F(" Raw-Data=0x"));
        out->print(d.decodedRawData, HEX);
      }
    }
    out->print(' ');
    out->print(d.numberOfBits);
    out->println(F(" bits LSB first"));
    return true;
  }
  void printIRResultRawFormatted(Print *out, bool = true) {
    for (uint8_t i = 0; i < ir::in.length; i++) {
      out->print(i % 2 ? F(" -") : F(" +"));
      out->print(ir::in.raw[i] * MICROS_PER_TICK);
    }
    out->println();
  }

  IRData decodedIRData = {};

private:
  // Whether something `ticks` long is `us`, give or take a quarter and what the receiver adds or takes off.
  static bool is(uint8_t ticks, uint16_t us) {
    long off = (long)ticks * MICROS_PER_TICK - us;
    return labs(off) <= us / 4 + 120;
  }
  bool nec(IRData &d) {
    volatile uint8_t *raw = ir::in.raw;
    if (ir::in.length < 3 || !is(raw[0], 9000)) return false;
    if (ir::in.length == 3 && is(raw[1], 2250)) {
      // The key is still down: it's the same as last time.
      d.protocol = NEC;
      d.address = address;
      d.command = command;
      d.flags |= IRDATA_FLAGS_IS_REPEAT;
      return true;
    }
    if (ir::in.length != 67 || !is(raw[1], 4500)) return false;
    uint32_t bits = 0;
    for (uint8_t i = 0; i < 32; i++) {
      if (!is(raw[2 + 2 * i], 560)) return false;
      if (is(raw[3 + 2 * i], 1690)) bits |= 1UL << i;
      else if (!is(raw[3 + 2 * i], 560)) return false;
    }
    uint8_t a = bits, notA = bits >> 8, c = bits >> 16, notC = bits >> 24;
    // Newer remotes use the upside-down address for more of an address.
    address = a == (uint8_t)~notA ? a : (uint16_t)bits;
    command = c == (uint8_t)~notC ? c : (uint16_t)(bits >> 16);
    d.protocol = c == (uint8_t)~notC ? NEC : ONKYO;
    d.address = address;
    d.command = command;
    d.numberOfBits = 32;
    d.decodedRawData = bits;
    return true;
  }
  uint16_t address = 0, command = 0;
};

static IRrecv IrReceiver;
