// IRremote, written for Bredbord: what a remote control sends, from an infrared receiver on any pin. It has both ways
// of asking: IrReceiver.begin(pin) with IrReceiver.decode(), and IRrecv with decode(&results). It knows NEC, which is
// what the remote speaks, and gives anything else a number of its own. It uses timer 2, so analogWrite on 3 and 11
// doesn't work beside it.
#pragma once

#include <Arduino.h>

#define VERSION_IRREMOTE "4.4.0"
#define ENABLE_LED_FEEDBACK true
#define DISABLE_LED_FEEDBACK false
#define USE_DEFAULT_FEEDBACK_LED_PIN 0xFF
#define STR_HELPER(x) #x
#define STR(x) STR_HELPER(x)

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
  SONY,
  BANG_OLUFSEN,
  BOSEWAVE,
  LEGO_PF,
  MAGIQUEST,
  WHYNTER,
  MARANTZ,
  FAST,
  OTHER,
  // Those only older versions have, which sketches still ask about.
  UNUSED,
  SANYO,
  MITSUBISHI,
  DISH,
  SHARP_ALT,
  AIWA_RC_T501
} decode_type_t;

#define IRDATA_FLAGS_EMPTY 0x00
#define IRDATA_FLAGS_IS_REPEAT 0x01
#define IRDATA_FLAGS_IS_AUTO_REPEAT 0x02
#define IRDATA_FLAGS_PARITY_FAILED 0x04
#define IRDATA_FLAGS_TOGGLE_BIT 0x08
#define IRDATA_FLAGS_EXTRA_INFO 0x10
#define IRDATA_FLAGS_WAS_OVERFLOW 0x40
#define IRDATA_FLAGS_IS_MSB_FIRST 0x80

#define MICROS_PER_TICK 50
#define USECPERTICK MICROS_PER_TICK
#ifndef RAW_BUFFER_LENGTH
#define RAW_BUFFER_LENGTH 100
#endif
// A gap this long ends a message.
#ifndef RECORD_GAP_MICROS
#define RECORD_GAP_MICROS 8000
#endif
// A receiver gives bursts this much too long, and so the gaps too short.
#ifndef MARK_EXCESS_MICROS
#define MARK_EXCESS_MICROS 20
#endif

#define IR_REC_STATE_IDLE 0
#define IR_REC_STATE_MARK 1
#define IR_REC_STATE_SPACE 2
#define IR_REC_STATE_STOP 3

// What the pin does: how long each burst and gap lasts in ticks, a burst first, from rawbuf[1].
struct irparams_struct {
  uint8_t StateForISR;
  uint8_t IRReceivePin, led;
  bool blinks, OverflowFlag;
  uint16_t TickCounterForISR, initialGapTicks;
  uint16_t rawlen;
  uint8_t rawbuf[RAW_BUFFER_LENGTH];
  void (*ReceiveCompleteCallbackFunction)();
};

struct IRData {
  decode_type_t protocol;
  uint16_t address;
  uint16_t command;
  uint16_t extra;
  uint16_t numberOfBits;
  uint8_t flags;
  // As it came, the first bit lowest.
  uint32_t decodedRawData;
  uint16_t rawlen, initialGapTicks;
  volatile irparams_struct *rawDataPtr;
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
  uint16_t rawlen;
  bool overflow;
};

// ---- listening: the pin is looked at every 50 millionths of a second, and how long it stays as it is counted ----

static volatile irparams_struct irparams;
namespace ir {
static volatile uint8_t *port;
static uint8_t mask;

inline void note() {
  volatile irparams_struct &in = irparams;
  if (in.rawlen < RAW_BUFFER_LENGTH) in.rawbuf[in.rawlen++] = min(in.TickCounterForISR, 255u);
  else in.OverflowFlag = true;
  in.TickCounterForISR = 0;
}
}  // namespace ir

ISR(TIMER2_COMPB_vect) {
  volatile irparams_struct &in = irparams;
  const uint16_t END = RECORD_GAP_MICROS / MICROS_PER_TICK;
  const bool burst = !(*ir::port & ir::mask);
  if (in.TickCounterForISR < 65535) in.TickCounterForISR++;
  switch (in.StateForISR) {
    case IR_REC_STATE_IDLE:
      if (burst) {
        if (in.TickCounterForISR > END) {
          in.initialGapTicks = in.TickCounterForISR;
          in.rawlen = 1;
          in.OverflowFlag = false;
          in.StateForISR = IR_REC_STATE_MARK;
        }
        in.TickCounterForISR = 0;
      }
      break;
    case IR_REC_STATE_MARK:
      if (!burst) {
        ir::note();
        in.StateForISR = IR_REC_STATE_SPACE;
      }
      break;
    case IR_REC_STATE_SPACE:
      if (burst) {
        ir::note();
        in.StateForISR = IR_REC_STATE_MARK;
      } else if (in.TickCounterForISR > END) {
        in.StateForISR = IR_REC_STATE_STOP;
        if (in.ReceiveCompleteCallbackFunction) in.ReceiveCompleteCallbackFunction();
      }
      break;
    case IR_REC_STATE_STOP:
      if (burst) in.TickCounterForISR = 0;
  }
  if (in.blinks) digitalWrite(in.led, burst);
}

