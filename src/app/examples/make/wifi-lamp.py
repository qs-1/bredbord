# A lamp to set from a web page. Click the ESP32, then Open its web page, and pick a colour.
from machine import Pin
import neopixel
import network
import socket

LEDS = 16
ring = neopixel.NeoPixel(Pin(13), LEDS)
colour = (255, 120, 20)
bright = 40  # percent
on = True


def show():
    level = bright if on else 0
    ring.fill(tuple(c * level // 100 for c in colour))
    ring.write()


PAGE = """<!doctype html>
<meta name="viewport" content="width=device-width">
<title>Lamp</title>
<style>
body { font: 17px sans-serif; max-width: 260px; margin: 24px auto; text-align: center }
input, button { width: 100%; height: 44px; margin: 6px 0 18px; font: inherit }
</style>
<h1>Lamp</h1>
<label>Colour <input type="color" id="colour" value="#ff7814"></label>
<label>Brightness <input type="range" id="bright" value="40"></label>
<button id="on">On or off</button>
<p id="says"></p>
<script>
const $ = (id) => document.getElementById(id);
async function set(what) {
  $("says").textContent = await (await fetch("/set?" + what)).text();
}
$("colour").onchange = () => set("colour=" + $("colour").value.slice(1));
$("bright").onchange = () => set("bright=" + $("bright").value);
$("on").onclick = () => set("on=other");
</script>
"""


def change(name, value):
    global colour, bright, on
    if name == "colour":
        colour = tuple(int(value[i : i + 2], 16) for i in (0, 2, 4))
        on = True
    elif name == "bright":
        bright = max(0, min(100, int(value)))
    elif name == "on":
        on = not on
    show()


show()
wifi = network.WLAN(network.STA_IF)
wifi.active(True)
wifi.connect("Bredbord", "breadboard")
while not wifi.isconnected():
    pass
print("The lamp is at http://" + wifi.ifconfig()[0])

server = socket.socket()
server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
server.bind(("", 80))
server.listen(5)
while True:
    client, address = server.accept()
    # "GET /set?bright=70 HTTP/1.1" and so on.
    path = client.recv(1024).decode().split(" ")[1]
    if path.startswith("/set?"):
        name, value = path[5:].split("=")
        change(name, value)
        kind, answer = "text/plain", "On, at %d%%" % bright if on else "Off"
    else:
        kind, answer = "text/html", PAGE
    client.send("HTTP/1.0 200 OK\r\nContent-Type: %s\r\n\r\n" % kind)
    client.sendall(answer)
    client.close()
