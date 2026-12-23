# An HC-SR501: VCC to VBUS, which is 5 V, OUT to GP2 and GND to GND. OUT gives 3.3 V, so it can go straight to a pin.
# For its first minute it can go off by itself.
from machine import Pin
import time

pir = Pin(2, Pin.IN)
led = Pin("LED", Pin.OUT)
was_moving = False

print("Watching")
while True:
    # OUT goes high when somebody moves, and stays high for a few seconds after.
    moving = pir.value() == 1
    led.value(moving)
    if moving != was_moving:
        was_moving = moving
        print("Somebody moved" if moving else "All quiet")
    time.sleep(0.02)
