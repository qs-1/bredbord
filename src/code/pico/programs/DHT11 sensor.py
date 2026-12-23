# A DHT11 on its small board: + to 3V3, OUT to GP2 and - to GND. One without a board also needs 10 kOhm from its data
# pin to 3V3.
from machine import Pin
import dht
import time

sensor = dht.DHT11(Pin(2))

while True:
    # It measures once a second.
    time.sleep(1.5)
    try:
        sensor.measure()
        print(sensor.temperature(), "C,", sensor.humidity(), "% humidity")
    except OSError:
        print("No answer: check the wiring")
