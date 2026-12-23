// An infrared receiver: OUT to D2, GND to GND and VCC to 5V. Each key of the remote is printed, and OK switches the
// built-in LED.
#include <IRremote.hpp>

bool lit = false;

void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
  IrReceiver.begin(2);
}

void loop() {
  if (!IrReceiver.decode()) return;
  // A key held down says so again and again.
  bool held = IrReceiver.decodedIRData.flags & IRDATA_FLAGS_IS_REPEAT;
  int key = IrReceiver.decodedIRData.command;
  if (!held) {
    Serial.print("Key 0x");
    Serial.println(key, HEX);
    if (key == 0x1C) lit = !lit;
    digitalWrite(LED_BUILTIN, lit);
  }
  IrReceiver.resume();
}
