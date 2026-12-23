# A DS3231: SDA to GP4, SCL to GP5, VCC to 3V3 and GND to GND.
from machine import I2C, Pin
from ds3231 import DS3231
import time

i2c = I2C(0, sda=Pin(4), scl=Pin(5), freq=400_000)
rtc = DS3231(i2c)

# With no coin cell it forgets the time: set it.
if rtc.OSF():
    rtc.datetime((2030, 1, 31, 4, 12, 30, 0))

while True:
    year, month, day, weekday, hour, minute, second, _ = rtc.datetime()
    print("{}-{:02}-{:02} {:02}:{:02}:{:02}".format(year, month, day, hour, minute, second))
    time.sleep(1)
