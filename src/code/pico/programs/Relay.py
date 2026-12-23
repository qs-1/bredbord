# A relay's coil takes 100 mA at 5 V, so a 2N2222 switches it: COIL A to VBUS, COIL B to the collector, emitter to
# GND, base to GP15 through 470 ohms. Put a 1N4148 across the coil, its stripe at COIL A.
from machine import Pin
import time

relay = Pin(15, Pin.OUT)

while True:
    relay.on()  # COM1 is joined to NO1
    time.sleep(1)
    relay.off()  # and back to NC1
    time.sleep(1)
