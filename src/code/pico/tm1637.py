# Four digits and a colon on a TM1637, on any two pins, written for Bredbord.
from micropython import const
from time import sleep_us, sleep_ms

_DATA = const(0x40)
_ADDRESS = const(0xC0)
_CONTROL = const(0x80)
_ON = const(8)
_COLON = const(0x80)

# The bars of 0 to 9, A to Z, a blank, - and *, which is a degree sign.
_SEGMENTS = (
    b"\x3f\x06\x5b\x4f\x66\x6d\x7d\x07\x7f\x6f\x77\x7c\x39\x5e\x79\x71\x3d\x76\x06\x1e"
    b"\x76\x38\x55\x54\x3f\x73\x67\x50\x6d\x78\x3e\x1c\x2a\x76\x6e\x5b\x00\x40\x63"
)


class TM1637:
    def __init__(self, clk, dio, brightness=7):
        self.clk = clk
        self.dio = dio
        if not 0 <= brightness <= 7:
            raise ValueError("Brightness out of range")
        self._brightness = brightness
        clk.init(clk.OUT, value=0)
        # High is letting go of the wire, which the display's board pulls up: the display holds it low to answer.
        dio.init(dio.OPEN_DRAIN, value=0)
        sleep_us(10)
        self._mode()
        self._light()

    def _start(self):
        self.dio(0)
        sleep_us(10)
        self.clk(0)
        sleep_us(10)

    def _stop(self):
        self.dio(0)
        sleep_us(10)
        self.clk(1)
        sleep_us(10)
        self.dio(1)

    def _mode(self):
        self._start()
        self._byte(_DATA)
        self._stop()

    def _light(self):
        self._start()
        self._byte(_CONTROL | _ON | self._brightness)
        self._stop()

    def _byte(self, value):
        for i in range(8):
            self.dio((value >> i) & 1)
            sleep_us(10)
            self.clk(1)
            sleep_us(10)
            self.clk(0)
            sleep_us(10)
        # One more tick, in which the display holds the wire low to say it got it.
        self.dio(1)
        sleep_us(10)
        self.clk(1)
        sleep_us(10)
        self.clk(0)
        self.dio(0)
        sleep_us(10)

    def brightness(self, val=None):
        if val is None:
            return self._brightness
        if not 0 <= val <= 7:
            raise ValueError("Brightness out of range")
        self._brightness = val
        self._mode()
        self._light()

    def write(self, segments, pos=0):
        # The bars themselves, a byte a digit.
        if not 0 <= pos <= 5:
            raise ValueError("Position out of range")
        self._mode()
        self._start()
        self._byte(_ADDRESS | pos)
        for bars in segments:
            self._byte(bars)
        self._stop()
        self._light()

    def encode_digit(self, digit):
        return _SEGMENTS[digit & 15]

    def encode_string(self, string):
        return bytearray(self.encode_char(c) for c in string)

    def encode_char(self, char):
        o = ord(char)
        if char == " ":
            return _SEGMENTS[36]
        if char == "*":
            return _SEGMENTS[38]
        if char == "-":
            return _SEGMENTS[37]
        if 65 <= o <= 90:
            return _SEGMENTS[o - 55]
        if 97 <= o <= 122:
            return _SEGMENTS[o - 87]
        if 48 <= o <= 57:
            return _SEGMENTS[o - 48]
        raise ValueError("No bars for " + repr(char))

    def hex(self, val):
        self.write(self.encode_string("{:04x}".format(val & 0xFFFF)))

    def number(self, num):
        self.write(self.encode_string("{: >4d}".format(max(-999, min(num, 9999)))))

    def numbers(self, num1, num2, colon=True):
        num1 = max(-9, min(num1, 99))
        num2 = max(-9, min(num2, 99))
        bars = self.encode_string("{:0>2d}{:0>2d}".format(num1, num2))
        if colon:
            bars[1] |= _COLON
        self.write(bars)

    def temperature(self, num):
        if num < -9:
            self.show("lo")
        elif num > 99:
            self.show("hi")
        else:
            self.write(self.encode_string("{: >2d}".format(num)))
        self.write(self.encode_string("*C"), 2)

    def show(self, string, colon=False):
        bars = self.encode_string(string)
        if len(bars) > 1 and colon:
            bars[1] |= _COLON
        self.write(bars[:4])

    def scroll(self, string, delay=250):
        # Letters, or a list of the bars themselves.
        bars = bytearray(string) if isinstance(string, list) else self.encode_string(string)
        bars = bytearray(4) + bars + bytearray(4)
        for i in range(len(bars) - 3):
            self.write(bars[i : i + 4])
            sleep_ms(delay)


class TM1637Decimal(TM1637):
    # For the displays with a point after each digit: one in a string goes with the character before it.
    def encode_string(self, string):
        bars = bytearray()
        for c in string:
            if c == "." and bars:
                bars[-1] |= _COLON
            else:
                bars.append(self.encode_char(c))
        return bars
