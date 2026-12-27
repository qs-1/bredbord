# An RC522 reader on SPI and a MIFARE card held to it, written for Bredbord.
from machine import Pin, SPI
from sys import platform
from time import sleep_ms, sleep_us


class MFRC522:
    OK = 0
    NOTAGERR = 1
    ERR = 2

    REQIDL = 0x26
    REQALL = 0x52
    AUTHENT1A = 0x60
    AUTHENT1B = 0x61
    PICC_ANTICOLL1 = 0x93

    def __init__(self, sck, mosi, miso, rst, cs, baudrate=1000000, spi_id=0):
        self.rst = Pin(rst, Pin.OUT, value=0)
        self.cs = Pin(cs, Pin.OUT, value=1)
        # An ESP32's SPI 0 is its own.
        if platform == "esp32" and not spi_id:
            spi_id = 2
        self.spi = SPI(spi_id, baudrate=baudrate, polarity=0, phase=0, sck=Pin(sck), mosi=Pin(mosi), miso=Pin(miso))
        self.rst.value(1)
        self.init()

    def _swap(self, data):
        got = bytearray(len(data))
        self.cs.value(0)
        self.spi.write_readinto(data, got)
        self.cs.value(1)
        return got

    def _wreg(self, reg, val):
        self._swap(bytes((reg << 1, val & 0xFF)))

    def _rreg(self, reg):
        return self._swap(bytes((0x80 | reg << 1, 0)))[1]

    # All of a message into the FIFO, and out of it.
    def _fill(self, data):
        self._wreg(0x0A, 0x80)
        self._swap(b"\x12" + bytes(data))

    def _empty(self, n):
        return list(self._swap(b"\x92" * n + b"\x00")[1:])

    def _sflags(self, reg, mask):
        self._wreg(reg, self._rreg(reg) | mask)

    def _cflags(self, reg, mask):
        self._wreg(reg, self._rreg(reg) & ~mask)

    def init(self):
        self.reset()
        sleep_us(100)
        # Its timer gives an answer 15 ms to come.
        self._wreg(0x2A, 0x8D)
        self._wreg(0x2B, 0x3E)
        self._wreg(0x2D, 30)
        self._wreg(0x2C, 0)
        self._wreg(0x15, 0x40)
        self._wreg(0x11, 0x3D)
        self.antenna_on()

    def reset(self):
        self._wreg(0x01, 0x0F)

    def antenna_on(self, on=True):
        if on:
            self._sflags(0x14, 0x03)
        else:
            self._cflags(0x14, 0x03)

    # Sends a message and waits for the answer: how it went, its bytes, and how many bits they are.
    # `last` is how many bits of the last byte it sends, 0 for all 8.
    def _tocard(self, cmd, send, last=0):
        done = 0x10 if cmd == 0x0E else 0x30
        self._wreg(0x01, 0x00)
        self._wreg(0x04, 0x7F)
        self._fill(send)
        self._wreg(0x01, cmd)
        if cmd == 0x0C:
            self._wreg(0x0D, 0x80 | last)
        for _ in range(20):
            sleep_ms(1)
            irq = self._rreg(0x04)
            if irq & (done | 0x01):
                break
        if not irq & done:
            return self.NOTAGERR, [], 0
        if self._rreg(0x06) & 0x1B:
            return self.ERR, [], 0
        if cmd != 0x0C:
            return self.OK, [], 0
        n = self._rreg(0x0A)
        last = self._rreg(0x0C) & 0x07
        recv = self._empty(n) if n else []
        return self.OK, recv, n * 8 - (8 - last if last else 0)

    def _crc(self, data):
        self._wreg(0x01, 0x00)
        self._wreg(0x05, 0x04)
        self._fill(data)
        self._wreg(0x01, 0x03)
        for _ in range(255):
            if self._rreg(0x05) & 0x04:
                break
        return [self._rreg(0x22), self._rreg(0x21)]

    # Whether there's a card: REQIDL finds a new one, REQALL one that was halted too.
    def request(self, mode):
        stat, recv, bits = self._tocard(0x0C, [mode], 7)
        return (self.OK if stat == self.OK and bits == 16 else self.ERR), bits

    # Its number: 4 bytes, and one that checks them.
    def anticoll(self, level=0x93):
        stat, recv, bits = self._tocard(0x0C, [level, 0x20])
        if stat == self.OK and (len(recv) != 5 or recv[0] ^ recv[1] ^ recv[2] ^ recv[3] != recv[4]):
            stat = self.ERR
        return stat, recv

    def select_tag(self, ser):
        data = [0x93, 0x70] + list(ser[:4])
        data.append(ser[0] ^ ser[1] ^ ser[2] ^ ser[3])
        stat, recv, bits = self._tocard(0x0C, data + self._crc(data))
        return self.OK if stat == self.OK and bits == 24 else self.ERR

    # Both at once: how it went, and the 4 bytes of the card's number.
    def SelectTagSN(self):
        stat, uid = self.anticoll()
        if stat == self.OK:
            stat = self.select_tag(uid)
        return (stat, uid[:4]) if stat == self.OK else (self.ERR, [])

    SelectTag = select_tag

    def tohexstring(self, v):
        return "[" + ", ".join("0x{:02X}".format(i) for i in v) + "]"

    # Opens the sector block `addr` is in, with key A or key B.
    def auth(self, mode, addr, sect, ser):
        return self._tocard(0x0E, [mode, addr] + list(sect) + list(ser[:4]))[0]

    def authKeys(self, uid, addr, keyA=None, keyB=None):
        if keyA is not None:
            return self.auth(self.AUTHENT1A, addr, keyA, uid)
        return self.auth(self.AUTHENT1B, addr, keyB, uid) if keyB is not None else self.ERR

    def stop_crypto1(self):
        self._cflags(0x08, 0x08)

    def halt(self):
        self._tocard(0x0C, [0x50, 0x00] + self._crc([0x50, 0x00]))

    # The 16 bytes of a block of the sector that's open.
    def read(self, addr):
        data = [0x30, addr]
        stat, recv, bits = self._tocard(0x0C, data + self._crc(data))
        if stat == self.OK and (len(recv) != 18 or self._crc(recv[:16]) != recv[16:]):
            stat = self.ERR
        return stat, recv[:16]

    def write(self, addr, data):
        for part in ([0xA0, addr], list(data)[:16]):
            stat, recv, bits = self._tocard(0x0C, part + self._crc(part))
            if stat != self.OK or bits != 4 or recv[0] & 0x0F != 0x0A:
                return self.ERR
        return self.OK
