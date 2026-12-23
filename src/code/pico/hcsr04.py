# The HC-SR04 distance sensor. Written for Bredbord, with the functions programs use of the driver of the same name.
import time
from machine import Pin, time_pulse_us


class HCSR04:
    def __init__(self, trigger_pin, echo_pin, echo_timeout_us=500 * 2 * 30):
        self.echo_timeout_us = echo_timeout_us
        self.trigger = Pin(trigger_pin, mode=Pin.OUT, pull=None)
        self.trigger.value(0)
        self.echo = Pin(echo_pin, mode=Pin.IN, pull=None)

    def _send_pulse_and_wait(self):
        self.trigger.value(0)
        time.sleep_us(5)
        self.trigger.value(1)
        time.sleep_us(10)
        self.trigger.value(0)
        us = time_pulse_us(self.echo, 1, self.echo_timeout_us)
        if us < 0:
            raise OSError("Out of range")
        return us

    def distance_mm(self):
        """How far it is, in millimetres, as a whole number."""
        return self._send_pulse_and_wait() * 100 // 582

    def distance_cm(self):
        """How far it is, in centimetres."""
        return self._send_pulse_and_wait() / 2 / 29.1
