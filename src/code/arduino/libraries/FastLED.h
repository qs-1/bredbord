// Strips, sticks and rings of WS2812 LEDs. Written for Bredbord, with the part of the FastLED library that most
// sketches use. The colours are an array of the sketch's own, which show() sends.
#pragma once
#include <Arduino.h>
#include "BredbordPixels.h"

#define FASTLED_VERSION 3007000
// Its names aren't in a namespace of their own, which it leaves to be said.
#define FASTLED_USING_NAMESPACE
#define FASTLED_NAMESPACE_BEGIN
#define FASTLED_NAMESPACE_END
#define FL_PROGMEM PROGMEM

// ---- arithmetic on bytes ----

typedef uint8_t fract8;
typedef uint16_t accum88;

static inline uint8_t scale8(uint8_t i, fract8 scale) { return (i * (1 + (uint16_t)scale)) >> 8; }
// The same, but never down to nothing unless it's scaled by nothing.
static inline uint8_t scale8_video(uint8_t i, fract8 scale) {
  return (((uint16_t)i * scale) >> 8) + (i && scale ? 1 : 0);
}
static inline uint8_t qadd8(uint8_t a, uint8_t b) { uint16_t t = a + b; return t > 255 ? 255 : t; }
static inline uint8_t qsub8(uint8_t a, uint8_t b) { return a > b ? a - b : 0; }
static inline uint8_t qmul8(uint8_t a, uint8_t b) { uint16_t t = a * b; return t > 255 ? 255 : t; }
static inline uint8_t add8(uint8_t a, uint8_t b) { return a + b; }
static inline uint8_t sub8(uint8_t a, uint8_t b) { return a - b; }
static inline uint8_t mod8(uint8_t a, uint8_t m) { return a % m; }
static inline uint8_t addmod8(uint8_t a, uint8_t b, uint8_t m) { return (uint8_t)(a + b) % m; }
static inline uint8_t abs8(int8_t i) { return i < 0 ? -i : i; }
static inline uint8_t dim8_raw(uint8_t x) { return scale8(x, x); }
static inline uint8_t dim8_video(uint8_t x) { return scale8_video(x, x); }
static inline uint8_t brighten8_raw(uint8_t x) { return 255 - dim8_raw(255 - x); }
static inline uint8_t lerp8by8(uint8_t a, uint8_t b, fract8 f) {
  return b > a ? a + scale8(b - a, f) : a - scale8(a - b, f);
}
static inline uint8_t blend8(uint8_t a, uint8_t b, uint8_t f) {
  return ((uint16_t)a * (255 - f) + (uint16_t)b * f + 255) >> 8;
}
static inline uint16_t scale16(uint16_t i, uint16_t scale) { return ((uint32_t)i * (1 + (uint32_t)scale)) >> 16; }
static inline uint16_t scale16by8(uint16_t i, fract8 scale) { return ((uint32_t)i * (1 + (uint16_t)scale)) >> 8; }
static inline uint8_t map8(uint8_t in, uint8_t from, uint8_t to) { return from + scale8(in, to - from); }

static inline uint16_t lerp16by16(uint16_t a, uint16_t b, uint16_t f) {
  return b > a ? a + scale16(b - a, f) : a - scale16(a - b, f);
}
static inline uint8_t avg8(uint8_t a, uint8_t b) { return ((uint16_t)a + b) >> 1; }
static inline uint16_t avg16(uint16_t a, uint16_t b) { return ((uint32_t)a + b) >> 1; }
static inline uint8_t mul8(uint8_t a, uint8_t b) { return a * b; }
static inline uint8_t sqrt16(uint16_t x) { return sqrt((float)x); }
static inline void nscale8x3(uint8_t &r, uint8_t &g, uint8_t &b, fract8 scale) {
  r = scale8(r, scale); g = scale8(g, scale); b = scale8(b, scale);
}
static inline void nscale8x3_video(uint8_t &r, uint8_t &g, uint8_t &b, fract8 scale) {
  r = scale8_video(r, scale); g = scale8_video(g, scale); b = scale8_video(b, scale);
}

static uint16_t rand16seed = 1337;
static inline uint16_t random16() { return rand16seed = rand16seed * 2053 + 13849; }
static inline uint16_t random16(uint16_t lim) { return ((uint32_t)random16() * lim) >> 16; }
static inline uint16_t random16(uint16_t min, uint16_t lim) { return min + random16(lim - min); }
static inline uint8_t random8() { uint16_t r = random16(); return (uint8_t)r + (uint8_t)(r >> 8); }
static inline uint8_t random8(uint8_t lim) { return (random8() * lim) >> 8; }
static inline uint8_t random8(uint8_t min, uint8_t lim) { return min + random8(lim - min); }
static inline void random16_set_seed(uint16_t seed) { rand16seed = seed; }
static inline uint16_t random16_get_seed() { return rand16seed; }
static inline void random16_add_entropy(uint16_t e) { rand16seed += e; }

static inline int16_t sin16(uint16_t theta) { return 32767 * sin(theta * (float)(2 * PI / 65536)); }
static inline int16_t cos16(uint16_t theta) { return sin16(theta + 16384); }
// A quarter of a sine wave, in 16 steps with straight lines between.
static const uint8_t bredbordSine[17] PROGMEM = {0, 12, 25, 37, 49, 60, 71, 81, 90, 98, 106, 112, 117, 122, 125, 127, 127};
static inline uint8_t sin8(uint8_t theta) {
  uint8_t at = theta & 63;
  if (theta & 64) at = 64 - at;
  uint8_t i = at >> 2, a = pgm_read_byte(&bredbordSine[i]);
  uint8_t y = i < 16 ? a + (((pgm_read_byte(&bredbordSine[i + 1]) - a) * (at & 3) + 2) >> 2) : a;
  return theta & 128 ? 128 - y : 128 + y;
}
static inline uint8_t cos8(uint8_t theta) { return sin8(theta + 64); }
static inline uint8_t triwave8(uint8_t in) { return (in & 128 ? 255 - in : in) << 1; }
static inline uint8_t ease8InOutCubic(fract8 i) {
  uint8_t ii = scale8(i, i), iii = scale8(ii, i);
  uint16_t r = 3 * (uint16_t)ii - 2 * (uint16_t)iii;
  return r & 0x100 ? 255 : r;
}
static inline uint8_t ease8InOutQuad(fract8 i) {
  uint8_t j = i & 0x80 ? 255 - i : i, jj2 = scale8(j, j) << 1;
  return i & 0x80 ? 255 - jj2 : jj2;
}
static inline uint8_t quadwave8(uint8_t in) { return ease8InOutQuad(triwave8(in)); }
static inline uint8_t cubicwave8(uint8_t in) { return ease8InOutCubic(triwave8(in)); }
static inline uint8_t squarewave8(uint8_t in, uint8_t width = 128) { return in < width || width == 255 ? 255 : 0; }
static inline uint8_t ease8InOutApprox(fract8 i) { return ease8InOutCubic(i); }

// ---- noise: hills and valleys that never repeat for long ----

