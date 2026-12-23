# An L293D turns a motor both ways: EN1,2 to GP15, 1A to GP14, 2A to GP13, the motor between 1Y and 2Y.
# VCC1 to VBUS, VCC2 to the motor's own supply (VBUS will do for a small one), and GND to GND.
from machine import Pin, PWM
import time

enable = PWM(Pin(15), freq=1000)
in1 = Pin(14, Pin.OUT)
in2 = Pin(13, Pin.OUT)

def drive(percent):
    in1.value(percent > 0)
    in2.value(percent < 0)
    enable.duty_u16(abs(percent) * 65535 // 100)

while True:
    for percent in (100, 0, -60, 0):
        drive(percent)
        time.sleep(2 if percent else 1)
