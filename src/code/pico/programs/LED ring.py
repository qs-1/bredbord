# A ring of 16 WS2812B LEDs: DIN to GP15, VCC to VBUS, which is 5 V, and GND to GND.
from machine import Pin
from neopixel import NeoPixel
import time

COUNT = 16
ring = NeoPixel(Pin(15), COUNT)
colors = ((80, 10, 0), (0, 70, 20), (10, 20, 90))
at = 0

while True:
    # One light runs round, in the next colour each time, and those behind it fade out.
    for i in range(COUNT):
        r, g, b = ring[i]
        ring[i] = (r * 3 // 4, g * 3 // 4, b * 3 // 4)
    ring[at % COUNT] = colors[at // COUNT % len(colors)]
    ring.write()
    at += 1
    time.sleep_ms(45)
