# The same BME280 sensor, its readings in degrees, pascals and percent. Written for Bredbord, with the names
# programs use of the module of the same name.
from bme280 import *
from bme280 import BME280 as _BME280


class BME280(_BME280):
    def read_compensated_data(self, result=None):
        out = self._read()
        if result is not None:
            result[0], result[1], result[2] = out
        return out
