// A character LCD with a PCF8574 board behind it, on I2C. Written for Bredbord, with the functions sketches use of
// the library of the same name, in both its common forms: init() and backlight(), or begin(16, 2) with the pins.
#pragma once
#include <Arduino.h>
#include <Wire.h>

#define LCD_CLEARDISPLAY 0x01
#define LCD_RETURNHOME 0x02
#define LCD_ENTRYMODESET 0x04
#define LCD_DISPLAYCONTROL 0x08
#define LCD_CURSORSHIFT 0x10
#define LCD_FUNCTIONSET 0x20
#define LCD_SETCGRAMADDR 0x40
#define LCD_SETDDRAMADDR 0x80
#define LCD_ENTRYRIGHT 0x00
#define LCD_ENTRYLEFT 0x02
#define LCD_ENTRYSHIFTINCREMENT 0x01
#define LCD_ENTRYSHIFTDECREMENT 0x00
#define LCD_DISPLAYON 0x04
#define LCD_DISPLAYOFF 0x00
#define LCD_CURSORON 0x02
#define LCD_CURSOROFF 0x00
#define LCD_BLINKON 0x01
#define LCD_BLINKOFF 0x00
#define LCD_DISPLAYMOVE 0x08
#define LCD_CURSORMOVE 0x00
#define LCD_MOVERIGHT 0x04
#define LCD_MOVELEFT 0x00
#define LCD_8BITMODE 0x10
#define LCD_4BITMODE 0x00
#define LCD_2LINE 0x08
#define LCD_1LINE 0x00
#define LCD_5x10DOTS 0x04
#define LCD_5x8DOTS 0x00
#define LCD_BACKLIGHT 0x08
#define LCD_NOBACKLIGHT 0x00

typedef enum { POSITIVE, NEGATIVE } t_backlightPol;

class LiquidCrystal_I2C : public Print {
public:
  LiquidCrystal_I2C(uint8_t address, uint8_t cols = 16, uint8_t rows = 2, uint8_t charsize = LCD_5x8DOTS)
      : address(address), cols(cols), rows(rows), size(charsize) {}
  LiquidCrystal_I2C(uint8_t address, uint8_t en, uint8_t rw, uint8_t rs, uint8_t d4, uint8_t d5, uint8_t d6,
                    uint8_t d7, uint8_t backlightPin = 3, t_backlightPol polarity = POSITIVE)
      : address(address), en(1 << en), rs(1 << rs), light(1 << backlightPin), inverted(polarity == NEGATIVE),
        data{(uint8_t)(1 << d4), (uint8_t)(1 << d5), (uint8_t)(1 << d6), (uint8_t)(1 << d7)}, lit(true) {}

  void init() { begin(cols, rows, size); }
  void begin() { init(); }
  void begin(uint8_t c, uint8_t r, uint8_t charsize = LCD_5x8DOTS) {
    cols = c; rows = r; size = charsize;
    Wire.begin();
    delay(50);
    send(0);
    // Three times to 8 bits and then to 4, whichever half of a byte it was left waiting for.
    nibble(0x3, 0); delayMicroseconds(4500);
    nibble(0x3, 0); delayMicroseconds(4500);
    nibble(0x3, 0); delayMicroseconds(150);
    nibble(0x2, 0);
    command(LCD_FUNCTIONSET | LCD_4BITMODE | (rows > 1 ? LCD_2LINE : LCD_1LINE) | size);
    control = LCD_DISPLAYON;
    display();
    clear();
    mode = LCD_ENTRYLEFT;
    command(LCD_ENTRYMODESET | mode);
  }

