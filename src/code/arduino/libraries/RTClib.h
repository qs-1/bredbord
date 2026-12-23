// Dates, times and a DS3231 real-time clock on I2C. Written for Bredbord, with the functions sketches use of
// Adafruit's library of the same name. Years run from 2000 to 2099.
#pragma once
#include <Arduino.h>
#include <Wire.h>

#define SECONDS_PER_DAY 86400L
#define SECONDS_FROM_1970_TO_2000 946684800

/** A length of time. */
class TimeSpan {
public:
  TimeSpan(int32_t seconds = 0) : s(seconds) {}
  TimeSpan(int16_t days, int8_t hours, int8_t minutes, int8_t seconds)
      : s((int32_t)days * 86400L + (int32_t)hours * 3600 + (int32_t)minutes * 60 + seconds) {}
  int16_t days() const { return s / 86400L; }
  int8_t hours() const { return s / 3600 % 24; }
  int8_t minutes() const { return s / 60 % 60; }
  int8_t seconds() const { return s % 60; }
  int32_t totalseconds() const { return s; }
  TimeSpan operator+(const TimeSpan &b) const { return TimeSpan(s + b.s); }
  TimeSpan operator-(const TimeSpan &b) const { return TimeSpan(s - b.s); }

protected:
  int32_t s;
};

class DateTime {
public:
  DateTime(uint32_t t = SECONDS_FROM_1970_TO_2000) {
    t -= SECONDS_FROM_1970_TO_2000;
    ss = t % 60; t /= 60;
    mm = t % 60; t /= 60;
    hh = t % 24;
    uint16_t days = t / 24;
    for (yOff = 0; days >= 365U + (yOff % 4 == 0); yOff++) days -= 365 + (yOff % 4 == 0);
    for (m = 1; days >= daysIn(m, yOff); m++) days -= daysIn(m, yOff);
    d = days + 1;
  }
  DateTime(uint16_t year, uint8_t month, uint8_t day, uint8_t hour = 0, uint8_t min = 0, uint8_t sec = 0)
      : yOff(year >= 2000 ? year - 2000 : year), m(month), d(day), hh(hour), mm(min), ss(sec) {}
  /** From what the compiler calls today and now: __DATE__ and __TIME__. */
  DateTime(const char *date, const char *time) { read(date, time); }
  DateTime(const __FlashStringHelper *date, const __FlashStringHelper *time) {
    char a[12], b[9];
    memcpy_P(a, date, 11); a[11] = 0;
    memcpy_P(b, time, 8); b[8] = 0;
    read(a, b);
  }
  /** "2030-01-31T12:30:00", or as much of it as there is. */
  DateTime(const char *iso) : yOff(0), m(1), d(1), hh(0), mm(0), ss(0) {
    char ref[] = "2000-01-01T00:00:00";
    memcpy(ref, iso, min(strlen(ref), strlen(iso)));
    yOff = two(ref + 2); m = two(ref + 5); d = two(ref + 8); hh = two(ref + 11); mm = two(ref + 14); ss = two(ref + 17);
  }

  bool isValid() const {
    return yOff < 100 && m >= 1 && m <= 12 && d >= 1 && d <= daysIn(m, yOff) && hh < 24 && mm < 60 && ss < 60;
  }
  uint16_t year() const { return 2000U + yOff; }
  uint8_t month() const { return m; }
  uint8_t day() const { return d; }
  uint8_t hour() const { return hh; }
  uint8_t twelveHour() const { return hh % 12 ? hh % 12 : 12; }
  uint8_t isPM() const { return hh >= 12; }
  uint8_t minute() const { return mm; }
  uint8_t second() const { return ss; }
  /** 0 is Sunday. */
  uint8_t dayOfTheWeek() const { return (days() + 6) % 7; }
  uint32_t secondstime() const { return ((days() * 24UL + hh) * 60 + mm) * 60 + ss; }
  uint32_t unixtime() const { return secondstime() + SECONDS_FROM_1970_TO_2000; }

