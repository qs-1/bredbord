// Sends colours to WS2812 LEDs, for the libraries that keep them (Adafruit_NeoPixel.h, FastLED.h).
#pragma once
#include <Arduino.h>

// Puts `n` bytes out on `pin`, the highest bit of each first. A bit takes 20 cycles of the 16 MHz clock, 1.25 us: a 1
// is high for 13 of them and a 0 for 6. Nothing may come between, so interrupts wait till it's done.
static void bredbordPixels(uint8_t pin, const uint8_t *from, uint16_t n) {
  if (!n) return;
  volatile uint8_t *port = portOutputRegister(digitalPinToPort(pin));
  uint8_t mask = digitalPinToBitMask(pin), old = SREG;
  cli();
  uint8_t high = *port | mask, low = *port & ~mask, bits = 8, now = *from++;
  asm volatile(
      "1: st   %a[port], %[high]  \n"  //  0  up
      "   lsl  %[now]             \n"  //  2  the next bit, into carry
      "   brcs 2f                 \n"  //  3
      "   rjmp .+0                \n"  //  4
      "   st   %a[port], %[low]   \n"  //  6  a 0 ends here
      "   rjmp .+0                \n"  //  8
      "   rjmp .+0                \n"  // 10
      "   nop                     \n"  // 12
      "   rjmp 3f                 \n"  // 13
      "2: rjmp .+0                \n"  //  5
      "   rjmp .+0                \n"  //  7
      "   rjmp .+0                \n"  //  9
      "   rjmp .+0                \n"  // 11
      "   st   %a[port], %[low]   \n"  // 13  and a 1 here
      "3: dec  %[bits]            \n"  // 15
      "   breq 4f                 \n"  // 16
      "   nop                     \n"  // 17
      "   rjmp 1b                 \n"  // 18
      "4: ldi  %[bits], 8         \n"  // the next byte: it can be a little late, being low
      "   ld   %[now], %a[from]+  \n"
      "   sbiw %[n], 1            \n"
      "   brne 1b                 \n"
      : [now] "+r"(now), [bits] "+d"(bits), [n] "+w"(n), [from] "+z"(from)
      : [port] "x"(port), [high] "r"(high), [low] "r"(low)
      : "memory");
  SREG = old;
}

// How bright a number looks isn't how bright it is: the numbers to send for even steps.
static const uint8_t bredbordGamma[256] PROGMEM = {
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2,
  2, 2, 2, 2, 3, 3, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 5, 6,
  6, 6, 6, 7, 7, 7, 8, 8, 8, 9, 9, 9, 10, 10, 10, 11, 11, 11, 12, 12,
  13, 13, 13, 14, 14, 15, 15, 16, 16, 17, 17, 18, 18, 19, 19, 20, 20, 21, 21, 22,
  22, 23, 24, 24, 25, 25, 26, 27, 27, 28, 29, 29, 30, 31, 31, 32, 33, 34, 34, 35,
  36, 37, 38, 38, 39, 40, 41, 42, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53,
  54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 68, 69, 70, 71, 72, 73, 75,
  76, 77, 78, 80, 81, 82, 84, 85, 86, 88, 89, 90, 92, 93, 94, 96, 97, 99, 100, 102,
  103, 105, 106, 108, 109, 111, 112, 114, 115, 117, 119, 120, 122, 124, 125, 127, 129, 130, 132, 134,
  136, 137, 139, 141, 143, 145, 146, 148, 150, 152, 154, 156, 158, 160, 162, 164, 166, 168, 170, 172,
  174, 176, 178, 180, 182, 184, 186, 188, 191, 193, 195, 197, 199, 202, 204, 206, 209, 211, 213, 215,
  218, 220, 223, 225, 227, 230, 232, 235, 237, 240, 242, 245, 247, 250, 252, 255};
