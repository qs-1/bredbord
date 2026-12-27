// Four digits, common cathode. DIG1 to DIG4 go to D2 to D5, and a to g and dp to D6 to D13, each through a 1 kΩ
// resistor. It counts seconds, with tenths.
#include <SevSeg.h>

SevSeg display;

byte digits[] = {2, 3, 4, 5};
byte segments[] = {6, 7, 8, 9, 10, 11, 12, 13};

void setup() {
  // The resistors are on the segments, so one digit is lit at a time. COMMON_ANODE for the other kind.
  display.begin(COMMON_CATHODE, 4, digits, segments, true);
}

void loop() {
  display.setNumber(millis() / 100 % 10000, 1);
  // Lights the next digit when it's time to: no delay() here.
  display.refreshDisplay();
}
