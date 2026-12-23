# A BME280: SDA to GP4, SCL to GP5, VIN to 3V3 and GND to GND.
from machine import I2C, Pin
from bme280 import BME280
import time

i2c = I2C(0, sda=Pin(4), scl=Pin(5), freq=400_000)
bme = BME280(i2c=i2c)

while True:
    temperature, pressure, humidity = bme.values
    print(temperature, pressure, humidity)
    time.sleep(1)