static const uint8_t bredbordShuffle[256] PROGMEM = {
  175, 167, 241, 94, 89, 138, 252, 55, 34, 92, 152, 170, 209, 69, 181, 15, 45, 204, 137, 58,
  4, 150, 254, 240, 128, 164, 100, 33, 9, 205, 216, 191, 157, 31, 136, 156, 187, 233, 169, 193,
  208, 124, 61, 197, 201, 130, 108, 219, 140, 63, 198, 98, 188, 168, 93, 99, 87, 120, 2, 247,
  127, 54, 86, 90, 101, 96, 184, 244, 74, 123, 1, 126, 192, 73, 213, 226, 221, 50, 36, 47,
  253, 7, 234, 97, 91, 145, 106, 79, 46, 239, 37, 107, 212, 119, 230, 211, 22, 154, 214, 166,
  10, 82, 236, 113, 186, 151, 38, 112, 28, 249, 147, 141, 12, 133, 149, 185, 232, 16, 248, 179,
  122, 17, 196, 67, 95, 139, 118, 134, 228, 143, 129, 131, 194, 161, 243, 11, 255, 210, 202, 144,
  224, 27, 18, 190, 182, 203, 116, 171, 173, 178, 135, 117, 102, 80, 0, 75, 183, 251, 200, 44,
  111, 49, 222, 13, 155, 29, 57, 88, 225, 235, 238, 199, 218, 42, 40, 110, 142, 70, 163, 39,
  114, 153, 227, 189, 207, 35, 71, 76, 158, 165, 3, 14, 60, 220, 56, 59, 180, 68, 5, 30,
  159, 41, 65, 176, 78, 72, 195, 177, 64, 48, 21, 24, 245, 8, 62, 246, 52, 20, 103, 125,
  215, 206, 132, 229, 23, 109, 84, 85, 174, 160, 237, 51, 53, 242, 115, 148, 121, 81, 32, 26,
  19, 104, 105, 6, 43, 250, 146, 83, 223, 25, 231, 217, 162, 172, 66, 77};
// Every whole number has a slope of its own, by chance, and between them they run into one another. What's between is
// given in 16384ths; so is what comes out, from about -16384 to 16384.
static inline int32_t bredbordSlope(uint8_t which, int16_t x, int16_t y, int16_t z) {
  which &= 15;
  const int32_t a = which & 8 ? y : x, b = which < 4 ? y : which == 12 || which == 14 ? x : z;
  return (which & 1 ? -a : a) + (which & 2 ? -b : b);
}
static inline int32_t bredbordNoise(uint8_t X, int16_t x, uint8_t Y, int16_t y, uint8_t Z, int16_t z) {
  const int16_t ONE = 16384;
  const auto mix = [](uint8_t i) { return pgm_read_byte(&bredbordShuffle[i]); };
  const auto eased = [](int32_t t) { return (t * t >> 14) * (3 * 16384L - 2 * t) >> 14; };
  const auto between = [](int32_t a, int32_t b, int32_t f) { return a + ((b - a) * f >> 14); };
  const int32_t fx = eased(x), fy = eased(y);
  int32_t layers[2] = {};
  for (uint8_t k = 0; k <= (z > 0); k++) {
    int32_t lines[2];
    for (uint8_t j = 0; j < 2; j++) {
      const uint8_t row = mix(mix(Z + k) + Y + j);
      lines[j] = between(bredbordSlope(mix(row + X), x, y - j * ONE, z - k * ONE),
                         bredbordSlope(mix(row + X + 1), x - ONE, y - j * ONE, z - k * ONE), fx);
    }
    layers[k] = between(lines[0], lines[1], fy);
  }
  return z > 0 ? between(layers[0], layers[1], eased(z)) : layers[0];
}
// 256 from one whole number to the next, and 0 to 255 comes out.
static inline uint8_t inoise8(uint16_t x, uint16_t y, uint16_t z) {
  const int16_t n = bredbordNoise(x >> 8, (x & 255) << 6, y >> 8, (y & 255) << 6, z >> 8, (z & 255) << 6) >> 7;
  return constrain(n + 128, 0, 255);
}
static inline uint8_t inoise8(uint16_t x, uint16_t y) { return inoise8(x, y, 0); }
static inline uint8_t inoise8(uint16_t x) { return inoise8(x, 0x4D80, 0); }
// The same with 65536 to a whole number, and up to 65535.
static inline uint16_t inoise16(uint32_t x, uint32_t y, uint32_t z) {
  const int32_t n = bredbordNoise(x >> 16, (x & 0xFFFF) >> 2, y >> 16, (y & 0xFFFF) >> 2, z >> 16, (z & 0xFFFF) >> 2);
  return constrain(2 * n + 32768, 0, 65535);
}
static inline uint16_t inoise16(uint32_t x, uint32_t y) { return inoise16(x, y, 0); }
static inline uint16_t inoise16(uint32_t x) { return inoise16(x, 0x4D8000, 0); }

// ---- things that go by the clock ----

static inline uint16_t beat88(accum88 bpm88, uint32_t base = 0) { return ((millis() - base) * bpm88 * 280) >> 16; }
static inline uint16_t beat16(accum88 bpm, uint32_t base = 0) { return beat88(bpm < 256 ? bpm << 8 : bpm, base); }
static inline uint8_t beat8(accum88 bpm, uint32_t base = 0) { return beat16(bpm, base) >> 8; }
static inline uint8_t beatsin8(accum88 bpm, uint8_t low = 0, uint8_t high = 255, uint32_t base = 0,
                               uint8_t phase = 0) {
  return low + scale8(sin8(beat8(bpm, base) + phase), high - low);
}
static inline uint16_t beatsin16(accum88 bpm, uint16_t low = 0, uint16_t high = 65535, uint32_t base = 0,
                                 uint16_t phase = 0) {
  uint16_t wave = sin16(beat16(bpm, base) + phase) + 32768;
  return low + scale16(wave, high - low);
}
static inline uint16_t beatsin88(accum88 bpm88, uint16_t low = 0, uint16_t high = 65535, uint32_t base = 0,
                                 uint16_t phase = 0) {
  uint16_t wave = sin16(beat88(bpm88, base) + phase) + 32768;
  return low + scale16(wave, high - low);
}

class CEveryNMillis {
public:
  CEveryNMillis(uint32_t period) : period(period), last(millis()) {}
  void setPeriod(uint32_t p) { period = p; }
  void reset() { last = millis(); }
  bool ready() {
    if (millis() - last < period) return false;
    last = millis();
    return true;
  }
  operator bool() { return ready(); }
  uint32_t getPeriod() const { return period; }
  uint32_t getElapsed() const { return millis() - last; }
  uint32_t getRemaining() const { return period - getElapsed(); }

private:
  uint32_t period, last;
};
typedef CEveryNMillis CEveryNMilliseconds;
class CEveryNSeconds : public CEveryNMillis {
public:
  CEveryNSeconds(uint32_t seconds) : CEveryNMillis(seconds * 1000) {}
  void setPeriod(uint32_t seconds) { CEveryNMillis::setPeriod(seconds * 1000); }
};
#define FASTLED_JOIN2(a, b) a##b
#define FASTLED_JOIN(a, b) FASTLED_JOIN2(a, b)
#define EVERY_N_MILLIS_I(NAME, N) static CEveryNMillis NAME(N); if (NAME)
#define EVERY_N_MILLISECONDS_I(NAME, N) EVERY_N_MILLIS_I(NAME, N)
#define EVERY_N_MILLIS(N) EVERY_N_MILLIS_I(FASTLED_JOIN(every, __COUNTER__), N)
#define EVERY_N_MILLISECONDS(N) EVERY_N_MILLIS(N)
#define EVERY_N_SECONDS_I(NAME, N) static CEveryNSeconds NAME(N); if (NAME)
#define EVERY_N_SECONDS(N) EVERY_N_SECONDS_I(FASTLED_JOIN(every, __COUNTER__), N)
#define EVERY_N_MINUTES(N) EVERY_N_SECONDS((N) * 60UL)
#define EVERY_N_HOURS(N) EVERY_N_SECONDS((N) * 3600UL)