  enum timestampOpt { TIMESTAMP_FULL, TIMESTAMP_TIME, TIMESTAMP_DATE };
  String timestamp(timestampOpt opt = TIMESTAMP_FULL) const {
    char text[24];
    if (opt == TIMESTAMP_TIME) sprintf_P(text, PSTR("%02d:%02d:%02d"), hh, mm, ss);
    else if (opt == TIMESTAMP_DATE) sprintf_P(text, PSTR("%u-%02d-%02d"), year(), m, d);
    else sprintf_P(text, PSTR("%u-%02d-%02dT%02d:%02d:%02d"), year(), m, d, hh, mm, ss);
    return String(text);
  }
  /** Puts the time where `text` has YYYY, YY, MMM, MM, DDD, DD, hh, mm, ss and AP. */
  char *toString(char *text) const {
    const bool twelve = strstr(text, "AP") || strstr(text, "ap");
    for (char *t = text; *t; t++) {
      if (!strncmp(t, "hh", 2)) put(t, twelve ? twelveHour() : hh);
      else if (!strncmp(t, "mm", 2)) put(t, mm);
      else if (!strncmp(t, "ss", 2)) put(t, ss);
      else if (!strncmp(t, "DDD", 3)) memcpy_P(t, PSTR("SunMonTueWedThuFriSat") + 3 * dayOfTheWeek(), 3);
      else if (!strncmp(t, "DD", 2)) put(t, d);
      else if (!strncmp(t, "MMM", 3)) memcpy_P(t, months() + 3 * (m - 1), 3);
      else if (!strncmp(t, "MM", 2)) put(t, m);
      else if (!strncmp(t, "YYYY", 4)) { put(t, 20); put(t + 2, yOff); }
      else if (!strncmp(t, "YY", 2)) put(t, yOff);
      else if (!strncmp(t, "AP", 2)) memcpy(t, isPM() ? "PM" : "AM", 2);
      else if (!strncmp(t, "ap", 2)) memcpy(t, isPM() ? "pm" : "am", 2);
    }
    return text;
  }

  DateTime operator+(const TimeSpan &span) const { return DateTime(unixtime() + span.totalseconds()); }
  DateTime operator-(const TimeSpan &span) const { return DateTime(unixtime() - span.totalseconds()); }
  TimeSpan operator-(const DateTime &b) const { return TimeSpan((int32_t)(unixtime() - b.unixtime())); }
  bool operator<(const DateTime &b) const { return unixtime() < b.unixtime(); }
  bool operator>(const DateTime &b) const { return b < *this; }
  bool operator<=(const DateTime &b) const { return !(b < *this); }
  bool operator>=(const DateTime &b) const { return !(*this < b); }
  bool operator==(const DateTime &b) const { return unixtime() == b.unixtime(); }
  bool operator!=(const DateTime &b) const { return !(*this == b); }

protected:
  static const char *months() { return PSTR("JanFebMarAprMayJunJulAugSepOctNovDec"); }
  static uint8_t daysIn(uint8_t month, uint8_t year) {
    return month == 2 ? 28 + (year % 4 == 0) : 30 + ((month + (month >> 3)) & 1);
  }
  static uint8_t two(const char *p) { return (*p >= '0' && *p <= '9' ? (*p - '0') * 10 : 0) + p[1] - '0'; }
  static void put(char *t, uint8_t v) { t[0] = '0' + v / 10; t[1] = '0' + v % 10; }
  /** Since the first of January 2000. */
  uint16_t days() const {
    uint16_t n = d - 1 + 365U * yOff + (yOff + 3) / 4;
    for (uint8_t i = 1; i < m; i++) n += daysIn(i, yOff);
    return n;
  }
  void read(const char *date, const char *time) {
    yOff = two(date + 9);
    char list[37];
    strcpy_P(list, months());
    for (m = 1; m < 12 && strncmp(list + 3 * (m - 1), date, 3); m++) {}
    d = two(date + 4);
    hh = two(time); mm = two(time + 3); ss = two(time + 6);
  }
  uint8_t yOff, m, d, hh, mm, ss;
};

