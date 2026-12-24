# The time from the network, in UTC.
import network
import ntptime
import time

wifi = network.WLAN(network.STA_IF)
wifi.active(True)
wifi.connect("Bredbord", "breadboard")
while not wifi.isconnected():
    time.sleep_ms(100)

ntptime.settime()
while True:
    year, month, day, hour, minute, second = time.gmtime()[:6]
    print("{}-{:02}-{:02} {:02}:{:02}:{:02}".format(year, month, day, hour, minute, second))
    time.sleep(1)
