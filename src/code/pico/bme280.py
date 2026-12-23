# A BME280 temperature, pressure and humidity sensor on I2C, for MicroPython. Written for Bredbord, with the names
# programs use of the module of the same name: BME280(i2c=i2c).values, or read_compensated_data().
import struct
import time

BME280_OSAMPLE_1 = 1
BME280_OSAMPLE_2 = 2
BME280_OSAMPLE_4 = 3
BME280_OSAMPLE_8 = 4
BME280_OSAMPLE_16 = 5
BME280_I2CADDR = 0x76


class BME280:
    def __init__(self, mode=BME280_OSAMPLE_1, address=BME280_I2CADDR, i2c=None, **kwargs):
        if i2c is None:
            raise ValueError("An I2C object is required.")
        self.i2c = i2c
        self.address = address
        self._mode = mode if type(mode) is tuple else (mode, mode, mode)
        self.sealevel = 101325
        self.t_fine = 0
        cal = i2c.readfrom_mem(address, 0x88, 26)
        (
            self.dig_T1, self.dig_T2, self.dig_T3, self.dig_P1, self.dig_P2, self.dig_P3, self.dig_P4, self.dig_P5,
            self.dig_P6, self.dig_P7, self.dig_P8, self.dig_P9, _, self.dig_H1,
        ) = struct.unpack("<HhhHhhhhhhhhBB", cal)
        cal = i2c.readfrom_mem(address, 0xE1, 7)
        self.dig_H2, self.dig_H3, h4, shared, h5, self.dig_H6 = struct.unpack("<hBbBbb", cal)
        # Twelve bits each, with a byte between them.
        self.dig_H4 = h4 * 16 | shared & 15
        self.dig_H5 = h5 * 16 | shared >> 4

    # One measurement, as the chip gives it: temperature, pressure, humidity.
    def read_raw_data(self, result=None):
        os_h, os_t, os_p = self._mode
        self.i2c.writeto_mem(self.address, 0xF2, bytes((os_h,)))
        self.i2c.writeto_mem(self.address, 0xF4, bytes((os_t << 5 | os_p << 2 | 1,)))
        while self.i2c.readfrom_mem(self.address, 0xF3, 1)[0] & 0x08:
            time.sleep_ms(1)
        d = self.i2c.readfrom_mem(self.address, 0xF7, 8)
        raw = (d[3] << 12 | d[4] << 4 | d[5] >> 4, d[0] << 12 | d[1] << 4 | d[2] >> 4, d[6] << 8 | d[7])
        if result is not None:
            result[0], result[1], result[2] = raw
        return raw

    # The datasheet's sums: degrees, pascals and percent.
    def _read(self):
        raw_t, raw_p, raw_h = self.read_raw_data()
        a = (raw_t / 16384 - self.dig_T1 / 1024) * self.dig_T2
        b = raw_t / 131072 - self.dig_T1 / 8192
        fine = a + b * b * self.dig_T3
        self.t_fine = int(fine)

        a = fine / 2 - 64000
        b = a * a * self.dig_P6 / 32768 + a * self.dig_P5 * 2
        b = b / 4 + self.dig_P4 * 65536
        a = (self.dig_P3 * a * a / 524288 + self.dig_P2 * a) / 524288
        a = (1 + a / 32768) * self.dig_P1
        p = 0
        if a:
            p = (1048576 - raw_p - b / 4096) * 6250 / a
            p += (self.dig_P9 * p * p / 2147483648 + p * self.dig_P8 / 32768 + self.dig_P7) / 16

        t = fine - 76800
        h = (raw_h - (self.dig_H4 * 64 + self.dig_H5 / 16384 * t)) * (
            self.dig_H2 / 65536 * (1 + self.dig_H6 / 67108864 * t * (1 + self.dig_H3 / 67108864 * t))
        )
        h *= 1 - self.dig_H1 * h / 524288
        return fine / 5120, p, max(0, min(100, h))

    # In the chip's own whole numbers: hundredths of a degree, 256ths of a pascal, 1024ths of a percent.
    def read_compensated_data(self, result=None):
        t, p, h = self._read()
        out = (int(t * 100), int(p * 256), int(h * 1024))
        if result is not None:
            result[0], result[1], result[2] = out
        return out

    @property
    def values(self):
        t, p, h = self._read()
        return ("{:.2f}C".format(t), "{:.2f}hPa".format(p / 100), "{:.2f}%".format(h))

    @property
    def temperature(self):
        return self.values[0]

    @property
    def pressure(self):
        return self.values[1]

    @property
    def humidity(self):
        return self.values[2]

    # Metres, from the pressure at sea level in .sealevel, in pascals.
    @property
    def altitude(self):
        return 44330 * (1 - (self._read()[1] / self.sealevel) ** 0.1903)