enum Ds3231SqwPinMode {
  DS3231_OFF = 0x1C, DS3231_SquareWave1Hz = 0x00, DS3231_SquareWave1kHz = 0x08, DS3231_SquareWave4kHz = 0x10,
  DS3231_SquareWave8kHz = 0x18
};
/** What alarm 1 looks at: everything smaller has to match as well. */
enum Ds3231Alarm1Mode {
  DS3231_A1_PerSecond = 0x0F, DS3231_A1_Second = 0x0E, DS3231_A1_Minute = 0x0C, DS3231_A1_Hour = 0x08,
  DS3231_A1_Date = 0x00, DS3231_A1_Day = 0x10
};
enum Ds3231Alarm2Mode {
  DS3231_A2_PerMinute = 0x7, DS3231_A2_Minute = 0x6, DS3231_A2_Hour = 0x4, DS3231_A2_Date = 0x0, DS3231_A2_Day = 0x8
};

class RTC_I2C {
protected:
  static uint8_t bcd2bin(uint8_t v) { return v - 6 * (v >> 4); }
  static uint8_t bin2bcd(uint8_t v) { return v + 6 * (v / 10); }
  static uint8_t weekday(uint8_t d) { return d == 0 ? 7 : d; }
  bool start(TwoWire *w, uint8_t address) {
    wire = w; addr = address;
    wire->begin();
    wire->beginTransmission(addr);
    return wire->endTransmission() == 0;
  }
  uint8_t get(uint8_t reg) { ask(reg, 1); return wire->read(); }
  void set(uint8_t reg, uint8_t value) { put(reg, &value, 1); }
  void ask(uint8_t reg, uint8_t n) {
    wire->beginTransmission(addr);
    wire->write(reg);
    wire->endTransmission();
    wire->requestFrom(addr, n);
  }
  void put(uint8_t reg, const uint8_t *bytes, uint8_t n) {
    wire->beginTransmission(addr);
    wire->write(reg);
    while (n--) wire->write(*bytes++);
    wire->endTransmission();
  }
  void putTime(const DateTime &t) {
    const uint8_t b[] = {bin2bcd(t.second()), bin2bcd(t.minute()), bin2bcd(t.hour()), weekday(t.dayOfTheWeek()),
                         bin2bcd(t.day()), bin2bcd(t.month()), bin2bcd(t.year() - 2000U)};
    put(0, b, 7);
  }
  DateTime getTime() {
    ask(0, 7);
    uint8_t b[7];
    for (uint8_t i = 0; i < 7; i++) b[i] = wire->read();
    return DateTime(2000U + bcd2bin(b[6]), bcd2bin(b[5] & 0x7F), bcd2bin(b[4]), bcd2bin(b[2]), bcd2bin(b[1]),
                    bcd2bin(b[0] & 0x7F));
  }
  TwoWire *wire = &Wire;
  uint8_t addr = 0x68;
};

class RTC_DS3231 : RTC_I2C {
public:
  bool begin(TwoWire *w = &Wire) { return start(w, 0x68); }
  void adjust(const DateTime &t) {
    putTime(t);
    set(0x0F, get(0x0F) & ~0x80);
  }
  /** Whether it has stopped since it was last set, so its time means nothing. */
  bool lostPower() { return get(0x0F) >> 7; }
  DateTime now() { return getTime(); }

  Ds3231SqwPinMode readSqwPinMode() {
    const uint8_t mode = get(0x0E) & 0x1C;
    return mode & 0x04 ? DS3231_OFF : (Ds3231SqwPinMode)mode;
  }
  void writeSqwPinMode(Ds3231SqwPinMode mode) { set(0x0E, (get(0x0E) & ~0x1C) | mode); }