// ---- colours ----

typedef enum {
  HUE_RED = 0, HUE_ORANGE = 32, HUE_YELLOW = 64, HUE_GREEN = 96,
  HUE_AQUA = 128, HUE_BLUE = 160, HUE_PURPLE = 192, HUE_PINK = 224
} HSVHue;

struct CHSV {
  union { struct { union { uint8_t hue; uint8_t h; }; union { uint8_t sat; uint8_t s; }; union { uint8_t val; uint8_t v; }; }; uint8_t raw[3]; };
  CHSV() {}
  CHSV(uint8_t h, uint8_t s, uint8_t v) : hue(h), sat(s), val(v) {}
  CHSV &setHSV(uint8_t h, uint8_t s, uint8_t v) { return *this = CHSV(h, s, v); }
};

struct CRGB;
static inline void hsv2rgb_rainbow(const CHSV &hsv, CRGB &rgb);

struct CRGB {
  union { struct { union { uint8_t r; uint8_t red; }; union { uint8_t g; uint8_t green; }; union { uint8_t b; uint8_t blue; }; }; uint8_t raw[3]; };

  CRGB() {}
  constexpr CRGB(uint8_t r, uint8_t g, uint8_t b) : r(r), g(g), b(b) {}
  constexpr CRGB(uint32_t c) : r(c >> 16), g(c >> 8), b(c) {}
  CRGB(const CHSV &hsv) { hsv2rgb_rainbow(hsv, *this); }
  CRGB &operator=(const CRGB &) = default;
  constexpr CRGB(const CRGB &) = default;
  CRGB &operator=(uint32_t c) { r = c >> 16; g = c >> 8; b = c; return *this; }
  CRGB &operator=(const CHSV &hsv) { hsv2rgb_rainbow(hsv, *this); return *this; }
  CRGB &setRGB(uint8_t nr, uint8_t ng, uint8_t nb) { r = nr; g = ng; b = nb; return *this; }
  CRGB &setHSV(uint8_t h, uint8_t s, uint8_t v) { hsv2rgb_rainbow(CHSV(h, s, v), *this); return *this; }
  CRGB &setHue(uint8_t h) { return setHSV(h, 255, 255); }
  CRGB &setColorCode(uint32_t c) { return *this = c; }

  uint8_t &operator[](uint8_t x) { return raw[x]; }
  const uint8_t &operator[](uint8_t x) const { return raw[x]; }
  explicit operator bool() const { return r || g || b; }
  explicit operator uint32_t() const { return 0xFF000000 | (uint32_t)r << 16 | (uint32_t)g << 8 | b; }

  CRGB &operator+=(const CRGB &o) { r = qadd8(r, o.r); g = qadd8(g, o.g); b = qadd8(b, o.b); return *this; }
  CRGB &operator-=(const CRGB &o) { r = qsub8(r, o.r); g = qsub8(g, o.g); b = qsub8(b, o.b); return *this; }
  CRGB &addToRGB(uint8_t d) { return *this += CRGB(d, d, d); }
  CRGB &subtractFromRGB(uint8_t d) { return *this -= CRGB(d, d, d); }
  CRGB &operator*=(uint8_t d) { r = qmul8(r, d); g = qmul8(g, d); b = qmul8(b, d); return *this; }
  CRGB &operator/=(uint8_t d) { r /= d; g /= d; b /= d; return *this; }
  CRGB &operator>>=(uint8_t d) { r >>= d; g >>= d; b >>= d; return *this; }
  CRGB &operator%=(uint8_t scale) { return nscale8_video(scale); }
  CRGB &operator|=(const CRGB &o) { r = max(r, o.r); g = max(g, o.g); b = max(b, o.b); return *this; }
  CRGB &operator&=(const CRGB &o) { r = min(r, o.r); g = min(g, o.g); b = min(b, o.b); return *this; }
  CRGB operator-() const { return CRGB(255 - r, 255 - g, 255 - b); }
  CRGB &nscale8(uint8_t s) { return nscale8(CRGB(s, s, s)); }
  CRGB &nscale8(const CRGB &s) { r = ::scale8(r, s.r); g = ::scale8(g, s.g); b = ::scale8(b, s.b); return *this; }
  CRGB &nscale8_video(uint8_t s) {
    r = scale8_video(r, s); g = scale8_video(g, s); b = scale8_video(b, s); return *this;
  }
  CRGB &fadeLightBy(uint8_t by) { return nscale8_video(255 - by); }
  CRGB &fadeToBlackBy(uint8_t by) { return nscale8(255 - by); }
  CRGB scale8(uint8_t s) const { CRGB c = *this; return c.nscale8(s); }
  uint8_t getLuma() const { return ::scale8(r, 54) + ::scale8(g, 183) + ::scale8(b, 18); }
  uint8_t getAverageLight() const { return ::scale8(r, 85) + ::scale8(g, 85) + ::scale8(b, 85); }
  void maximizeBrightness(uint8_t limit = 255) {
    uint8_t most = max(r, max(g, b));
    if (!most) return;
    uint16_t factor = ((uint16_t)limit * 256) / most;
    r = (r * (uint32_t)factor) >> 8; g = (g * (uint32_t)factor) >> 8; b = (b * (uint32_t)factor) >> 8;
  }
  CRGB lerp8(const CRGB &o, fract8 f) const {
    return CRGB(lerp8by8(r, o.r, f), lerp8by8(g, o.g, f), lerp8by8(b, o.b, f));
  }

