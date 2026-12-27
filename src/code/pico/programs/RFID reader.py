# An RC522: SDA to GP5, SCK to GP2, MOSI to GP3, MISO to GP4, RST to GP6, 3.3V to 3V3 and GND to GND.
# It prints the number of each card held to it. The card in UNLOCKS turns the LED on GP15 on, and any other turns it off.
from machine import Pin
from mfrc522 import MFRC522
import time

UNLOCKS = [0x5A, 0x1C, 0x9E, 0x33]

led = Pin(15, Pin.OUT)
reader = MFRC522(sck=2, mosi=3, miso=4, rst=6, cs=5)
print("Ready")
while True:
    stat, bits = reader.request(reader.REQIDL)
    if stat == reader.OK:
        stat, uid = reader.SelectTagSN()
        if stat == reader.OK:
            known = uid == UNLOCKS
            print(" ".join("%02X" % b for b in uid), "Open" if known else "Not known")
            led.value(known)
            # The card says nothing more until it is taken away and held to the reader again.
            reader.halt()
    time.sleep_ms(100)
