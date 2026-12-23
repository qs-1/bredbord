// Keypad, written for Bredbord: keys wired in rows and columns, read by pulling one column low at a time.
#pragma once

#include <Arduino.h>

#define makeKeymap(x) ((char *)x)
#define LIST_MAX 10
#define MAPSIZE 10
const char NO_KEY = '\0';

typedef char KeypadEvent;
typedef unsigned int uint;
typedef unsigned long ulong;
typedef enum { IDLE, PRESSED, HOLD, RELEASED } KeyState;
#define OPEN LOW
#define CLOSED HIGH

typedef struct {
  byte rows;
  byte columns;
} KeypadSize;

class Key {
public:
  char kchar = NO_KEY;
  int kcode = -1;
  KeyState kstate = IDLE;
  boolean stateChanged = false;
  unsigned long holdTimer = 0;
};

class Keypad {
public:
  // The keys in rows, as makeKeymap(keys), then the pins of the rows and of the columns.
  Keypad(char *userKeymap, byte *row, byte *col, byte numRows, byte numCols)
      : keymap(userKeymap), rows(row), cols(col), size{numRows, numCols} {}

  // The key that has just been pressed, once, or NO_KEY.
  char getKey() {
    single = true;
    bool now = getKeys() && key[0].stateChanged && key[0].kstate == PRESSED;
    single = false;
    return now ? key[0].kchar : NO_KEY;
  }
  // Brings `key` up to date, with up to ten at once. True if any has changed.
  bool getKeys() {
    if (millis() - looked <= debounce) return false;
    looked = millis();
    return look();
  }
  char waitForKey() {
    char got = NO_KEY;
    while (got == NO_KEY) got = getKey();
    return got;
  }

  KeyState getState() { return key[0].kstate; }
  bool isPressed(char keyChar) {
    int i = findInList(keyChar);
    return i >= 0 && key[i].kstate == PRESSED && key[i].stateChanged;
  }
  bool keyStateChanged() { return key[0].stateChanged; }
  int findInList(char keyChar) {
    for (byte i = 0; i < LIST_MAX; i++)
      if (key[i].kchar == keyChar) return i;
    return -1;
  }
  int findInList(int keyCode) {
    for (byte i = 0; i < LIST_MAX; i++)
      if (key[i].kcode == keyCode) return i;
    return -1;
  }
  byte numKeys() { return LIST_MAX; }

  void begin(char *userKeymap) { keymap = userKeymap; }
  // How long a key takes to settle, and to be held, in milliseconds.
  void setDebounceTime(unsigned int ms) { debounce = ms < 1 ? 1 : ms; }
  void setHoldTime(unsigned int ms) { held = ms; }
  // Called with the key whenever one goes down, is held or comes up; getState says which.
  void addEventListener(void (*listener)(char)) { onEvent = listener; }

  Key key[LIST_MAX];
  unsigned long holdTimer = 0;
  // Which keys were down at the last look, a row in each.
  uint bitMap[MAPSIZE] = {};

private:
  bool look() {
    // A key that has come up has been told of: its place is free.
    for (byte i = 0; i < LIST_MAX; i++) {
      if (key[i].kstate == IDLE) key[i] = Key();
      key[i].stateChanged = false;
    }
    for (byte r = 0; r < size.rows; r++) pinMode(rows[r], INPUT_PULLUP);
    for (byte c = 0; c < size.columns; c++) {
      pinMode(cols[c], OUTPUT);
      digitalWrite(cols[c], LOW);
      for (byte r = 0; r < size.rows; r++) bitWrite(bitMap[r], c, digitalRead(rows[r]) == LOW);
      digitalWrite(cols[c], HIGH);
      pinMode(cols[c], INPUT);
    }
    // Of keys that go down together, the first is the one nearest the top left.
    for (byte r = 0; r < size.rows; r++)
      for (byte c = 0; c < size.columns; c++) step(r * size.columns + c, bitRead(bitMap[r], c));
    bool any = false;
    for (byte i = 0; i < LIST_MAX; i++) any |= key[i].stateChanged;
    return any;
  }

  void step(int code, bool down) {
    int i = findInList(code);
    if (i < 0) {
      if (!down || (i = findInList(NO_KEY)) < 0) return;
      key[i].kcode = code;
      key[i].kchar = keymap[code];
    }
    Key &k = key[i];
    if (k.kstate == IDLE && down) {
      k.holdTimer = millis();
      go(i, PRESSED);
    } else if (k.kstate == PRESSED && down && millis() - k.holdTimer > held) go(i, HOLD);
    else if ((k.kstate == PRESSED || k.kstate == HOLD) && !down) go(i, RELEASED);
    else if (k.kstate == RELEASED) go(i, IDLE);
  }
  void go(byte i, KeyState to) {
    key[i].kstate = to;
    key[i].stateChanged = true;
    if (onEvent && (!single || i == 0)) onEvent(key[i].kchar);
  }

  char *keymap;
  byte *rows, *cols;
  KeypadSize size;
  unsigned int debounce = 10, held = 500;
  unsigned long looked = 0;
  bool single = false;
  void (*onEvent)(char) = nullptr;
};