  typedef enum {
    AliceBlue = 0xF0F8FF, Amethyst = 0x9966CC, AntiqueWhite = 0xFAEBD7, Aqua = 0x00FFFF, Aquamarine = 0x7FFFD4,
    Azure = 0xF0FFFF, Beige = 0xF5F5DC, Bisque = 0xFFE4C4, Black = 0x000000, BlanchedAlmond = 0xFFEBCD,
    Blue = 0x0000FF, BlueViolet = 0x8A2BE2, Brown = 0xA52A2A, BurlyWood = 0xDEB887, CadetBlue = 0x5F9EA0,
    Chartreuse = 0x7FFF00, Chocolate = 0xD2691E, Coral = 0xFF7F50, CornflowerBlue = 0x6495ED, Cornsilk = 0xFFF8DC,
    Crimson = 0xDC143C, Cyan = 0x00FFFF, DarkBlue = 0x00008B, DarkCyan = 0x008B8B, DarkGoldenrod = 0xB8860B,
    DarkGray = 0xA9A9A9, DarkGrey = 0xA9A9A9, DarkGreen = 0x006400, DarkKhaki = 0xBDB76B, DarkMagenta = 0x8B008B,
    DarkOliveGreen = 0x556B2F, DarkOrange = 0xFF8C00, DarkOrchid = 0x9932CC, DarkRed = 0x8B0000,
    DarkSalmon = 0xE9967A, DarkSeaGreen = 0x8FBC8F, DarkSlateBlue = 0x483D8B, DarkSlateGray = 0x2F4F4F,
    DarkTurquoise = 0x00CED1, DarkViolet = 0x9400D3, DeepPink = 0xFF1493, DeepSkyBlue = 0x00BFFF, DimGray = 0x696969,
    DodgerBlue = 0x1E90FF, FairyLight = 0xFFE42D, FireBrick = 0xB22222, FloralWhite = 0xFFFAF0,
    ForestGreen = 0x228B22, Fuchsia = 0xFF00FF, Gainsboro = 0xDCDCDC, GhostWhite = 0xF8F8FF, Gold = 0xFFD700,
    Goldenrod = 0xDAA520, Gray = 0x808080, Grey = 0x808080, Green = 0x008000, GreenYellow = 0xADFF2F,
    Honeydew = 0xF0FFF0, HotPink = 0xFF69B4, IndianRed = 0xCD5C5C, Indigo = 0x4B0082, Ivory = 0xFFFFF0,
    Khaki = 0xF0E68C, Lavender = 0xE6E6FA, LavenderBlush = 0xFFF0F5, LawnGreen = 0x7CFC00, LemonChiffon = 0xFFFACD,
    LightBlue = 0xADD8E6, LightCoral = 0xF08080, LightCyan = 0xE0FFFF, LightGreen = 0x90EE90, LightGrey = 0xD3D3D3,
    LightPink = 0xFFB6C1, LightSalmon = 0xFFA07A, LightSeaGreen = 0x20B2AA, LightSkyBlue = 0x87CEFA,
    LightYellow = 0xFFFFE0, Lime = 0x00FF00, LimeGreen = 0x32CD32, Linen = 0xFAF0E6, Magenta = 0xFF00FF,
    Maroon = 0x800000, MediumAquamarine = 0x66CDAA, MediumBlue = 0x0000CD, MediumOrchid = 0xBA55D3, MediumPurple = 0x9370DB,
    MediumSeaGreen = 0x3CB371, MediumSpringGreen = 0x00FA9A, MediumTurquoise = 0x48D1CC, MediumVioletRed = 0xC71585,
    MidnightBlue = 0x191970, MintCream = 0xF5FFFA, MistyRose = 0xFFE4E1, Moccasin = 0xFFE4B5, NavajoWhite = 0xFFDEAD,
    Navy = 0x000080, OldLace = 0xFDF5E6, Olive = 0x808000, OliveDrab = 0x6B8E23, Orange = 0xFFA500,
    OrangeRed = 0xFF4500, Orchid = 0xDA70D6, PaleGreen = 0x98FB98, PaleTurquoise = 0xAFEEEE, PapayaWhip = 0xFFEFD5,
    PeachPuff = 0xFFDAB9, Peru = 0xCD853F, Pink = 0xFFC0CB, Plaid = 0xCC5533, Plum = 0xDDA0DD, PowderBlue = 0xB0E0E6,
    Purple = 0x800080, Red = 0xFF0000, RosyBrown = 0xBC8F8F, RoyalBlue = 0x4169E1, SaddleBrown = 0x8B4513,
    Salmon = 0xFA8072, SandyBrown = 0xF4A460, SeaGreen = 0x2E8B57, Seashell = 0xFFF5EE, Sienna = 0xA0522D,
    Silver = 0xC0C0C0, SkyBlue = 0x87CEEB, SlateBlue = 0x6A5ACD, SlateGray = 0x708090, Snow = 0xFFFAFA,
    SpringGreen = 0x00FF7F, SteelBlue = 0x4682B4, Tan = 0xD2B48C, Teal = 0x008080, Thistle = 0xD8BFD8,
    Tomato = 0xFF6347, Turquoise = 0x40E0D0, Violet = 0xEE82EE, Wheat = 0xF5DEB3, White = 0xFFFFFF,
    WhiteSmoke = 0xF5F5F5, Yellow = 0xFFFF00, YellowGreen = 0x9ACD32
  } HTMLColorCode;
  CRGB(HTMLColorCode c) : CRGB((uint32_t)c) {}
  CRGB &operator=(HTMLColorCode c) { return *this = (uint32_t)c; }
};
static inline bool operator==(const CRGB &a, const CRGB &b) { return a.r == b.r && a.g == b.g && a.b == b.b; }
static inline bool operator!=(const CRGB &a, const CRGB &b) { return !(a == b); }
static inline CRGB operator+(CRGB a, const CRGB &b) { return a += b; }
static inline CRGB operator-(CRGB a, const CRGB &b) { return a -= b; }
static inline CRGB operator*(CRGB a, uint8_t d) { return a *= d; }
static inline CRGB operator/(CRGB a, uint8_t d) { return a /= d; }
static inline CRGB operator%(CRGB a, uint8_t s) { return a %= s; }

// Round the hues with as much yellow as there is green, as a rainbow looks: red, orange, yellow, green, aqua, blue,
// purple and pink, 32 apart.
static inline void hsv2rgb_rainbow(const CHSV &hsv, CRGB &rgb) {
  uint8_t offset = (hsv.hue & 31) << 3, third = scale8(offset, 85), two = scale8(offset, 170), r, g, b;
  switch (hsv.hue >> 5) {
    case 0: r = 255 - third; g = third; b = 0; break;
    case 1: r = 171; g = 85 + third; b = 0; break;
    case 2: r = 171 - two; g = 170 + third; b = 0; break;
    case 3: r = 0; g = 255 - third; b = third; break;
    case 4: r = 0; g = 171 - two; b = 85 + two; break;
    case 5: r = third; g = 0; b = 255 - third; break;
    case 6: r = 85 + third; g = 0; b = 171 - third; break;
    default: r = 170 + third; g = 0; b = 85 - third;
  }
  if (hsv.sat == 0) r = g = b = 255;
  else if (hsv.sat != 255) {
    uint8_t white = scale8_video(255 - hsv.sat, 255 - hsv.sat), rest = 255 - white;
    r = scale8(r, rest) + white; g = scale8(g, rest) + white; b = scale8(b, rest) + white;
  }
  if (hsv.val != 255) {
    uint8_t v = scale8_video(hsv.val, hsv.val);
    r = scale8(r, v); g = scale8(g, v); b = scale8(b, v);
  }
  rgb.r = r; rgb.g = g; rgb.b = b;
}
// Round the hues in even steps from one colour to the next: for hues 0 to 191.
static inline void hsv2rgb_spectrum(const CHSV &hsv, CRGB &rgb) {
  uint8_t hue = scale8(hsv.hue, 191), part = (hue & 63) << 2;
  uint8_t floor = scale8(hsv.val, 255 - hsv.sat), over = hsv.val - floor;
  uint8_t up = floor + scale8(part, over), down = floor + scale8(255 - part, over);
  if (hue < 64) rgb = CRGB(down, up, floor);
  else if (hue < 128) rgb = CRGB(floor, down, up);
  else rgb = CRGB(up, floor, down);
}

