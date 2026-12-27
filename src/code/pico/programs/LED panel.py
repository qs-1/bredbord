# An 8 x 8 panel of WS2812B LEDs: DIN to GP15, VCC to VBUS, which is 5 V, and GND to GND.
from machine import Pin
from neopixel import NeoPixel
import time

SIDE = 8
panel = NeoPixel(Pin(15), SIDE * SIDE)

# A heart, one number for each row and one bit for each LED.
HEART = (0b01100110, 0b11111111, 0b11111111, 0b11111111, 0b01111110, 0b00111100, 0b00011000, 0b00000000)

def draw(rows, color):
    for y in range(SIDE):
        for x in range(SIDE):
            on = rows[y] >> (SIDE - 1 - x) & 1
            panel[y * SIDE + x] = color if on else (0, 0, 0)  # each row runs from left to right
    panel.write()

while True:
    # It beats: brighter and dimmer. All 64 at full white take over 3 A, so it stays dim.
    for level in list(range(4, 40, 4)) + list(range(40, 4, -4)):
        draw(HEART, (level, 0, level // 4))
        time.sleep_ms(30)