  /** False while SQW is set to a square wave: the alarms need the pin. */
  bool setAlarm1(const DateTime &t, Ds3231Alarm1Mode mode) {
    const uint8_t control = get(0x0E);
    if (!(control & 0x04)) return false;
    const uint8_t b[] = {(uint8_t)(bin2bcd(t.second()) | (mode & 1) << 7),
                         (uint8_t)(bin2bcd(t.minute()) | (mode & 2) << 6),
                         (uint8_t)(bin2bcd(t.hour()) | (mode & 4) << 5), day(t, mode & 0x10, mode & 8)};
    put(0x07, b, 4);
    set(0x0E, control | 0x01);
    return true;
  }
  bool setAlarm2(const DateTime &t, Ds3231Alarm2Mode mode) {
    const uint8_t control = get(0x0E);
    if (!(control & 0x04)) return false;
    const uint8_t b[] = {(uint8_t)(bin2bcd(t.minute()) | (mode & 1) << 7),
                         (uint8_t)(bin2bcd(t.hour()) | (mode & 2) << 6), day(t, mode & 8, mode & 4)};
    put(0x0B, b, 3);
    set(0x0E, control | 0x02);
    return true;
  }
  DateTime getAlarm1() {
    ask(0x07, 4);
    const uint8_t s = wire->read() & 0x7F, m = wire->read() & 0x7F, h = wire->read() & 0x3F;
    return DateTime(2000, 5, dayOf(wire->read()), bcd2bin(h), bcd2bin(m), bcd2bin(s));
  }
  DateTime getAlarm2() {
    ask(0x0B, 3);
    const uint8_t m = wire->read() & 0x7F, h = wire->read() & 0x3F;
    return DateTime(2000, 5, dayOf(wire->read()), bcd2bin(h), bcd2bin(m), 0);
  }
  Ds3231Alarm1Mode getAlarm1Mode() {
    ask(0x07, 4);
    uint8_t mode = wire->read() >> 7;
    mode |= (wire->read() & 0x80) >> 6;
    mode |= (wire->read() & 0x80) >> 5;
    const uint8_t d = wire->read();
    return (Ds3231Alarm1Mode)(mode | (d & 0x80) >> 4 | (d & 0x40) >> 2);
  }
  Ds3231Alarm2Mode getAlarm2Mode() {
    ask(0x0B, 3);
    uint8_t mode = wire->read() >> 7;
    mode |= (wire->read() & 0x80) >> 6;
    const uint8_t d = wire->read();
    return (Ds3231Alarm2Mode)(mode | (d & 0x80) >> 5 | (d & 0x40) >> 3);
  }
  void disableAlarm(uint8_t n) { set(0x0E, get(0x0E) & ~(1 << (n - 1))); }
  void clearAlarm(uint8_t n) { set(0x0F, get(0x0F) & ~(1 << (n - 1))); }
  bool alarmFired(uint8_t n) { return get(0x0F) >> (n - 1) & 1; }

  void enable32K() { set(0x0F, get(0x0F) | 0x08); }
  void disable32K() { set(0x0F, get(0x0F) & ~0x08); }
  bool isEnabled32K() { return get(0x0F) >> 3 & 1; }
  /** Degrees Celsius, to a quarter. It measures every 64 seconds. */
  float getTemperature() {
    ask(0x11, 2);
    const int8_t whole = wire->read();
    return whole + (wire->read() >> 6) * 0.25F;
  }

private:
  static uint8_t day(const DateTime &t, bool ofWeek, bool any) {
    return (ofWeek ? weekday(t.dayOfTheWeek()) | 0x40 : bin2bcd(t.day())) | (any ? 0x80 : 0);
  }
  /** The first week of May 2000 began on a Monday, so a day of the week comes back as its date there. */
  static uint8_t dayOf(uint8_t reg) { return reg & 0x40 ? reg & 0x0F : bcd2bin(reg & 0x3F); }
};

/** The older DS1307, which keeps the time in the same registers at the same address. */
class RTC_DS1307 : RTC_I2C {
public:
  bool begin(TwoWire *w = &Wire) { return start(w, 0x68); }
  void adjust(const DateTime &t) { putTime(t); }
  uint8_t isrunning() { return !(get(0) >> 7); }
  DateTime now() { return getTime(); }
};

/** A clock with no parts at all, that counts from when it's set by the Nano's own time. */
class RTC_Millis {
public:
  void begin(const DateTime &t) { adjust(t); }
  void adjust(const DateTime &t) { at = millis(); last = t.unixtime(); }
  DateTime now() {
    const uint32_t passed = (millis() - at) / 1000;
    at += passed * 1000;
    last += passed;
    return DateTime(last);
  }

private:
  uint32_t at = 0, last = SECONDS_FROM_1970_TO_2000;
};
