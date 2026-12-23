// MD_Parola, written for Bredbord: text on a row of LED matrices that scrolls, wipes and opens. The usual functions, on
// MD_MAX72XX. Each effect ends up where the real one does, though a few get there in fewer steps.
#pragma once

#include <Arduino.h>
#include "MD_MAX72xx.h"

#define MAX_ZONES 4
#ifndef ARRAY_SIZE
#define ARRAY_SIZE(a) (sizeof(a) / sizeof((a)[0]))
#endif

enum textPosition_t : uint8_t { PA_LEFT, PA_CENTER, PA_RIGHT };
enum textEffect_t : uint8_t {
  PA_NO_EFFECT, PA_PRINT, PA_SCROLL_UP, PA_SCROLL_DOWN, PA_SCROLL_LEFT, PA_SCROLL_RIGHT, PA_SPRITE, PA_SLICE, PA_MESH,
  PA_FADE, PA_DISSOLVE, PA_BLINDS, PA_RANDOM, PA_WIPE, PA_WIPE_CURSOR, PA_SCAN_HORIZ, PA_SCAN_HORIZX, PA_SCAN_VERT,
  PA_SCAN_VERTX, PA_OPENING, PA_OPENING_CURSOR, PA_CLOSING, PA_CLOSING_CURSOR, PA_SCROLL_UP_LEFT, PA_SCROLL_UP_RIGHT,
  PA_SCROLL_DOWN_LEFT, PA_SCROLL_DOWN_RIGHT, PA_GROW_UP, PA_GROW_DOWN
};
enum zoneEffect_t : uint8_t { PA_FLIP_UD, PA_FLIP_LR };

class MD_Parola : public Print {
public:
  MD_Parola(MD_MAX72XX::moduleType_t mod, uint8_t dataPin, uint8_t clkPin, uint8_t csPin, uint8_t numDevices = 1)
      : leds(mod, dataPin, clkPin, csPin, numDevices) {}
  MD_Parola(MD_MAX72XX::moduleType_t mod, uint8_t csPin, uint8_t numDevices = 1) : leds(mod, csPin, numDevices) {}
  MD_Parola(MD_MAX72XX::moduleType_t mod, SPIClass &spi, uint8_t csPin, uint8_t numDevices = 1)
      : leds(mod, spi, csPin, numDevices) {}

  bool begin() { return begin(1); }
  // With `zones` parts that each have a text of their own: setZone says which modules are whose.
  bool begin(uint8_t zones) {
    count = constrain(zones, 1, MAX_ZONES);
    for (Zone &z : zone) z.last = leds.getDeviceCount() - 1;
    return leds.begin();
  }
  bool setZone(uint8_t z, uint8_t first, uint8_t last) {
    if (z >= count || first > last || last >= leds.getDeviceCount()) return false;
    zone[z].first = first;
    zone[z].last = last;
    return true;
  }
  void getZone(uint8_t z, uint8_t &first, uint8_t &last) {
    if (z >= count) return;
    first = zone[z].first;
    last = zone[z].last;
  }
  // From now on the others move when the first does.
  void synchZoneStart() {
    for (uint8_t i = 1; i < count; i++) zone[i].moved = zone[0].moved;
  }
  MD_MAX72XX *getGraphicObject() { return &leds; }

  // Moves every text on if it's time to. True once one of them is done, till it's reset.
  bool displayAnimate() {
    bool done = false;
    stepped = false;
    // Shown once it's all there.
    leds.update(MD_MAX72XX::OFF);
    for (uint8_t i = 0; i < count; i++) done |= step(zone[i]);
    leds.update(MD_MAX72XX::ON);
    return done;
  }
  // Whether anything moved the last time.
  bool isAnimationAdvanced() { return stepped; }
  bool getZoneStatus(uint8_t z) { return zone[z].stage == DONE; }

  void displayText(const char *text, textPosition_t align, uint16_t speed, uint16_t pause, textEffect_t effectIn,
                   textEffect_t effectOut = PA_NO_EFFECT) {
    displayZoneText(0, text, align, speed, pause, effectIn, effectOut);
  }
  void displayZoneText(uint8_t i, const char *text, textPosition_t align, uint16_t speed, uint16_t pause,
                       textEffect_t effectIn, textEffect_t effectOut = PA_NO_EFFECT) {
    Zone &z = zone[i];
    z.text = text;
    z.align = align;
    z.speed = z.speedOut = speed;
    z.pause = pause;
    setTextEffect(i, effectIn, effectOut);
    z.stage = START;
  }
  void displayScroll(const char *text, textPosition_t align, textEffect_t effect, uint16_t speed) {
    displayText(text, align, speed, 0, effect, effect);
  }

