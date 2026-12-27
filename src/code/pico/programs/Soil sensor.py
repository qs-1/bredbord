# A capacitive soil sensor: VCC to 3V3, GND to GND and AOUT to GP26. The wetter the soil, the lower it reads.
# The LED comes on when the plant needs water.
from machine import ADC, Pin
import time

IN_AIR = 2.54  # volts; yours will differ a little: read it dry, then in a glass of water
IN_WATER = 1.27

sensor = ADC(26)
led = Pin("LED", Pin.OUT)

while True:
    volts = sensor.read_u16() * 3.3 / 65535
    moisture = round(100 * (IN_AIR - volts) / (IN_AIR - IN_WATER))
    led.value(moisture < 30)
    print(moisture, "%")
    time.sleep_ms(500)
