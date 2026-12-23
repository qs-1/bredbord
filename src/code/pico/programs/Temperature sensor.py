# A TMP36: +VS to 3V3, VOUT to GP26 and GND to GND. It gives half a volt at 0 C, and 10 mV more for each degree.
from machine import ADC
import time

sensor = ADC(26)

while True:
    volts = sensor.read_u16() * 3.3 / 65535
    print("%.1f C" % ((volts - 0.5) * 100))
    time.sleep_ms(500)