  void displayReset() {
    for (uint8_t i = 0; i < count; i++) displayReset(i);
  }
  void displayReset(uint8_t z) { zone[z].stage = START; }
  void displayClear() { leds.clear(); }
  void displayClear(uint8_t z) { leds.clear(zone[z].first, zone[z].last); }
  void displayShutdown(bool off) { leds.control(MD_MAX72XX::SHUTDOWN, off ? MD_MAX72XX::ON : MD_MAX72XX::OFF); }
  void displaySuspend(bool still) { suspended = still; }

  // 0 to 15.
  void setIntensity(uint8_t level) {
    for (uint8_t i = 0; i < count; i++) setIntensity(i, level);
  }
  void setIntensity(uint8_t z, uint8_t level) {
    zone[z].level = level;
    leds.control(zone[z].first, zone[z].last, MD_MAX72XX::INTENSITY, level);
  }

#define PAROLA_SETTING(name, type, field)                 \
  void name(type value) {                                 \
    for (Zone &z : zone) z.field = value;                 \
  }                                                       \
  void name(uint8_t i, type value) { zone[i].field = value; }
  PAROLA_SETTING(setTextAlignment, textPosition_t, align)
  PAROLA_SETTING(setCharSpacing, uint8_t, gap)
  PAROLA_SETTING(setInvert, bool, invert)
  PAROLA_SETTING(setPause, uint16_t, pause)
  PAROLA_SETTING(setFont, MD_MAX72XX::fontType_t *, font)
#undef PAROLA_SETTING
  void setTextBuffer(const char *text) { zone[0].text = text; }
  void setTextBuffer(uint8_t z, const char *text) { zone[z].text = text; }
  void setSpeed(uint16_t ms) { setSpeedInOut(ms, ms); }
  void setSpeed(uint8_t z, uint16_t ms) { setSpeedInOut(z, ms, ms); }
  void setSpeedInOut(uint16_t in, uint16_t out) {
    for (uint8_t i = 0; i < MAX_ZONES; i++) setSpeedInOut(i, in, out);
  }
  void setSpeedInOut(uint8_t z, uint16_t in, uint16_t out) {
    zone[z].speed = in;
    zone[z].speedOut = out;
  }
  // How many empty columns follow a text that scrolls out before the next may come in; 0 for as many as there are.
  void setScrollSpacing(uint16_t columns) {
    for (Zone &z : zone) z.apart = columns;
  }
  // Coming in and going out, the picture that goes over the text for PA_SPRITE: its columns, for each of its frames.
  void setSpriteData(const uint8_t *in, uint8_t inWidth, uint8_t inFrames, const uint8_t *out, uint8_t outWidth,
                     uint8_t outFrames) {
    for (uint8_t i = 0; i < MAX_ZONES; i++) setSpriteData(i, in, inWidth, inFrames, out, outWidth, outFrames);
  }
  void setSpriteData(uint8_t z, const uint8_t *in, uint8_t inWidth, uint8_t inFrames, const uint8_t *out,
                     uint8_t outWidth, uint8_t outFrames) {
    zone[z].comes = {in, inWidth, inFrames};
    zone[z].goes = {out, outWidth, outFrames};
  }
  void setTextEffect(textEffect_t in, textEffect_t out) {
    for (uint8_t i = 0; i < count; i++) setTextEffect(i, in, out);
  }
  void setTextEffect(uint8_t z, textEffect_t in, textEffect_t out) {
    zone[z].in = in == PA_NO_EFFECT ? PA_PRINT : in;
    zone[z].out = out;
  }
  void setZoneEffect(bool on, zoneEffect_t way) { setZoneEffect(0, on, way); }
  void setZoneEffect(uint8_t z, bool on, zoneEffect_t way) { (way == PA_FLIP_UD ? zone[z].flipped : zone[z].mirrored) = on; }
  bool getZoneEffect(uint8_t z, zoneEffect_t way) { return way == PA_FLIP_UD ? zone[z].flipped : zone[z].mirrored; }