static inline CRGB &nblend(CRGB &a, const CRGB &b, fract8 f) {
  a.r = blend8(a.r, b.r, f); a.g = blend8(a.g, b.g, f); a.b = blend8(a.b, b.b, f);
  return a;
}
static inline void nblend(CRGB *a, const CRGB *b, uint16_t n, fract8 f) { while (n--) nblend(*a++, *b++, f); }
static inline CRGB blend(const CRGB &a, const CRGB &b, fract8 f) { CRGB c = a; return nblend(c, b, f); }
static inline void fill_solid(CRGB *leds, int n, const CRGB &c) { while (n-- > 0) *leds++ = c; }
static inline void fill_rainbow(CRGB *leds, int n, uint8_t hue, uint8_t step = 5) {
  for (; n-- > 0; hue += step) *leds++ = CHSV(hue, 240, 255);
}
// Once round all the hues, so that the last meets the first: for a ring.
static inline void fill_rainbow_circular(CRGB *leds, int n, uint8_t hue, bool reversed = false) {
  for (int i = 0; i < n; i++) leds[i] = CHSV(hue + (reversed ? -1 : 1) * (int)((uint32_t)i * 256 / n), 240, 255);
}
static inline void fill_gradient_RGB(CRGB *leds, uint16_t n, const CRGB &a, const CRGB &b) {
  for (uint16_t i = 0; i < n; i++) leds[i] = a.lerp8(b, n > 1 ? (uint32_t)i * 255 / (n - 1) : 0);
}
static inline void fill_gradient_RGB(CRGB *leds, uint16_t from, CRGB a, uint16_t to, CRGB b) {
  if (to >= from) fill_gradient_RGB(leds + from, to - from + 1, a, b);
  else fill_gradient_RGB(leds + to, from - to + 1, b, a);
}
static inline void fill_gradient_RGB(CRGB *leds, uint16_t n, const CRGB &a, const CRGB &b, const CRGB &c) {
  uint16_t half = n / 2;
  fill_gradient_RGB(leds, 0, a, half, b);
  fill_gradient_RGB(leds, half, b, n - 1, c);
}
static inline void fill_gradient_RGB(CRGB *leds, uint16_t n, const CRGB &a, const CRGB &b, const CRGB &c,
                                     const CRGB &d) {
  uint16_t third = n / 3, two = n * 2UL / 3;
  fill_gradient_RGB(leds, 0, a, third, b);
  fill_gradient_RGB(leds, third, b, two, c);
  fill_gradient_RGB(leds, two, c, n - 1, d);
}
// Which way round the hues to go from one to another.
typedef enum { FORWARD_HUES, BACKWARD_HUES, SHORTEST_HUES, LONGEST_HUES } TGradientDirectionCode;
static inline void fill_gradient(CRGB *leds, uint16_t n, CHSV a, CHSV b, TGradientDirectionCode way = SHORTEST_HUES) {
  // Black, white and the greys have no hue to go to or from.
  if (!b.sat || !b.val) b.hue = a.hue;
  if (!a.sat || !a.val) a.hue = b.hue;
  int16_t turn = (uint8_t)(b.hue - a.hue);
  bool back = way == BACKWARD_HUES || (way == SHORTEST_HUES && turn > 127) || (way == LONGEST_HUES && turn < 128);
  if (turn && back) turn -= 256;
  for (uint16_t i = 0; i < n; i++) {
    uint8_t f = n > 1 ? (uint32_t)i * 255 / (n - 1) : 0;
    leds[i] = CHSV(a.hue + (int32_t)turn * f / 255, lerp8by8(a.sat, b.sat, f), lerp8by8(a.val, b.val, f));
  }
}
static inline void fill_gradient(CRGB *leds, uint16_t from, const CHSV &a, uint16_t to, const CHSV &b,
                                 TGradientDirectionCode way = SHORTEST_HUES) {
  if (to >= from) return fill_gradient(leds + from, to - from + 1, a, b, way);
  // Counted from the other end, forward is backward.
  if (way == FORWARD_HUES || way == BACKWARD_HUES) way = way == FORWARD_HUES ? BACKWARD_HUES : FORWARD_HUES;
  fill_gradient(leds + to, from - to + 1, b, a, way);
}
static inline void fill_gradient(CRGB *leds, uint16_t n, const CHSV &a, const CHSV &b, const CHSV &c,
                                 TGradientDirectionCode way = SHORTEST_HUES) {
  uint16_t half = n / 2;
  fill_gradient(leds, 0, a, half, b, way);
  fill_gradient(leds, half, b, n - 1, c, way);
}
static inline void fill_gradient(CRGB *leds, uint16_t n, const CHSV &a, const CHSV &b, const CHSV &c, const CHSV &d,
                                 TGradientDirectionCode way = SHORTEST_HUES) {
  uint16_t third = n / 3, two = n * 2UL / 3;
  fill_gradient(leds, 0, a, third, b, way);
  fill_gradient(leds, third, b, two, c, way);
  fill_gradient(leds, two, c, n - 1, d, way);
}
static inline void fadeToBlackBy(CRGB *leds, uint16_t n, uint8_t by) { while (n--) (leds++)->nscale8(255 - by); }
static inline void fadeLightBy(CRGB *leds, uint16_t n, uint8_t by) { while (n--) (leds++)->nscale8_video(255 - by); }
static inline void fade_raw(CRGB *leds, uint16_t n, uint8_t by) { fadeToBlackBy(leds, n, by); }
static inline void nscale8(CRGB *leds, uint16_t n, uint8_t s) { while (n--) (leds++)->nscale8(s); }
static inline void nscale8_video(CRGB *leds, uint16_t n, uint8_t s) { while (n--) (leds++)->nscale8_video(s); }
static inline void blur1d(CRGB *leds, uint16_t n, fract8 by) {
  uint8_t keep = 255 - by, seep = by >> 1;
  CRGB carry(0, 0, 0);
  for (uint16_t i = 0; i < n; i++) {
    CRGB now = leds[i], part = now;
    part.nscale8(seep);
    now.nscale8(keep);
    now += carry;
    if (i) leds[i - 1] += part;
    leds[i] = now;
    carry = part;
  }
}

// Where in the array the LED at a place on a matrix is, which the sketch says if it uses blur2d.
uint16_t XY(uint8_t x, uint8_t y);
static inline void blur2d(CRGB *leds, uint8_t width, uint8_t height, fract8 by) {
  uint8_t keep = 255 - by, seep = by >> 1;
  for (uint8_t down = 0; down < 2; down++)
    for (uint8_t i = 0; i < (down ? width : height); i++) {
      CRGB carry(0, 0, 0);
      for (uint8_t j = 0; j < (down ? height : width); j++) {
        CRGB &led = leds[down ? XY(i, j) : XY(j, i)];
        CRGB now = led, part = now;
        part.nscale8(seep);
        now.nscale8(keep);
        now += carry;
        if (j) leds[down ? XY(i, j - 1) : XY(j - 1, i)] += part;
        led = now;
        carry = part;
      }
    }
}

