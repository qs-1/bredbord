# Four digits on a TM1637: CLK to GP2, DIO to GP3, VCC to 3V3 and GND to GND. It counts minutes and seconds from when
# the program started.
from machine import Pin
import time
import tm1637

display = tm1637.TM1637(clk=Pin(2), dio=Pin(3), brightness=5)
start = time.ticks_ms()

while True:
    ms = time.ticks_diff(time.ticks_ms(), start)
    seconds = ms // 1000
    # The colon goes on and off twice a second.
    display.numbers(seconds // 60 % 100, seconds % 60, colon=ms % 1000 < 500)
    time.sleep_ms(50)
