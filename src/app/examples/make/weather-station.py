# A small weather station: a BME280 and an OLED on the same two wires, GP16 and GP17. Pick the sensor and move its
# sliders: the line across the bottom is the temperature over the last minute.
from machine import I2C, Pin
from bme280 import BME280
from ssd1306 import SSD1306_I2C
import time

i2c = I2C(0, sda=Pin(16), scl=Pin(17), freq=400000)
sensor = BME280(i2c=i2c)
oled = SSD1306_I2C(128, 64, i2c)

past = []

while True:
    # Hundredths of a degree, 1/256 pascal and 1/1024 percent, as the driver gives them.
    t, p, h = sensor.read_compensated_data()
    past = (past + [t])[-120:]

    oled.fill(0)
    oled.text("%.1f C" % (t / 100), 0, 0)
    oled.text("%d %%" % (h // 1024), 88, 0)
    oled.text("%d hPa" % (p // 25600), 0, 12)

    low, high = min(past) - 50, max(past) + 50
    for x, v in enumerate(past):
        y = 63 - (v - low) * 36 // (high - low)
        oled.vline(x + 4, y, 64 - y, 1)
    oled.show()
    time.sleep_ms(500)