// Some of an array of colours, or all of it, to do something to together: leds(0, 7).fadeToBlackBy(40). From a higher
// one to a lower they're counted backwards.
class CRGBSet {
public:
  CRGBSet(CRGB *leds, int n) : leds(leds), n(n) {}
  CRGBSet(CRGB *leds, int from, int to) : leds(leds + from), n(abs(to - from) + 1), step(to < from ? -1 : 1) {}
  CRGBSet(const CRGBSet &) = default;
  CRGBSet operator()(int from, int to) const {
    CRGBSet some(leds, from, to);
    some.leds = leds + from * step;
    some.step *= step;
    return some;
  }
  int size() const { return n; }
  CRGB &operator[](int i) const { return leds[i * step]; }
  operator CRGB *() const { return leds; }

  struct Each {
    CRGB *at;
    int8_t step;
    CRGB &operator*() const { return *at; }
    Each &operator++() { at += step; return *this; }
    bool operator!=(const Each &o) const { return at != o.at; }
  };
  Each begin() const { return {leds, step}; }
  Each end() const { return {leds + n * step, step}; }

  CRGBSet &operator=(const CRGBSet &o) { for (int i = 0; i < min(n, o.n); i++) (*this)[i] = o[i]; return *this; }
  CRGBSet &operator=(const CRGB &c) { return fill_solid(c); }
  CRGBSet &operator+=(const CRGB &c) { for (CRGB &led : *this) led += c; return *this; }
  CRGBSet &operator-=(const CRGB &c) { for (CRGB &led : *this) led -= c; return *this; }
  CRGBSet &operator|=(const CRGB &c) { for (CRGB &led : *this) led |= c; return *this; }
  CRGBSet &fill_solid(const CRGB &c) { for (CRGB &led : *this) led = c; return *this; }
  CRGBSet &fill_rainbow(uint8_t hue, uint8_t by = 5) {
    for (CRGB &led : *this) { led = CHSV(hue, 240, 255); hue += by; }
    return *this;
  }
  CRGBSet &nscale8(uint8_t s) { for (CRGB &led : *this) led.nscale8(s); return *this; }
  CRGBSet &nscale8_video(uint8_t s) { for (CRGB &led : *this) led.nscale8_video(s); return *this; }
  CRGBSet &fadeToBlackBy(uint8_t by) { return nscale8(255 - by); }
  CRGBSet &fadeLightBy(uint8_t by) { return nscale8_video(255 - by); }
  CRGBSet &nblend(const CRGB &c, fract8 f) { for (CRGB &led : *this) ::nblend(led, c, f); return *this; }
  CRGBSet &blur1d(fract8 by) { ::blur1d(step < 0 ? leds - n + 1 : leds, n, by); return *this; }

private:
  CRGB *leds;
  int n;
  int8_t step = 1;
};
template <int N> class CRGBArray : public CRGBSet {
  CRGB all[N];

public:
  CRGBArray() : CRGBSet(all, N) {}
  using CRGBSet::operator=;
};

// ---- palettes: sixteen colours, run into one another ----

typedef enum { NOBLEND = 0, LINEARBLEND = 1 } TBlendType;
typedef uint32_t TProgmemRGBPalette16[16];
#define TProgmemPalette16 TProgmemRGBPalette16
// Colours at places from 0 to 255, four bytes to each: where it is, and its red, green and blue.
typedef uint8_t TProgmemRGBGradientPalette_byte;
typedef const TProgmemRGBGradientPalette_byte *TProgmemRGBGradientPalettePtr;
#define DEFINE_GRADIENT_PALETTE(X)                            \
  extern const TProgmemRGBGradientPalette_byte X[] PROGMEM; \
  const TProgmemRGBGradientPalette_byte X[] PROGMEM =
#define DECLARE_GRADIENT_PALETTE(X) extern const TProgmemRGBGradientPalette_byte X[] PROGMEM

struct CRGBPalette16 {
  CRGB entries[16];
  CRGBPalette16() {}
  CRGBPalette16(const TProgmemRGBPalette16 &p) { *this = p; }
  CRGBPalette16(TProgmemRGBGradientPalettePtr p) { *this = p; }
  CRGBPalette16(const CRGB &c) { fill_solid(entries, 16, c); }
  CRGBPalette16(const CRGB &a, const CRGB &b) { fill_gradient_RGB(entries, 16, a, b); }
  CRGBPalette16(const CRGB &a, const CRGB &b, const CRGB &c) {
    fill_gradient_RGB(entries, 8, a, b);
    fill_gradient_RGB(entries + 8, 8, b, c);
  }
  CRGBPalette16(const CRGB &a, const CRGB &b, const CRGB &c, const CRGB &d) {
    fill_gradient_RGB(entries, 5, a, b);
    fill_gradient_RGB(entries + 5, 5, b, c);
    fill_gradient_RGB(entries + 10, 6, c, d);
  }
  CRGBPalette16(const CHSV &a, const CHSV &b) { fill_gradient(entries, 16, a, b); }
  CRGBPalette16(const CHSV &a, const CHSV &b, const CHSV &c) { fill_gradient(entries, 16, a, b, c); }
  CRGBPalette16(const CHSV &a, const CHSV &b, const CHSV &c, const CHSV &d) { fill_gradient(entries, 16, a, b, c, d); }
  CRGBPalette16(const CRGB &c0, const CRGB &c1, const CRGB &c2, const CRGB &c3, const CRGB &c4, const CRGB &c5,
                const CRGB &c6, const CRGB &c7, const CRGB &c8, const CRGB &c9, const CRGB &c10, const CRGB &c11,
                const CRGB &c12, const CRGB &c13, const CRGB &c14, const CRGB &c15)
      : entries{c0, c1, c2, c3, c4, c5, c6, c7, c8, c9, c10, c11, c12, c13, c14, c15} {}
  CRGBPalette16 &operator=(const TProgmemRGBPalette16 &p) {
    for (uint8_t i = 0; i < 16; i++) entries[i] = (uint32_t)pgm_read_dword(&p[i]);
    return *this;
  }
  CRGBPalette16 &operator=(TProgmemRGBGradientPalettePtr p) {
    uint8_t at = pgm_read_byte(p), i = 0;
    CRGB from(pgm_read_byte(p + 1), pgm_read_byte(p + 2), pgm_read_byte(p + 3));
    while (at < 255) {
      p += 4;
      uint8_t to = pgm_read_byte(p);
      CRGB next(pgm_read_byte(p + 1), pgm_read_byte(p + 2), pgm_read_byte(p + 3));
      for (; i < 16 && i * 17 <= to; i++)
        entries[i] = i * 17 < at || to == at ? from : from.lerp8(next, (uint16_t)(i * 17 - at) * 255 / (to - at));
      at = to;
      from = next;
    }
    return *this;
  }
  CRGB &operator[](int i) { return entries[i]; }
  const CRGB &operator[](int i) const { return entries[i]; }
  operator CRGB *() { return entries; }
  bool operator==(const CRGBPalette16 &p) const { return !memcmp(entries, p.entries, sizeof entries); }
  bool operator!=(const CRGBPalette16 &p) const { return !(*this == p); }
};
// Brings one palette a little nearer another each time it's called: a step at most in each of `most` numbers.
static inline void nblendPaletteTowardPalette(CRGBPalette16 &now, CRGBPalette16 &goal, uint8_t most = 24) {
  uint8_t *a = &now.entries[0].r, *b = &goal.entries[0].r, moved = 0;
  for (uint8_t i = 0; i < sizeof now.entries && moved < most; i++) {
    if (a[i] == b[i]) continue;
    if (a[i] < b[i]) a[i]++;
    else a[i] -= a[i] - b[i] > 1 ? 2 : 1;
    moved++;
  }
}
static inline CRGB ColorFromPalette(const CRGBPalette16 &p, uint8_t index, uint8_t brightness = 255,
                                    TBlendType type = LINEARBLEND) {
  uint8_t i = index >> 4, part = (index & 15) << 4;
  CRGB c = p[i];
  if (type == LINEARBLEND && part) c = c.lerp8(p[(i + 1) & 15], part);
  if (brightness != 255) c.nscale8_video(brightness);
  return c;
}
static inline void fill_palette(CRGB *leds, uint16_t n, uint8_t index, uint8_t step, const CRGBPalette16 &p,
                                uint8_t brightness, TBlendType type) {
  for (; n--; index += step) *leds++ = ColorFromPalette(p, index, brightness, type);
}
static inline CRGB HeatColor(uint8_t heat) {
  uint8_t t = scale8_video(heat, 191), ramp = (t & 63) << 2;
  return t & 0x80 ? CRGB(255, 255, ramp) : t & 0x40 ? CRGB(255, ramp, 0) : CRGB(ramp, 0, 0);
}

