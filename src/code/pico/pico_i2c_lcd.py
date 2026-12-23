# A character LCD with a PCF8574 board behind it, on I2C. Written for Bredbord, with the class programs use of the
# module of the same name: I2cLcd(i2c, 0x27, 2, 16), then putstr().
import time
from lcd_api import LcdApi

MASK_RS = 0x01
MASK_RW = 0x02
MASK_E = 0x04
SHIFT_BACKLIGHT = 3
SHIFT_DATA = 4


class I2cLcd(LcdApi):
    def __init__(self, i2c, i2c_addr, num_lines, num_columns):
        self.i2c = i2c
        self.i2c_addr = i2c_addr
        self._send(0)
        time.sleep_ms(20)
        # Three times to 8 bits and then to 4, whichever half of a byte it was left waiting for.
        for wait in (5, 1, 1):
            self.hal_write_init_nibble(self.LCD_FUNCTION_RESET)
            time.sleep_ms(wait)
        self.hal_write_init_nibble(self.LCD_FUNCTION)
        time.sleep_ms(1)
        super().__init__(num_lines, num_columns)
        self.hal_write_command(self.LCD_FUNCTION | (self.LCD_FUNCTION_2LINES if num_lines > 1 else 0))

    def _send(self, byte):
        self.i2c.writeto(self.i2c_addr, bytes((byte,)))

    def _nibble(self, high, rs, light):
        byte = rs | light << SHIFT_BACKLIGHT | (high & 0x0F) << SHIFT_DATA
        self._send(byte | MASK_E)
        self._send(byte)

    def hal_write_init_nibble(self, nibble):
        self._nibble(nibble >> 4, 0, 0)

    def hal_backlight_on(self):
        self._send(1 << SHIFT_BACKLIGHT)

    def hal_backlight_off(self):
        self._send(0)

    def hal_write_command(self, cmd):
        self._nibble(cmd >> 4, 0, self.backlight)
        self._nibble(cmd, 0, self.backlight)
        if cmd <= 3:
            # Clearing it and going home take far longer than the rest.
            time.sleep_ms(5)

    def hal_write_data(self, data):
        self._nibble(data >> 4, MASK_RS, self.backlight)
        self._nibble(data, MASK_RS, self.backlight)
