# Which WiFi networks are in reach, and how strong each is.
import network

wifi = network.WLAN(network.STA_IF)
wifi.active(True)
for name, address, channel, strength, security, hidden in wifi.scan():
    print(name.decode(), "on channel", channel, strength, "dBm")