extern const TProgmemRGBPalette16 RainbowColors_p PROGMEM;
const TProgmemRGBPalette16 RainbowColors_p = {
    0xFF0000, 0xD52A00, 0xAB5500, 0xAB7F00, 0xABAB00, 0x56D500, 0x00FF00, 0x00D52A,
    0x00AB55, 0x0056AA, 0x0000FF, 0x2A00D5, 0x5500AB, 0x7F0081, 0xAB0055, 0xD5002B};
// The same with every other one black.
extern const TProgmemRGBPalette16 RainbowStripeColors_p PROGMEM;
const TProgmemRGBPalette16 RainbowStripeColors_p = {
    0xFF0000, 0x000000, 0xAB5500, 0x000000, 0xABAB00, 0x000000, 0x00FF00, 0x000000,
    0x00AB55, 0x000000, 0x0000FF, 0x000000, 0x5500AB, 0x000000, 0xAB0055, 0x000000};
#define RainbowStripesColors_p RainbowStripeColors_p
extern const TProgmemRGBPalette16 CloudColors_p PROGMEM;
const TProgmemRGBPalette16 CloudColors_p = {
    CRGB::Blue, CRGB::DarkBlue, CRGB::DarkBlue, CRGB::DarkBlue,
    CRGB::DarkBlue, CRGB::DarkBlue, CRGB::DarkBlue, CRGB::DarkBlue,
    CRGB::Blue, CRGB::DarkBlue, CRGB::SkyBlue, CRGB::SkyBlue,
    CRGB::LightBlue, CRGB::White, CRGB::LightBlue, CRGB::SkyBlue};
extern const TProgmemRGBPalette16 PartyColors_p PROGMEM;
const TProgmemRGBPalette16 PartyColors_p = {
    0x5500AB, 0x84007C, 0xB5004B, 0xE5001B, 0xE81700, 0xB84700, 0xAB7700, 0xABAB00,
    0xAB5500, 0xDD2200, 0xF2000E, 0xC2003E, 0x8F0071, 0x5F00A1, 0x2F00D0, 0x0007F9};
extern const TProgmemRGBPalette16 HeatColors_p PROGMEM;
const TProgmemRGBPalette16 HeatColors_p = {
    0x000000, 0x330000, 0x660000, 0x990000, 0xCC0000, 0xFF0000, 0xFF3300, 0xFF6600,
    0xFF9900, 0xFFCC00, 0xFFFF00, 0xFFFF33, 0xFFFF66, 0xFFFF99, 0xFFFFCC, 0xFFFFFF};
extern const TProgmemRGBPalette16 OceanColors_p PROGMEM;
const TProgmemRGBPalette16 OceanColors_p = {
    CRGB::MidnightBlue, CRGB::DarkBlue, CRGB::MidnightBlue, CRGB::Navy,
    CRGB::DarkBlue, CRGB::MediumBlue, CRGB::SeaGreen, CRGB::Teal,
    CRGB::CadetBlue, CRGB::Blue, CRGB::DarkCyan, CRGB::CornflowerBlue,
    CRGB::Aquamarine, CRGB::SeaGreen, CRGB::Aqua, CRGB::LightSkyBlue};
extern const TProgmemRGBPalette16 LavaColors_p PROGMEM;
const TProgmemRGBPalette16 LavaColors_p = {
    CRGB::Black, CRGB::Maroon, CRGB::Black, CRGB::Maroon, CRGB::DarkRed, CRGB::Maroon, CRGB::DarkRed, CRGB::DarkRed,
    CRGB::DarkRed, CRGB::DarkRed, CRGB::Red, CRGB::Orange, CRGB::White, CRGB::Orange, CRGB::Red, CRGB::DarkRed};
extern const TProgmemRGBPalette16 ForestColors_p PROGMEM;
const TProgmemRGBPalette16 ForestColors_p = {
    CRGB::DarkGreen, CRGB::DarkGreen, CRGB::DarkOliveGreen, CRGB::DarkGreen,
    CRGB::Green, CRGB::ForestGreen, CRGB::OliveDrab, CRGB::Green,
    CRGB::SeaGreen, CRGB::MediumAquamarine, CRGB::LimeGreen, CRGB::YellowGreen,
    CRGB::LightGreen, CRGB::LawnGreen, CRGB::MediumAquamarine, CRGB::ForestGreen};

// ---- the LEDs themselves ----

// Which colour goes first, second and third: 0 red, 1 green, 2 blue, an octal digit each.
enum EOrder { RGB = 0012, RBG = 0021, GRB = 0102, GBR = 0120, BRG = 0201, BGR = 0210 };
typedef enum {
  TypicalSMD5050 = 0xFFB0F0, TypicalLEDStrip = 0xFFB0F0, Typical8mmPixel = 0xFFE08C, TypicalPixelString = 0xFFE08C,
  UncorrectedColor = 0xFFFFFF
} LEDColorCorrection;
typedef enum {
  Candle = 0xFF9329, Tungsten40W = 0xFFC58F, Tungsten100W = 0xFFD6AA, Halogen = 0xFFF1E0, HighNoonSun = 0xFFFFFB,
  DirectSunlight = 0xFFFFFF, OvercastSky = 0xC9E2FF, ClearBlueSky = 0x409CFF, WarmFluorescent = 0xFFF4E5,
  StandardFluorescent = 0xF4FFFA, CoolWhiteFluorescent = 0xD4EBFF, FullSpectrumFluorescent = 0xFFF4F2,
  GrowLightFluorescent = 0xFFEFF7, BlackLightFluorescent = 0xA700FF, MercuryVapor = 0xD8F7FF, SodiumVapor = 0xFFD1B2,
  MetalHalide = 0xF2FCFF, HighPressureSodium = 0xFFB74C, CarbonArc = 0xFFFAF4, UncorrectedTemperature = 0xFFFFFF
} ColorTemperature;

