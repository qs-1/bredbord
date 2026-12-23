# A 10 kOhm thermistor and a 10 kOhm resistor in a row from 3V3 to GND, with GP26 between the two:
# 3V3, resistor, GP26, thermistor, GND.
from machine import ADC
import math
import time

RESISTOR = 10000
# From the thermistor's datasheet: its resistance at 25 C, and how steeply that falls.
AT_25 = 10000
B = 3950

sensor = ADC(26)

while True:
    level = sensor.read_u16()
    # The two share the 3.3 V in proportion to their resistances.
    ohms = RESISTOR * level / (65535 - level)
    kelvin = 1 / (1 / 298.15 + math.log(ohms / AT_25) / B)
    print("%.1f C" % (kelvin - 273.15))
    time.sleep_ms(500)