inline const __FlashStringHelper *getProtocolString(decode_type_t protocol) {
  return protocol == NEC ? F("NEC") : protocol == ONKYO ? F("Onkyo") : F("UNKNOWN");
}
inline void printActiveIRProtocols(Print *out) { out->print(F("NEC/NEC2/Onkyo/Apple, Hash ")); }
inline void setLEDFeedbackPin(uint8_t pin) { irparams.led = pin && pin != USE_DEFAULT_FEEDBACK_LED_PIN ? pin : LED_BUILTIN; }
// Flashes the L LED with what comes in.
inline void setLEDFeedback(bool on) {
  if (!irparams.led) setLEDFeedbackPin(LED_BUILTIN);
  if (on) pinMode(irparams.led, OUTPUT);
  irparams.blinks = on;
}

class IRrecv {
public:
  IRrecv() {}
  IRrecv(uint8_t receivePin) { setReceivePin(receivePin); }
  IRrecv(uint8_t receivePin, uint8_t ledPin) {
    setReceivePin(receivePin);
    setLEDFeedbackPin(ledPin);
    irparams.blinks = true;
  }

  void begin(uint8_t receivePin, bool enableLEDFeedback = false, uint8_t ledPin = USE_DEFAULT_FEEDBACK_LED_PIN) {
    setReceivePin(receivePin);
    setLEDFeedbackPin(ledPin);
    setLEDFeedback(enableLEDFeedback);
    start();
  }
  // Version 5 has the LED's pin first.
  void begin(uint8_t receivePin, uint8_t ledPin, bool enableLEDFeedback) {
    begin(receivePin, enableLEDFeedback, ledPin);
  }
  void setReceivePin(uint8_t receivePin) {
    irparams.IRReceivePin = receivePin;
    ir::port = portInputRegister(digitalPinToPort(receivePin));
    ir::mask = digitalPinToBitMask(receivePin);
  }
  void blink13(bool on) { setLEDFeedback(on); }
  // Called, with interrupts kept out, as soon as a message is in.
  void registerReceiveCompleteCallback(void (*callback)()) { irparams.ReceiveCompleteCallbackFunction = callback; }

  void start() {
    pinMode(irparams.IRReceivePin, INPUT);
    irparams.StateForISR = IR_REC_STATE_IDLE;
    tick(0);
  }
  void stop() { TIMSK2 &= ~_BV(OCIE2B); }
  void end() { stop(); }
  void enableIRIn() { start(); }
  void disableIRIn() { stop(); }
  // Lets something else have the timer for a while, such as tone.
  void stopTimer() {
    stop();
    stopped = micros();
  }
  void restartTimer() { restartTimer(micros() - stopped); }
  void restartTimer(uint32_t since) { tick(irparams.TickCounterForISR + since / MICROS_PER_TICK); }
  void restartAfterSend() { start(); }
  // Ready for the next message, once this one has been seen to.
  void resume() {
    if (irparams.StateForISR == IR_REC_STATE_STOP) irparams.StateForISR = IR_REC_STATE_IDLE;
  }
  bool isIdle() { return irparams.StateForISR == IR_REC_STATE_IDLE || available(); }
  bool available() { return irparams.StateForISR == IR_REC_STATE_STOP; }
  IRData *read() { return decode() ? &decodedIRData : nullptr; }

