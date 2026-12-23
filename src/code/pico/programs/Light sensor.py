# A light sensor and a 10 kOhm resistor in a row from 3V3 to GND, with GP26 between the two:
# 3V3, sensor, GP26, resistor, GND. The brighter it is, the higher GP26 goes. The LED comes on in the dark.
from machine import ADC, Pin
import time

sensor = ADC(26)
led = Pin(25, Pin.OUT)

while True:
    level = sensor.read_u16()
    # Two levels, so that it doesn't flicker at dusk.
    if level < 20000:
        led.on()
    if level > 26000:
        led.off()
    print(level)
    time.sleep_ms(100)
