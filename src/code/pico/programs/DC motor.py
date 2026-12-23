# A small motor takes more than a pin can give, so a 2N2222 switches it: motor + to VBUS, motor - to the
# collector, emitter to GND, base to GP15 through 220 ohms. Put a 1N4148 across the motor, its stripe at +.
from machine import Pin, PWM
import time

motor = PWM(Pin(15), freq=1000)

while True:
    for percent in range(15, 101, 5):
        motor.duty_u16(percent * 65535 // 100)
        time.sleep_ms(150)
    motor.duty_u16(0)  # it coasts to a stop
    time.sleep(2)
