# A passive buzzer: + to GP15, - to GND. It plays the frequency its pin is switched at.
from machine import Pin, PWM
import time

buzzer = PWM(Pin(15))
NOTES = {"C": 523, "D": 587, "E": 659, "F": 698, "G": 784, "A": 880}

def play(note, ms):
    buzzer.freq(NOTES[note])
    buzzer.duty_u16(32768)
    time.sleep_ms(ms)
    buzzer.duty_u16(0)
    time.sleep_ms(40)

while True:
    for note in "CCGGAAG":
        play(note, 260)
    time.sleep(1)
