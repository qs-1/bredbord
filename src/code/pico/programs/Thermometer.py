# A DS18B20: GND to GND, DQ to GP2 and VDD to 3V3, with a 4.7 kOhm resistor from DQ to VDD. More of them can go on the
# same three wires, and share the resistor.
from machine import Pin
import ds18x20
import onewire
import time

sensors = ds18x20.DS18X20(onewire.OneWire(Pin(2)))
found = sensors.scan()
print("Found", len(found))

while True:
    # They all measure at once, which takes three quarters of a second.
    sensors.convert_temp()
    time.sleep_ms(750)
    for number in found:
        print(sensors.read_temp(number), "C")
    time.sleep_ms(250)
