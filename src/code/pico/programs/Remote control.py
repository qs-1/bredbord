# An infrared receiver: OUT to GP15, GND to GND and VCC to 3V3. Each key of the remote is printed, and OK switches the
# LED.
from machine import Pin
import time

led = Pin(25, Pin.OUT)
out = Pin(15, Pin.IN, Pin.PULL_UP)

last = time.ticks_us()
bits = 0
count = -1
ready = None

def fell(pin):
    # OUT goes low at the start of each burst, so how long since the last one says what it was: 13.5 ms after the
    # one that begins a message, then 1.1 ms for a 0 and 2.3 ms for a 1, the lowest bit first.
    global last, bits, count, ready
    now = time.ticks_us()
    gap = time.ticks_diff(now, last)
    last = now
    if 12000 < gap < 15000:
        bits = count = 0
    elif count >= 0:
        if gap > 2800:
            count = -1
            return
        bits |= (gap > 1700) << count
        count += 1
        if count == 32:
            ready = bits
            count = -1

out.irq(fell, Pin.IRQ_FALLING)

while True:
    if ready is not None:
        # The key's number is the third byte, and the fourth is the same upside down.
        key, check = (ready >> 16) & 255, ready >> 24
        ready = None
        if key ^ check == 255:
            print("Key 0x%02X" % key)
            if key == 0x1C:
                led.toggle()
    time.sleep_ms(5)
