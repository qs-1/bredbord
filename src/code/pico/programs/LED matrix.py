# An 8 x 8 matrix on a MAX7219: DIN to GP19, CS to GP17, CLK to GP18, VCC to VBUS, which is 5 V, and GND to GND.
from machine import Pin, SPI
from max7219 import Matrix8x8
import time

spi = SPI(0, baudrate=1_000_000, sck=Pin(18), mosi=Pin(19))
matrix = Matrix8x8(spi, Pin(17), 1)
matrix.brightness(8)

message = "Hello, Pico!"
while True:
    # The letters are 8 dots wide, and go past from right to left.
    for x in range(8, -8 * len(message), -1):
        matrix.fill(0)
        matrix.text(message, x, 0)
        matrix.show()
        time.sleep_ms(70)
