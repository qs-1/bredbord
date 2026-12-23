# An MPU-6050: SDA to GP4, SCL to GP5, VCC to 3V3 and GND to GND. Tilt it on its card.
from machine import I2C, Pin
from mpu6050 import MPU6050
import time

i2c = I2C(0, sda=Pin(4), scl=Pin(5), freq=400_000)
mpu = MPU6050(i2c)

while True:
    tilt = mpu.read_angle()
    print("Tilt about X {:.0f}, about Y {:.0f}".format(tilt["x"], tilt["y"]))
    time.sleep_ms(250)