  // A character of the sketch's own in place of one of the font's: how wide it is, and then its columns.
  void addChar(uint16_t code, const uint8_t *data) {
    for (uint8_t i = 0; i < count; i++) addChar(i, code, data);
  }
  bool addChar(uint8_t z, uint16_t code, const uint8_t *data) {
    if (z >= count || !code || !data) return false;
    for (Own *own = zone[z].own; own; own = own->next)
      if (own->code == code) return own->data = data, true;
    Own *own = (Own *)malloc(sizeof(Own));
    if (!own) return false;
    *own = {code, data, zone[z].own};
    zone[z].own = own;
    return true;
  }
  void delChar(uint16_t code) {
    for (uint8_t i = 0; i < count; i++) delChar(i, code);
  }
  bool delChar(uint8_t z, uint16_t code) {
    for (Own **at = &zone[z].own; *at; at = &(*at)->next)
      if ((*at)->code == code) {
        Own *gone = *at;
        *at = gone->next;
        free(gone);
        return true;
      }
    return false;
  }

  MD_MAX72XX::fontType_t *getFont(uint8_t z = 0) { return zone[z].font; }
  uint8_t getIntensity(uint8_t z = 0) { return zone[z].level; }
  uint8_t getCharSpacing(uint8_t z = 0) { return zone[z].gap; }
  uint16_t getSpeed(uint8_t z = 0) { return zone[z].speed; }
  uint16_t getSpeedIn(uint8_t z = 0) { return zone[z].speed; }
  uint16_t getSpeedOut(uint8_t z = 0) { return zone[z].speedOut; }
  uint16_t getScrollSpacing() { return zone[0].apart; }
  uint16_t getPause(uint8_t z = 0) { return zone[z].pause; }
  bool getInvert(uint8_t z = 0) { return zone[z].invert; }
  textPosition_t getTextAlignment(uint8_t z = 0) { return zone[z].align; }
  uint16_t getTextColumns(const char *text) { return getTextColumns(0, text); }
  uint16_t getTextColumns(uint8_t z, const char *text) { return widthOf(zone[z], text); }

  // Printed, it's there at once, with nothing moving. A new line starts over.
  size_t write(uint8_t c) { return write(&c, 1); }
  size_t write(const uint8_t *text, size_t size) {
    char said[33];
    size_t n = 0;
    for (size_t i = 0; i < size && n < sizeof said - 1; i++)
      if (text[i] >= ' ') said[n++] = text[i];
    said[n] = 0;
    if (!n) return size;
    Zone &z = zone[0];
    const char *was = z.text;
    z.text = said;
    leds.update(MD_MAX72XX::OFF);
    show(z, PA_PRINT, 0, 0, false);
    leds.update(MD_MAX72XX::ON);
    z.text = was;
    z.stage = DONE;
    return size;
  }

private:
  enum Stage : uint8_t { START, IN, HOLD, OUT, DONE };
  // The widest a character can be.
  static const uint8_t WIDEST = 16;
  struct Own {
    uint16_t code;
    const uint8_t *data;
    Own *next;
  };
  struct Sprite {
    const uint8_t *columns;
    uint8_t width, frames;
  };
  struct Zone {
    uint8_t first = 0, last = 0;
    const char *text = "";
    textPosition_t align = PA_LEFT;
    textEffect_t in = PA_PRINT, out = PA_NO_EFFECT;
    uint16_t speed = 10, speedOut = 10, pause = 0, apart = 0;
    uint8_t level = 7, gap = 1;
    bool invert = false, flipped = false, mirrored = false;
    Stage stage = DONE;
    uint16_t at = 0;
    uint32_t moved = 0;
    MD_MAX72XX::fontType_t *font = nullptr;
    Own *own = nullptr;
    Sprite comes = {}, goes = {};
  };
  Zone zone[MAX_ZONES];
  uint8_t count = 1;
  bool suspended = false, stepped = false;
  MD_MAX72XX leds;

  // A character's columns, and how many it has.
  uint8_t letter(const Zone &z, uint8_t c, uint8_t *buf) {
    for (const Own *own = z.own; own; own = own->next)
      if (own->code == c) {
        const uint8_t width = min(own->data[0], WIDEST);
        memcpy(buf, own->data + 1, width);
        return width;
      }
    leds.setFont(z.font);
    return leds.getChar(c, WIDEST, buf);
  }
  uint16_t widthOf(const Zone &z, const char *text) {
    uint16_t sum = 0;
    uint8_t buf[WIDEST];
    for (; *text; text++) {
      const uint8_t width = letter(z, *text, buf);
      if (width) sum += width + z.gap;
    }
    return sum ? sum - z.gap : 0;
  }