  void clear() { command(LCD_CLEARDISPLAY); delayMicroseconds(2000); }
  void home() { command(LCD_RETURNHOME); delayMicroseconds(2000); }
  void setCursor(uint8_t col, uint8_t row) {
    if (row >= rows) row = rows - 1;
    command(LCD_SETDDRAMADDR | (col + (row & 1 ? 0x40 : 0) + (row & 2 ? cols : 0)));
  }
  void display() { set(control, LCD_DISPLAYCONTROL, LCD_DISPLAYON, true); }
  void noDisplay() { set(control, LCD_DISPLAYCONTROL, LCD_DISPLAYON, false); }
  void cursor() { set(control, LCD_DISPLAYCONTROL, LCD_CURSORON, true); }
  void noCursor() { set(control, LCD_DISPLAYCONTROL, LCD_CURSORON, false); }
  void blink() { set(control, LCD_DISPLAYCONTROL, LCD_BLINKON, true); }
  void noBlink() { set(control, LCD_DISPLAYCONTROL, LCD_BLINKON, false); }
  void leftToRight() { set(mode, LCD_ENTRYMODESET, LCD_ENTRYLEFT, true); }
  void rightToLeft() { set(mode, LCD_ENTRYMODESET, LCD_ENTRYLEFT, false); }
  void autoscroll() { set(mode, LCD_ENTRYMODESET, LCD_ENTRYSHIFTINCREMENT, true); }
  void noAutoscroll() { set(mode, LCD_ENTRYMODESET, LCD_ENTRYSHIFTINCREMENT, false); }
  void scrollDisplayLeft() { command(LCD_CURSORSHIFT | LCD_DISPLAYMOVE | LCD_MOVELEFT); }
  void scrollDisplayRight() { command(LCD_CURSORSHIFT | LCD_DISPLAYMOVE | LCD_MOVERIGHT); }
  void moveCursorLeft() { command(LCD_CURSORSHIFT | LCD_CURSORMOVE | LCD_MOVELEFT); }
  void moveCursorRight() { command(LCD_CURSORSHIFT | LCD_CURSORMOVE | LCD_MOVERIGHT); }

  void backlight() { lit = true; send(0); }
  void noBacklight() { lit = false; send(0); }
  void setBacklight(uint8_t on) { on ? backlight() : noBacklight(); }
  void setBacklightPin(uint8_t pin, t_backlightPol polarity = POSITIVE) {
    light = 1 << pin; inverted = polarity == NEGATIVE; lit = true;
  }
  void on() { display(); backlight(); }
  void off() { noBacklight(); noDisplay(); }

  void createChar(uint8_t location, const uint8_t *rowsOfDots) {
    command(LCD_SETCGRAMADDR | (location & 7) << 3);
    for (uint8_t i = 0; i < 8; i++) write(rowsOfDots[i]);
  }
  void createChar(uint8_t location, const char *inFlash) {
    command(LCD_SETCGRAMADDR | (location & 7) << 3);
    for (uint8_t i = 0; i < 8; i++) write(pgm_read_byte(inFlash++));
  }

  void command(uint8_t value) { nibble(value >> 4, 0); nibble(value & 15, 0); }
  size_t write(uint8_t value) override { nibble(value >> 4, rs); nibble(value & 15, rs); return 1; }
  using Print::write;

  // The older names of the same things.
  void blink_on() { blink(); }
  void blink_off() { noBlink(); }
  void cursor_on() { cursor(); }
  void cursor_off() { noCursor(); }
  void load_custom_character(uint8_t location, uint8_t *dots) { createChar(location, dots); }
  void printstr(const char text[]) { print(text); }

private:
  void set(uint8_t &all, uint8_t kind, uint8_t bit, bool on) {
    if (on) all |= bit; else all &= ~bit;
    command(kind | all);
  }
  /** The board's eight pins, with the backlight's as it should be. */
  void send(uint8_t pins) {
    Wire.beginTransmission(address);
    Wire.write(pins | (lit != inverted ? light : 0));
    Wire.endTransmission();
  }
  void nibble(uint8_t value, uint8_t pins) {
    for (uint8_t i = 0; i < 4; i++) if (value >> i & 1) pins |= data[i];
    send(pins);
    send(pins | en);
    delayMicroseconds(1);
    send(pins);
    delayMicroseconds(50);
  }

  uint8_t address, cols = 16, rows = 2, size = LCD_5x8DOTS;
  uint8_t en = 4, rs = 1, light = LCD_BACKLIGHT;
  bool inverted = false;
  uint8_t data[4] = {0x10, 0x20, 0x40, 0x80};
  bool lit = false;
  uint8_t control = 0, mode = 0;
};
