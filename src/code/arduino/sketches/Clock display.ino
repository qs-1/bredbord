// Four digits on a TM1637: CLK to D2, DIO to D3, VCC to 5V and GND to GND. It counts minutes and seconds from when the
// Nano started.
#include <TM1637Display.h>

TM1637Display display(2, 3);

void setup() {
  display.setBrightness(5);
}

void loop() {
  unsigned long seconds = millis() / 1000;
  int time = seconds / 60 % 100 * 100 + seconds % 60;
  // The colon goes on and off twice a second.
  uint8_t colon = millis() / 500 % 2 ? 0 : 0b01000000;
  display.showNumberDecEx(time, colon, true);
  delay(50);
}
