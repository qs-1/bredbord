# An active buzzer: + to GP15, - to GND. It beeps by itself while the pin is high.
from machine import Pin
import time

buzzer = Pin(15, Pin.OUT)

def beep(ms):
    buzzer.on()
    time.sleep_ms(ms)
    buzzer.off()
    time.sleep_ms(100)

while True:
    beep(60)
    beep(60)
    beep(300)
    time.sleep(1.5)
