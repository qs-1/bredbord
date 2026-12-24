/** A colour screen on SPI, with a ball going round it: the Pico's own pins. */
export const SCREEN = `# A 1.8" ST7735 screen: SCL GP18, SDA GP19, DC GP16, CS GP17, RES GP20, VCC and BL 3V3.
from machine import Pin, SPI
import framebuf
import time

W, H = 160, 128
spi = SPI(0, baudrate=24_000_000, sck=Pin(18), mosi=Pin(19))
dc = Pin(16, Pin.OUT)
cs = Pin(17, Pin.OUT, value=1)
rst = Pin(20, Pin.OUT, value=1)


def command(c, data=b""):
    cs(0)
    dc(0)
    spi.write(bytes([c]))
    dc(1)
    if data:
        spi.write(data)
    cs(1)


rst(0)
time.sleep_ms(5)
rst(1)
time.sleep_ms(5)
command(0x11)  # wake up
time.sleep_ms(120)
command(0x3A, b"\\x05")  # 16-bit colour
command(0x36, b"\\xA8")  # landscape
command(0x29)  # on

buffer = bytearray(W * H * 2)
screen = framebuf.FrameBuffer(buffer, W, H, framebuf.RGB565)


def colour(r, g, b):
    c = (r & 0xF8) << 8 | (g & 0xFC) << 3 | b >> 3
    return (c & 0xFF) << 8 | c >> 8  # the screen takes the high byte first


def show():
    command(0x2A, bytes([0, 0, 0, W - 1]))
    command(0x2B, bytes([0, 0, 0, H - 1]))
    command(0x2C, buffer)


x, dx = W // 2, 2
while True:
    screen.fill(colour(0, 0, 64))
    screen.text("Hello, Pico!", 32, 20, colour(255, 255, 255))
    screen.ellipse(x, 80, 12, 12, colour(255, 200, 0), True)
    show()
    x += dx
    if x <= 12 or x >= W - 12:
        dx = -dx
`;
