# A KY-038: DO to GP15, AO to GP26, + to 3V3 and G to GND. A clap turns the Pico's LED on, and the next one turns it off.
# Turn the trimmer until the second light on the sensor just goes out: at 3.3 V that is near 6.7 k.
from machine import ADC, Pin
import time

do = Pin(15, Pin.IN)
ao = ADC(26)
led = Pin("LED", Pin.OUT)
heard = False

def clapped(pin):
    global heard
    heard = True

# DO is high for only a few milliseconds.
do.irq(clapped, Pin.IRQ_RISING)
# Where AO rests. DO goes high under half of 3.3 V.
print("%.2f V" % (ao.read_u16() * 3.3 / 65535))
while True:
    if heard:
        led.toggle()
        print("On" if led.value() else "Off")
        time.sleep_ms(200)  # one clap makes DO go high several times
        heard = False
    time.sleep_ms(5)
