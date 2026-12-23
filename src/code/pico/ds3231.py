# A DS3231 real-time clock on I2C, for MicroPython. Written for Bredbord, with the names programs use of the module
# of the same name. Times are (year, month, day, weekday, hour, minute, second, 0), as machine.RTC has them.

AL1_EVERY_S = 0x0F
AL1_MATCH_S = 0x0E
AL1_MATCH_MS = 0x0C
AL1_MATCH_HMS = 0x08
AL1_MATCH_DHMS = 0x00
AL2_EVERY_M = 0x07
AL2_MATCH_M = 0x06
AL2_MATCH_HM = 0x04
AL2_MATCH_DHM = 0x00


def _bcd(v):
    return v // 10 << 4 | v % 10


def _dec(v):
    return (v >> 4) * 10 + (v & 15)


# A time to `n` figures, what's left out being 0.
def _filled(time, n):
    time = tuple(time) if type(time) in (tuple, list) else (time,)
    return time + (0,) * (n - len(time))


class DS3231:
    FREQ_1 = 1
    FREQ_1024 = 2
    FREQ_4096 = 3
    FREQ_8192 = 4

    def __init__(self, i2c, addr=0x68):
        self.i2c = i2c
        self.addr = addr

    def _get(self, reg, n=1):
        return self.i2c.readfrom_mem(self.addr, reg, n)

    def _put(self, reg, *values):
        self.i2c.writeto_mem(self.addr, reg, bytes(values))

    def _bits(self, reg, clear, on):
        self._put(reg, self._get(reg)[0] & ~clear | on)

    # The time, or sets it to one like it: the seconds can be left out.
    def datetime(self, datetime=None):
        if datetime is None:
            s, m, h, w, d, mo, y = self._get(0, 7)
            if h & 0x40:
                h = _dec(h & 0x1F) % 12 + (12 if h & 0x20 else 0)
            else:
                h = _dec(h & 0x3F)
            return (2000 + _dec(y), _dec(mo & 0x1F), _dec(d), w, h, _dec(m), _dec(s & 0x7F), 0)
        y, mo, d, w, h, m = datetime[:6]
        s = datetime[6] if len(datetime) > 6 else 0
        self._put(0, _bcd(s), _bcd(m), _bcd(h), w, _bcd(d), _bcd(mo), _bcd(y % 100))
        self._bits(0x0F, 0x80, 0)

    # The time as time.localtime() gives it, or sets it to the Pico's own.
    def get_time(self):
        y, mo, d, w, h, m, s, _ = self.datetime()
        return (y, mo, d, h, m, s, w - 1, 0)

    def save_time(self):
        import time

        y, mo, d, h, m, s, w, _ = time.localtime()
        self.datetime((y, mo, d, w + 1, h, m, s, 0))

    # Whether it has stopped since it was last set, so its time means nothing.
    def OSF(self):
        return bool(self._get(0x0F)[0] & 0x80)

    # A square wave on SQW, by one of the FREQ_ numbers; False for the alarms to have the pin.
    def square_wave(self, freq=None):
        if freq is None:
            return self._get(0x0E)[0]
        self._bits(0x0E, 0x1C, 0x04 if not freq else (freq - 1) << 3)
        return True

    def output_32kHz(self, enable=True):
        self._bits(0x0F, 0x08, 0x08 if enable else 0)

    # Seconds, minutes, hours and day to go off at, as far as `match` looks at them.
    def alarm1(self, time=None, match=AL1_MATCH_DHMS, int_en=True, weekday=False):
        if time is None:
            return self._get(0x07, 4)
        s, m, h, d = _filled(time, 4)
        self._put(
            0x07, _bcd(s) | (match & 1) << 7, _bcd(m) | (match & 2) << 6, _bcd(h) | (match & 4) << 5,
            _bcd(d) | (match & 8) << 4 | (0x40 if weekday else 0),
        )
        self.alarm_int(int_en, 1)
        self.check_alarm(1)

    def alarm2(self, time=None, match=AL2_MATCH_DHM, int_en=True, weekday=False):
        if time is None:
            return self._get(0x0B, 3)
        m, h, d = _filled(time, 3)
        self._put(
            0x0B, _bcd(m) | (match & 1) << 7, _bcd(h) | (match & 2) << 6,
            _bcd(d) | (match & 4) << 5 | (0x40 if weekday else 0),
        )
        self.alarm_int(int_en, 2)
        self.check_alarm(2)

    # Whether an alarm pulls SQW low when it goes off.
    def alarm_int(self, enable=True, alarm=0):
        which = alarm or 3
        self._bits(0x0E, which, 0x04 | (which if enable else 0))

    # Whether it has gone off since it was last asked: asking lets SQW go again.
    def check_alarm(self, alarm):
        rang = bool(self._get(0x0F)[0] & alarm)
        if rang:
            self._bits(0x0F, alarm, 0)
        return rang

    # Degrees Celsius, to a quarter. It measures every 64 seconds.
    def temperature(self):
        high, low = self._get(0x11, 2)
        return (high - 256 if high > 127 else high) + (low >> 6) / 4
