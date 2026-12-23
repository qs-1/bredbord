# An MPU-6050 accelerometer and gyroscope on I2C, for MicroPython. Written for Bredbord, with the names programs use
# of the modules called this: MPU6050 with read_accel_data() and accel.x, and accel with get_values().
import math
import struct
import time

GRAVITY = 9.80665


class Vector3:
    def __init__(self, x, y, z):
        self.x = x
        self.y = y
        self.z = z

    @property
    def xyz(self):
        return (self.x, self.y, self.z)

    @property
    def magnitude(self):
        return math.sqrt(self.x**2 + self.y**2 + self.z**2)


class MPU6050:
    def __init__(self, i2c, addr=0x68):
        self.i2c = i2c
        self.addr = addr
        self.wake()
        self.accel_range = 0
        self.gyro_range = 0

    def _read(self, reg, n):
        return self.i2c.readfrom_mem(self.addr, reg, n)

    def _write(self, reg, value):
        self.i2c.writeto_mem(self.addr, reg, bytes((value,)))

    def wake(self):
        self._write(0x6B, 0x01)
        time.sleep_ms(5)

    def sleep(self):
        self._write(0x6B, 0x40)

    def who_am_i(self):
        return self._read(0x75, 1)[0]

    # 0 to 3: 2, 4, 8 or 16 g, and 250, 500, 1000 or 2000 degrees a second.
    @property
    def accel_range(self):
        return self._read(0x1C, 1)[0] >> 3 & 3

    @accel_range.setter
    def accel_range(self, value):
        self._write(0x1C, value << 3)
        self._g = 16384 >> value

    @property
    def gyro_range(self):
        return self._read(0x1B, 1)[0] >> 3 & 3

    @gyro_range.setter
    def gyro_range(self, value):
        self._write(0x1B, value << 3)
        self._dps = 131 / (1 << value)

    def _three(self, reg, scale):
        return [v / scale for v in struct.unpack(">hhh", self._read(reg, 6))]

    @property
    def accel(self):
        return Vector3(*self._three(0x3B, self._g))

    @property
    def gyro(self):
        return Vector3(*self._three(0x43, self._dps))

    @property
    def temperature(self):
        return struct.unpack(">h", self._read(0x41, 2))[0] / 340 + 36.53

    # Metres a second squared, or g.
    def read_accel_data(self, g=False):
        x, y, z = [v if g else v * GRAVITY for v in self._three(0x3B, self._g)]
        return {"x": x, "y": y, "z": z}

    # Degrees a second.
    def read_gyro_data(self):
        x, y, z = self._three(0x43, self._dps)
        return {"x": x, "y": y, "z": z}

    def read_temperature(self):
        return self.temperature

    def read_accel_abs(self, g=False):
        return self.accel.magnitude * (1 if g else GRAVITY)

    # How far it's tilted about X and Y, in degrees.
    def read_angle(self):
        x, y, z = self._three(0x3B, self._g)
        return {
            "x": math.degrees(math.atan2(y, z)),
            "y": math.degrees(math.atan2(-x, math.sqrt(y * y + z * z))),
        }


class accel:
    def __init__(self, i2c, addr=0x68):
        self.iic = i2c
        self.addr = addr
        self.iic.writeto_mem(addr, 0x6B, b"\x00")

    def get_raw_values(self):
        return self.iic.readfrom_mem(self.addr, 0x3B, 14)

    def get_values(self):
        v = struct.unpack(">7h", self.get_raw_values())
        return {
            "AcX": v[0], "AcY": v[1], "AcZ": v[2], "Tmp": v[3] / 340 + 36.53,
            "GyX": v[4], "GyY": v[5], "GyZ": v[6],
        }
