# A stick of 8 WS2812B LEDs: DIN to GP15, VCC to VBUS, which is 5 V, and GND to GND.
from machine import Pin
from neopixel import NeoPixel
import time

COUNT = 8
strip = NeoPixel(Pin(15), COUNT)

def wheel(step, level=60):
    # Round the colours in 256 steps: red to green, green to blue, and back to red.
    step %= 256
    part, along = step // 86, step % 86 * 3
    up, down = level * along // 255, level * (255 - along) // 255
    return ((down, up, 0), (0, down, up), (up, 0, down))[part]

first = 0
while True:
    for i in range(COUNT):
        strip[i] = wheel(first + i * 256 // COUNT)
    strip.write()  # nothing changes until it's all sent
    first += 2
    time.sleep_ms(15)