  // How many steps an effect takes.
  uint16_t steps(const Zone &z, textEffect_t e, uint16_t columns, uint16_t width) {
    switch (e) {
      case PA_NO_EFFECT:
      case PA_PRINT: return 0;
      // From one edge to where it rests, or from there to the other, or till there's room for the next.
      case PA_SCROLL_LEFT:
      case PA_SCROLL_RIGHT: {
        const int rest = left(z, columns, width, z.in);
        const int way = (e == PA_SCROLL_LEFT) == (z.stage == IN) ? columns - rest : rest + width;
        const int spare = z.stage == OUT && z.apart && z.apart < columns ? columns - z.apart : 0;
        return max(way - spare, 0);
      }
      case PA_SPRITE: {
        const Sprite &s = z.stage == OUT ? z.goes : z.comes;
        return s.columns ? columns + s.width : 0;
      }
      case PA_SCROLL_UP:
      case PA_SCROLL_DOWN:
      case PA_SCROLL_UP_LEFT:
      case PA_SCROLL_UP_RIGHT:
      case PA_SCROLL_DOWN_LEFT:
      case PA_SCROLL_DOWN_RIGHT:
      case PA_GROW_UP:
      case PA_GROW_DOWN:
      case PA_SCAN_HORIZ:
      case PA_SCAN_HORIZX:
      case PA_BLINDS:
      case PA_MESH: return 8;
      case PA_FADE: return z.level + 1;
      case PA_DISSOLVE:
      case PA_RANDOM: return 16;
      case PA_OPENING:
      case PA_OPENING_CURSOR:
      case PA_CLOSING:
      case PA_CLOSING_CURSOR: return columns / 2;
      default: return columns;
    }
  }
  // Where the text's left edge comes to rest, from the zone's own; scrolling, a long one stops with its far end in sight.
  int left(const Zone &z, uint16_t columns, uint16_t width, textEffect_t e) {
    if (width > columns) return e == PA_SCROLL_LEFT ? (int)columns - (int)width : 0;
    return z.align == PA_LEFT ? 0 : z.align == PA_RIGHT ? columns - width : (columns - width) / 2;
  }

  bool step(Zone &z) {
    if (z.stage == DONE) return true;
    if (suspended) return false;
    const uint32_t now = millis();
    if (z.stage != START && now - z.moved < (z.stage == HOLD ? z.pause : z.stage == OUT ? z.speedOut : z.speed)) return false;
    z.moved = now;
    stepped = true;
    const uint16_t columns = (z.last - z.first + 1) * 8;
    const uint16_t width = widthOf(z, z.text);
    if (z.stage == START) {
      z.stage = IN;
      z.at = 0;
    } else if (z.stage == HOLD) {
      if (z.out == PA_NO_EFFECT) return z.stage = DONE, true;
      z.stage = OUT;
      z.at = 0;
    }
    const bool out = z.stage == OUT;
    const textEffect_t e = out ? z.out : z.in;
    const uint16_t all = steps(z, e, columns, width);
    show(z, e, z.at, all, out);
    if (z.at++ < all) return false;
    z.stage = out ? DONE : HOLD;
    return z.stage == DONE;
  }

