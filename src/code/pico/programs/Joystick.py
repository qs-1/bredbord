# A joystick: GND to GND, +5V to 3V3, VRx to GP26, VRy to GP27 and SW to GP22.
from machine import ADC, Pin
import time

x = ADC(26)
y = ADC(27)
# The switch joins the pin to ground, so something has to hold it up the rest of the time.
switch = Pin(22, Pin.IN, Pin.PULL_UP)

while True:
    # 0 at the left and at the top, and about 32768 in the middle.
    print("x", x.read_u16(), " y", y.read_u16(), " pressed" if switch.value() == 0 else "")
    time.sleep_ms(100)
