# A page with a switch for the blue LED on the board. Open it from the ESP32's card once this says its address.
from machine import Pin
import network
import socket
import time

led = Pin(2, Pin.OUT)

wifi = network.WLAN(network.STA_IF)
wifi.active(True)
wifi.connect("Bredbord", "breadboard")
while not wifi.isconnected():
    time.sleep_ms(100)
print("On the network at http://" + wifi.ifconfig()[0])

PAGE = """<!doctype html>
<meta name="viewport" content="width=device-width">
<title>ESP32</title>
<style>
body {{ font: 18px sans-serif; text-align: center; margin: 40px }}
a {{ display: inline-block; padding: 14px 28px; background: #1f5fa8; color: white; text-decoration: none }}
</style>
<h1>The LED is {state}</h1>
<a href="/{other}">Turn it {other}</a>
<p>On for {seconds} s</p>
"""

server = socket.socket()
server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
server.bind(("", 80))
server.listen(5)

while True:
    client, address = server.accept()
    # "GET /on HTTP/1.1" and so on.
    request = client.recv(1024).decode()
    path = request.split(" ")[1] if " " in request else "/"
    if path == "/on":
        led.on()
    elif path == "/off":
        led.off()
    state, other = ("on", "off") if led.value() else ("off", "on")
    client.send("HTTP/1.0 200 OK\r\nContent-Type: text/html\r\n\r\n")
    client.sendall(PAGE.format(state=state, other=other, seconds=time.ticks_ms() // 1000))
    client.close()
