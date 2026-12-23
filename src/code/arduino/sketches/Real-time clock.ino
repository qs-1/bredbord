// A DS3231: SDA to A4, SCL to A5, VCC to 5V and GND to GND.
#include <Wire.h>
#include <RTClib.h>

RTC_DS3231 rtc;

void setup() {
  Serial.begin(115200);
  while (!rtc.begin()) {
    Serial.println("No answer: check the wiring");
    delay(1000);
  }
  // With no coin cell it forgets the time: set it to when this was compiled.
  if (rtc.lostPower()) rtc.adjust(DateTime(F(__DATE__), F(__TIME__)));
}

void loop() {
  char text[] = "DDD DD MMM YYYY, hh:mm:ss";
  Serial.println(rtc.now().toString(text));
  delay(1000);
}
