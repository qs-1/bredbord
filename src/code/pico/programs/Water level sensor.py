# A water level sensor: S to GP26, + to 3V3 and - to GND. It gives 0 V when dry, and more the deeper it is.
from machine import ADC
import time

sensor = ADC(26)

while True:
    volts = sensor.read_u16() * 3.3 / 65535
    print(f"{volts:.2f} V")
    time.sleep_ms(500)
