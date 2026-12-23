# A 28BYJ-48 stepper on its ULN2003 board: IN1 to GP2, IN2 to GP3, IN3 to GP4, IN4 to GP5, + to VBUS, - to GND.
from machine import Pin
import time

coils = [Pin(n, Pin.OUT) for n in (2, 3, 4, 5)]
# Half steps: one coil, then that and the next together. 4096 of them are one turn.
STEPS = (0b0001, 0b0011, 0b0010, 0b0110, 0b0100, 0b1100, 0b1000, 0b1001)
at = 0

def turn(degrees):
    global at
    for _ in range(abs(degrees) * 4096 // 360):
        at += 1 if degrees > 0 else -1
        for i, coil in enumerate(coils):
            coil.value(STEPS[at % 8] >> i & 1)
        time.sleep_ms(1)

while True:
    turn(90)
    time.sleep_ms(500)
    turn(-90)
    time.sleep_ms(500)
