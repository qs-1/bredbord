# A tilt switch from GP2 to GND, either way round. Leant over it opens, and the pin's pull-up takes GP2 high.
from machine import Pin
import time

tilt = Pin(2, Pin.IN, Pin.PULL_UP)
led = Pin("LED", Pin.OUT)
was_tilted = False

while True:
    tilted = tilt.value() == 1
    led.value(tilted)
    if tilted != was_tilted:
        was_tilted = tilted
        print("Tilted" if tilted else "Upright")
    time.sleep_ms(50)  # the balls rattle for a moment
