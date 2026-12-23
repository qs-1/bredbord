# A 16 × 2 LCD on I2C: SDA to GP4, SCL to GP5, VCC to 3V3 and GND to GND. It's made for 5 V, but then it pulls
# SDA and SCL up to 5 V, which is too much for a Pico. At 3.3 V it's fainter: turn its contrast up to 100 %.
from machine import I2C, Pin
from pico_i2c_lcd import I2cLcd
import time

i2c = I2C(0, sda=Pin(4), scl=Pin(5), freq=400_000)
lcd = I2cLcd(i2c, 0x27, 2, 16)
lcd.putstr("Hello, Pico!")

while True:
    lcd.move_to(0, 1)
    lcd.putstr("On for {} s".format(time.ticks_ms() // 1000))
    time.sleep_ms(200)
