# A strip of 30 WS2812B LEDs: DIN to GP15, VCC to VBUS, which is 5 V, and GND to GND.
from machine import Pin
from neopixel import NeoPixel
import time

COUNT = 30
strip = NeoPixel(Pin(15), COUNT)

while True:
    # A light runs to the end and back, with a tail behind it. All 30 at full white take 1.6 A, so it stays dim.
    for step in range(2 * COUNT):
        for i in range(COUNT):
            place = i if step < COUNT else 2 * COUNT - 1 - i
            behind = step - place
            level = 60 >> behind if 0 <= behind < 6 else 0
            strip[i] = (level, level // 3, 0)
        strip.write()
        time.sleep_ms(25)
