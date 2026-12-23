# An RGB LED, common cathode: R to GP13, G to GP14 and B to GP15, each through a 100 Ohm resistor, and its - leg to GND.
# For a common anode one, + goes to 3V3 and each colour is 65535 minus the number here.
from machine import Pin, PWM
import time

red, green, blue = (PWM(Pin(n), freq=1000) for n in (13, 14, 15))

def show(r, g, b):
    # Each 0 to 255; the pins count to 65535.
    red.duty_u16(r * 257)
    green.duty_u16(g * 257)
    blue.duty_u16(b * 257)

while True:
    # Red to green, green to blue, and blue back to red.
    for i in range(256):
        show(255 - i, i, 0)
        time.sleep_ms(8)
    for i in range(256):
        show(0, 255 - i, i)
        time.sleep_ms(8)
    for i in range(256):
        show(i, 0, 255 - i)
        time.sleep_ms(8)