#define DISABLE_DITHER 0
#define BINARY_DITHER 1

class CLEDController {
public:
  CLEDController &setCorrection(CRGB c) { correction = c; return *this; }
  CLEDController &setTemperature(CRGB c) { temperature = c; return *this; }
  CLEDController &setDither(uint8_t = 0) { return *this; }
  CLEDController &setLeds(CRGB *to, int count) { leds = to; n = count; return *this; }
  CRGB *getLeds() { return leds; }
  int size() const { return n; }
  void showLeds(uint8_t brightness = 255) { send(brightness, nullptr); }

private:
  friend class CFastLED;
  // An LED at a time, worked out just before it goes: there may be more of them than there's memory for a copy.
  void send(uint8_t brightness, const CRGB *all) {
    CRGB scale(0, 0, 0);
    if (brightness) scale = correction.scale8(brightness).nscale8(temperature);
    const uint8_t order[] = {(uint8_t)(rgb >> 6 & 7), (uint8_t)(rgb >> 3 & 7), (uint8_t)(rgb & 7)};
    const CRGB *c = all ? all : leds;
    for (int i = n; i--; c += !all) {
      uint8_t out[3];
      for (uint8_t k = 0; k < 3; k++) out[k] = ::scale8(c->raw[order[k]], scale.raw[order[k]]);
      bredbordPixels(pin, out, 3);
    }
  }
  CRGB *leds = nullptr;
  int n = 0;
  uint16_t rgb = GRB;
  uint8_t pin = 0;
  CRGB correction = CRGB(255, 255, 255), temperature = CRGB(255, 255, 255);
};

template <uint8_t PIN, EOrder ORDER> struct WS2812B {};
template <uint8_t PIN, EOrder ORDER> struct WS2812 {};
template <uint8_t PIN, EOrder ORDER> struct WS2811 {};
template <uint8_t PIN, EOrder ORDER> struct WS2813 {};
template <uint8_t PIN, EOrder ORDER> struct WS2815 {};
template <uint8_t PIN, EOrder ORDER> struct SK6812 {};
template <uint8_t PIN> struct NEOPIXEL {};

class CFastLED {
public:
  template <template <uint8_t, EOrder> class CHIP, uint8_t PIN, EOrder ORDER>
  CLEDController &addLeds(CRGB *leds, int n, int offset = 0) { return add(PIN, ORDER, leds + offset, n); }
  // Not told the order it's red, green, blue, which WS2812s aren't: only NEOPIXEL knows what it is by itself.
  template <template <uint8_t, EOrder> class CHIP, uint8_t PIN>
  CLEDController &addLeds(CRGB *leds, int n, int offset = 0) { return add(PIN, RGB, leds + offset, n); }
  template <template <uint8_t> class CHIP, uint8_t PIN>
  CLEDController &addLeds(CRGB *leds, int n, int offset = 0) { return add(PIN, GRB, leds + offset, n); }

  void show() { show(brightness); }
  void show(uint8_t scale) { all(scale, nullptr); }
  void showColor(const CRGB &c) { all(brightness, &c); }
  void showColor(const CRGB &c, uint8_t scale) { all(scale, &c); }
  void clear(bool write = false) { if (write) all(0, nullptr); clearData(); }
  void clearData() { for (uint8_t i = 0; i < used; i++) fill_solid(rows[i].leds, rows[i].n, CRGB(0, 0, 0)); }
  // It has no dithering to keep going, so once is enough.
  void delay(unsigned long ms) { show(); ::delay(ms); }
  void setBrightness(uint8_t b) { brightness = b; }
  uint8_t getBrightness() { return brightness; }
  void setCorrection(const CRGB &c) { for (uint8_t i = 0; i < used; i++) rows[i].setCorrection(c); }
  void setTemperature(const CRGB &c) { for (uint8_t i = 0; i < used; i++) rows[i].setTemperature(c); }
  void setDither(uint8_t = 0) {}
  void setMaxRefreshRate(uint16_t, bool = false) {}
  void setMaxPowerInVoltsAndMilliamps(uint8_t volts, uint32_t ma) { most = volts * ma; }
  void setMaxPowerInMilliWatts(uint32_t mw) { most = mw; }
  int count() { return used; }
  int size() { return used ? rows[0].n : 0; }
  CRGB *leds() { return used ? rows[0].leds : nullptr; }
  CLEDController &operator[](int i) { return rows[i]; }
  uint16_t getFPS() { return fps; }

private:
  CLEDController &add(uint8_t pin, uint16_t order, CRGB *leds, int n) {
    CLEDController &c = rows[used < 8 ? used++ : 7];
    c.pin = pin;
    c.rgb = order;
    c.leds = leds;
    c.n = n;
    pinMode(pin, OUTPUT);
    digitalWrite(pin, LOW);
    return c;
  }
  void all(uint8_t scale, const CRGB *color) {
    // They show what they have once the line has been quiet a while.
    while (micros() - last < 300) {}
    if (most) scale = within(scale);
    for (uint8_t i = 0; i < used; i++) rows[i].send(scale, color);
    last = micros();
    uint32_t took = millis() - from;
    if (++shown >= 8) { fps = took ? 1000UL * shown / took : 0; shown = 0; from = millis(); }
  }
  // As bright as it can be without taking more than the most it may: 80, 55 and 75 mW for each colour full on.
  uint8_t within(uint8_t scale) {
    uint32_t mw = 0;
    for (uint8_t i = 0; i < used; i++)
      for (int k = 0; k < rows[i].n; k++) {
        const CRGB &c = rows[i].leds[k];
        mw += (c.r * 80UL + c.g * 55UL + c.b * 75UL) >> 8;
      }
    mw = mw * scale >> 8;
    return mw > most ? scale * (uint32_t)most / mw : scale;
  }
  CLEDController rows[8];
  uint8_t used = 0, brightness = 255, shown = 0;
  uint16_t fps = 0;
  uint32_t last = 0, from = 0, most = 0;
};
static CFastLED FastLED;
#define LEDS FastLED
// What went before setMaxPowerInVoltsAndMilliamps.
static inline void set_max_power_in_volts_and_milliamps(uint8_t volts, uint32_t ma) {
  FastLED.setMaxPowerInVoltsAndMilliamps(volts, ma);
}
static inline void set_max_power_in_milliwatts(uint32_t mw) { FastLED.setMaxPowerInMilliWatts(mw); }
static inline void show_at_max_brightness_for_power() { FastLED.show(); }
static inline void delay_at_max_brightness_for_power(uint16_t ms) { FastLED.delay(ms); }
