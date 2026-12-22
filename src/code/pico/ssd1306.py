# An SSD1306 OLED screen on I2C, for MicroPython. Written for Bredbord, with the functions programs use of
# micropython-lib's module of the same name: draw on it as on a framebuf, then show().
import framebuf


class SSD1306_I2C(framebuf.FrameBuffer):
    def __init__(self, width, height, i2c, addr=0x3C, external_vcc=False):
        self.width = width
        self.height = height
        self.i2c = i2c
        self.addr = addr
        self.pages = height // 8
        self._out = bytearray(self.pages * width + 1)
        self._out[0] = 0x40
        self.buffer = memoryview(self._out)[1:]
        super().__init__(self.buffer, width, height, framebuf.MONO_VLSB)
        for c in (
            0xAE, 0x20, 0, 0x40, 0xA1, 0xA8, height - 1, 0xC8, 0xD3, 0,
            0xDA, 0x02 if width > 2 * height else 0x12, 0xD5, 0x80,
            0xD9, 0x22 if external_vcc else 0xF1, 0xDB, 0x30, 0x81, 0xFF,
            0xA4, 0xA6, 0x8D, 0x10 if external_vcc else 0x14, 0xAF,
        ):
            self.write_cmd(c)
        self.fill(0)
        self.show()

    def write_cmd(self, cmd):
        self.i2c.writeto(self.addr, bytes((0x80, cmd)))

    def poweroff(self):
        self.write_cmd(0xAE)

    def poweron(self):
        self.write_cmd(0xAF)

    def contrast(self, contrast):
        self.write_cmd(0x81)
        self.write_cmd(contrast)

    def invert(self, invert):
        self.write_cmd(0xA6 | (invert & 1))

    def rotate(self, rotate):
        self.write_cmd(0xC0 | ((rotate & 1) << 3))
        self.write_cmd(0xA0 | (rotate & 1))

    def show(self):
        x0 = (128 - self.width) // 2
        for c in (0x21, x0, x0 + self.width - 1, 0x22, 0, self.pages - 1):
            self.write_cmd(c)
        self.i2c.writeto(self.addr, self._out)
