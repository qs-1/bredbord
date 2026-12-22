# A 0.96" OLED: SDA to GP4, SCL to GP5, VCC to 3V3 and GND to GND.
from machine import I2C, Pin
from ssd1306 import SSD1306_I2C
import time

i2c = I2C(0, sda=Pin(4), scl=Pin(5), freq=400_000)
screen = SSD1306_I2C(128, 64, i2c)

x, y, dx, dy = 20, 30, 3, 2
while True:
    screen.fill(0)
    screen.rect(0, 0, 128, 64, 1)
    screen.text("Hello, Pico!", 16, 8)
    screen.ellipse(x, y, 5, 5, 1, True)
    screen.show()
    x += dx
    y += dy
    if not 8 < x < 120:
        dx = -dx
    if not 24 < y < 56:
        dy = -dy
    time.sleep_ms(20)
