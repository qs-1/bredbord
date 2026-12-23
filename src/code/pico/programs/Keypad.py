# A 4 x 4 keypad, its wires in order from R1 to GP2 up to C4 to GP9. Each key pressed is printed.
from machine import Pin
import time

KEYS = ("123A", "456B", "789C", "*0#D")
rows = [Pin(n, Pin.IN, Pin.PULL_UP) for n in (2, 3, 4, 5)]
cols = [Pin(n, Pin.IN) for n in (6, 7, 8, 9)]

def pressed():
    # One column low at a time: a row that goes low with it has its key down.
    for c, col in enumerate(cols):
        col.init(Pin.OUT, value=0)
        time.sleep_us(10)
        for r, row in enumerate(rows):
            if row.value() == 0:
                col.init(Pin.IN)
                return KEYS[r][c]
        col.init(Pin.IN)
    return None

last = None
while True:
    key = pressed()
    if key and key != last:
        print(key)
    last = key
    time.sleep_ms(20)