  // True if there's a message, whatever it is: its protocol is UNKNOWN if it isn't one of these.
  bool decode() {
    if (!available()) return false;
    initDecodedIRData();
    if ((decodedIRData.flags & IRDATA_FLAGS_WAS_OVERFLOW) || decodeNEC() || decodeHash()) return true;
    // A speck of noise is no message.
    resume();
    return false;
  }
  void initDecodedIRData() {
    IRData &d = decodedIRData;
    d.flags = irparams.OverflowFlag ? IRDATA_FLAGS_WAS_OVERFLOW : IRDATA_FLAGS_EMPTY;
    d.protocol = UNKNOWN;
    d.address = d.command = d.extra = d.numberOfBits = 0;
    d.decodedRawData = 0;
    d.rawlen = irparams.rawlen;
    d.initialGapTicks = irparams.initialGapTicks;
    d.rawDataPtr = &irparams;
  }
  bool decodeNEC() {
    IRData &d = decodedIRData;
    volatile uint8_t *raw = irparams.rawbuf + 1;
    if (irparams.rawlen < 4 || !is(raw[0], 9000)) return false;
    if (irparams.rawlen == 4 && is(raw[1], 2250)) {
      // The key is still down: it's the same as last time.
      d.protocol = NEC;
      d.address = address;
      d.command = command;
      d.flags |= IRDATA_FLAGS_IS_REPEAT;
      return true;
    }
    if (irparams.rawlen != 68 || !is(raw[1], 4500)) return false;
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
  // A number that's the same whenever the same message comes.
  bool decodeHash() {
    if (irparams.rawlen < 6) return false;
    uint32_t hash = 2166136261UL;
    for (uint16_t i = 1; i + 2 < irparams.rawlen; i++) {
      const uint16_t a = irparams.rawbuf[i], b = irparams.rawbuf[i + 2];
      hash = (hash * 16777619UL) ^ (b * 10 < a * 8 ? 0 : a * 10 < b * 8 ? 2 : 1);
    }
    decodedIRData.decodedRawData = hash;
    decodedIRData.numberOfBits = 32;
    return true;
  }
  bool decode(decode_results *results) {
    if (!decode()) return false;
    const IRData &d = decodedIRData;
    results->decode_type = d.protocol;
    results->address = d.address;
    results->bits = d.numberOfBits;
    results->isRepeat = d.flags & IRDATA_FLAGS_IS_REPEAT;
    results->magnitude = d.extra;
    results->rawbuf = irparams.rawbuf;
    results->rawlen = irparams.rawlen;
    results->overflow = irparams.OverflowFlag;
    uint32_t value = d.decodedRawData;
    if (results->isRepeat) value = REPEAT;
    else if (d.protocol != UNKNOWN) {
      value = 0;
      for (uint8_t i = 0; i < 32; i++) value = value << 1 | (d.decodedRawData >> i & 1);
    }
    results->value = value;
    return true;
  }

  // ---- telling of it ----

  const __FlashStringHelper *getProtocolString() { return ::getProtocolString(decodedIRData.protocol); }
  static void printActiveIRProtocols(Print *out) { ::printActiveIRProtocols(out); }

  bool printIRResultShort(Print *out, bool printRepeatGap = true, bool = true) {
    const IRData &d = decodedIRData;
    if (d.flags & IRDATA_FLAGS_WAS_OVERFLOW) {
      out->println(F("Overflow"));
      return false;
    }
    out->print(F("Protocol="));
    out->print(getProtocolString());
    if (d.protocol == UNKNOWN) {
      number(out, F(" Hash=0x"), d.decodedRawData);
      out->print(' ');
      out->print((d.rawlen + 1) / 2);
      out->println(F(" bits (incl. gap and start) received"));
      return false;
    }
    number(out, F(" Address=0x"), d.address);
    number(out, F(" Command=0x"), d.command);
    if (d.flags & IRDATA_FLAGS_IS_REPEAT) {
      out->print(F(" Repeat"));
      if (printRepeatGap) {
        out->print(F(" gap="));
        out->print((uint32_t)d.initialGapTicks * MICROS_PER_TICK);
        out->print(F("us"));
      }
    } else {
      number(out, F(" Raw-Data=0x"), d.decodedRawData);
      out->print(' ');
      out->print(d.numberOfBits);
      out->print(F(" bits LSB first"));
    }
    out->println();
    return false;
  }
  void printIRResultMinimal(Print *out) {
    const IRData &d = decodedIRData;
    out->print(F("P="));
    out->print(d.protocol);
    if (d.protocol == UNKNOWN) {
      number(out, F(" #=0x"), d.decodedRawData);
      return;
    }
    number(out, F(" A=0x"), d.address);
    number(out, F(" C=0x"), d.command);
    number(out, F(" Raw=0x"), d.decodedRawData);
    if (d.flags & IRDATA_FLAGS_IS_REPEAT) out->print(F(" R"));
  }
  // What a sketch would send to be this key.
  void printIRSendUsage(Print *out) {
    const IRData &d = decodedIRData;
    if (d.protocol == UNKNOWN || (d.flags & IRDATA_FLAGS_IS_REPEAT)) return;
    out->print(F("Send with: IrSender.send"));
    out->print(getProtocolString());
    number(out, F("(0x"), d.address);
    number(out, F(", 0x"), d.command);
    out->println(F(", <numberOfRepeats>);"));
  }
  // The bursts and gaps, eight to a line, in millionths of a second or in ticks.
  void printIRResultRawFormatted(Print *out, bool micros = true) {
    const uint8_t unit = micros ? MICROS_PER_TICK : 1;
    out->print(F("rawData["));
    out->print(irparams.rawlen);
    out->println(F("]: "));
    out->print(F(" -"));
    out->println((uint32_t)irparams.initialGapTicks * unit);
    uint32_t all = 0;
    for (uint16_t i = 1; i < irparams.rawlen; i++) {
      const uint16_t long_ = irparams.rawbuf[i] * unit;
      out->print(i & 1 ? F(" +") : F("-"));
      for (uint16_t place = micros ? 1000 : 10; place > 1; place /= 10)
        if (long_ < place) out->print(' ');
      out->print(long_);
      if ((i & 1) && i + 1 < irparams.rawlen) out->print(',');
      if (i % 8 == 2) out->println();
      all += long_;
    }
    out->println();
    out->print(F("Sum: "));
    out->println(all);
  }
  // The same as something to copy into a sketch.
  void compensateAndPrintIRResultAsCArray(Print *out, bool micros = true) {
    out->print(micros ? F("uint16_t rawData[") : F("uint8_t rawTicks["));
    out->print(irparams.rawlen - 1);
    out->print(F("] = {"));
    for (uint16_t i = 1; i < irparams.rawlen; i++) {
      out->print(micros ? evened(i) : (evened(i) + MICROS_PER_TICK / 2) / MICROS_PER_TICK);
      if (i + 1 < irparams.rawlen) out->print(',');
      if (!(i & 1)) out->print(' ');
    }
    out->print(F("};  // "));
    printIRResultShort(out);
  }
  void printIRResultAsCVariables(Print *out) {
    if (decodedIRData.protocol == UNKNOWN) return;
    number(out, F("uint16_t address = 0x"), decodedIRData.address);
    number(out, F(";\r\nuint16_t command = 0x"), decodedIRData.command);
    number(out, F(";\r\nuint32_t rawData = 0x"), decodedIRData.decodedRawData);
    out->println(';');
  }
  // As the codes shops and forums give for remotes: its frequency, then every length in turns of that.
  void compensateAndPrintIRResultAsPronto(Print *out, uint16_t frequency = 38000U) {
    out->print(F("char prontoData[] = \""));
    pronto(*out, frequency);
    out->println(F("\";"));
  }
  void dumpPronto(Print &out, decode_results *, uint16_t frequency = 38000U) { pronto(out, frequency); }

  IRData decodedIRData = {};

private:
  // Whether something `ticks` long is `us`, give or take a quarter and what the receiver adds or takes off.
  static bool is(uint8_t ticks, uint16_t us) {
    long off = (long)ticks * MICROS_PER_TICK - us;
    return labs(off) <= us / 4 + 120;
  }
  // How long a burst or a gap would have been without the receiver.
  static uint16_t evened(uint16_t i) {
    return irparams.rawbuf[i] * MICROS_PER_TICK + (i & 1 ? -MARK_EXCESS_MICROS : MARK_EXCESS_MICROS);
  }
  static void number(Print *out, const __FlashStringHelper *name, uint32_t value) {
    out->print(name);
    out->print(value, HEX);
  }
  static void pronto(Print &out, uint16_t frequency) {
    const uint16_t turn = 1000000UL / frequency;
    const uint16_t pairs = (irparams.rawlen + 1) / 2;
    const uint16_t front[] = {0, (uint16_t)(1000000UL / (frequency * 0.241246)), pairs, 0};
    for (uint16_t value : front) word4(out, value);
    for (uint16_t i = 1; i < irparams.rawlen; i++) word4(out, (evened(i) + turn / 2) / turn);
    word4(out, 45000U / turn);
  }
  static void word4(Print &out, uint16_t value) {
    for (int8_t at = 12; at >= 0; at -= 4) out.print(value >> at & 15, HEX);
    out.print(' ');
  }

  // Timer 2, a step every 50 millionths of a second, having counted `ticks` since the last burst.
  static void tick(uint16_t ticks) {
    const uint8_t was = SREG;
    cli();
    TCCR2A = _BV(WGM21);
    TCCR2B = _BV(CS21);
    OCR2A = OCR2B = F_CPU / 8 / 1000000 * MICROS_PER_TICK - 1;
    TCNT2 = 0;
    TIMSK2 = _BV(OCIE2B);
    irparams.TickCounterForISR = ticks;
    SREG = was;
  }

  uint32_t stopped = 0;
  uint16_t address = 0, command = 0;
};

static IRrecv IrReceiver;
