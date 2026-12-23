// A 0.96" OLED: SDA to A4, SCL to A5, VCC to 5V and GND to GND.
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

Adafruit_SSD1306 screen(128, 64, &Wire, -1);

void setup() {
  screen.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  screen.setTextColor(SSD1306_WHITE);
}

void loop() {
  screen.clearDisplay();
  screen.drawRoundRect(0, 0, 128, 64, 6, SSD1306_WHITE);
  screen.setTextSize(1);
  screen.setCursor(12, 10);
  screen.print("Running for");
  screen.setTextSize(3);
  screen.setCursor(12, 28);
  screen.print(millis() / 1000);
  screen.print(" s");
  screen.display();
  delay(200);
}
