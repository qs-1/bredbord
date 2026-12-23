# An HC-SR04: VCC to VBUS, which is 5 V, GND to GND and TRIG to GP2. ECHO gives 5 V and a Pico's pins take 3.3 V, so it
# comes through two 1 kOhm resistors: one from ECHO to GP3, and one from GP3 to GND.
from hcsr04 import HCSR04
import time

sensor = HCSR04(trigger_pin=2, echo_pin=3)

while True:
    try:
        print(round(sensor.distance_cm(), 1), "cm")
    except OSError:
        print("Nothing in range")
    time.sleep(0.25)