  // Draws a zone with effect `e` at step `at` of `all`. Going out, it's the same backwards, or on the same way for one
  // that moves.
  void show(const Zone &z, textEffect_t e, uint16_t at, uint16_t all, bool out) {
    const uint16_t columns = (z.last - z.first + 1) * 8;
    const uint16_t width = widthOf(z, z.text);
    const uint16_t shown = out ? all - at : at;
    int x = left(z, columns, width, out ? z.in : e);
    if (e == PA_SCROLL_LEFT) x += out ? -(int)at : (int)(all - at);
    else if (e == PA_SCROLL_RIGHT) x += out ? (int)at : (int)at - (int)all;
    int up = 0;
    const int away = all - shown;
    if (e == PA_SCROLL_UP || e == PA_SCROLL_UP_LEFT || e == PA_SCROLL_UP_RIGHT) up = out ? away : -away;
    if (e == PA_SCROLL_DOWN || e == PA_SCROLL_DOWN_LEFT || e == PA_SCROLL_DOWN_RIGHT) up = out ? -away : away;
    if (e == PA_SCROLL_UP_LEFT || e == PA_SCROLL_DOWN_LEFT) x += out ? -away : away;
    if (e == PA_SCROLL_UP_RIGHT || e == PA_SCROLL_DOWN_RIGHT) x += out ? away : -away;
    // Scrolling in, it pushes along whatever is still there of the one before.
    const bool pushes = !out && all && (e == PA_SCROLL_LEFT || e == PA_SCROLL_RIGHT);
    if (pushes && at)
      leds.transform(z.first, z.last, (e == PA_SCROLL_LEFT) != z.mirrored ? MD_MAX72XX::TSL : MD_MAX72XX::TSR);
    if (e == PA_FADE) leds.control(z.first, z.last, MD_MAX72XX::INTENSITY, min((int)shown, (int)z.level));

    const char *next = z.text;
    uint8_t buf[WIDEST];
    uint8_t size = 0, k = 0, wait = 0;
    // The text's columns in turn, those before the zone's edge going by unseen.
    for (int c = min(x, 0); c < (int)columns; c++) {
      uint8_t bits = 0;
      if (c >= x) {
        if (wait) wait--;
        else {
          while (k == size && *next) {
            size = letter(z, *next++, buf);
            k = 0;
          }
          if (k < size) {
            bits = buf[k++];
            if (k == size) wait = z.gap;
          }
        }
      }
      if (c < 0 || (pushes && (e == PA_SCROLL_LEFT ? c < x : c >= x + (int)width))) continue;
      if (e == PA_SPRITE) bits = passed(out ? z.goes : z.comes, bits, out ? c + 1 - (int)columns + at : at - c, at, out);
      else bits = seen(e, bits, c, columns, shown, all, up);
      if (z.invert) bits = ~bits;
      if (z.flipped) bits = turned(bits);
      leds.setColumn((uint16_t)(z.first * 8 + (z.mirrored ? c : columns - 1 - c)), bits);
    }
  }

  // What there is where column `i` of a sprite would be: it brings the text in behind it, and takes it away before it.
  static uint8_t passed(const Sprite &s, uint8_t bits, int i, uint16_t at, bool out) {
    if (i >= 0 && i < s.width) return pgm_read_byte(s.columns + at % s.frames * s.width + i);
    return (i < 0) == out ? bits : 0;
  }

  static uint8_t turned(uint8_t v) {
    uint8_t other = 0;
    for (uint8_t r = 0; r < 8; r++) other |= (v >> r & 1) << (7 - r);
    return other;
  }

  // What's seen of a column with `shown` of `all` steps done.
  uint8_t seen(textEffect_t e, uint8_t bits, uint16_t c, uint16_t columns, uint16_t shown, uint16_t all, int up) {
    if (up) return up > 0 ? (up < 8 ? bits >> up : 0) : (up > -8 ? bits << -up : 0);
    if (shown >= all) return bits;
    const uint16_t half = columns / 2;
    const uint16_t fromMiddle = c < half ? half - 1 - c : c - half;
    const uint8_t rows = 0xff >> (8 - min(shown, (uint16_t)8));
    switch (e) {
      case PA_WIPE:
      case PA_SLICE: return c < shown ? bits : 0;
      case PA_WIPE_CURSOR: return c < shown ? bits : c == shown ? 0xff : 0;
      case PA_OPENING: return fromMiddle < shown ? bits : 0;
      case PA_OPENING_CURSOR: return fromMiddle < shown ? bits : fromMiddle == shown ? 0xff : 0;
      case PA_CLOSING: return half - 1 - fromMiddle < shown ? bits : 0;
      case PA_CLOSING_CURSOR: return half - 1 - fromMiddle < shown ? bits : half - 1 - fromMiddle == shown ? 0xff : 0;
      // One line of it at a time, or all but one.
      case PA_SCAN_VERT: return c == shown ? bits : 0;
      case PA_SCAN_VERTX: return c == shown ? 0 : bits;
      case PA_SCAN_HORIZ: return bits & 1 << shown;
      case PA_SCAN_HORIZX: return bits & ~(1 << shown);
      case PA_BLINDS: return (c & 7) < shown ? bits : 0;
      case PA_GROW_DOWN: return bits & rows;
      case PA_GROW_UP: return bits & (uint8_t)~(0xff >> min(shown, (uint16_t)8));
      case PA_MESH: return c & 1 ? bits >> (all - shown) : bits << (all - shown);
      case PA_DISSOLVE:
      case PA_RANDOM: {
        uint8_t kept = 0;
        for (uint8_t r = 0; r < 8; r++)
          if ((c * 7 + r * 11 + c * r * 3) % 16 < shown) kept |= bits & 1 << r;
        return kept;
      }
      default: return bits;
    }
  }
};
