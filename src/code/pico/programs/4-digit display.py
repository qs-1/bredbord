# Four digits, common cathode. a, b, c, d, e, f, g and dp go to GP2, GP3, GP4, GP5, GP6, GP7, GP8 and GP9, each
# through a 1K resistor, and DIG1 to DIG4 to GP16, GP17, GP18 and GP19. It counts seconds, with tenths.
from machine import Pin
import time

# A bit for each segment of 0 to 9: a is the lowest.
CODES = (0x3F, 0x06, 0x5B, 0x4F, 0x66, 0x6D, 0x7D, 0x07, 0x7F, 0x6F)
segments = [Pin(n, Pin.OUT, value=0) for n in (2, 3, 4, 5, 6, 7, 8, 9)]
# A digit is lit while its pin is low.
digits = [Pin(n, Pin.OUT, value=1) for n in (16, 17, 18, 19)]

def light(digit, code):
    for bit, pin in enumerate(segments):
        pin.value(code >> bit & 1)
    digits[digit].value(0)
    time.sleep_ms(3)
    digits[digit].value(1)

start = time.ticks_ms()
while True:
    tenths = time.ticks_diff(time.ticks_ms(), start) // 100 % 10000
    text = "%2d%d" % (tenths // 10, tenths % 10)
    text = " " * (4 - len(text)) + text
    # One digit after another, faster than the eye sees.
    for digit, char in enumerate(text):
        if char != " ":
            # The point is after the third digit.
            light(digit, CODES[int(char)] | (0x80 if digit == 2 else 0))
