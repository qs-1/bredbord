# A micro servo: brown to GND, red to VBUS (it needs 5 V), orange (SIG) to GP15.
from machine import Pin, PWM
import time

servo = PWM(Pin(15), freq=50)

def turn(angle):
    # 0.544 ms for 0 degrees, 2.4 ms for 180.
    servo.duty_ns(544_000 + 1_856_000 * angle // 180)

while True:
    for angle in range(0, 181, 2):
        turn(angle)
        time.sleep_ms(20)
    turn(0)
    time.sleep(1)
