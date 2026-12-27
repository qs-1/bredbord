# A KY-040: CLK to GP2, DT to GP3, SW to GP4, + to 3V3 and GND to GND. Turn it to count, push it to start again from 0.
from machine import Pin
import time

clk = Pin(2, Pin.IN)
dt = Pin(3, Pin.IN)
# Nothing on the board pulls SW up.
sw = Pin(4, Pin.IN, Pin.PULL_UP)
count = 0

def turned(pin):
    # As CLK goes low, DT is still high when it turns clockwise, and already low the other way.
    global count
    count += 1 if dt.value() else -1

clk.irq(turned, Pin.IRQ_FALLING)
shown = None
while True:
    if not sw.value():
        count = 0
    if count != shown:
        shown = count
        print(shown)
    time.sleep_ms(20)
