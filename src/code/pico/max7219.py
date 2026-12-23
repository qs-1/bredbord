# 8 x 8 LED matrices on MAX7219s, on SPI, written for Bredbord: draw with FrameBuffer's functions, then show().
from framebuf import FrameBuffer, MONO_HLSB

DECODE, INTENSITY, SCAN_LIMIT, SHUTDOWN, TEST = 9, 10, 11, 12, 15


class Matrix8x8(FrameBuffer):
    def __init__(self, spi, cs, num=1):
        # num of them in a row, the last at the left.
        self.spi = spi
        self.cs = cs
        self.num = num
        self.buffer = bytearray(8 * num)
        super().__init__(self.buffer, 8 * num, 8, MONO_HLSB)
        cs.init(cs.OUT, value=1)
        self.init()

    def _write(self, address, value):
        # The same to them all.
        self.cs(0)
        self.spi.write(bytes((address, value)) * self.num)
        self.cs(1)

    def init(self):
        for address, value in ((SHUTDOWN, 0), (TEST, 0), (SCAN_LIMIT, 7), (DECODE, 0), (SHUTDOWN, 1)):
            self._write(address, value)

    def brightness(self, value):
        if not 0 <= value <= 15:
            raise ValueError("Brightness out of range")
        self._write(INTENSITY, value)

    def zero(self):
        self.fill(0)

    def show(self):
        for row in range(8):
            line = bytearray()
            for i in range(self.num):
                line.append(row + 1)
                line.append(self.buffer[row * self.num + i])
            self.cs(0)
            self.spi.write(line)
            self.cs(1)
